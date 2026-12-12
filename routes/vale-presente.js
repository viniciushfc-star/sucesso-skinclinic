/**
 * Vale-presente (equipe da clínica).
 * GET  /api/vale-presente                       painel: números, lista e configuração
 * POST /api/vale-presente { acao, ... }
 *   salvar_config  { config }                             (financeiro)
 *   vender         { vale, forma }                        venda na recepção (entra no Financeiro)
 *   conferir       { codigo, valor, procedure_id? }       prévia do desconto na baixa
 *   usar           { codigo, valor, agenda_id, client_id, procedure_id? }  desconta na baixa
 *   cancelar       { vale_id }                            (financeiro) vale sem uso
 *   simular_pago   { vale_id }                            só no modo de teste do Pix
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import { provedorAtivo } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { cancelarVale, conferirVale, mensagemVale, painelVales, salvarConfigVale, usarVale, venderNaRecepcao } from "../lib/vale-presente.js";
import { baseUrlDe } from "./avaliacoes.js";

const SO_FINANCEIRO = new Set(["salvar_config", "cancelar"]);

export default async function valePresente(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const acao = req.method === "GET" ? "painel" : String(req.body?.acao || "");
  let auth;
  try {
    auth = await requireStaffAccess(req, SO_FINANCEIRO.has(acao) ? { permission: "financeiro:manage" } : {});
  } catch (e) {
    return sendAuthError(res, e);
  }
  const admin = getAdminClient();
  const b = req.body || {};
  const orgId = auth.orgId;
  const responder = (r) => (r.ok ? res.status(200).json(r) : res.status(400).json({ error: r.erro || mensagemVale(r.motivo), motivo: r.motivo || null }));

  try {
    if (acao === "painel") return responder(await painelVales(admin, orgId, { baseUrl: baseUrlDe(req) }));
    if (acao === "salvar_config") return responder(await salvarConfigVale(admin, orgId, b.config || {}));
    if (acao === "vender") return responder(await venderNaRecepcao(admin, { orgId, input: b.vale || {}, forma: b.forma, userId: auth.user?.id || null, baseUrl: baseUrlDe(req) }));
    if (acao === "conferir") return responder(await conferirVale(admin, { orgId, codigo: b.codigo, valorAtendimento: Number(b.valor) || 0, procedureId: b.procedure_id || null }));
    if (acao === "usar")
      return responder(
        await usarVale(admin, { orgId, codigo: b.codigo, valorAtendimento: Number(b.valor) || 0, agendaId: b.agenda_id || null, clientId: b.client_id || null, procedureId: b.procedure_id || null, userId: auth.user?.id || null }),
      );
    if (acao === "cancelar") return responder(await cancelarVale(admin, { orgId, valeId: String(b.vale_id || "") }));
    if (acao === "simular_pago") {
      if (provedorAtivo() !== "simulado") return res.status(403).json({ error: "Só no modo de teste." });
      const { data: cob } = await admin.from("cobrancas_app").select("*").eq("org_id", orgId).eq("vale_id", String(b.vale_id || "")).eq("tipo", "vale").maybeSingle();
      if (!cob) return res.status(404).json({ error: "Cobrança do vale não encontrada." });
      const r = await darBaixaPix(admin, { provedor: cob.provedor, ref: cob.provedor_ref, valor_pago: cob.valor, pago_em: new Date().toISOString() });
      return r.ok ? res.status(200).json({ ok: true }) : res.status(400).json({ error: "Não foi possível simular o pagamento." });
    }
    return res.status(400).json({ error: "Ação inválida." });
  } catch (e) {
    console.error("[vale-presente]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
