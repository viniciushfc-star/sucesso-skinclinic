/**
 * Portal: clube de assinatura da paciente.
 * POST /api/clube-portal { token, acao, ... }
 *   ver       planos ativos da clínica + assinatura da paciente (com créditos)
 *   assinar   { plano_id, aceite: true, cpf? }   a paciente aceita e recebe o QR para autorizar
 *   cancelar  { assinatura_id }                  só a própria assinatura
 */
import { getAdminClient } from "../lib/api-auth.js";
import { provedorAtivo } from "../lib/pagamento-provedor.js";
import { cpfValido } from "../js/utils/sinal-agendamento.js";
import { assinar, assinaturaDaPaciente, cancelar, listarPlanos, mensagemClube, resumoAssinatura } from "../lib/clube-assinatura.js";

const PARA_PACIENTE = (a) =>
  a && {
    id: a.id,
    status: a.status,
    modo: a.modo,
    valor_mensal: a.valor_mensal,
    copia_e_cola: a.status === "pendente" ? a.copia_e_cola : null,
    qr_base64: a.status === "pendente" ? a.qr_base64 : null,
    link_pagamento: a.status === "pendente" || a.status === "atrasada" ? a.link_pagamento : null,
    plano: a.plano ? { id: a.plano.id, nome: a.plano.nome, descricao: a.plano.descricao, valor_mensal: a.plano.valor_mensal, beneficios: a.plano.beneficios, desconto_procedimentos_pct: a.plano.desconto_procedimentos_pct, desconto_produtos_pct: a.plano.desconto_produtos_pct, creditos_regra: a.plano.creditos_regra } : null,
    creditos: a.creditos || [],
  };

export default async function clubePortal(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const token = String(req.body?.token || "").trim();
  if (!token) return res.status(401).json({ error: "Não autenticado" });
  try {
    const admin = getAdminClient();
    const { data: session, error: sessionError } = await admin.rpc("get_client_session_by_token", { p_token: token });
    if (sessionError || !session?.length) return res.status(401).json({ error: "Não autenticado" });
    const { client_id, org_id } = session[0];
    if (!client_id || !org_id) return res.status(401).json({ error: "Não autenticado" });

    const acao = String(req.body?.acao || "ver");
    const nomeProv = provedorAtivo();

    if (acao === "ver") {
      const [planos, a] = await Promise.all([listarPlanos(admin, org_id, { soAtivos: true }), assinaturaDaPaciente(admin, org_id, client_id)]);
      const { data: org } = await admin.from("organizations").select("name").eq("id", org_id).maybeSingle();
      const { data: cl } = await admin.from("clients").select("cpf").eq("id", client_id).maybeSingle();
      return res.status(200).json({
        ok: true,
        disponivel: !!nomeProv && planos.ok,
        clinica: org?.name || "",
        tem_cpf: String(cl?.cpf || "").replace(/\D/g, "").length === 11,
        planos: (planos.planos || []).map((p) => ({ id: p.id, nome: p.nome, descricao: p.descricao, valor_mensal: p.valor_mensal, beneficios: p.beneficios, desconto_procedimentos_pct: p.desconto_procedimentos_pct, desconto_produtos_pct: p.desconto_produtos_pct, creditos_regra: p.creditos_regra })),
        assinatura: PARA_PACIENTE(await resumoAssinatura(admin, a)),
        teste: nomeProv === "simulado",
      });
    }

    if (acao === "assinar") {
      if (req.body?.aceite !== true) return res.status(400).json({ error: "Leia e aceite as condições do clube para continuar." });
      const cpf = String(req.body?.cpf || "").replace(/\D/g, "");
      if (cpf) {
        if (!cpfValido(cpf)) return res.status(400).json({ error: "CPF inválido. Confira os números.", precisa_cpf: true });
        await admin.from("clients").update({ cpf }).eq("id", client_id).eq("org_id", org_id);
      }
      const r = await assinar(admin, { orgId: org_id, planoId: String(req.body?.plano_id || ""), clientId: client_id, origem: "portal", modo: "pix_automatico" });
      if (!r.ok) return res.status(400).json({ error: mensagemClube(r.motivo), precisa_cpf: r.motivo === "sem_cpf" });
      return res.status(200).json({ ok: true, assinatura: PARA_PACIENTE(await resumoAssinatura(admin, r.assinatura)), teste: !!r.teste });
    }

    if (acao === "cancelar") {
      const r = await cancelar(admin, { orgId: org_id, assinaturaId: String(req.body?.assinatura_id || ""), por: "paciente", clientId: client_id });
      if (!r.ok) return res.status(400).json({ error: mensagemClube(r.motivo) });
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Ação inválida." });
  } catch (e) {
    console.error("[clube-portal]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
