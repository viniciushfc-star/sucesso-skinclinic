/**
 * Vale-presente e campanhas (equipe): conversa com /api/vale-presente e /api/campanhas.
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";

async function chamar(rota, acao, corpo = {}) {
  const url = `/api/${rota}?org=${encodeURIComponent(getActiveOrg() || "")}`;
  const res = await apiFetch(url, acao === "painel" ? {} : { method: "POST", json: { ...corpo, acao } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível concluir agora.");
    err.motivo = json.motivo || null;
    throw err;
  }
  return json;
}

export const valeApi = (acao, corpo) => chamar("vale-presente", acao, corpo);
export const campanhasApi = (acao, corpo) => chamar("campanhas", acao, corpo);
