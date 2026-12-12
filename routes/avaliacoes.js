/**
 * Avaliações no Google e indicação com recompensa (equipe da clínica).
 * GET  /api/avaliacoes                         painel: config, notas, reclamações, indicações, créditos
 * POST /api/avaliacoes { acao, ... }
 *   salvar_config      { config, google_review_url }       (financeiro)
 *   apos_baixa         { client_id, agenda_id }             agenda a pesquisa e converte a indicação
 *   pedir_no_clique    { client_id, agenda_id?, forcar? }   link da pesquisa para mandar pelo WhatsApp
 *   enviada_no_clique  { pesquisa_id }                       pesquisa sem canal mandada pela recepção
 *   resolver           { pesquisa_id, nota? }               reclamação resolvida
 *   ficha              { client_id }                         créditos e indicação da paciente
 *   creditos           { client_id }                         para a baixa
 *   usar_creditos      { client_id, agenda_id, valor }       desconta na baixa
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import { enviarParaPaciente } from "../lib/portal-push.js";
import {
  aposBaixa,
  creditosDaPaciente,
  fichaIndicacao,
  marcarEnviadaNoClique,
  mensagemAvaliacoes,
  painel,
  pesquisaNoClique,
  resolverReclamacao,
  salvarConfig,
  usarCreditos,
} from "../lib/avaliacoes-indicacao.js";

const SO_FINANCEIRO = new Set(["salvar_config"]);

function baseUrlDe(req) {
  const env = (process.env.BASE_URL || "").replace(/\/$/, "");
  if (env) return env;
  const host = req.headers?.["x-forwarded-host"] || req.headers?.host || "";
  const proto = req.headers?.["x-forwarded-proto"] || "https";
  return host ? `${proto}://${host}` : "https://skinclinic-one.vercel.app";
}

export default async function avaliacoes(req, res) {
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
  const falha = (r, status = 400) => res.status(status).json({ error: r.erro || mensagemAvaliacoes(r.motivo), motivo: r.motivo || null, ultima: r.ultima || null });
  const responder = (r) => (r.ok ? res.status(200).json(r) : falha(r));
  const clientId = String(b.client_id || "");

  try {
    if (acao === "painel") return responder(await painel(admin, orgId));
    if (acao === "salvar_config") return responder(await salvarConfig(admin, orgId, { ...(b.config || {}), google_review_url: b.google_review_url }));
    if (acao === "apos_baixa") return responder(await aposBaixa(admin, { orgId, clientId, agendaId: b.agenda_id || null, enviarPush: enviarParaPaciente, baseUrl: baseUrlDe(req) }));
    if (acao === "pedir_no_clique") return responder(await pesquisaNoClique(admin, { orgId, clientId, agendaId: b.agenda_id || null, forcar: b.forcar === true, baseUrl: baseUrlDe(req) }));
    if (acao === "enviada_no_clique") return responder(await marcarEnviadaNoClique(admin, { orgId, pesquisaId: String(b.pesquisa_id || "") }));
    if (acao === "resolver") return responder(await resolverReclamacao(admin, { orgId, pesquisaId: String(b.pesquisa_id || ""), userId: auth.user?.id, nota: b.nota }));
    if (acao === "ficha") return responder(await fichaIndicacao(admin, orgId, clientId));
    if (acao === "creditos") return responder(await creditosDaPaciente(admin, orgId, clientId));
    if (acao === "usar_creditos") return responder(await usarCreditos(admin, { orgId, clientId, agendaId: b.agenda_id || null, valor: Number(b.valor) || 0, userId: auth.user?.id }));
    return res.status(400).json({ error: "Ação inválida." });
  } catch (e) {
    console.error("[avaliacoes]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}

export { baseUrlDe };
