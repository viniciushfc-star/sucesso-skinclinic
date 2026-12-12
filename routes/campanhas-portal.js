/**
 * Portal: a paciente escolhe se recebe novidades e promoções da clínica (LGPD).
 * Lembretes de horário continuam de qualquer jeito.
 * POST /api/campanhas-portal { token, acao: "ver" | "salvar", receber? }
 */
import { getAdminClient } from "../lib/api-auth.js";
import { marcarOptout, mensagemCampanhas, preferenciaCampanhas } from "../lib/campanhas.js";

export default async function campanhasPortal(req, res, deps = {}) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const token = String(req.body?.token || "").trim();
  if (!token) return res.status(401).json({ error: "Não autenticado" });
  try {
    const admin = deps.admin || getAdminClient();
    const { data: session, error } = await admin.rpc("get_client_session_by_token", { p_token: token });
    if (error || !session?.length) return res.status(401).json({ error: "Não autenticado" });
    const { client_id: clientId, org_id: orgId } = session[0];
    if (!clientId || !orgId) return res.status(401).json({ error: "Não autenticado" });
    if (req.body?.acao === "salvar") {
      const r = await marcarOptout(admin, { orgId, clientId, sair: req.body?.receber === false });
      if (!r.ok) return res.status(400).json({ error: r.erro || mensagemCampanhas(r.motivo) });
    }
    const p = await preferenciaCampanhas(admin, { orgId, clientId });
    if (!p.ok) return res.status(400).json({ error: p.erro || mensagemCampanhas(p.motivo) });
    return res.status(200).json(p);
  } catch (e) {
    console.error("[campanhas-portal]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível agora." });
  }
}
