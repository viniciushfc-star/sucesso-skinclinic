/**
 * Escolha de produto do estoque: lista com busca por digitação, em vez de escrever o nome.
 * Evita erro de digitação ("Acido hialuronico" ≠ "Ácido Hialurônico") e a baixa cai
 * no produto certo. Reaproveita tornarSelectBuscavel (o <select> continua por trás).
 */

import { tornarSelectBuscavel } from "./busca-select.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Nomes do estoque sem repetição (ignora maiúsculas/acentos iguais), em ordem alfabética. */
export function nomesProdutosEstoque(lista = []) {
  const vistos = new Map();
  for (const item of lista || []) {
    const nome = String(typeof item === "string" ? item : item?.produto_nome ?? item?.nome ?? "").trim();
    if (!nome) continue;
    const chave = nome.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    if (!vistos.has(chave)) vistos.set(chave, nome);
  }
  return [...vistos.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/**
 * <option>s de produto do estoque. Se o valor atual não está no estoque (receita antiga,
 * produto que acabou), ele continua na lista com o aviso, para não sumir.
 */
export function opcoesProdutoEstoqueHtml(nomes = [], atual = "", { vazio = "— Produto do estoque —" } = {}) {
  const lista = nomesProdutosEstoque(nomes);
  const a = String(atual || "").trim();
  const temAtual = a && lista.some((n) => n.toLowerCase() === a.toLowerCase());
  const extra = a && !temAtual ? `<option value="${esc(a)}" selected>${esc(a)} (não está no estoque)</option>` : "";
  return (
    `<option value="">${esc(vazio)}</option>` +
    extra +
    lista
      .map((n) => `<option value="${esc(n)}"${temAtual && n.toLowerCase() === a.toLowerCase() ? " selected" : ""}>${esc(n)}</option>`)
      .join("")
  );
}

export const BUSCA_PRODUTO = {
  placeholder: "Digite o nome do produto…",
  vazio: "Nenhum produto do estoque com esse nome. Cadastre em Estoque.",
};

/** Liga a busca em todos os selects de produto dentro de raiz (chamar de novo não duplica). */
export function ligarBuscaProdutos(raiz, seletor) {
  if (!raiz) return;
  const alvos = typeof seletor === "string" ? raiz.querySelectorAll(seletor) : [raiz];
  alvos.forEach((sel) => {
    if (sel?.tagName === "SELECT") tornarSelectBuscavel(sel, BUSCA_PRODUTO);
  });
}
