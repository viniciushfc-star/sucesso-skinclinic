/**
 * Edição de imagem pela camada oficial de IA (simulação de resultado).
 * Mesmo fluxo da transcrição: travas da clínica → orçamento → reserva → executa → registra custo → libera.
 * Uma simulação = uma linha de custo = um uso do plano. A imagem só passa pela memória.
 */

import { editarImagem } from "../../lib/openai-client.js";
import { getImageEditModel, getImageEditQuality, PRECO_EDICAO_IMAGEM } from "../../lib/openai-config.js";
import { hydrateMonthCostFromDb, reserveBudget, releaseBudget, logUsageCusto } from "../../lib/openai-cost.js";
import { enforceBudget } from "./budget.js";
import { exigirLimitesDaClinica } from "./clinica.js";

/**
 * Custo (USD) de uma edição. Com o uso devolvido pela API, calcula pelos tokens;
 * sem ele, usa a estimativa por imagem da qualidade pedida.
 */
export function estimarCustoImagem({ model = getImageEditModel(), quality = getImageEditQuality(), usage = null } = {}) {
  const p = PRECO_EDICAO_IMAGEM[model] || PRECO_EDICAO_IMAGEM[getImageEditModel()];
  if (usage && (usage.input_tokens != null || usage.output_tokens != null)) {
    const img = Number(usage.input_tokens_details?.image_tokens) || 0;
    const txt = usage.input_tokens_details ? Number(usage.input_tokens_details.text_tokens) || 0 : Math.max(0, (Number(usage.input_tokens) || 0) - img);
    const custo = txt * p.texto + img * p.imagemEntrada + (Number(usage.output_tokens) || 0) * p.saida;
    return Math.round(custo * 1e6) / 1e6;
  }
  return p.estimado[quality] ?? p.estimado.medium;
}

/**
 * @param {object} opts
 * @param {Buffer} opts.imagem - recorte da área
 * @param {string} [opts.mime]
 * @param {string} opts.prompt
 * @param {string} [opts.userId]
 * @param {string} [opts.orgId]
 * @param {string} opts.feature
 * @param {Function} [opts.executar] - troca a chamada real (testes)
 * @param {object} [opts.adminLimites] - cliente do banco para as travas da clínica (testes)
 * @returns {Promise<{ b64: string, model: string, quality: string, costUsd: number }>}
 */
export async function simularImagem({ imagem, mime, prompt, userId, orgId, feature, executar, adminLimites } = {}) {
  await exigirLimitesDaClinica(orgId, adminLimites ? { admin: adminLimites } : {});
  const model = getImageEditModel();
  const budgetKey = userId || (orgId ? `org:${orgId}` : null);
  await hydrateMonthCostFromDb(budgetKey);
  const budget = enforceBudget(budgetKey);
  if (!budget.allow) throw new Error(budget.message || "Orçamento de IA esgotado.");
  // Perto do limite: qualidade mais barata.
  const quality = budget.useCheapestModel ? "low" : getImageEditQuality();

  const reserved = reserveBudget(budgetKey, Math.max(0.01, estimarCustoImagem({ model, quality })));
  if (!reserved.ok) throw new Error("Orçamento de IA esgotado (há outras simulações em andamento).");
  try {
    const run = executar || editarImagem;
    const { b64, usage } = await run(imagem, { model, prompt, quality, mime });
    const costUsd = estimarCustoImagem({ model, quality, usage });
    if (userId || orgId) {
      logUsageCusto({
        userId: budgetKey,
        orgId,
        feature,
        model,
        costUsd,
        promptTokens: Number(usage?.input_tokens) || 0,
        completionTokens: Number(usage?.output_tokens) || 0,
      });
    }
    return { b64: String(b64 || ""), model, quality, costUsd };
  } finally {
    releaseBudget(budgetKey, reserved.amount);
  }
}
