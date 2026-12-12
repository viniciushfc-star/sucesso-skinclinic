/**
 * Avaliações no Google e indicação com recompensa — regras puras.
 * Usadas pelo servidor (lib/avaliacoes-indicacao.js), pelas telas e pelos testes.
 *
 * Publicidade médica (CFM 2.336/2023): a recompensa é só por INDICAÇÃO que vira
 * atendimento. Nunca depende da nota nem de avaliar no Google. Por isso nada aqui
 * liga "nota" a "crédito", e os textos da pesquisa não falam em prêmio.
 */

export const CONFIG_PADRAO = Object.freeze({
  pesquisa_ativa: false,
  pesquisa_horas_apos: 3,
  pesquisa_intervalo_dias: 120,
  indicacao_ativa: false,
  indicador_tipo: "valor",
  indicador_valor: 0,
  amiga_tipo: null,
  amiga_valor: 0,
});

const TIPOS = ["valor", "percentual"];
const num = (v, d = 0) => {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : d;
};
const entre = (v, min, max) => Math.min(max, Math.max(min, v));
const dinheiro2 = (v) => Math.round(v * 100) / 100;

/**
 * Limpa o que a clínica preencheu.
 * @returns {{ ok: boolean, erro?: string, config: object }}
 */
export function normalizarConfig(input = {}) {
  const c = { ...CONFIG_PADRAO };
  c.pesquisa_ativa = input.pesquisa_ativa === true;
  c.pesquisa_horas_apos = entre(Math.round(num(input.pesquisa_horas_apos, 3)), 0, 72);
  c.pesquisa_intervalo_dias = entre(Math.round(num(input.pesquisa_intervalo_dias, 120)), 7, 730);
  c.indicacao_ativa = input.indicacao_ativa === true;
  c.indicador_tipo = TIPOS.includes(input.indicador_tipo) ? input.indicador_tipo : "valor";
  c.indicador_valor = dinheiro2(Math.max(0, num(input.indicador_valor)));
  c.amiga_tipo = TIPOS.includes(input.amiga_tipo) ? input.amiga_tipo : null;
  c.amiga_valor = c.amiga_tipo ? dinheiro2(Math.max(0, num(input.amiga_valor))) : 0;
  if (c.indicador_tipo === "percentual" && c.indicador_valor > 100) return { ok: false, erro: "O desconto de quem indica vai até 100%.", config: c };
  if (c.amiga_tipo === "percentual" && c.amiga_valor > 100) return { ok: false, erro: "O desconto da amiga vai até 100%.", config: c };
  if (c.indicacao_ativa && !(c.indicador_valor > 0)) return { ok: false, erro: "Informe a recompensa de quem indica.", config: c };
  if (c.amiga_tipo && !(c.amiga_valor > 0)) c.amiga_tipo = null;
  return { ok: true, config: c };
}

/** Link do Google aceito: https e de um domínio do Google (g.page, google.com…). */
export function linkGoogleValido(url) {
  const s = String(url || "").trim();
  if (!/^https:\/\//i.test(s) || s.length > 500) return false;
  try {
    const h = new URL(s).hostname.toLowerCase();
    return /(^|\.)google\.(com|[a-z]{2})(\.[a-z]{2})?$/.test(h) || h === "g.page" || h === "goo.gl" || h === "maps.app.goo.gl" || h === "g.co";
  } catch (_) {
    return false;
  }
}

/* =========================================================
   Pesquisa de satisfação
========================================================= */

/** Quando a pesquisa sai: horas depois da baixa. */
export function quandoEnviar(baixaEm, horas = 3) {
  const d = new Date(baixaEm || Date.now());
  return new Date(d.getTime() + Math.max(0, Number(horas) || 0) * 3600 * 1000).toISOString();
}

/**
 * Pode pedir avaliação a esta paciente agora? Uma vez só a cada X dias.
 * @param {{ created_at: string, status: string }[]} anteriores pesquisas da paciente
 * @returns {{ pode: boolean, motivo?: string, ultima?: string }}
 */
export function podePedirAvaliacao(anteriores = [], { intervaloDias = 120, agora = new Date() } = {}) {
  const limite = new Date(agora).getTime() - Math.max(1, Number(intervaloDias) || 120) * 86400000;
  const recentes = (anteriores || [])
    .filter((p) => p && p.status !== "cancelada" && new Date(p.created_at).getTime() > limite)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  if (recentes.length) return { pode: false, motivo: "pedido_recente", ultima: recentes[0].created_at };
  return { pode: true };
}

/**
 * O que a tela mostra depois da nota.
 *   4 ou 5 → botão "Avaliar no Google" em destaque.
 *   1 a 3  → pede comentário e avisa a clínica; o Google continua lá, discreto.
 */
export function destinoDaNota(nota) {
  const n = Math.round(Number(nota));
  if (!(n >= 1 && n <= 5)) return null;
  return n >= 4 ? { tipo: "google", destaqueGoogle: true, pedeComentario: false, reclamacao: false } : { tipo: "comentario", destaqueGoogle: false, pedeComentario: true, reclamacao: true };
}

/** Confere a resposta que chega da página pública. */
export function normalizarResposta(input = {}) {
  const nota = Math.round(Number(input.nota));
  if (!(nota >= 1 && nota <= 5)) return { ok: false, erro: "Escolha de 1 a 5 estrelas." };
  const comentario = String(input.comentario ?? "").trim().replace(/\s+\n/g, "\n").slice(0, 1000) || null;
  return { ok: true, nota, comentario };
}

/** Código do link da pesquisa (sem dado pessoal). */
export function tokenValido(t) {
  return /^[A-Za-z0-9_-]{20,64}$/.test(String(t || ""));
}

export function linkPesquisa(baseUrl, token) {
  return `${String(baseUrl || "").replace(/\/$/, "")}/avaliacao.html?t=${encodeURIComponent(token || "")}`;
}

/** Aviso no celular (portal). Não fala em prêmio: a pergunta é só sobre o atendimento. */
export function avisoPesquisa({ clinica, token, baseUrl }) {
  return {
    title: clinica || "Sua clínica",
    body: "Como foi seu atendimento? Toque para dar sua nota (leva 10 segundos).",
    url: linkPesquisa(baseUrl, token),
    tag: "pesquisa-satisfacao",
  };
}

/** Mensagem que a recepção manda no clique (WhatsApp aberto pela própria clínica). */
export function textoWhatsPesquisa({ nome, clinica, url }) {
  const primeiro = String(nome || "").trim().split(/\s+/)[0];
  return `Oi${primeiro ? `, ${primeiro}` : ""}! Obrigada pela visita${clinica ? ` à ${clinica}` : ""}. Como foi seu atendimento? Dê sua nota por aqui (leva 10 segundos): ${url}`;
}

/**
 * Números do painel de avaliações.
 * @returns {{ enviadas, respondidas, media, foramGoogle, reclamacoesAbertas, taxaResposta, distribuicao }}
 */
export function metricasAvaliacoes(pesquisas = []) {
  const enviadas = pesquisas.filter((p) => ["enviada", "respondida"].includes(p.status));
  const respondidas = pesquisas.filter((p) => Number(p.nota) >= 1);
  const soma = respondidas.reduce((s, p) => s + Number(p.nota), 0);
  const distribuicao = [1, 2, 3, 4, 5].map((n) => respondidas.filter((p) => Number(p.nota) === n).length);
  return {
    enviadas: enviadas.length,
    respondidas: respondidas.length,
    media: respondidas.length ? Math.round((soma / respondidas.length) * 10) / 10 : null,
    foramGoogle: pesquisas.filter((p) => p.clicou_google_em).length,
    reclamacoesAbertas: pesquisas.filter((p) => p.reclamacao_status === "aberta").length,
    taxaResposta: enviadas.length ? Math.round((respondidas.length / enviadas.length) * 100) : null,
    distribuicao,
  };
}

/* =========================================================
   Indicação com recompensa
========================================================= */

// Sem 0/O/1/I/L: fácil de ditar e de digitar.
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Código curto de indicação. rnd() devolve 0..1 (troque nos testes). */
export function gerarCodigoIndicacao(rnd = Math.random, tamanho = 7) {
  let s = "";
  for (let i = 0; i < tamanho; i++) s += ALFABETO[Math.floor(rnd() * ALFABETO.length) % ALFABETO.length];
  return s;
}

export function codigoIndicacaoValido(c) {
  return new RegExp(`^[${ALFABETO}]{5,12}$`).test(String(c || "").toUpperCase());
}

/** Link de indicação: o mesmo link de cadastro da clínica, com o código de quem indicou. */
export function linkIndicacao(origin, orgId, codigo) {
  return `${String(origin || "").replace(/\/$/, "")}/cadastro.html?org=${encodeURIComponent(orgId || "")}&ind=${encodeURIComponent(String(codigo || "").toUpperCase())}`;
}

/**
 * Texto da recompensa. fmt formata dinheiro na moeda da clínica.
 * @param {"valor"|"percentual"|null} tipo
 */
export function textoRecompensa(tipo, valor, fmt = (v) => `R$ ${Number(v).toFixed(2).replace(".", ",")}`) {
  const v = Number(valor) || 0;
  if (!tipo || !(v > 0)) return "";
  if (tipo === "percentual") return `${String(v).replace(".", ",")}% de desconto`;
  return `${fmt(v)} de crédito`;
}

/** Mensagem que a paciente manda para a amiga (no clique, pelo WhatsApp dela). */
export function textoWhatsIndicacao({ clinica, url, beneficioAmiga = "" }) {
  const onde = String(clinica || "").trim();
  const extra = beneficioAmiga ? ` Indicada por mim, você ganha ${beneficioAmiga} no primeiro atendimento.` : "";
  return `Oi! Eu me cuido${onde ? ` na ${onde}` : " nessa clínica"} e lembrei de você.${extra} Faça seu cadastro por este link: ${url}`;
}

/** Créditos que a indicação gera quando a amiga faz o 1º atendimento com baixa. */
export function creditosDaConversao(config, { indicadorId, indicadaId, indicacaoId }) {
  const c = normalizarConfig({ ...config, indicacao_ativa: false }).config;
  const lista = [];
  if (c.indicador_valor > 0) lista.push({ client_id: indicadorId, indicacao_id: indicacaoId, motivo: "indicou", tipo: c.indicador_tipo, valor: c.indicador_valor, saldo: c.indicador_valor });
  if (c.amiga_tipo && c.amiga_valor > 0) lista.push({ client_id: indicadaId, indicacao_id: indicacaoId, motivo: "foi_indicada", tipo: c.amiga_tipo, valor: c.amiga_valor, saldo: c.amiga_valor });
  return lista;
}

/** Créditos em aberto de uma paciente: total em dinheiro e o maior % disponível. */
export function resumoCreditos(creditos = []) {
  const abertos = (creditos || []).filter((c) => c.status === "aberto" && Number(c.saldo) > 0);
  const valor = dinheiro2(abertos.filter((c) => c.tipo === "valor").reduce((s, c) => s + Number(c.saldo), 0));
  const pcts = abertos.filter((c) => c.tipo === "percentual").map((c) => Number(c.saldo));
  return { abertos, valor, percentual: pcts.length ? Math.max(...pcts) : 0, tem: abertos.length > 0 };
}

/**
 * Aplica os créditos na baixa. Primeiro o maior % (um só), depois o crédito em dinheiro
 * até zerar o valor. Nunca deixa o valor negativo.
 * @returns {{ valor: number, desconto: number, usos: { credito_id, valor_desconto, zera: boolean }[] }}
 */
export function aplicarCreditosNaBaixa(valor, creditos = []) {
  let resta = dinheiro2(Math.max(0, Number(valor) || 0));
  const usos = [];
  const { abertos } = resumoCreditos(creditos);
  const pct = abertos.filter((c) => c.tipo === "percentual").sort((a, b) => Number(b.saldo) - Number(a.saldo))[0];
  if (pct && resta > 0) {
    const d = dinheiro2(resta * Math.min(100, Number(pct.saldo)) / 100);
    if (d > 0) {
      usos.push({ credito_id: pct.id, valor_desconto: d, zera: true });
      resta = dinheiro2(resta - d);
    }
  }
  const valores = abertos.filter((c) => c.tipo === "valor").sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  for (const c of valores) {
    if (resta <= 0) break;
    const d = dinheiro2(Math.min(resta, Number(c.saldo)));
    usos.push({ credito_id: c.id, valor_desconto: d, zera: d >= Number(c.saldo) });
    resta = dinheiro2(resta - d);
  }
  const original = dinheiro2(Math.max(0, Number(valor) || 0));
  return { valor: resta, desconto: dinheiro2(original - resta), usos };
}

/** Novo saldo do crédito depois do uso. Percentual vale uma vez. */
export function saldoDepoisDoUso(credito, valorDesconto) {
  if (credito.tipo === "percentual") return { saldo: 0, status: "usado" };
  const saldo = dinheiro2(Math.max(0, Number(credito.saldo) - Number(valorDesconto || 0)));
  return { saldo, status: saldo > 0 ? "aberto" : "usado" };
}

/**
 * Painel de indicações: quem mais indicou, convertidas e créditos em aberto.
 * @param {{ indicacoes, creditos, nomes: Record<string,string> }} dados
 */
export function painelIndicacoes({ indicacoes = [], creditos = [], nomes = {} } = {}) {
  const porIndicador = new Map();
  for (const i of indicacoes) {
    if (i.status === "cancelada") continue;
    const cur = porIndicador.get(i.indicador_client_id) || { client_id: i.indicador_client_id, nome: nomes[i.indicador_client_id] || "Paciente", indicacoes: 0, convertidas: 0 };
    cur.indicacoes += 1;
    if (i.status === "convertida") cur.convertidas += 1;
    porIndicador.set(i.indicador_client_id, cur);
  }
  const ranking = [...porIndicador.values()].sort((a, b) => b.convertidas - a.convertidas || b.indicacoes - a.indicacoes || a.nome.localeCompare(b.nome)).slice(0, 10);
  const abertos = creditos.filter((c) => c.status === "aberto" && Number(c.saldo) > 0);
  return {
    ranking,
    total: indicacoes.filter((i) => i.status !== "cancelada").length,
    convertidas: indicacoes.filter((i) => i.status === "convertida").length,
    creditosAbertosValor: dinheiro2(abertos.filter((c) => c.tipo === "valor").reduce((s, c) => s + Number(c.saldo), 0)),
    creditosAbertosPercentual: abertos.filter((c) => c.tipo === "percentual").length,
    creditosAbertos: abertos.length,
  };
}

/** Primeiro nome, para mostrar à amiga quem indicou (sem expor sobrenome). */
export function primeiroNome(nome) {
  return String(nome || "").trim().split(/\s+/)[0] || "";
}
