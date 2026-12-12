/**
 * Configuração central da integração OpenAI.
 * Regras: economia de tokens, max_tokens baixo, modelos por complexidade.
 */

/** Níveis de complexidade → modelo (custo crescente) */
export const COMPLEXITY = {
  /** Respostas curtas, classificações, extração simples */
  SIMPLE: "simple",
  /** Análises, recomendações, resumos */
  MEDIUM: "medium",
  /** Raro: raciocínio profundo, múltiplas etapas */
  RARE: "rare",
};

/** Modelo por complexidade (prioridade: custo baixo) */
export const MODEL_BY_COMPLEXITY = {
  [COMPLEXITY.SIMPLE]: "gpt-4o-mini",
  [COMPLEXITY.MEDIUM]: "gpt-4o-mini",
  [COMPLEXITY.RARE]: "gpt-4o",
};

/** Limite de tokens de saída por tipo de uso */
export const MAX_TOKENS = {
  /** Respostas curtas: bullets, uma frase, classificação */
  SHORT: 250,
  /** Análises, sugestões, resumos */
  ANALYSIS: 400,
  /** Máximo absoluto (evitar respostas longas) */
  CAP: 500,
};

/** Instrução fixa no system: respostas objetivas */
export const SYSTEM_INSTRUCTION_CONCISE =
  "Seja direto, use bullets, evite texto longo. Não repita o enunciado.";

/** Orçamento mensal por usuário (USD) — alertar se ultrapassar */
export const BUDGET_USD_PER_USER_PER_MONTH = 2;

/** Teto de gasto com IA por clínica no mês (USD). Protege a margem do plano Com IA (R$ 149). */
export const BUDGET_USD_PER_ORG_PER_MONTH = 5;

/** Preços aproximados por 1k tokens (USD) — ajustar conforme pricing OpenAI */
export const PRICE_PER_1K = {
  "gpt-4o-mini": { input: 0.00015, output: 0.0006 },
  "gpt-4o": { input: 0.0025, output: 0.01 },
};

export function getMaxTokensForComplexity(complexity, type = "ANALYSIS") {
  const cap = complexity === COMPLEXITY.RARE ? MAX_TOKENS.ANALYSIS : MAX_TOKENS[type] ?? MAX_TOKENS.SHORT;
  return Math.min(cap, MAX_TOKENS.CAP);
}

export function getModelForComplexity(complexity) {
  return MODEL_BY_COMPLEXITY[complexity] ?? MODEL_BY_COMPLEXITY[COMPLEXITY.SIMPLE];
}

/**
 * Transcrição de áudio (consulta gravada). Preço por minuto de áudio (USD).
 * gpt-4o-mini-transcribe: US$ 0,003/min (padrão). Troque por OPENAI_TRANSCRIBE_MODEL se quiser.
 */
export const TRANSCRIBE_MODEL_PADRAO = "gpt-4o-mini-transcribe";
export const PRICE_PER_MINUTE_AUDIO = {
  "gpt-4o-mini-transcribe": 0.003,
  "gpt-4o-transcribe": 0.006,
  "whisper-1": 0.006,
};

export function getTranscribeModel() {
  const m = String(process.env.OPENAI_TRANSCRIBE_MODEL || "").trim();
  return m && PRICE_PER_MINUTE_AUDIO[m] != null ? m : TRANSCRIBE_MODEL_PADRAO;
}


/**
 * Edição de imagem (simulação de resultado). Preço por token (USD) e custo estimado por imagem
 * 1024x1024 quando a resposta não traz o uso. gpt-image-1-mini é o padrão (mais barato).
 * Troque por OPENAI_IMAGE_MODEL / OPENAI_IMAGE_QUALITY (low | medium | high) se quiser.
 */
export const IMAGE_EDIT_MODEL_PADRAO = "gpt-image-1-mini";
export const IMAGE_EDIT_QUALITY_PADRAO = "medium";
export const PRECO_EDICAO_IMAGEM = {
  "gpt-image-1-mini": { texto: 2e-6, imagemEntrada: 2.5e-6, saida: 8e-6, estimado: { low: 0.005, medium: 0.012, high: 0.045 } },
  "gpt-image-1": { texto: 5e-6, imagemEntrada: 10e-6, saida: 40e-6, estimado: { low: 0.02, medium: 0.06, high: 0.2 } },
};

export function getImageEditModel() {
  const m = String(process.env.OPENAI_IMAGE_MODEL || "").trim();
  return m && PRECO_EDICAO_IMAGEM[m] ? m : IMAGE_EDIT_MODEL_PADRAO;
}

export function getImageEditQuality() {
  const q = String(process.env.OPENAI_IMAGE_QUALITY || "").trim();
  return ["low", "medium", "high"].includes(q) ? q : IMAGE_EDIT_QUALITY_PADRAO;
}
