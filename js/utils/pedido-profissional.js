/**
 * Pedidos de profissionais: regras puras, usadas na tela e no servidor.
 * Sem DOM e sem Supabase, para o teste ler direto.
 */
import { chaveProduto } from "./estoque-chave.js";

export const SITUACOES_PEDIDO = Object.freeze({
  recebido: "Recebido",
  em_separacao: "Em separação",
  conferido: "Conferido",
  enviado: "Enviado",
  entregue: "Entregue",
  cancelado: "Cancelado",
});

/** Caminho normal do pedido (cancelado fica fora). */
export const ETAPAS_PEDIDO = Object.freeze(["recebido", "em_separacao", "conferido", "enviado", "entregue"]);

export const TIPOS_RECLAMACAO = Object.freeze({
  falta: "Faltou produto",
  errado: "Veio produto errado",
  avaria: "Chegou danificado",
  outro: "Outro problema",
});

export const MOTIVO_MINIMO = 5;

const txt = (v) => String(v ?? "").trim();
const qtd = (v) => {
  const n = Number(v);
  return Number.isInteger(n) ? n : NaN;
};

/** Soma do carrinho em centavos, para não errar com vírgula. */
export function totalCarrinho(itens) {
  const cent = (itens || []).reduce((s, i) => s + Math.round(Number(i.preco) * 100) * Number(i.quantidade), 0);
  return cent / 100;
}

/**
 * Compara o que foi separado com o pedido.
 * itens:      [{ id, produto_nome, quantidade }]
 * separacao:  [{ item_id | null, produto_nome, quantidade, lote }]
 * estoque:    { lotes: [{ produto_nome, lote, data_validade, saldo }], semValidade: [nomes] }
 * Devolve só o que está diferente: [{ tipo, item_id, produto, texto, ... }]. Lista vazia = tudo certo.
 */
export function compararSeparacao(itens, separacao, { lotes = [], semValidade = [], hoje = null } = {}) {
  const dif = [];
  const linhas = separacao || [];
  for (const i of itens || []) {
    const separado = linhas.filter((l) => l.item_id === i.id).reduce((s, l) => s + (Number(l.quantidade) || 0), 0);
    const pedido = Number(i.quantidade);
    const base = { item_id: i.id, produto: i.produto_nome, pedido, separado };
    if (separado < pedido) dif.push({ tipo: "falta", ...base, texto: `Falta ${pedido - separado} de ${i.produto_nome} (pedido ${pedido}, separado ${separado}).` });
    if (separado > pedido) dif.push({ tipo: "sobra", ...base, texto: `Sobra ${separado - pedido} de ${i.produto_nome} (pedido ${pedido}, separado ${separado}).` });
  }
  for (const l of linhas.filter((x) => !x.item_id)) {
    dif.push({ tipo: "errado", item_id: null, produto: l.produto_nome, separado: Number(l.quantidade), texto: `${l.produto_nome} não está no pedido.` });
  }

  const semVal = new Set((semValidade || []).map(chaveProduto));
  const vistos = new Set();
  for (const l of linhas) {
    const k = chaveProduto(l.produto_nome);
    const lote = txt(l.lote);
    const id = `${k}|${lote}`;
    if (vistos.has(id)) continue;
    vistos.add(id);
    const base = { item_id: l.item_id || null, produto: l.produto_nome, lote: lote || null };
    if (!lote) {
      if (!semVal.has(k)) dif.push({ tipo: "sem_lote", ...base, texto: `${l.produto_nome} está sem lote.` });
      continue;
    }
    const doLote = (lotes || []).filter((x) => chaveProduto(x.produto_nome) === k && txt(x.lote) === lote);
    if (!doLote.length) {
      dif.push({ tipo: "lote_desconhecido", ...base, texto: `O lote ${lote} de ${l.produto_nome} não tem entrada no estoque.` });
      continue;
    }
    const validade = doLote.map((x) => txt(x.data_validade).slice(0, 10)).filter(Boolean).sort()[0];
    if (hoje && validade && validade < hoje) {
      dif.push({ tipo: "lote_vencido", ...base, texto: `O lote ${lote} de ${l.produto_nome} venceu em ${validade.split("-").reverse().join("/")}.` });
    }
    const saldo = doLote.reduce((s, x) => s + (Number(x.saldo) || 0), 0);
    const usado = linhas.filter((x) => chaveProduto(x.produto_nome) === k && txt(x.lote) === lote).reduce((s, x) => s + (Number(x.quantidade) || 0), 0);
    if (usado > saldo) dif.push({ tipo: "saldo", ...base, texto: `O estoque mostra só ${saldo} de ${l.produto_nome} no lote ${lote}.` });
  }
  return dif;
}

/** Linhas da tela → linhas para gravar. Zerado sai; o mesmo item e lote soma. Devolve null se algo é inválido. */
export function limparLinhasSeparacao(linhas) {
  if (!Array.isArray(linhas) || linhas.length > 300) return null;
  const mapa = new Map();
  for (const l of linhas) {
    const q = qtd(l?.quantidade);
    if (Number.isNaN(q) || q < 0 || q > 9999) return null;
    if (q === 0) continue;
    const item = txt(l.item_id) || null;
    const produto = item ? null : txt(l.produto_id) || null;
    if (!item && !produto) return null;
    const lote = txt(l.lote).slice(0, 80) || null;
    const k = `${item || produto}|${lote || ""}`;
    const ja = mapa.get(k);
    if (ja) ja.quantidade += q;
    else mapa.set(k, { item_id: item, produto_id: produto, quantidade: q, lote });
  }
  return [...mapa.values()];
}
