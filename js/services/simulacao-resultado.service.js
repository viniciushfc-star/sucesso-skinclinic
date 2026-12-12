/**
 * Simulação de resultado (equipe): conversa com /api/simulacao-resultado.
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";

function urlCom(caminho, extra = {}) {
  const q = new URLSearchParams({ org: getActiveOrg() || "", ...extra });
  return `${caminho}?${q.toString()}`;
}

async function ler(res) {
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível concluir agora.");
    err.motivo = json.motivo || null;
    err.status = res.status;
    throw err;
  }
  return json;
}

/** Simulações salvas no prontuário da paciente (URL assinada, vale 1 hora). */
export async function simulacoesSalvasDaPaciente(clientId) {
  return ler(await apiFetch(urlCom("/api/simulacao-resultado", { client_id: clientId || "" })));
}

export async function simulacaoAcao(acao, corpo = {}) {
  return ler(await apiFetch(urlCom("/api/simulacao-resultado"), { method: "POST", json: { ...corpo, acao } }));
}
