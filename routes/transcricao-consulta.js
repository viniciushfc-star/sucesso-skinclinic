/**
 * Transcrição da consulta por IA (equipe).
 *   GET  /api/transcricao-consulta?org=&client_id=   → tempo máximo + rascunhos esperando revisão
 *   POST /api/transcricao-consulta  { acao: consentir | aprovar | descartar | config }
 *   POST /api/transcricao-consulta-audio?org=&id=&duracao=   corpo = áudio cru (não é guardado)
 * Só no plano Com IA (permissão ia:assist). Nada entra no prontuário sem "aprovar".
 */
import { getAdminClient, requireStaffAccess, sendAuthError, ApiAuthError } from "../lib/api-auth.js";
import {
  TranscricaoErro,
  aprovarTranscricao,
  descartarTranscricao,
  nomeDaPessoa,
  pendentesDaPaciente,
  registrarConsentimento,
  transcreverConsulta,
} from "../lib/transcricao-consulta.js";
import { minutosMaximos } from "../js/utils/transcricao-consulta.js";

async function minutosDaClinica(admin, orgId) {
  try {
    const { data } = await admin.from("organizations").select("gravacao_minutos_max").eq("id", orgId).maybeSingle();
    return minutosMaximos(data?.gravacao_minutos_max);
  } catch (_) {
    return minutosMaximos(null);
  }
}

function responderErro(res, e) {
  if (e?.limiteIA) return res.status(e.status).json({ error: e.message, motivo: e.motivo });
  if (e instanceof TranscricaoErro) return res.status(e.status).json({ error: e.message, motivo: e.motivo });
  if (e instanceof ApiAuthError || e?.status === 401 || e?.status === 403 || e?.status === 400) return sendAuthError(res, e);
  console.error("[transcricao-consulta]", e?.message || e);
  return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo." });
}

export async function audioHandler(req, res, deps = {}) {
  if (req.method !== "POST") return res.status(405).end();
  try {
    const { user, orgId } = deps.auth || (await requireStaffAccess(req, { permission: "ia:assist" }));
    const admin = deps.admin || getAdminClient();
    const audio = Buffer.isBuffer(req.body) ? req.body : null;
    const r = await transcreverConsulta(admin, {
      orgId,
      user,
      id: String(req.query?.id || ""),
      audio,
      mime: String(req.headers?.["content-type"] || "audio/webm"),
      duracaoSeg: Number(req.query?.duracao) || 0,
      minutosMax: await minutosDaClinica(admin, orgId),
      ...(deps.ia ? { ia: deps.ia } : {}),
    });
    return res.status(200).json(r);
  } catch (e) {
    return responderErro(res, e);
  }
}

export default async function handler(req, res, deps = {}) {
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).end();
  try {
    const auth = deps.auth || (await requireStaffAccess(req, { permission: "ia:assist" }));
    const { user, orgId } = auth;
    const admin = deps.admin || getAdminClient();

    if (req.method === "GET") {
      const pendentes = await pendentesDaPaciente(admin, { orgId, clientId: String(req.query?.client_id || "") });
      return res.status(200).json({ minutos_max: await minutosDaClinica(admin, orgId), pendentes });
    }

    const b = req.body || {};
    const nome = await nomeDaPessoa(admin, user);
    switch (b.acao) {
      case "consentir":
        return res.status(200).json(
          await registrarConsentimento(admin, { orgId, user, nome, clientId: b.client_id, agendaId: b.agenda_id || null, resposta: b.resposta })
        );
      case "aprovar":
        return res.status(200).json(await aprovarTranscricao(admin, { orgId, user, nome, id: b.id, campos: b.campos || {} }));
      case "descartar":
        return res.status(200).json(await descartarTranscricao(admin, { orgId, id: b.id }));
      case "config": {
        if (!deps.auth) await requireStaffAccess(req, { permission: "team:permissions" });
        const min = minutosMaximos(b.minutos_max);
        const { error } = await admin.from("organizations").update({ gravacao_minutos_max: min }).eq("id", orgId);
        if (error) throw new TranscricaoErro(500, "Não foi possível salvar o tempo máximo.");
        return res.status(200).json({ minutos_max: min });
      }
      default:
        return res.status(400).json({ error: "Ação desconhecida." });
    }
  } catch (e) {
    return responderErro(res, e);
  }
}
