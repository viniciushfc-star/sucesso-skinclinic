/**
 * Travas da clínica, para TODAS as IAs (askAI e transcrição):
 *  1) usos do mês dentro do limite do plano (Com IA: 300);
 *  2) gasto do mês da clínica dentro do teto (BUDGET_USD_PER_ORG_PER_MONTH).
 * O teto por pessoa (budget.js) continua valendo por cima.
 * Sem banco configurado (testes, piloto local): libera, como o resto da camada.
 */

import { getAdminClient, lerAssinaturaClinica } from "../../lib/api-auth.js";
import { PLANOS, situacaoAssinatura } from "../../js/core/planos-skinclinic.js";
import { BUDGET_USD_PER_ORG_PER_MONTH } from "../../lib/openai-config.js";
import { checkOrgBudget, hydrateMonthCostFromDb } from "../../lib/openai-cost.js";

/** Linha de custo do áudio da gravação: não conta como uso separado (uma gravação = um uso). */
export const FEATURE_AUDIO = "transcricao-consulta-audio";

export class IaLimiteErro extends Error {
  constructor(message, motivo) {
    super(message);
    this.status = motivo === "plano" ? 403 : 429;
    this.motivo = motivo;
    this.limiteIA = true;
  }
}

function inicioDoMes(agora = new Date()) {
  const d = new Date(agora);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01T00:00:00.000Z`;
}

/** Usos de IA da clínica no mês (uma linha de custo = um uso; o áudio da gravação não conta à parte). */
export async function usosIaNoMes(admin, orgId, agora = new Date()) {
  const { data, error } = await admin
    .from("ai_usage_events")
    .select("feature, created_at")
    .eq("org_id", orgId)
    .gte("created_at", inicioDoMes(agora));
  if (error || !data) return 0;
  return data.filter((r) => r.feature !== FEATURE_AUDIO).length;
}

/** Limite de usos do plano da clínica (sem assinatura registrada: o do plano Com IA; 0 = plano sem IA). */
export async function limiteIaDoPlano(admin, orgId, agora = new Date()) {
  let row = null;
  try {
    row = await lerAssinaturaClinica(admin, orgId);
  } catch (_) {
    row = null;
  }
  const sit = situacaoAssinatura(row, new Date(agora).toISOString());
  if (!sit.ia) return 0;
  return Number(sit.plano?.limites?.ia_mes ?? PLANOS.ia.limites.ia_mes) || 0;
}

/**
 * Barra a IA quando a clínica passou do limite de usos ou do teto de gasto do mês.
 * @param {string} orgId
 * @param {{ admin?: object, agora?: Date }} [opts]
 */
export async function exigirLimitesDaClinica(orgId, { admin = null, agora = new Date() } = {}) {
  if (!orgId) return;
  let db = admin;
  if (!db) {
    try {
      db = getAdminClient();
    } catch (_) {
      return;
    }
  }
  const limite = await limiteIaDoPlano(db, orgId, agora);
  if (limite <= 0) {
    throw new IaLimiteErro("O plano da clínica não inclui IA. Troque para o plano Com IA em Empresa → Assinatura.", "plano");
  }
  const usados = await usosIaNoMes(db, orgId, agora);
  if (usados >= limite) {
    throw new IaLimiteErro(`A clínica já usou os ${limite} usos de IA deste mês. Os usos voltam no dia 1º.`, "limite");
  }
  if (!admin) await hydrateMonthCostFromDb(`org:${orgId}`);
  const teto = checkOrgBudget(orgId);
  if (teto.over) {
    throw new IaLimiteErro("A clínica chegou ao teto de gasto com IA deste mês. A IA volta no dia 1º.", "teto");
  }
  return { usados, limite, gastoUsd: teto.currentUsd, tetoUsd: BUDGET_USD_PER_ORG_PER_MONTH };
}

/** Nas rotas: responde o limite com mensagem clara. Devolve true se respondeu. */
export function respostaLimiteIA(res, err) {
  if (!err?.limiteIA) return false;
  res.status(err.status).json({ error: err.message, motivo: err.motivo });
  return true;
}
