/**
 * Liga idioma e recursos do país numa página.
 * Brasil em pt-BR: não faz nada (o app continua exatamente igual).
 */

import { ehBrasil, getIdioma, iniciarTraducaoAutomatica } from "./index.js";
import { aplicarRecursosDoPais } from "../core/regiao.js";

let observadorPais = null;

function esconderRecursosDoBrasil(raiz) {
  if (ehBrasil() || !raiz) return;
  aplicarRecursosDoPais(raiz);
  if (observadorPais || typeof MutationObserver === "undefined") return;
  observadorPais = new MutationObserver((mudancas) => {
    for (const m of mudancas) {
      m.addedNodes.forEach((no) => {
        if (no.nodeType !== 1) return;
        // O próprio elemento novo também pode ser só do Brasil.
        if (no.hasAttribute("data-so-brasil")) aplicarRecursosDoPais({ querySelectorAll: () => [no] });
        aplicarRecursosDoPais(no);
      });
    }
  });
  observadorPais.observe(raiz, { childList: true, subtree: true });
}

export function iniciarIdiomaNaPagina(raiz = typeof document !== "undefined" ? document.body : null) {
  if (!raiz) return;
  esconderRecursosDoBrasil(raiz);
  if (getIdioma() !== "pt-BR") iniciarTraducaoAutomatica(raiz);
}
