/**
 * Ícones de linha do portal (SVG inline, cor do texto). Sem biblioteca externa.
 * Uso: icone("agenda") → string SVG decorativa (aria-hidden).
 */

const PATHS = {
  agenda: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  anamnese: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 3.5h6v3H9zM8.5 11h7M8.5 14.5h7M8.5 18h4"/>',
  pele: '<path d="M12 3.5c-4 0-7 3.2-7 7.5 0 5 3.5 9.5 7 9.5s7-4.5 7-9.5c0-4.3-3-7.5-7-7.5z"/><path d="M9.5 11.5h.01M14.5 11.5h.01M9.5 15.5c1.4 1 3.6 1 5 0"/>',
  skincare: '<path d="M9 3.5h6v4H9zM8 7.5h8l1 3.5v8a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 19v-8z"/><path d="M10 14h4"/>',
  contrato: '<path d="M6.5 3.5h8l3.5 3.5v13.5h-11.5z"/><path d="M14.5 3.5V7H18M9 11h6M9 14h6M9 18c1-1.5 2-1.5 3 0s2 1.5 3 0"/>',
  mensagem: '<path d="M4 5.5h16v10.5H9.5L5 20v-4H4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  telefone: '<path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z"/>',
  sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  lua: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  semana: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  camera: '<path d="M4 8.5h3l1.5-2.5h7L17 8.5h3v10H4z"/><circle cx="12" cy="13" r="3.5"/>',
};

export function icone(nome, { tamanho = 22, classe = "portal-icone" } = {}) {
  const d = PATHS[nome];
  if (!d) return "";
  return `<svg class="${classe}" width="${tamanho}" height="${tamanho}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
}

/** Bloco de carregamento com texto (sem "Carregando..." solto). */
export function carregando(texto = "Carregando…") {
  return `<div class="portal-carregando" role="status"><span class="portal-carregando-ponto"></span><span>${texto}</span></div>`;
}

/** Estado vazio com ícone, frase e um próximo passo opcional. */
export function vazio({ icon = "mensagem", titulo, texto = "", acao = "" } = {}) {
  return `<div class="portal-vazio">${icone(icon, { tamanho: 32, classe: "portal-icone portal-vazio-icone" })}<p class="portal-vazio-titulo">${titulo}</p>${texto ? `<p class="client-hint">${texto}</p>` : ""}${acao}</div>`;
}
