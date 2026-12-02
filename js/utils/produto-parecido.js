/**
 * Produtos parecidos no estoque (sem banco). Serve para perguntar
 * "é o mesmo produto?" antes de cadastrar um nome novo, e para listar
 * pares que o gestor ainda precisa conferir.
 *
 * Regras:
 *  - nome igual pela chave (maiúsculas, acentos, espaços) = mesmo produto, sem perguntar;
 *  - nome que é apelido de um produto (resposta "é o mesmo" anterior) = mesmo produto;
 *  - parecido = mesmas palavras importantes, uma contida na outra ou grafia próxima;
 *  - tamanhos diferentes (60 ml × 120 ml, caixa com 100 × 50) = produto diferente;
 *  - par marcado como "são diferentes" não é perguntado de novo.
 */
import { chaveProduto } from "./estoque-chave.js";

export const LIMITE_PARECIDO = 0.6;

const PARADAS = new Set(["de", "da", "do", "das", "dos", "com", "c", "para", "e", "a", "o", "em", "no", "na"]);
/** Tamanhos de luva/roupa contam como medida (Luva P × Luva M = produtos diferentes). */
const TAMANHOS = new Set(["pp", "p", "m", "g", "gg", "xg", "xgg"]);
const SINONIMOS = {
  cx: "caixa", cxs: "caixa", caixas: "caixa",
  un: "unidade", und: "unidade", unid: "unidade", unidades: "unidade",
  pct: "pacote", pc: "pacote", pcte: "pacote",
  fr: "frasco", fco: "frasco", frascos: "frasco",
  nitr: "nitrilo", nitrilica: "nitrilo", nitrilico: "nitrilo",
  luvas: "luva", mascaras: "mascara", seringas: "seringa", agulhas: "agulha",
};
const UNIDADES = new Set(["ml", "l", "g", "mg", "kg", "cm", "mm", "un", "unidade", "caixa"]);

/** Palavras importantes do nome, com medidas juntas ("60 ml" → "60ml"). */
export function palavrasProduto(nome) {
  const brutas = chaveProduto(nome).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const out = [];
  for (let i = 0; i < brutas.length; i++) {
    let t = SINONIMOS[brutas[i]] || brutas[i];
    const prox = SINONIMOS[brutas[i + 1]] || brutas[i + 1];
    if (/^\d+$/.test(t) && prox && UNIDADES.has(prox) && prox !== "caixa" && prox !== "unidade") {
      t = t + prox;
      i++;
    }
    const m = t.match(/^(\d+)([a-z]+)$/);
    if (m) t = m[1] + (SINONIMOS[m[2]] || m[2]);
    const grudado = t.match(/^([a-z]+)(\d+)$/); // "cx100" → "caixa" + "100"
    if (grudado && SINONIMOS[grudado[1]]) {
      out.push(SINONIMOS[grudado[1]], grudado[2]);
      continue;
    }
    if (TAMANHOS.has(t) && i > 0) {
      out.push("tam" + t);
      continue;
    }
    if (PARADAS.has(t)) continue;
    if (t.length < 2 && !/^\d$/.test(t)) continue;
    out.push(t);
  }
  return out;
}

/** Medidas do nome (números, com ou sem unidade). */
function medidas(palavras) {
  return new Set(palavras.filter((p) => /^\d/.test(p) || /^tam[a-z]+$/.test(p)));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    ant = cur;
  }
  return ant[b.length];
}

/** 0 a 1: quanto dois nomes parecem ser o mesmo produto, e por quê. */
export function similaridade(nomeA, nomeB) {
  const ka = chaveProduto(nomeA);
  const kb = chaveProduto(nomeB);
  if (!ka || !kb) return { score: 0, motivo: "" };
  if (ka === kb) return { score: 1, motivo: "mesmo nome" };
  const pa = palavrasProduto(nomeA);
  const pb = palavrasProduto(nomeB);
  const sa = new Set(pa);
  const sb = new Set(pb);
  const comuns = [...sa].filter((p) => sb.has(p)).length;
  const uniao = new Set([...sa, ...sb]).size || 1;
  const jaccard = comuns / uniao;
  const contido = Math.min(sa.size, sb.size) ? comuns / Math.min(sa.size, sb.size) : 0;
  const grafia = 1 - levenshtein(pa.join(" "), pb.join(" ")) / Math.max(pa.join(" ").length, pb.join(" ").length, 1);
  let score = Math.max(jaccard, contido * 0.85, grafia);
  let motivo = contido >= 0.99 ? "um nome contém o outro" : grafia >= jaccard ? "grafia parecida" : "mesmas palavras";

  const ma = medidas(pa);
  const mb = medidas(pb);
  if (ma.size && mb.size && ![...ma].some((m) => mb.has(m))) {
    score *= 0.5;
    motivo = "tamanho diferente";
  }
  return { score: Math.round(score * 100) / 100, motivo };
}

const chavesDe = (lista) => new Set((lista || []).map(chaveProduto).filter(Boolean));

/** Produto do cadastro com o mesmo nome (pela chave) ou com esse nome como apelido. */
export function acharPorNomeOuApelido(nome, catalogo) {
  const k = chaveProduto(nome);
  if (!k) return null;
  return (
    (catalogo || []).find((p) => chaveProduto(p.nome) === k) ||
    (catalogo || []).find((p) => chavesDe(p.apelidos).has(k)) ||
    null
  );
}

/** Produtos do cadastro parecidos com um nome novo (sem os já marcados como diferentes). */
export function produtosParecidos(nome, catalogo, { limite = LIMITE_PARECIDO, max = 3 } = {}) {
  const k = chaveProduto(nome);
  if (!k) return [];
  return (catalogo || [])
    .filter((p) => chaveProduto(p.nome) !== k && !chavesDe(p.distintos).has(k))
    .map((p) => {
      const melhor = [p.nome, ...(p.apelidos || [])]
        .map((n) => similaridade(nome, n))
        .sort((a, b) => b.score - a.score)[0];
      return { produto: p, ...melhor };
    })
    .filter((x) => x.score >= limite)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}

/** Pares do cadastro que podem ser o mesmo produto e ainda não foram conferidos. */
export function paresParaConferir(catalogo, { limite = LIMITE_PARECIDO } = {}) {
  const lista = (catalogo || []).filter((p) => p?.id && p?.nome);
  const pares = [];
  for (let i = 0; i < lista.length; i++) {
    for (let j = i + 1; j < lista.length; j++) {
      const a = lista[i];
      const b = lista[j];
      if (chavesDe(a.distintos).has(chaveProduto(b.nome)) || chavesDe(b.distintos).has(chaveProduto(a.nome))) continue;
      const s = similaridade(a.nome, b.nome);
      if (s.score >= limite) pares.push({ a, b, ...s });
    }
  }
  return pares.sort((x, y) => y.score - x.score);
}

/** Entradas que ainda pedem validade ou lote (produto que controla validade). */
export function entradasSemValidadeOuLote(entradas, catalogo) {
  const semControle = new Set(
    (catalogo || []).filter((p) => p.controla_validade === false).map((p) => chaveProduto(p.nome))
  );
  return (entradas || []).filter(
    (e) => Number(e.quantidade) > 0 && (!e.data_validade || !String(e.lote || "").trim()) && !semControle.has(chaveProduto(e.produto_nome))
  );
}

/**
 * Como tratar um nome de produto numa entrada:
 *  exato   → já cadastrado com esse nome
 *  apelido → já cadastrado com outro nome (usa o nome do cadastro)
 *  parecido→ pode ser um produto já cadastrado: perguntar
 *  novo    → produto novo
 */
export function classificarNomeEntrada(nome, catalogo) {
  const k = chaveProduto(nome);
  const hit = acharPorNomeOuApelido(nome, catalogo);
  if (hit) return { tipo: chaveProduto(hit.nome) === k ? "exato" : "apelido", produto: hit, candidatos: [] };
  const candidatos = produtosParecidos(nome, catalogo);
  return candidatos.length ? { tipo: "parecido", produto: null, candidatos } : { tipo: "novo", produto: null, candidatos: [] };
}

