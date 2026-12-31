/**
 * POST /api/lista-precos { org_id, arquivo (data URL: PDF ou JPEG, até 3 MB), colunas?, lidos?, ultimos? }
 * Lê uma parte da lista de preços. Não grava nada e não guarda o arquivo.
 */
import { requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { lerArquivo } from "../lib/pedidos-certificado.js";
import { lerParteDaLista } from "../lib/lista-precos-ia.js";
import { respostaLimiteIA } from "../ai/core/index.js";

/** O que a tela manda para continuar de onde parou, sempre com tamanho limitado. */
export function lerContinuacao(b) {
  const lidos = Math.min(5000, Math.max(0, Math.trunc(Number(b?.lidos)) || 0));
  if (!lidos) return {};
  const lista = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  return {
    lidos,
    ultimos: lista(b.ultimos, 3).map((u) => String(u ?? "").slice(0, 200)),
    colunas: lista(b.colunas, 8).map((c) => ({ nome: String(c?.nome ?? "").slice(0, 60), papel: ["custo", "profissional", "cliente"].includes(c?.papel) ? c.papel : null })),
  };
}

export default async function listaPrecos(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  res.setHeader("Cache-Control", "no-store");
  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "ia:assist" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  let arquivo;
  try {
    arquivo = lerArquivo(req.body?.arquivo);
  } catch (_) {
    return res.status(400).json({ error: "Mande a lista em PDF ou foto, com até 3 MB." });
  }
  try {
    const parte = await lerParteDaLista({ orgId: auth.orgId, userId: auth.user.id, arquivo, continuacao: lerContinuacao(req.body) });
    if (!parte) return res.status(502).json({ error: "A IA não conseguiu ler esta parte da lista. Tente de novo." });
    return res.json(parte);
  } catch (e) {
    if (respostaLimiteIA(res, e)) return;
    console.error("[lista-precos]", String(e?.message || e).replace(/sk-[\w-]+/g, "sk-…").slice(0, 200));
    return res.status(502).json({ error: "A IA não respondeu agora. Tente de novo em alguns minutos." });
  }
}
