/**
 * "Finalizar atendimento": conversa com /api/finalizar-atendimento.
 * A conta e a baixa são feitas no servidor (a mesma para o botão Finalizar e para o Pix).
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";

export async function finalizarApi(acao, corpo = {}) {
  const url = `/api/finalizar-atendimento?org=${encodeURIComponent(getActiveOrg() || "")}`;
  const res = await apiFetch(url, { method: "POST", json: { ...corpo, acao } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível concluir agora.");
    err.motivo = json.motivo || null;
    throw err;
  }
  return json;
}

/** Passo 1 salvo: o horário fica "atendido, aguardando pagamento". */
export const marcarAtendidoAgenda = (agendaId) => finalizarApi("atendido", { agenda_id: agendaId });
export const calcularAtendimentoApi = (agendaId, escolhas) => finalizarApi("calcular", { agenda_id: agendaId, escolhas });
export const gerarPixAtendimentoApi = (agendaId, escolhas) => finalizarApi("pix", { agenda_id: agendaId, escolhas });
export const concluirAtendimentoApi = (agendaId, escolhas, { forma, valor_recebido, data, descricao } = {}) =>
  finalizarApi("concluir", { agenda_id: agendaId, escolhas, forma, valor_recebido, data, descricao });
