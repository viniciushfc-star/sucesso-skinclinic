/**
 * Campanhas de mensagem (equipe da clínica).
 * GET  /api/campanhas                         painel: campanhas com resultado e configuração
 * POST /api/campanhas { acao, ... }
 *   previa          { filtro, mensagem, usar_portal, usar_whatsapp, so_portal }   quem recebe e por onde. Não envia.
 *                   so_portal = só pelo aviso do portal (custo zero; quem não tem portal fica de fora)
 *   confirmar       { nome, filtro, mensagem, usar_portal, usar_whatsapp, client_ids }  envia
 *   detalhe         { campanha_id }                lista do clique e situação de cada envio
 *   clique_enviado  { envio_id }                   a recepção mandou pelo WhatsApp dela
 *   optout          { client_id, sair }            paciente pediu para não receber (LGPD)
 *   preferencia     { client_id }                  recebe campanhas? (ficha)
 *   cancelar        { campanha_id }                para o que ainda não saiu
 *   salvar_config   { config }                     (financeiro) limite por dia e custo estimado
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import { enviarParaPaciente } from "../lib/portal-push.js";
import { decifrarToken, enviarMensagem, mensagemCampanha } from "../lib/whatsapp-clinica.js";
import {
  cancelarCampanha,
  confirmarCampanha,
  detalheCampanha,
  marcarCliqueEnviado,
  marcarOptout,
  mensagemCampanhas,
  painelCampanhas,
  preferenciaCampanhas,
  previaCampanha,
  salvarConfigCampanhas,
} from "../lib/campanhas.js";
import { baseUrlDe } from "./avaliacoes.js";

const SO_FINANCEIRO = new Set(["salvar_config"]);

/** Envio real (portal e WhatsApp oficial). Os testes trocam por simulados. */
export function depsReais(baseUrl) {
  return {
    baseUrl,
    enviarPush: enviarParaPaciente,
    mensagemCampanha,
    enviarWhats: async ({ conexao, corpo }) => enviarMensagem({ phoneNumberId: conexao.phone_number_id, token: decifrarToken(conexao.token_cifrado), corpo }),
  };
}

export default async function campanhas(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const acao = req.method === "GET" ? "painel" : String(req.body?.acao || "");
  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: SO_FINANCEIRO.has(acao) ? "financeiro:manage" : "clientes:manage" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  const admin = getAdminClient();
  const b = req.body || {};
  const orgId = auth.orgId;
  const responder = (r) => (r.ok ? res.status(200).json(r) : res.status(400).json({ error: r.erro || mensagemCampanhas(r.motivo), motivo: r.motivo || null }));
  const entrada = { nome: b.nome, mensagem: b.mensagem, filtro: b.filtro || {}, usar_portal: b.usar_portal !== false, usar_whatsapp: b.usar_whatsapp === true, so_portal: b.so_portal === true };

  try {
    if (acao === "painel") return responder(await painelCampanhas(admin, orgId));
    if (acao === "previa") return responder(await previaCampanha(admin, { orgId, input: entrada }));
    if (acao === "confirmar") {
      const deps = depsReais(baseUrlDe(req));
      return responder(await confirmarCampanha(admin, { orgId, input: { ...entrada, client_ids: b.client_ids }, userId: auth.user?.id || null, deps }));
    }
    if (acao === "detalhe") return responder(await detalheCampanha(admin, { orgId, campanhaId: String(b.campanha_id || "") }));
    if (acao === "clique_enviado") return responder(await marcarCliqueEnviado(admin, { orgId, envioId: String(b.envio_id || "") }));
    if (acao === "optout") return responder(await marcarOptout(admin, { orgId, clientId: String(b.client_id || ""), sair: b.sair !== false }));
    if (acao === "preferencia") return responder(await preferenciaCampanhas(admin, { orgId, clientId: String(b.client_id || "") }));
    if (acao === "cancelar") return responder(await cancelarCampanha(admin, { orgId, campanhaId: String(b.campanha_id || "") }));
    if (acao === "salvar_config") return responder(await salvarConfigCampanhas(admin, orgId, b.config || {}));
    return res.status(400).json({ error: "Ação inválida." });
  } catch (e) {
    console.error("[campanhas]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
