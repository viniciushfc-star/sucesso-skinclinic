/**
 * Idiomas do SkinClinic (sem framework).
 *
 * A chave de cada tradução é o próprio texto em português (como no gettext):
 *   t("Agenda")                       → "Agenda" / "Calendar"
 *   t("{n} pacientes", { n: 3 })      → "3 pacientes" / "3 patients"
 * Texto sem tradução continua em português: nada quebra se faltar uma linha.
 *
 * Ordem da escolha do idioma: o que a pessoa escolheu para si → o da clínica →
 * o último usado neste aparelho → o do navegador → pt-BR.
 * Em pt-BR nada é trocado na tela: o app fica exatamente como sempre foi.
 */

import ptBR from "./pt-BR.js";
import es from "./es.js";
import en from "./en.js";

export const IDIOMA_PADRAO = "pt-BR";
export const IDIOMAS = ["pt-BR", "es", "en"];
export const NOMES_IDIOMAS = { "pt-BR": "Português (Brasil)", es: "Español", en: "English" };

const DICIONARIOS = { "pt-BR": ptBR, es, en };

/** País padrão de cada idioma, quando a clínica ainda não escolheu. */
const PAIS_DO_IDIOMA = { "pt-BR": "BR", es: "MX", en: "US" };

/** Moeda de cada país que já tem nome na tela (a clínica pode escolher outra). */
export const MOEDA_DO_PAIS = {
  BR: "BRL", PT: "EUR", ES: "EUR", MX: "MXN", AR: "ARS", CL: "CLP", CO: "COP", PE: "PEN", UY: "UYU",
  PY: "PYG", US: "USD", GB: "GBP", CA: "CAD", AU: "AUD", IE: "EUR", DE: "EUR", FR: "EUR", IT: "EUR",
};

export const PAISES = [
  ["BR", "Brasil"], ["PT", "Portugal"], ["ES", "Espanha"], ["MX", "México"], ["AR", "Argentina"],
  ["CL", "Chile"], ["CO", "Colômbia"], ["PE", "Peru"], ["UY", "Uruguai"], ["PY", "Paraguai"],
  ["US", "Estados Unidos"], ["GB", "Reino Unido"], ["CA", "Canadá"], ["AU", "Austrália"], ["IE", "Irlanda"],
];

export const MOEDAS = ["BRL", "USD", "EUR", "MXN", "ARS", "CLP", "COP", "PEN", "UYU", "PYG", "GBP", "CAD", "AUD"];

const CHAVE_USUARIO = "sc_idioma_usuario";
const CHAVE_ULTIMO = "sc_idioma_ultimo";
const CHAVE_REGIAO = "sc_regiao_clinica";

function armazenamento() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch (_) {
    return null;
  }
}

/** "es-AR" → "es"; "pt" → "pt-BR"; "fr" → null (sem tradução). */
export function normalizarIdioma(valor) {
  const v = String(valor || "").trim().toLowerCase();
  if (!v) return null;
  if (v.startsWith("pt")) return "pt-BR";
  if (v.startsWith("es")) return "es";
  if (v.startsWith("en")) return "en";
  return null;
}

/** Idioma do navegador que o app sabe mostrar (ou null). */
// Só numa página de verdade: no Node (testes, servidor) o "navegador" diria en-US.
export function idiomaDoNavegador(nav = typeof window !== "undefined" && typeof navigator !== "undefined" ? navigator : null) {
  const lista = nav ? [...(nav.languages || []), nav.language].filter(Boolean) : [];
  for (const l of lista) {
    const n = normalizarIdioma(l);
    if (n) return n;
  }
  return null;
}

/** Regra pura da escolha do idioma (testada no lote). */
export function resolverIdioma({ usuario, clinica, ultimo, navegador } = {}) {
  return (
    normalizarIdioma(usuario) ||
    normalizarIdioma(clinica) ||
    normalizarIdioma(ultimo) ||
    normalizarIdioma(navegador) ||
    IDIOMA_PADRAO
  );
}

function regiaoPadrao(idioma = IDIOMA_PADRAO) {
  const pais = PAIS_DO_IDIOMA[idioma] || "BR";
  return { idioma, pais, moeda: MOEDA_DO_PAIS[pais] || "BRL", fuso: null };
}

/** Junta o que a clínica gravou com o padrão do idioma. Campos vazios não apagam o padrão. */
export function normalizarRegiao(r = {}) {
  const idioma = normalizarIdioma(r.idioma) || IDIOMA_PADRAO;
  const base = regiaoPadrao(idioma);
  const pais = /^[A-Z]{2}$/.test(String(r.pais || "").toUpperCase()) ? String(r.pais).toUpperCase() : base.pais;
  const moeda = /^[A-Z]{3}$/.test(String(r.moeda || "").toUpperCase())
    ? String(r.moeda).toUpperCase()
    : MOEDA_DO_PAIS[pais] || base.moeda;
  const fuso = r.fuso && String(r.fuso).includes("/") ? String(r.fuso) : null;
  return { idioma, pais, moeda, fuso };
}

/* ---------- estado atual ---------- */

let regiaoClinica = null; // { idioma, pais, moeda, fuso } da clínica ativa
let idiomaAtual = IDIOMA_PADRAO;
const ouvintes = new Set();

function lerJson(chave) {
  const ls = armazenamento();
  if (!ls) return null;
  try {
    return JSON.parse(ls.getItem(chave) || "null");
  } catch (_) {
    return null;
  }
}

function recalcular() {
  const ls = armazenamento();
  const antes = idiomaAtual;
  idiomaAtual = resolverIdioma({
    usuario: ls?.getItem(CHAVE_USUARIO),
    clinica: regiaoClinica?.idioma,
    // Aparelho de quem já usava o app (tem clínica salva) e ainda não tem idioma guardado: pt-BR,
    // para o login não mudar de idioma só porque o navegador está em inglês.
    ultimo: ls?.getItem(CHAVE_ULTIMO) || (ls?.getItem("active_org_id") ? IDIOMA_PADRAO : null),
    navegador: idiomaDoNavegador(),
  });
  try {
    ls?.setItem(CHAVE_ULTIMO, idiomaAtual);
  } catch (_) {}
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = idiomaAtual === "pt-BR" ? "pt-BR" : idiomaAtual;
    document.documentElement.dataset.pais = getRegiao().pais;
  }
  if (antes !== idiomaAtual) ouvintes.forEach((fn) => { try { fn(idiomaAtual); } catch (_) {} });
}

// Primeira leitura: usa a região salva neste aparelho (rápido, sem esperar o banco).
regiaoClinica = lerJson(CHAVE_REGIAO);
recalcular();

export function getIdioma() {
  return idiomaAtual;
}

/** Região usada para dinheiro, data e recursos do país. */
export function getRegiao() {
  if (regiaoClinica) {
    const r = normalizarRegiao(regiaoClinica);
    return { ...r, idioma: idiomaAtual };
  }
  // Sem clínica (login, cadastro): país sai do idioma da tela.
  return { ...regiaoPadrao(idiomaAtual), idioma: idiomaAtual };
}

export function getPais() {
  return getRegiao().pais;
}

export function ehBrasil() {
  return getPais() === "BR";
}

/** Grava a região da clínica (vinda do banco) e atualiza a tela. */
export function setRegiaoClinica(r, { guardar = true } = {}) {
  regiaoClinica = r ? normalizarRegiao(r) : null;
  const ls = guardar ? armazenamento() : null;
  try {
    if (regiaoClinica) ls?.setItem(CHAVE_REGIAO, JSON.stringify(regiaoClinica));
    else ls?.removeItem(CHAVE_REGIAO);
  } catch (_) {}
  recalcular();
}

/** Idioma escolhido pela própria pessoa (null = seguir a clínica). */
export function setIdiomaUsuario(idioma) {
  const ls = armazenamento();
  const n = normalizarIdioma(idioma);
  try {
    if (n) ls?.setItem(CHAVE_USUARIO, n);
    else ls?.removeItem(CHAVE_USUARIO);
  } catch (_) {}
  recalcular();
}

export function getIdiomaUsuario() {
  return normalizarIdioma(armazenamento()?.getItem(CHAVE_USUARIO));
}

/** Só para testes e telas de pré-visualização: força um idioma sem gravar nada. */
export function usarIdioma(idioma) {
  idiomaAtual = normalizarIdioma(idioma) || IDIOMA_PADRAO;
}

export function aoMudarIdioma(fn) {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}

/* ---------- tradução ---------- */

const padroesCache = new Map(); // idioma → [{ re, nomes, modelo }]

function padroesDo(idioma) {
  if (padroesCache.has(idioma)) return padroesCache.get(idioma);
  const dic = DICIONARIOS[idioma] || {};
  const lista = [];
  for (const [chave, modelo] of Object.entries(dic)) {
    if (!chave.includes("{")) continue;
    const nomes = [];
    const fonte = chave
      .split(/(\{\w+\})/)
      .map((p) => {
        const m = p.match(/^\{(\w+)\}$/);
        if (m) {
          nomes.push(m[1]);
          return "(.+?)";
        }
        return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("");
    lista.push({ re: new RegExp("^" + fonte + "$"), nomes, modelo });
  }
  padroesCache.set(idioma, lista);
  return lista;
}

function preencher(modelo, vars) {
  if (!vars) return modelo;
  return modelo.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

/**
 * Traduz um texto em português para o idioma atual.
 * @param {string} texto  o texto em português (é a chave)
 * @param {object} [vars] valores para {nome} dentro do texto
 * @param {string} [idioma] força um idioma (testes, e-mails)
 */
export function t(texto, vars, idioma = idiomaAtual) {
  const chave = String(texto ?? "");
  const dic = DICIONARIOS[idioma];
  const traduzido = idioma !== IDIOMA_PADRAO && dic && Object.prototype.hasOwnProperty.call(dic, chave) ? dic[chave] : chave;
  return preencher(traduzido, vars);
}

/** Tradução de um texto já montado (com números no meio). Devolve null se não houver. */
export function traduzirFrase(texto, idioma = idiomaAtual) {
  if (idioma === IDIOMA_PADRAO) return null;
  const dic = DICIONARIOS[idioma];
  if (!dic) return null;
  const limpo = String(texto || "").replace(/\s+/g, " ").trim();
  if (!limpo || limpo.length > 400) return null;
  if (Object.prototype.hasOwnProperty.call(dic, limpo)) return dic[limpo];
  for (const p of padroesDo(idioma)) {
    const m = limpo.match(p.re);
    if (!m) continue;
    const vars = {};
    p.nomes.forEach((n, i) => { vars[n] = m[i + 1]; });
    return preencher(p.modelo, vars);
  }
  return null;
}

/* ---------- tradução da tela (HTML e telas montadas por JS) ---------- */

const ATRIBUTOS = ["placeholder", "title", "aria-label", "data-fallback"];
const PULAR = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE", "NOSCRIPT"]);

function deveIgnorar(el) {
  return !el || PULAR.has(el.tagName) || el.isContentEditable || el.closest?.("[data-sem-traducao]");
}

function traduzirNoTexto(no, idioma) {
  const original = no.nodeValue;
  if (!original || !/[A-Za-zÀ-ú]/.test(original)) return;
  if (deveIgnorar(no.parentElement)) return;
  const novo = traduzirFrase(original, idioma);
  if (novo == null || novo === original.trim()) return;
  // Mantém os espaços em volta (o HTML usa muito "texto " + tag).
  const ini = original.match(/^\s*/)[0];
  const fim = original.match(/\s*$/)[0];
  no.nodeValue = ini + novo + fim;
}

function traduzirAtributos(el, idioma) {
  if (deveIgnorar(el)) return;
  for (const a of ATRIBUTOS) {
    const v = el.getAttribute?.(a);
    if (!v) continue;
    const novo = traduzirFrase(v, idioma);
    if (novo != null && novo !== v) el.setAttribute(a, novo);
  }
  if (el.tagName === "INPUT" && /^(button|submit)$/i.test(el.type) && el.value) {
    const novo = traduzirFrase(el.value, idioma);
    if (novo != null) el.value = novo;
  }
}

/**
 * Traduz o que já está na tela dentro de `raiz`.
 * Em pt-BR não faz nada (o HTML já está em português).
 */
export function traduzirTela(raiz = typeof document !== "undefined" ? document.body : null, idioma = idiomaAtual) {
  if (!raiz || idioma === IDIOMA_PADRAO) return;
  if (raiz.nodeType === 3) return traduzirNoTexto(raiz, idioma);
  if (raiz.nodeType !== 1 && raiz.nodeType !== 9 && raiz.nodeType !== 11) return;
  if (raiz.nodeType === 1) traduzirAtributos(raiz, idioma);
  const doc = raiz.ownerDocument || raiz;
  const walker = doc.createTreeWalker(raiz, 1 | 4); // elementos e textos
  let n = walker.nextNode();
  while (n) {
    if (n.nodeType === 3) traduzirNoTexto(n, idioma);
    else traduzirAtributos(n, idioma);
    n = walker.nextNode();
  }
  if (raiz === doc.body && doc.title) {
    const tt = traduzirFrase(doc.title, idioma);
    if (tt) doc.title = tt;
  }
}

let observador = null;

/**
 * Liga a tradução automática: tudo o que as telas desenharem depois também é traduzido.
 * Em pt-BR não liga nada.
 */
export function iniciarTraducaoAutomatica(raiz = typeof document !== "undefined" ? document.body : null) {
  if (!raiz || typeof MutationObserver === "undefined") return;
  if (idiomaAtual === IDIOMA_PADRAO) return;
  traduzirTela(raiz);
  if (observador) return;
  observador = new MutationObserver((mudancas) => {
    const idioma = idiomaAtual;
    if (idioma === IDIOMA_PADRAO) return;
    for (const m of mudancas) {
      if (m.type === "childList") m.addedNodes.forEach((no) => traduzirTela(no, idioma));
      else if (m.type === "characterData") traduzirNoTexto(m.target, idioma);
      else if (m.type === "attributes") traduzirAtributos(m.target, idioma);
    }
  });
  observador.observe(raiz, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATRIBUTOS,
  });
}

/** Para a tradução automática (troca de volta para pt-BR pede recarregar a página). */
export function pararTraducaoAutomatica() {
  observador?.disconnect();
  observador = null;
}
