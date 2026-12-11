/**
 * Transcrição da consulta por IA — regras puras (tela e servidor usam as mesmas).
 *
 * - A paciente concorda ou recusa antes de gravar (CFM 2.454/2026).
 * - O áudio não é guardado: só a transcrição e o texto aprovado (LGPD).
 * - O rascunho da IA só vai para o prontuário depois que a profissional revisa e aprova.
 * - Nada é inventado: campo que não foi dito na conversa fica em branco.
 */

/** Versão do texto de consentimento (mude quando o texto de avisos-legais.js mudar). */
export const VERSAO_CONSENTIMENTO_GRAVACAO = "ia-gravacao-2026-12";

/** Tipo do evento na linha do tempo do prontuário. */
export const TIPO_EVOLUCAO_IA = "evolucao_consulta_ia";

/** Nome da função de IA (custo e contagem de usos). */
export const FEATURE_TRANSCRICAO = "transcricao-consulta";

/** Tempo máximo de gravação (minutos). A clínica escolhe entre 1 e o teto. */
export const MINUTOS_PADRAO = 20;
export const MINUTOS_TETO = 30;

/**
 * Áudio a 16 kbit/s (voz em Opus): ~120 KB por minuto; 30 min ≈ 3,6 MB.
 * Vai cru (sem base64) para caber no limite de envio do servidor (4,5 MB na Vercel).
 */
export const BITRATE_AUDIO = 16000;
export const AUDIO_MAX_BYTES = 4_200_000;

/** Tamanho do áudio cabe no envio? */
export function audioCabe(bytes) {
  const n = Number(bytes) || 0;
  return n > 0 && n <= AUDIO_MAX_BYTES;
}

/** Campos do rascunho, na ordem da tela. */
export const CAMPOS_RASCUNHO = [
  ["queixa", "Queixa"],
  ["avaliacao", "Avaliação"],
  ["procedimento", "Procedimento feito ou planejado"],
  ["produtos_lotes", "Produtos e lotes citados"],
  ["orientacoes", "Orientações"],
  ["retorno", "Retorno sugerido"],
];

const LIMITE_CAMPO = 2000;

/** Minutos de gravação que a clínica configurou (fica entre 1 e o teto). */
export function minutosMaximos(valor) {
  const n = Math.round(Number(valor));
  if (!Number.isFinite(n) || n <= 0) return MINUTOS_PADRAO;
  return Math.min(MINUTOS_TETO, Math.max(1, n));
}

/** "aceito" | "recusado" | null (resposta inválida não grava nada). */
export function normalizarConsentimento(valor) {
  const v = String(valor || "").trim().toLowerCase();
  if (["aceito", "aceita", "sim", "concordo", "true"].includes(v)) return "aceito";
  if (["recusado", "recusa", "recusou", "nao", "não", "false"].includes(v)) return "recusado";
  return null;
}

function limpar(texto) {
  return String(texto ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, LIMITE_CAMPO);
}

/** Palavras "vazias" que a IA às vezes devolve no lugar de deixar em branco. */
function ehVazio(texto) {
  return /^(n\/?a|null|undefined|nenhum[a]?|não (foi )?(citad|mencionad|informad|dit)[oa]s?\.?|-+|—)$/i.test(String(texto || "").trim());
}

function semAcento(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Códigos de lote citados num texto: palavras com letra e número juntos (ex.: "AB1234", "L-2291").
 */
export function codigosDeLote(texto) {
  const out = [];
  for (const m of String(texto || "").matchAll(/\b[A-Za-z0-9][A-Za-z0-9\-\/]{2,}\b/g)) {
    const w = m[0];
    if (/\d/.test(w) && /[A-Za-z]/.test(w)) out.push(w.toUpperCase());
  }
  return out;
}

/**
 * Tira do campo de produtos qualquer lote que não aparece na transcrição (a IA não pode inventar lote).
 * A linha inteira sai quando o lote dela não foi dito.
 */
export function podarLotesInventados(produtos, transcricao) {
  const fonte = semAcento(transcricao).replace(/[\s\-\/.]/g, "");
  const linhas = String(produtos || "")
    .split(/\n|;/)
    .map((l) => l.trim())
    .filter(Boolean);
  const ficam = linhas.filter((linha) =>
    codigosDeLote(linha).every((c) => fonte.includes(semAcento(c).replace(/[\-\/.]/g, "")))
  );
  return ficam.join("\n");
}

/**
 * Rascunho que a IA devolveu → só os seis campos, texto limpo, vazio quando não foi dito.
 * Sem transcrição, tudo fica em branco (nada a inventar).
 */
export function normalizarRascunho(bruto, transcricao = "") {
  let obj = bruto;
  if (typeof bruto === "string") {
    try {
      obj = JSON.parse(bruto);
    } catch {
      obj = {};
    }
  }
  if (!obj || typeof obj !== "object") obj = {};
  const temFonte = String(transcricao || "").trim().length > 0;
  const out = {};
  for (const [k] of CAMPOS_RASCUNHO) {
    const v = temFonte ? limpar(obj[k]) : "";
    out[k] = ehVazio(v) ? "" : v;
  }
  out.produtos_lotes = podarLotesInventados(out.produtos_lotes, transcricao);
  return out;
}

/** Texto da evolução que vai para o prontuário (só os campos preenchidos). */
export function montarTextoEvolucao(campos = {}) {
  return CAMPOS_RASCUNHO.map(([k, rotulo]) => {
    const v = limpar(campos[k]);
    return v ? `${rotulo}: ${v}` : "";
  })
    .filter(Boolean)
    .join("\n")
    .slice(0, 8000);
}

/** Algum campo preenchido? (aprovar em branco não grava nada) */
export function rascunhoTemConteudo(campos = {}) {
  return CAMPOS_RASCUNHO.some(([k]) => limpar(campos[k]).length > 0);
}

/** Marca que aparece no prontuário. */
export function marcaRevisao(nome) {
  const n = String(nome || "").trim() || "profissional da clínica";
  return `Rascunho de IA revisado por ${n}`;
}

/** Título na linha do tempo do prontuário. */
export function tituloEvolucaoIaNaLinha(eventType, metadata = {}) {
  if (String(eventType || "") !== TIPO_EVOLUCAO_IA) return "";
  const nome = String(metadata?.revisado_por_nome || "").trim() || "profissional da clínica";
  return `Evolução da consulta · rascunho de IA revisado por ${nome}`;
}

/** Linha de evento para client_events (o servidor grava; ninguém grava sem aprovação). */
export function payloadEvolucaoProntuario({ campos, transcricaoId, agendaId, revisadoPor, revisadoPorNome, data } = {}) {
  const texto = montarTextoEvolucao(campos);
  if (!texto) return null;
  const metadata = {
    origem: "transcricao_ia",
    transcricao_id: transcricaoId ? String(transcricaoId) : null,
    revisado_por: revisadoPor ? String(revisadoPor) : null,
    revisado_por_nome: String(revisadoPorNome || "").trim() || null,
    marca: marcaRevisao(revisadoPorNome),
  };
  if (agendaId) metadata.agenda_id = String(agendaId);
  return {
    event_type: TIPO_EVOLUCAO_IA,
    description: texto,
    event_date: data || new Date().toISOString().slice(0, 10),
    is_critical: false,
    metadata,
  };
}

/** Custo aproximado em dólar da transcrição (preço por minuto do modelo). */
export function custoTranscricaoUsd(duracaoSeg, precoPorMinutoUsd) {
  const min = Math.max(0, Number(duracaoSeg) || 0) / 60;
  return Math.round(min * (Number(precoPorMinutoUsd) || 0) * 1e6) / 1e6;
}

/** Instrução para a IA montar o rascunho. Ela só pode usar o que está na transcrição. */
export function instrucaoRascunho(idioma = "pt-BR") {
  const lingua = idioma === "es" ? "espanhol" : idioma === "en" ? "inglês" : "português do Brasil";
  return [
    "Você organiza a transcrição de uma consulta de estética em um rascunho de evolução para o prontuário.",
    "Use SOMENTE o que foi dito na transcrição. Não invente, não deduza, não complete.",
    "Campo que não foi dito na conversa: devolva string vazia \"\".",
    "Não diagnostique e não prescreva além do que a profissional disse.",
    "Produtos e lotes: só nome, quantidade e lote que aparecem literalmente na fala; um por linha.",
    `Escreva em ${lingua}, frases curtas, em terceira pessoa.`,
    'Responda APENAS um JSON: {"queixa":"","avaliacao":"","procedimento":"","produtos_lotes":"","orientacoes":"","retorno":""}',
  ].join("\n");
}
