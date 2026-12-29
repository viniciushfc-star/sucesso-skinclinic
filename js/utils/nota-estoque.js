/**
 * Regras da entrada por nota (sem banco): reconhecer o produto pelo código e
 * converter a embalagem da nota ("1 caixa com 100") para a unidade do estoque.
 */
import { chaveProduto } from "./estoque-chave.js";

const MAX_FATOR = 100000;
const arred4 = (n) => Math.round(n * 10000) / 10000;
const num = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Unidades de nota que costumam trazer várias unidades dentro. */
const EMBALAGENS = new Set([
  "CX", "CXA", "CAIXA", "PCT", "PT", "PAC", "PACOTE", "KIT", "DZ", "DUZIA", "DÚZIA", "FD", "FARDO",
  "BX", "BOX", "DP", "DISPLAY", "CJ", "CONJ", "CT", "CART", "CARTELA", "BL", "BLISTER", "EMB", "SC", "RL",
]);
const unidadeNormal = (u) => String(u || "").trim().toUpperCase().replace(/[.\d\s]+$/, "");

/** O nome diz quantas vêm? "Luva M cx c/100", "Agulha 30G com 100 un". Medidas (ml, g, mm, UI) não contam. */
export function quantidadeNoNome(nome) {
  const s = chaveProduto(nome);
  const semMedida = "(?![\\d.,]*\\s*(?:ml|l|mg|mcg|kg|g|mm|cm|m|ui|u|w|v)\\b|[\\d.,]*\\s*%)(?!\\d|[.,]\\d)";
  const m =
    s.match(new RegExp(`(?:\\bc\\/|\\bcom\\b|\\bcx|\\bcaixa\\b|\\bpct|\\bpacote\\b|\\bkit\\b)\\s*(?:c\\/|com|de)?\\s*(\\d{1,5})${semMedida}`)) ||
    s.match(/\b(\d{1,5})\s*(?:un|und|unid|unidades?|pcs|pecas|pares)\b/);
  const n = m ? Number(m[1]) : 0;
  return n > 1 && n <= MAX_FATOR ? n : null;
}

/** Quantas unidades a própria nota sugere: primeiro o dado do XML, depois o nome. */
export function sugestaoFator(item) {
  return num(item?.fator_sugerido) || quantidadeNoNome(item?.unidade) || quantidadeNoNome(item?.nome_na_nota || item?.produto_nome);
}

/** Precisa perguntar quantas unidades vêm? */
export function precisaPerguntarEmbalagem(item) {
  return EMBALAGENS.has(unidadeNormal(item?.unidade)) || !!sugestaoFator(item);
}

export function fatorValido(v) {
  const n = num(v);
  return n != null && n > 0 && n <= MAX_FATOR ? n : null;
}

function mesmoFornecedor(linha, fornecedor) {
  const nome = chaveProduto(fornecedor?.nome);
  const doc = fornecedor?.doc || "";
  if (doc && linha.fornecedor_chave === doc) return true;
  if (nome) return linha.fornecedor_chave === nome || linha.fornecedor_nome === nome;
  return !doc && !linha.fornecedor_chave;
}

/** Produto já ligado ao código de barras ou ao código deste fornecedor. */
export function reconhecerPorCodigo(item, { codigos = [], catalogo = [], fornecedor = {} } = {}) {
  const achar = (linha) => (linha ? catalogo.find((p) => p.id === linha.produto_id) || null : null);
  const barras = item?.codigo_barras
    && achar(codigos.find((c) => c.tipo === "barras" && c.codigo === item.codigo_barras));
  if (barras) return { produto: barras, por: "código de barras" };
  const forn = item?.codigo_fornecedor
    && achar(codigos.find((c) => c.tipo === "fornecedor" && c.codigo === item.codigo_fornecedor && mesmoFornecedor(c, fornecedor)));
  return forn ? { produto: forn, por: "código do fornecedor" } : null;
}

/** Conversão que a clínica já respondeu para este produto, fornecedor e unidade. Sem certeza → null (pergunta). */
export function fatorLembrado(produtoId, item, fornecedor, embalagens = []) {
  const unidade = String(item?.unidade || "").trim().toUpperCase();
  const linhas = embalagens.filter(
    (e) => e.produto_id === produtoId && e.unidade_nota === unidade && mesmoFornecedor(e, fornecedor)
  );
  if (item?.codigo_fornecedor) {
    const exata = linhas.find((e) => e.codigo === item.codigo_fornecedor) || linhas.find((e) => !e.codigo);
    // Outro código do mesmo produto pode ser outra caixa (50 em vez de 100): não chuta.
    return exata ? Number(exata.fator) : null;
  }
  const fatores = [...new Set(linhas.map((e) => Number(e.fator)))];
  return fatores.length === 1 ? fatores[0] : null;
}

/** 2 caixas a R$ 35 com 100 cada → 200 unidades a R$ 0,35. O total pago não muda. */
export function converterEmbalagem({ quantidade, valor_unitario, valor_total }, fator) {
  const f = fatorValido(fator) ?? 1;
  const unit = num(valor_unitario);
  return {
    quantidade: arred4(Number(quantidade) * f),
    valor_unitario: unit == null ? null : arred4(unit / f),
    valor_total: num(valor_total),
  };
}

/** Erros da gravação da nota (estoque_entrada_nota) em português. */
export function lerErroNota(error) {
  const tipo = String(error?.message || "").match(/estoque_nota:(\w+)/)?.[1] || null;
  if (!tipo) return null;
  let anterior = null;
  if (tipo === "repetida" || tipo === "parecida") {
    try {
      anterior = JSON.parse(error.details);
    } catch {
      anterior = null;
    }
  }
  return { tipo, anterior, item: tipo === "item_invalido" ? String(error.details || "") : "" };
}

/** "Lab X, nota 123, entrou em 10/12/2026" */
export function descreverNotaAnterior(n, formatarData = (d) => String(d).slice(0, 10)) {
  if (!n) return "";
  return [n.fornecedor, n.numero ? `nota ${n.numero}` : "", n.entrou_em ? `entrou em ${formatarData(n.entrou_em)}` : ""]
    .filter(Boolean)
    .join(", ");
}

/** Parcelas para o contas a pagar: as da nota ou uma só com o total. */
export function parcelasDaNota(nota, itens = []) {
  if (nota?.parcelas?.length) return nota.parcelas.map((p) => ({ ...p }));
  const soma = itens.reduce((t, i) => t + (num(i.valor_total) ?? (num(i.valor_unitario) || 0) * (num(i.quantidade) || 0)), 0);
  const valor = num(nota?.valor_total) || Math.round(soma * 100) / 100;
  return valor > 0 ? [{ vencimento: null, valor }] : [];
}
