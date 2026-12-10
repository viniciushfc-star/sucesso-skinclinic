/**
 * Envia WhatsApp pela Cloud API (Meta) quando configurada.
 * POST /api/whatsapp-send  { client_id | waitlist_id, message }
 * Telefone vem do registro da org. body.phone não é autoridade.
 * wa.me no frontend continua livre se a API recusar.
 */
import { getAdminClient, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { resolveWhatsappRecipient } from "../lib/phone-match.js";
import { mapaSilencioPorCliente, estaEmSilencio, SILENCIO_EVENT_TYPE } from "../js/utils/whatsapp-regua.js";
import { decifrarToken } from "../lib/whatsapp-clinica.js";
import { erroMetaPt } from "../lib/whatsapp-erros.js";

/** Número de envio: o da clínica (conectado em Empresa) ou, sem ele, o da plataforma (env). */
export async function credenciaisEnvio(admin, orgId, env = process.env) {
  try {
    const { data: c } = await admin.from("whatsapp_conexoes").select("phone_number_id, token_cifrado, ativo").eq("org_id", orgId).maybeSingle();
    if (c?.ativo && c.phone_number_id && c.token_cifrado) return { phoneId: c.phone_number_id, token: decifrarToken(c.token_cifrado, env), origem: "clinica" };
  } catch (e) {
    console.warn("[whatsapp-send] conexão da clínica", e?.message || e);
  }
  if (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID) return { phoneId: env.WHATSAPP_PHONE_ID, token: env.WHATSAPP_TOKEN, origem: "plataforma" };
  return null;
}

export default async function whatsappSend(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });

  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "whatsapp:send" });
  } catch (e) {
    return sendAuthError(res, e);
  }

  const cred = await credenciaisEnvio(getAdminClient(), auth.orgId);
  if (!cred) {
    return res.status(200).json({ sent: false, fallback: true, reason: "whatsapp_nao_configurado" });
  }

  const message = String(req.body?.message || "").trim();
  if (!message) {
    return res.status(400).json({ error: "Mensagem inválida" });
  }

  let dest;
  try {
    dest = await resolveWhatsappRecipient(getAdminClient(), auth.orgId, {
      clientId: req.body?.client_id || req.body?.clientId,
      waitlistId: req.body?.waitlist_id || req.body?.waitlistId,
    });
  } catch (e) {
    console.error("[whatsapp-send] ownership", e?.message || e);
    return res.status(500).json({ error: "Erro interno" });
  }
  if (!dest.ok) {
    const denyCross = dest.reason === "cliente_outra_org" || dest.reason === "espera_outra_org";
    const status = denyCross ? 403 : 400;
    return res.status(status).json({ error: "Sem permissão", reason: dest.reason || "telefone_fora_da_org" });
  }

  if (dest.source === "client" && dest.id) {
    const { data: evs } = await getAdminClient()
      .from("client_events")
      .select("client_id, event_type, description, created_at")
      .eq("org_id", auth.orgId)
      .eq("client_id", dest.id)
      .eq("event_type", SILENCIO_EVENT_TYPE)
      .order("created_at", { ascending: true })
      .limit(50);
    const hoje = new Date().toISOString().slice(0, 10);
    if (estaEmSilencio(mapaSilencioPorCliente(evs || [], hoje), dest.id)) {
      return res.status(200).json({ sent: false, fallback: false, reason: "silencio_humano" });
    }
  }

  const apiUrl = `https://graph.facebook.com/v21.0/${cred.phoneId}/messages`;
  const response = await fetch(apiUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${cred.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: dest.phone,
      type: "text",
      text: { preview_url: true, body: message },
    }),
  });
  const detail = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("[whatsapp-send] Meta API", response.status, detail?.error?.code);
    return res.status(200).json({ sent: false, fallback: true, reason: "api_erro", erro: erroMetaPt(detail) });
  }
  return res.status(200).json({ sent: true, id: detail.messages?.[0]?.id });
}
