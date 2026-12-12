/**
 * Portal: indicação da paciente (código, link, recompensa e créditos).
 * POST /api/indicacao-portal { token }
 */
import { getAdminClient } from "../lib/api-auth.js";
import { indicacaoDaPaciente, mensagemAvaliacoes } from "../lib/avaliacoes-indicacao.js";

export default async function indicacaoPortal(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const token = String(req.body?.token || "").trim();
  if (!token) return res.status(401).json({ error: "Não autenticado" });
  try {
    const admin = getAdminClient();
    const { data: session, error } = await admin.rpc("get_client_session_by_token", { p_token: token });
    if (error || !session?.length) return res.status(401).json({ error: "Não autenticado" });
    const { client_id, org_id } = session[0];
    if (!client_id || !org_id) return res.status(401).json({ error: "Não autenticado" });
    const r = await indicacaoDaPaciente(admin, { orgId: org_id, clientId: client_id });
    if (!r.ok) return res.status(400).json({ error: mensagemAvaliacoes(r.motivo) });
    return res.status(200).json({ ...r, org_id });
  } catch (e) {
    console.error("[indicacao-portal]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível carregar agora." });
  }
}
