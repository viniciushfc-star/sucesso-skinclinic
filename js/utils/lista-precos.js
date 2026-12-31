/**
 * Lista de preços (PDF ou foto) → produtos do estoque com três preços.
 * Aqui ficam só as contas: limpar o que a IA leu, juntar as partes e dizer o que vai acontecer
 * com cada linha. Nada grava; quem decide é a pessoa, na tela de conferência.
 */
import { chaveProduto } from "./estoque-chave.js";
import { lerNumero } from "./import-linhas.js";
import { classificarNomeEntrada } from "./produto-parecido.js";

/** papel na lista → coluna do cadastro e como a tela chama. */
export const PRECOS = [
  { papel: "custo", campo: "custo_pago", rotulo: "Você paga" },
  { papel: "profissional", campo: "preco_profissional", rotulo: "Profissional paga" },
  { papel: "cliente", campo: "preco_cliente", rotulo: "Cliente final paga" },
];
const PAPEIS = PRECOS.map((p) => p.papel);
const MAX_COLUNAS = 8;

const limpo = (v, max) => (v == null || typeof v === "object" ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max));

/** Resposta cortada no meio: aproveita as linhas que chegaram inteiras. */
function resgatar(texto) {
  const corte = texto.indexOf('"itens"');
  if (corte < 0) return null;
  let cabeca = {};
  try {
    cabeca = JSON.parse(texto.slice(0, corte).replace(/,\s*$/, "") + "}");
  } catch (_) {
    return null;
  }
  const itens = [];
  for (const m of texto.slice(corte).matchAll(/\[(?:"(?:[^"\\]|\\.)*"|[^[\]"])*\]/g)) {
    try {
      itens.push(JSON.parse(m[0]));
    } catch (_) { /* linha incompleta */ }
  }
  return { ...cabeca, itens, tem_mais: true };
}

/** Texto da IA → { colunas: [{nome, papel}], itens: [{nome, unidade, precos}], temMais }, ou null se não serviu. */
export function limparLista(conteudo) {
  const texto = String(conteudo || "");
  let r;
  try {
    r = JSON.parse(texto);
  } catch (_) {
    r = resgatar(texto);
  }
  if (!r || !Array.isArray(r.itens)) return null;
  const usados = new Set();
  const colunas = (Array.isArray(r.colunas) ? r.colunas : []).slice(0, MAX_COLUNAS).map((c, n) => {
    const papel = PAPEIS.includes(c?.papel) && !usados.has(c.papel) ? c.papel : null;
    if (papel) usados.add(papel);
    return { nome: limpo(c?.nome, 60) || `Preço ${n + 1}`, papel };
  });
  const itens = r.itens
    .filter(Array.isArray)
    .map(([nome, unidade, ...precos]) => ({
      nome: limpo(nome, 160),
      unidade: limpo(unidade, 30),
      precos: colunas.map((_, n) => limpo(precos[n], 30)),
    }))
    .filter((i) => i.nome);
  return { colunas, itens, temMais: r.tem_mais === true };
}

const digital = (i) => [chaveProduto(i.nome), chaveProduto(i.unidade), ...i.precos].join("|");

/** Soma a parte nova ao que já foi lido, sem repetir linha igual. Devolve quantas entraram. */
export function juntarParte(lista, parte) {
  if (!lista.colunas.length) lista.colunas = parte.colunas;
  const tem = new Set(lista.itens.map(digital));
  let novas = 0;
  for (const i of parte.itens) {
    const item = { ...i, precos: lista.colunas.map((_, n) => i.precos[n] || "") };
    const d = digital(item);
    if (tem.has(d)) continue;
    tem.add(d);
    lista.itens.push(item);
    novas++;
  }
  return novas;
}

/** "R$ 1.250,00" → 1250; vazio ou zero → null; texto que não é preço → NaN. */
export function lerPreco(v) {
  const n = lerNumero(v);
  if (n == null || Number.isNaN(n)) return n;
  if (n < 0) return NaN;
  return Math.round(n * 100) / 100 || null;
}

/** Texto do preço de uma linha: o que a pessoa digitou vale mais que o da lista. */
export function textoPreco(linha, papel, colunas) {
  if (linha.edit?.[papel] != null) return linha.edit[papel];
  const n = colunas.findIndex((c) => c.papel === papel);
  return n < 0 ? "" : linha.precos[n] || "";
}

/**
 * O que acontece com cada linha.
 * linhas: [{ nome, unidade, precos, edit, incluir, resposta }] (resposta: "" | "outro" | id do produto)
 * Situações: novo, atualizar, igual (já está assim), perguntar, e as que não entram:
 * sem_nome, preco_ruim, desativado, repetido, fora (desmarcada).
 */
export function conferirLista(linhas, colunas, produtos, memo = new Map()) {
  const ativos = produtos.filter((p) => p.ativo !== false);
  const porId = new Map(ativos.map((p) => [p.id, p]));
  const parados = new Set(produtos.filter((p) => p.ativo === false).map((p) => chaveProduto(p.nome)));
  const vistos = new Set();
  return linhas.map((l) => {
    const nome = limpo(l.nome, 160);
    const k = chaveProduto(nome);
    const precos = Object.fromEntries(PRECOS.map((p) => [p.papel, lerPreco(textoPreco(l, p.papel, colunas))]));
    const r = { situacao: "novo", chave: k, nome, precos, produto: null, candidatos: [], avisos: [], mudancas: {} };
    const fim = (situacao) => Object.assign(r, { situacao });
    if (!l.incluir) return fim("fora");
    if (!nome) return fim("sem_nome");
    if (PAPEIS.some((p) => Number.isNaN(precos[p]))) return fim("preco_ruim");
    if (parados.has(k)) return fim("desativado");
    if (!memo.has(k)) memo.set(k, classificarNomeEntrada(nome, ativos));
    const c = memo.get(k);
    r.produto = c.produto;
    if (c.tipo === "parecido") {
      r.candidatos = c.candidatos.map((x) => x.produto);
      if (l.resposta !== "outro") r.produto = porId.get(l.resposta) || null;
      if (l.resposta !== "outro" && !r.produto) return fim("perguntar");
    }
    const alvo = r.produto?.id || k;
    if (vistos.has(alvo)) return fim("repetido");
    vistos.add(alvo);

    const { custo, profissional, cliente } = precos;
    if (PAPEIS.every((p) => precos[p] == null)) r.avisos.push("Sem nenhum preço.");
    if (custo != null && profissional != null && custo > profissional) r.avisos.push("Você paga mais do que o profissional paga.");
    if (custo != null && cliente != null && custo > cliente) r.avisos.push("Você paga mais do que o cliente final paga.");
    if (profissional != null && cliente != null && profissional > cliente) r.avisos.push("O profissional paga mais do que o cliente final.");
    if (!r.produto) return r;
    // Preço em branco na lista não apaga o do cadastro.
    for (const { papel, campo } of PRECOS) {
      const antes = r.produto[campo] == null ? null : Number(r.produto[campo]);
      if (precos[papel] != null && precos[papel] !== antes) r.mudancas[campo] = { de: antes, para: precos[papel] };
    }
    return fim(Object.keys(r.mudancas).length ? "atualizar" : "igual");
  });
}

export function resumoLista(conferidas) {
  const n = {};
  for (const c of conferidas) n[c.situacao] = (n[c.situacao] || 0) + 1;
  const q = (s) => n[s] || 0;
  return {
    novos: q("novo"),
    atualizar: q("atualizar"),
    iguais: q("igual"),
    fora: q("fora"),
    pendentes: q("perguntar") + q("sem_nome") + q("preco_ruim") + q("desativado") + q("repetido"),
  };
}
