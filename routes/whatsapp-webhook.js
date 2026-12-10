/**
 * Aviso da Meta (WhatsApp Cloud API): mensagens das pacientes e respostas que a
 * atendente manda pelo WhatsApp Business no celular (coexistência).
 * GET  /api/whatsapp-webhook  → verificação (hub.verify_token = WHATSAPP_VERIFY_TOKEN)
 * POST /api/whatsapp-webhook  → confere a assinatura (META_APP_SECRET) e trata
 * Sem login: quem prova a origem é a assinatura da Meta.
 */
import { createHmac } from "node:crypto";
import { getAdminClient } from "../lib/api-auth.js";
import { secretsEqual } from "../lib/http-security.js";
import { processarAvisoMeta } from "../lib/robo-atendimento.js";

/** Assinatura X-Hub-Signature-256 sobre o corpo cru. */
export function assinaturaValida(req, env = process.env) {
  const segredo = String(env.META_APP_SECRET || "");
  if (!segredo) return false;
  const corpo = req.rawBody ? Buffer.from(req.rawBody) : Buffer.from(JSON.stringify(req.body || {}));
  const esperado = "sha256=" + createHmac("sha256", segredo).update(corpo).digest("hex");
  return secretsEqual(esperado, String(req.headers?.["x-hub-signature-256"] || ""));
}

export default async function whatsappWebhook(req, res, deps = {}) {
  const env = deps.env || process.env;
  if (req.method === "GET") {
    const q = req.query || {};
    const token = String(env.WHATSAPP_VERIFY_TOKEN || "");
    if (q["hub.mode"] === "subscribe" && token && secretsEqual(token, String(q["hub.verify_token"] || ""))) {
      return res.status(200).send(String(q["hub.challenge"] || ""));
    }
    return res.status(403).send("forbidden");
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });
  if (!assinaturaValida(req, env)) return res.status(401).json({ error: "Assinatura inválida" });
  try {
    // Responde depois de tratar: na Vercel a função para quando a resposta sai.
    const feitos = await processarAvisoMeta(deps.admin || getAdminClient(), req.body, deps);
    return res.status(200).json({ ok: true, feitos: feitos.length });
  } catch (e) {
    console.error("[whatsapp-webhook]", e?.message || e);
    // 200 para a Meta não reenviar em loop; o erro fica no log.
    return res.status(200).json({ ok: false });
  }
}
