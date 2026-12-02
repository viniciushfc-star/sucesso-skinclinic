/**
 * Portal: a paciente liga ou desliga os avisos no celular.
 * GET  /api/portal-push            → { ativo, public_key }
 * POST /api/portal-push            → { token, acao: "inscrever", inscricao, aparelho } | { token, acao: "cancelar", endpoint }
 * Quem é a paciente vem do link do portal (token), nunca do que o navegador diz.
 */
import { getAdminClient } from "../lib/api-auth.js";
import { inscricaoValida, vapidConfigurado } from "../lib/portal-push.js";

export default async function portalPush(req, res) {
  if (req.method === "GET") {
    return res.status(200).json({ ativo: vapidConfigurado(), public_key: process.env.VAPID_PUBLIC_KEY || null });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });
  if (!vapidConfigurado()) return res.status(503).json({ error: "Avisos no celular ainda não estão disponíveis." });

  const token = String(req.body?.token || "").trim();
  if (!token) return res.status(401).json({ error: "Abra o portal pelo link da clínica." });
  const admin = getAdminClient();
  const { data: sessao, error: errSessao } = await admin.rpc("get_client_session_by_token", { p_token: token });
  const s = Array.isArray(sessao) ? sessao[0] : sessao;
  if (errSessao || !s?.client_id || !s?.org_id) return res.status(401).json({ error: "Link expirado. Peça um novo à clínica." });

  const acao = String(req.body?.acao || "");
  try {
    if (acao === "inscrever") {
      const sub = req.body?.inscricao;
      if (!inscricaoValida(sub)) return res.status(400).json({ error: "O aparelho não enviou os dados do aviso." });
      const { error } = await admin.from("portal_push_inscricoes").upsert(
        {
          org_id: s.org_id,
          client_id: s.client_id,
          endpoint: sub.endpoint,
          p256dh: sub.keys.p256dh,
          auth: sub.keys.auth,
          aparelho: String(req.body?.aparelho || "").slice(0, 120) || null,
          falhas: 0,
        },
        { onConflict: "endpoint" }
      );
      if (error) {
        if (/portal_push_inscricoes|schema cache|does not exist/i.test(error.message || "")) {
          return res.status(503).json({ error: "Avisos no celular ainda não estão disponíveis." });
        }
        throw error;
      }
      return res.status(200).json({ ok: true });
    }
    if (acao === "cancelar") {
      const endpoint = String(req.body?.endpoint || "");
      await admin.from("portal_push_inscricoes").delete().eq("endpoint", endpoint).eq("client_id", s.client_id);
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Ação desconhecida." });
  } catch (e) {
    console.error("[portal-push]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora." });
  }
}
