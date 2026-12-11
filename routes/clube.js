/**
 * Clube de assinatura (equipe da clínica).
 * GET  /api/clube                         planos, assinantes e métricas
 * POST /api/clube { acao, ... }
 *   salvar_plano   { plano }                       (financeiro)
 *   assinar        { plano_id, client_id, modo?, cpf? }
 *   ficha          { client_id }                   assinatura + créditos da paciente
 *   historico      { assinatura_id }               mensalidades
 *   cancelar       { assinatura_id, motivo? }      (financeiro)
 *   beneficio      { client_id, procedure_id?, valor?, agenda_id? }   para a baixa
 *   usar           { client_id, tipo, procedure_id?, agenda_id?, valor_desconto? }
 *   simular_pago   { assinatura_id }               só no modo de teste
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import { provedorAtivo } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { cpfValido } from "../js/utils/sinal-agendamento.js";
import {
  assinar,
  assinaturaDaPaciente,
  avisoAutorizacao,
  beneficioDaPaciente,
  cancelar,
  cobrancaDaMensalidade,
  historico,
  mensagemClube,
  painel,
  registrarUso,
  resumoAssinatura,
  salvarPlano,
} from "../lib/clube-assinatura.js";

const SO_FINANCEIRO = new Set(["salvar_plano", "cancelar"]);

export default async function clube(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const acao = req.method === "GET" ? "painel" : String(req.body?.acao || "");
  let auth;
  try {
    auth = await requireStaffAccess(req, SO_FINANCEIRO.has(acao) || acao === "painel" ? { permission: "financeiro:manage" } : {});
  } catch (e) {
    return sendAuthError(res, e);
  }
  const admin = getAdminClient();
  const b = req.body || {};
  const falha = (r, status = 400) => res.status(status).json({ error: r.erro || mensagemClube(r.motivo), motivo: r.motivo || null });

  try {
    const nomeProv = provedorAtivo();
    if (acao === "painel") {
      const r = await painel(admin, auth.orgId);
      if (!r.ok) return falha(r);
      return res.status(200).json({ ...r, pix_ativo: !!nomeProv, teste: nomeProv === "simulado" });
    }
    if (acao === "salvar_plano") {
      const r = await salvarPlano(admin, auth.orgId, b.plano || {});
      return r.ok ? res.status(200).json(r) : falha(r);
    }
    if (acao === "ficha") {
      const a = await assinaturaDaPaciente(admin, auth.orgId, String(b.client_id || ""));
      return res.status(200).json({ ok: true, assinatura: await resumoAssinatura(admin, a), pix_ativo: !!nomeProv, teste: nomeProv === "simulado" });
    }
    if (acao === "assinar") {
      const clientId = String(b.client_id || "");
      const cpf = String(b.cpf || "").replace(/\D/g, "");
      if (cpf) {
        if (!cpfValido(cpf)) return res.status(400).json({ error: "CPF inválido. Confira os números." });
        await admin.from("clients").update({ cpf }).eq("id", clientId).eq("org_id", auth.orgId);
      }
      const r = await assinar(admin, { orgId: auth.orgId, planoId: String(b.plano_id || ""), clientId, origem: "recepcao", modo: b.modo, userId: auth.user.id });
      return r.ok ? res.status(200).json(r) : falha(r);
    }
    if (acao === "historico") {
      return res.status(200).json({ ok: true, cobrancas: await historico(admin, auth.orgId, String(b.assinatura_id || "")) });
    }
    if (acao === "cancelar") {
      const r = await cancelar(admin, { orgId: auth.orgId, assinaturaId: String(b.assinatura_id || ""), por: "clinica", motivo: b.motivo });
      return r.ok ? res.status(200).json(r) : falha(r);
    }
    if (acao === "beneficio") {
      const r = await beneficioDaPaciente(admin, { orgId: auth.orgId, clientId: String(b.client_id || ""), procedureId: b.procedure_id || null, valor: Number(b.valor) || 0, agendaId: b.agenda_id || null });
      return res.status(200).json({ ok: true, beneficio: r });
    }
    if (acao === "usar") {
      const r = await registrarUso(admin, {
        orgId: auth.orgId,
        clientId: String(b.client_id || ""),
        agendaId: b.agenda_id || null,
        procedureId: b.procedure_id || null,
        tipo: b.tipo,
        valorDesconto: b.valor_desconto,
        userId: auth.user.id,
      });
      return r.ok ? res.status(200).json(r) : falha(r);
    }
    if (acao === "simular_pago") {
      // Só no provedor de teste: faz o papel do banco (autoriza e paga a mensalidade).
      if (nomeProv !== "simulado") return res.status(403).json({ error: "Só no modo de teste." });
      const { data: a } = await admin.from("clube_assinaturas").select("*").eq("id", String(b.assinatura_id || "")).eq("org_id", auth.orgId).maybeSingle();
      if (!a) return res.status(404).json({ error: mensagemClube("assinatura_nao_encontrada") });
      const aviso = { ref: `sim_pay_${Date.now()}`, valor_pago: Number(a.valor_mensal), pago_em: new Date().toISOString(), assinatura_ref: a.provedor_assinatura_id, autorizacao_ref: a.provedor_autorizacao_id };
      const m = await cobrancaDaMensalidade(admin, { provedor: "simulado", aviso });
      if (!m.ok) return res.status(400).json({ error: "Não foi possível simular." });
      await darBaixaPix(admin, { provedor: "simulado", ref: aviso.ref, valor_pago: aviso.valor_pago, pago_em: aviso.pago_em });
      if (a.status === "pendente" && a.provedor_autorizacao_id) await avisoAutorizacao(admin, { ref: a.provedor_autorizacao_id, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED" });
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Ação inválida." });
  } catch (e) {
    console.error("[clube]", acao, e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
