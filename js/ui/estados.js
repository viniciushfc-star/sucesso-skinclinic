/**
 * Telas de "carregando" e "vazio" do app da clínica, no mesmo padrão:
 * ícone de linha, uma frase do que é e um botão com o próximo passo.
 * O botão do vazio aciona um botão que já existe na tela (por id), então
 * nenhuma regra é duplicada.
 */

const ICONES = {
  pessoa: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/>',
  equipe: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.5-3.5 3-5.5 6-5.5s5.5 2 6 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c1.8.6 3 2.6 3 5.5"/>',
  agenda: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  rosto: '<path d="M12 3.5c-4 0-7 3.2-7 7.5 0 5 3.5 9.5 7 9.5s7-4.5 7-9.5c0-4.3-3-7.5-7-7.5z"/><path d="M9.5 11.5h.01M14.5 11.5h.01M9.5 15.5c1.4 1 3.6 1 5 0"/>',
  estetoscopio: '<path d="M6 3.5v5a4.5 4.5 0 0 0 9 0v-5"/><path d="M10.5 13v2.5a4.5 4.5 0 0 0 9 0V13"/><circle cx="19.5" cy="11" r="2"/>',
  sino: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  lista: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  busca: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  presente: '<rect x="3.5" y="9" width="17" height="11.5" rx="2"/><path d="M3.5 13h17M12 9v11.5M12 9c-1.5-3.5-5.5-4-5.5-1.5S10 9 12 9zM12 9c1.5-3.5 5.5-4 5.5-1.5S14 9 12 9z"/>',
  megafone: '<path d="M4 10v4h3l7 4.5v-13L7 10z"/><path d="M17.5 9a4 4 0 0 1 0 6"/>',
  caixa: '<path d="M3.5 7.5L12 3.5l8.5 4v9L12 20.5l-8.5-4z"/><path d="M3.5 7.5L12 11.5l8.5-4M12 11.5v9"/>',
  documento: '<path d="M6.5 3.5h7.5l4.5 4.5v12.5h-12z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h6"/>',
};

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function iconeApp(nome, tamanho = 20) {
  const d = ICONES[nome];
  if (!d) return "";
  return `<svg class="sc-ico" viewBox="0 0 24 24" width="${tamanho}" height="${tamanho}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

/** "Carregando…" com um ponto que pulsa (sem texto solto). */
export function carregandoHtml(texto = "Carregando…") {
  return `<div class="sc-carregando" role="status"><span class="sc-carregando-ponto" aria-hidden="true"></span><span>${esc(texto)}</span></div>`;
}

/**
 * Estado vazio. acao = { rotulo, alvo } aciona o botão #alvo que já existe na tela
 * (se #alvo for um campo, leva até ele e põe o cursor nele);
 * acao = { rotulo, view } abre outra tela do menu (o mesmo data-view do menu).
 * compacto = versão menor para listas dentro de cartões.
 */
export function vazioHtml({ icone = "lista", titulo, texto = "", acao = null, compacto = false } = {}) {
  const botao = acao?.rotulo && acao?.alvo
    ? `<button type="button" class="btn-secondary btn-sm" data-vazio-acao="${esc(acao.alvo)}">${esc(acao.rotulo)}</button>`
    : acao?.rotulo && acao?.view
    ? `<button type="button" class="btn-secondary btn-sm" data-view="${esc(acao.view)}">${esc(acao.rotulo)}</button>`
    : "";
  return `<div class="sc-vazio${compacto ? " sc-vazio--compacto" : ""}">
    <span class="sc-vazio-icone">${iconeApp(icone, compacto ? 22 : 28)}</span>
    <p class="sc-vazio-titulo">${esc(titulo)}</p>
    ${texto ? `<p class="sc-vazio-texto">${esc(texto)}</p>` : ""}
    ${botao}
  </div>`;
}

// Um ouvinte só para todos os botões de vazio.
if (typeof document !== "undefined" && !globalThis.__scVazioLigado) {
  globalThis.__scVazioLigado = true;
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-vazio-acao]");
    if (!b) return;
    e.preventDefault();
    const alvo = document.getElementById(b.dataset.vazioAcao);
    if (!alvo) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName)) {
      alvo.scrollIntoView?.({ behavior: "smooth", block: "center" });
      alvo.focus?.();
    } else {
      alvo.click();
    }
  });
}
