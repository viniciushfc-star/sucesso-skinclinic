/**
 * Transcrição de áudio pela camada oficial de IA.
 * Mesmo fluxo do askAI: orçamento → reserva → executa → registra custo → libera.
 * O áudio só passa pela memória: não é gravado nem guardado em cache.
 */

import { transcribe } from "../../lib/openai-client.js";
import { getTranscribeModel, PRICE_PER_MINUTE_AUDIO } from "../../lib/openai-config.js";
import { hydrateMonthCostFromDb, reserveBudget, releaseBudget, logUsageCusto } from "../../lib/openai-cost.js";
import { enforceBudget } from "./budget.js";
import { exigirLimitesDaClinica } from "./clinica.js";

/** Custo estimado (USD) de transcrever `duracaoSeg` segundos com o modelo atual. */
export function estimarCustoTranscricao(duracaoSeg, model = getTranscribeModel()) {
  const min = Math.max(0, Number(duracaoSeg) || 0) / 60;
  return Math.round(min * (PRICE_PER_MINUTE_AUDIO[model] ?? 0) * 1e6) / 1e6;
}

/**
 * @param {object} opts
 * @param {Buffer} opts.audio
 * @param {string} [opts.mime]
 * @param {number} opts.duracaoSeg - duração informada pela tela (para custo e reserva)
 * @param {string} [opts.idioma] - "pt-BR" | "es" | "en"
 * @param {string} [opts.userId]
 * @param {string} [opts.orgId]
 * @param {string} opts.feature
 * @param {Function} [opts.executar] - troca a chamada real (testes)
 * @returns {Promise<{ text: string, model: string, costUsd: number }>}
 */
export async function transcreverAudio({ audio, mime, duracaoSeg, idioma, userId, orgId, feature, executar, adminLimites } = {}) {
  await exigirLimitesDaClinica(orgId, adminLimites ? { admin: adminLimites } : {});
  const model = getTranscribeModel();
  const budgetKey = userId || (orgId ? `org:${orgId}` : null);
  await hydrateMonthCostFromDb(budgetKey);
  const budget = enforceBudget(budgetKey);
  if (!budget.allow) throw new Error(budget.message || "Orçamento de IA esgotado.");

  const estimado = Math.max(0.01, estimarCustoTranscricao(duracaoSeg, model));
  const reserved = reserveBudget(budgetKey, estimado);
  if (!reserved.ok) throw new Error("Orçamento de IA esgotado para gravar esta consulta.");

  const language = idioma === "es" ? "es" : idioma === "en" ? "en" : "pt";
  try {
    const run = executar || transcribe;
    const { text } = await run(audio, { model, mime, language });
    const costUsd = estimarCustoTranscricao(duracaoSeg, model);
    if (userId || orgId) {
      logUsageCusto({ userId: budgetKey, orgId, feature, model, costUsd });
    }
    return { text: String(text || ""), model, costUsd };
  } finally {
    releaseBudget(budgetKey, reserved.amount);
  }
}
