/**
 * Avaliações e indicação (equipe): conversa com /api/avaliacoes.
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";

export async function avaliacoesApi(acao, corpo = {}) {
  const url = `/api/avaliacoes?org=${encodeURIComponent(getActiveOrg() || "")}`;
  const res = await apiFetch(url, acao === "painel" ? {} : { method: "POST", json: { ...corpo, acao } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível concluir agora.");
    err.motivo = json.motivo || null;
    err.ultima = json.ultima || null;
    throw err;
  }
  return json;
}
