/**
 * Folha de estilo por tela (relatório de UX, item 25).
 * style.css leva só o comum (Hoje, menu, barra do celular, janelas, componentes).
 * O que é só de uma tela fica em js/css/telas/<tela>.css e carrega quando a tela abre.
 */

/** Telas com arquivo próprio em js/css/telas/. Mesma lista do sw.js. */
export const TELAS_COM_CSS = [
  "agenda",
  "anamnese",
  "cliente-perfil",
  "clientes",
  "empresa",
  "estoque",
  "financeiro",
  "pedidos-profissionais",
  "procedimento",
  "team",
];

/** Muda junto com os arquivos de js/css/telas/ (mesmo jeito do ?v= do style.css). */
export const VERSAO_CSS_TELAS = "fichas-antigas-1";

const pedidos = new Map();

/**
 * Injeta o <link> da tela uma vez só. Vai antes do tema-claro.css, para a ordem das regras
 * continuar a de quando tudo estava em style.css. Devolve uma promessa que resolve quando
 * o arquivo chega (ou falha: a tela abre mesmo assim, só sem o enfeite).
 */
export function carregarCssDaTela(tela) {
  if (!TELAS_COM_CSS.includes(tela) || typeof document === "undefined") return Promise.resolve();
  if (pedidos.has(tela)) return pedidos.get(tela);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL(`../css/telas/${tela}.css?v=${VERSAO_CSS_TELAS}`, import.meta.url).href;
  link.dataset.cssTela = tela;
  const p = new Promise((resolve) => {
    link.onload = () => resolve();
    link.onerror = () => {
      pedidos.delete(tela);
      link.remove();
      resolve();
    };
  });
  pedidos.set(tela, p);
  const tema = document.querySelector('link[href*="tema-claro.css"]');
  if (tema?.parentNode) tema.parentNode.insertBefore(link, tema);
  else document.head.appendChild(link);
  return p;
}

/** Espera o CSS da tela, mas no máximo `ms` (rede ruim não segura a tela). */
export function esperarCssDaTela(tela, ms = 2500) {
  return Promise.race([carregarCssDaTela(tela), new Promise((r) => setTimeout(r, ms))]);
}
