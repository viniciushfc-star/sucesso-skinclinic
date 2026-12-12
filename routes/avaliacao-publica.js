/**
 * Página pública da pesquisa de satisfação (avaliacao.html?t=…). Sem login: o código
 * do link é a chave. Só mostra o primeiro nome da paciente e o nome da clínica.
 * POST /api/avaliacao-publica { t, acao: "ver" | "responder" | "google", nota?, comentario? }
 */
import { getAdminClient } from "../lib/api-auth.js";
import { marcarIdaAoGoogle, mensagemAvaliacoes, responderPesquisa, verPesquisa } from "../lib/avaliacoes-indicacao.js";
import { tokenValido } from "../js/utils/avaliacoes-indicacao.js";

export default async function avaliacaoPublica(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const t = String(req.body?.t || "");
  if (!tokenValido(t)) return res.status(400).json({ error: "Link inválido." });
  const acao = String(req.body?.acao || "ver");
  try {
    const admin = getAdminClient();
    let r;
    if (acao === "ver") r = await verPesquisa(admin, t);
    else if (acao === "responder") r = await responderPesquisa(admin, t, { nota: req.body?.nota, comentario: req.body?.comentario });
    else if (acao === "google") r = await marcarIdaAoGoogle(admin, t);
    else return res.status(400).json({ error: "Ação inválida." });
    if (!r.ok) return res.status(r.motivo === "nao_encontrada" ? 404 : 400).json({ error: r.erro || mensagemAvaliacoes(r.motivo) });
    return res.status(200).json(r);
  } catch (e) {
    console.error("[avaliacao-publica]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
