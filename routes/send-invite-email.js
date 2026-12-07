/**
 * Envia e-mail de confirmação/convite para novo funcionário.
 * POST /api/send-invite-email
 * Body: { email, role, orgName?, appUrl? }
 * Requer RESEND_API_KEY no .env (e-mail de envio pode ser configurado ou usar onboarding@resend.dev em dev).
 */

import { requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { ALLOWED_STORED_ROLES, inviteRoleLabel } from "../js/core/permissions.map.js";

const RESEND_API_URL = "https://api.resend.com/emails";
const FROM_EMAIL = process.env.INVITE_EMAIL_FROM || "SkinClinic <onboarding@resend.dev>";

/** Endereço do app para o link do e-mail. A Vercel entrega o domínio sem "https://". */
export function getAppUrl(env = process.env, origin = "") {
  const base = String(env.BASE_URL || env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL || origin || "").trim();
  if (!base) return "https://seu-dominio.com";
  return (/^https?:\/\//i.test(base) ? base : `https://${base}`).replace(/\/$/, "");
}

/**
 * Por que o e-mail não saiu, em palavra que a tela entende.
 * remetente_teste = a conta do Resend ainda usa o remetente de teste (só entrega para o dono da conta).
 */
export function motivoFalhaEmail(status, data) {
  const texto = `${data?.name || ""} ${data?.message || ""}`.toLowerCase();
  if (status === 403 || /testing emails|verify a domain|domain is not verified/.test(texto)) return "remetente_teste";
  if (status === 401 || /api key/.test(texto)) return "chave_invalida";
  return "falha";
}

export default async function sendInviteEmail(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  try {
    await requireStaffAccess(req, { permission: "team:invite" });
  } catch (e) {
    return sendAuthError(res, e);
  }

  const { email, role, orgName } = req.body || {};
  if (!email || typeof email !== "string" || !email.includes("@")) {
    return res.status(400).json({ error: "E-mail inválido" });
  }

  const storedRole = String(role || "").trim();
  if (storedRole && !ALLOWED_STORED_ROLES.includes(storedRole)) {
    return res.status(400).json({ error: "Função inválida" });
  }

  const appUrl = getAppUrl(process.env, req.headers?.origin);
  const roleLabel = inviteRoleLabel(storedRole);
  const clinicName = orgName && String(orgName).trim() ? String(orgName).trim() : "a clínica";

  const subject = `Convite para entrar em ${clinicName}`;
  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: sans-serif; line-height: 1.5; color: #333;">
  <p>Olá,</p>
  <p>Você foi convidado(a) para fazer parte da equipe de <strong>${escapeHtml(clinicName)}</strong> com a função de <strong>${escapeHtml(roleLabel)}</strong>.</p>
  <p>Para aceitar o convite:</p>
  <ol>
    <li>Acesse o sistema: <a href="${escapeHtml(appUrl)}">${escapeHtml(appUrl)}</a></li>
    <li>Faça login com este e-mail (${escapeHtml(email)}). Se ainda não tiver conta, crie uma com este mesmo e-mail.</li>
    <li>Após o login, você verá o convite e poderá clicar em &quot;Entrar na clínica&quot;.</li>
  </ol>
  <p>Se você não esperava este convite, pode ignorar este e-mail.</p>
  <p>— Equipe SkinClinic</p>
</body>
</html>`;

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || apiKey.trim() === "") {
    console.warn("[send-invite-email] RESEND_API_KEY não configurada. Configure em .env para enviar e-mails. Convite foi registrado no sistema.");
    return res.status(200).json({ ok: true, sent: false, motivo: "sem_chave", message: "Convite registrado; e-mail não enviado (configure RESEND_API_KEY)." });
  }

  try {
    const response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: FROM_EMAIL,
        to: [email.trim()],
        subject,
        html,
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("[send-invite-email] Resend error", response.status, data);
      return res.status(200).json({ ok: true, sent: false, motivo: motivoFalhaEmail(response.status, data) });
    }
    return res.status(200).json({ ok: true, sent: true, id: data.id });
  } catch (err) {
    console.error("[send-invite-email]", err);
    return res.status(200).json({ ok: true, sent: false, motivo: "falha" });
  }
}

function escapeHtml(s) {
  if (s == null) return "";
  const t = String(s);
  return t
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
