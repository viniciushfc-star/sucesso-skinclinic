/**
 * Clube de assinatura (equipe): conversa com /api/clube.
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";

export async function clubeApi(acao, corpo = {}) {
  const url = `/api/clube?org=${encodeURIComponent(getActiveOrg() || "")}`;
  const res = await apiFetch(url, acao === "painel" ? {} : { method: "POST", json: { ...corpo, acao } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível concluir agora.");
    err.motivo = json.motivo || null;
    throw err;
  }
  return json;
}

/** Benefício da paciente na baixa (null = não é assinante ou clube indisponível). */
export async function beneficioClube({ clientId, procedureId, valor, agendaId }) {
  if (!clientId) return null;
  try {
    const r = await clubeApi("beneficio", { client_id: clientId, procedure_id: procedureId || null, valor, agenda_id: agendaId || null });
    return r.beneficio || null;
  } catch {
    return null;
  }
}
