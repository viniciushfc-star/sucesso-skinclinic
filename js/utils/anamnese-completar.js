/**
 * Terminar a ficha de anamnese depois (sem DOM).
 *
 * Em dia corrido a equipe salva a ficha como está e completa depois, dentro de um prazo.
 * Completar NÃO sobrescreve: vira uma versão nova ligada à anterior (prontuário), com
 * quem mudou, quando e o que mudou. A versão anterior continua no histórico.
 *
 * Prazo padrão: 72 horas (3 dias) contadas de quando a ficha foi salva pela primeira vez.
 * Cobre o fim de semana e o dia seguinte corrido, sem deixar o prontuário aberto para sempre.
 * A clínica pode mudar (24 h a 7 dias).
 */

export const PRAZO_PADRAO_HORAS = 72;
export const PRAZO_OPCOES_HORAS = [24, 48, 72, 120, 168];

/** Onde fica, dentro da ficha, o que falta terminar (some quando a ficha fica completa). */
export const CHAVE_PENDENTE = "pendente_terminar";
/** Onde fica, dentro da ficha, o registro de quem completou/corrigiu e o que mudou. */
export const CHAVE_EDICAO = "edicao_registro";
/** Chaves internas da ficha: não são respostas (não comparam, não copiam). */
export const CHAVES_INTERNAS = new Set([CHAVE_PENDENTE, CHAVE_EDICAO, "assinatura_paciente"]);

/**
 * Perguntas que precisam estar respondidas para a ficha contar como terminada.
 * Só o essencial de segurança e a queixa: o resto da ficha continua opcional
 * ("anamnese é contexto vivo, não formulário").
 */
export const PERGUNTAS_ESSENCIAIS = {
  rosto_pele: ["afecacao_interesse", "gestante", "isotretinoina", "alergias_cremes", "medicacao_habitual"],
  rosto_injetaveis: ["queixa_principal", "gestante", "alergia_anestesico", "anticoagulante", "medicacao_habitual"],
  corporal: ["afecacao_interesse", "gestante", "marca_passo", "cirurgia_recente", "medicacao_habitual"],
  capilar: ["queixa_principal"],
  depilacao_laser: ["areas_tratar", "fototipo", "exposicao_solar_recente", "medicamento_fotossensibilizante", "gestante", "tatuagem_mancha_area"],
};

/** Prazo válido em horas (1 h a 30 dias); vazio ou inválido → padrão. */
export function normalizarPrazoHoras(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return PRAZO_PADRAO_HORAS;
  return Math.min(720, Math.max(1, n));
}

export function rotuloPrazo(horas) {
  const h = normalizarPrazoHoras(horas);
  if (h % 24 === 0) {
    const d = h / 24;
    return d === 1 ? "1 dia (24 h)" : `${d} dias (${h} h)`;
  }
  return `${h} horas`;
}

const vazio = (v) => v == null || String(v).trim() === "";

/**
 * Perguntas essenciais sem resposta.
 * @param {string} slug área da anamnese
 * @param {object} ficha respostas
 * @param {{ key: string, label: string }[]} camposVisiveis campos que aparecem para esta paciente
 *   (sem gestação para sexo masculino); pergunta que não aparece não é cobrada.
 */
export function perguntasFaltando(slug, ficha = {}, camposVisiveis = []) {
  const essenciais = PERGUNTAS_ESSENCIAIS[slug] || [];
  const porChave = new Map((camposVisiveis || []).map((c) => [c.key, c]));
  return essenciais
    .filter((k) => porChave.has(k) && vazio(ficha?.[k]))
    .map((k) => ({ key: k, label: porChave.get(k).label }));
}

/** Bloco "falta terminar" para gravar na ficha, ou null se não falta nada. */
export function montarPendencia({ faltando = [], marcada = false } = {}) {
  if (!marcada && !faltando.length) return null;
  return { faltando: faltando.map((f) => ({ key: f.key, label: f.label })), marcada: Boolean(marcada) };
}

export function fichaEstaIncompleta(ficha) {
  return Boolean(ficha && ficha[CHAVE_PENDENTE]);
}

/** Quando a ficha foi salva pela primeira vez (o prazo conta daí, não da última correção). */
export function inicioDoPrazo(registro) {
  const ed = registro?.ficha?.[CHAVE_EDICAO] || registro?.edicao;
  return ed?.versao_original_em || registro?.created_at || null;
}

/** Quem preencheu a ficha primeiro (recebe o aviso). */
export function autorOriginal(registro) {
  const ed = registro?.ficha?.[CHAVE_EDICAO] || registro?.edicao;
  return ed?.autor_original_id || registro?.author_id || null;
}

export function fimDoPrazo(registro, prazoHoras) {
  const ini = inicioDoPrazo(registro);
  if (!ini) return null;
  const t = new Date(ini).getTime();
  if (!Number.isFinite(t)) return null;
  return new Date(t + normalizarPrazoHoras(prazoHoras) * 3600 * 1000);
}

export function dentroDoPrazo(registro, prazoHoras, agora = new Date()) {
  const fim = fimDoPrazo(registro, prazoHoras);
  return Boolean(fim && agora.getTime() <= fim.getTime());
}

/** "faltam 5 h", "faltam 2 dias", "prazo acabou". */
export function textoPrazoRestante(fim, agora = new Date()) {
  if (!fim) return "";
  const ms = new Date(fim).getTime() - agora.getTime();
  if (ms <= 0) return "prazo acabou";
  const h = Math.ceil(ms / 3600000);
  if (h < 24) return `falta${h === 1 ? "" : "m"} ${h} h`;
  const d = Math.floor(h / 24);
  return `falta${d === 1 ? "" : "m"} ${d} dia${d === 1 ? "" : "s"}`;
}

const ordemData = (a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""));

/**
 * Pode completar/corrigir este registro: é a versão mais nova da área, tem ficha
 * (não é só evolução) e está dentro do prazo.
 */
export function podeCompletar(registro, lista = [], prazoHoras = PRAZO_PADRAO_HORAS, agora = new Date()) {
  if (!registro?.id || !registro.ficha) return false;
  const respostas = Object.keys(registro.ficha).filter((k) => !CHAVES_INTERNAS.has(k));
  if (!respostas.length) return false;
  const maisNova = [...(lista || [])].filter((r) => r?.ficha && Object.keys(r.ficha).some((k) => !CHAVES_INTERNAS.has(k))).sort(ordemData)[0];
  if (maisNova && maisNova.id !== registro.id) return false;
  return dentroDoPrazo(registro, prazoHoras, agora);
}

/** Respostas da ficha sem as chaves internas (para abrir no formulário e comparar). */
export function respostasDaFicha(ficha = {}) {
  const out = {};
  for (const [k, v] of Object.entries(ficha || {})) {
    if (CHAVES_INTERNAS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

const igual = (a, b) => JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

/**
 * O que mudou entre a versão anterior e a nova (respostas, observações e conduta).
 * @param {Record<string,string>} rotulos chave → pergunta, para o histórico ler em português
 */
export function camposAlterados(antes = {}, depois = {}, rotulos = {}) {
  const a = respostasDaFicha(antes);
  const d = respostasDaFicha(depois);
  const chaves = [...new Set([...Object.keys(a), ...Object.keys(d)])];
  const out = [];
  for (const k of chaves) {
    if (igual(a[k], d[k])) continue;
    const base = k.endsWith("_complement") ? k.slice(0, -"_complement".length) : k;
    const label = rotulos[base] || base.replace(/_/g, " ");
    const tipo = vazio(a[k]) ? "preencheu" : vazio(d[k]) ? "apagou" : "mudou";
    if (!out.some((o) => o.key === base)) out.push({ key: base, label, tipo });
  }
  return out;
}

/** Registro de quem completou/corrigiu, gravado junto da versão nova. */
export function montarEdicao({ original, porId = null, porNome = "", agora = new Date(), alterados = [], textoMudou = false } = {}) {
  return {
    complementa_id: original?.id || null,
    versao_original_em: inicioDoPrazo(original),
    autor_original_id: autorOriginal(original),
    editado_por_id: porId,
    editado_por_nome: String(porNome || "").trim(),
    editado_em: agora.toISOString(),
    campos_alterados: (alterados || []).map((c) => ({ key: c.key, label: c.label, tipo: c.tipo })),
    observacoes_alteradas: Boolean(textoMudou),
  };
}

/**
 * Fichas que a pessoa preencheu e ainda faltam terminar, dentro do prazo.
 * Usa só a versão mais nova de cada paciente + área (se alguém já completou, o aviso some).
 * @param {{ id, client_id, funcao_id, author_id, created_at, pendente, edicao }[]} registros
 */
export function fichasIncompletasDe(registros = [], userId, prazoHoras = PRAZO_PADRAO_HORAS, agora = new Date()) {
  if (!userId) return [];
  const maisNovas = new Map();
  for (const r of [...(registros || [])].sort(ordemData)) {
    const k = `${r.client_id}|${r.funcao_id}`;
    if (!maisNovas.has(k)) maisNovas.set(k, r);
  }
  const out = [];
  for (const r of maisNovas.values()) {
    if (!r.pendente) continue;
    if (String(autorOriginal(r)) !== String(userId)) continue;
    const fim = fimDoPrazo(r, prazoHoras);
    if (!fim || agora.getTime() > fim.getTime()) continue;
    out.push({ ...r, fim, restante: textoPrazoRestante(fim, agora) });
  }
  return out.sort((a, b) => a.fim - b.fim);
}

/** Frase curta do que falta, para o aviso. */
export function resumoPendencia(pendente) {
  const itens = (pendente?.faltando || []).map((f) => f.label).filter(Boolean);
  if (!itens.length) return pendente?.marcada ? "Marcada para terminar depois." : "";
  const primeiros = itens.slice(0, 2).join("; ");
  return itens.length > 2 ? `Falta: ${primeiros} e mais ${itens.length - 2}.` : `Falta: ${primeiros}.`;
}
