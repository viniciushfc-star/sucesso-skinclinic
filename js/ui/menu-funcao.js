/**
 * Menu enxuto por função (relatório de UX, item 20): aplica no menu lateral.
 * Roda depois das permissões (spa.js → refreshSidebarMenus): o que a permissão
 * já escondeu (classe menu-item-hidden) ou o país não tem ([hidden]) continua
 * escondido e nunca aparece no "Mais". Isto não protege nada: a rota confere a permissão.
 */
import { getRole } from "../services/permissions.service.js";
import { carregarEscolhaMenu } from "../services/menu-funcao.service.js";
import { t } from "../i18n/index.js";
import { CHAVES_MENU, funcaoDoPapel, itensDaFuncao, montarMenu } from "../utils/menu-funcao.js";

const CHAVE_MAIS_ABERTO = "sc_menu_mais_aberto";
/** Grupos com submenu, de dentro para fora (Marketing fica dentro de "Marketing e ideias"). */
const GRUPOS = ["marketingWrap", "gestaoWrap", "inteligenciaWrap"];

/** Itens do menu principal da pessoa (null = ainda não calculado: a barra mostra tudo o que a permissão deixa). */
let enxutoAtual = null;

/** A barra do celular e o "+" usam a mesma regra do menu. */
export function estaNoMenuPrincipal(chave) {
  return enxutoAtual ? enxutoAtual.has(chave) : true;
}

function escondida(li) {
  return li.classList.contains("menu-item-hidden") || li.hidden;
}

/** chave → linhas (li) do menu com aquele item. */
export function linhasDoMenu(menu) {
  const mapa = new Map();
  const add = (chave, li) => {
    if (!li || !CHAVES_MENU.includes(chave)) return;
    if (!mapa.has(chave)) mapa.set(chave, []);
    mapa.get(chave).push(li);
  };
  add("financeiro", menu.querySelector("#financeiroWrap"));
  menu.querySelectorAll("[data-view]").forEach((btn) => {
    if (btn.closest("#financeiroSubmenu")) return;
    add(btn.dataset.view, btn.closest("li"));
  });
  return mapa;
}

function marcarGrupos(menu) {
  for (const id of GRUPOS) {
    const wrap = menu.querySelector(`#${id}`);
    const sub = wrap?.querySelector(":scope > ul");
    if (!wrap || !sub) continue;
    const filhos = [...sub.querySelectorAll(":scope > li")].filter((li) => !escondida(li));
    wrap.classList.toggle("menu-item-mais", filhos.length > 0 && filhos.every((li) => li.classList.contains("menu-item-mais")));
  }
  // Títulos de seção ("Operação", "Clínica"): vão para o "Mais" quando tudo embaixo deles foi.
  menu.querySelectorAll(":scope > li.sidebar-nav-label").forEach((rotulo) => {
    const irmaos = [];
    for (let el = rotulo.nextElementSibling; el && !el.classList.contains("sidebar-nav-label"); el = el.nextElementSibling) {
      if (el.id !== "menuMaisWrap" && !el.classList.contains("admin-only")) irmaos.push(el);
    }
    const visiveis = irmaos.filter((li) => !escondida(li));
    rotulo.classList.toggle("menu-item-mais", visiveis.length > 0 && visiveis.every((li) => li.classList.contains("menu-item-mais")));
  });
}

function botaoMais(menu) {
  let wrap = menu.querySelector("#menuMaisWrap");
  if (!wrap) {
    wrap = document.createElement("li");
    wrap.id = "menuMaisWrap";
    wrap.className = "menu-mais-wrap";
    wrap.innerHTML = `<button type="button" class="sidebar-item sidebar-item-parent menu-mais-btn" id="btnMenuMais" aria-expanded="false">
      <span class="sidebar-icon"><svg class="sc-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/></svg></span>
      <span class="sidebar-label" id="menuMaisRotulo"></span><span class="sidebar-chevron" aria-hidden="true">▾</span></button>`;
    menu.appendChild(wrap);
    wrap.querySelector("button").addEventListener("click", () => {
      const sidebar = menu.closest(".sidebar");
      const aberto = !sidebar.classList.contains("menu-mais-aberto");
      try {
        localStorage.setItem(CHAVE_MAIS_ABERTO, aberto ? "1" : "0");
      } catch (_) {}
      pintarMais(menu, aberto);
    });
  } else {
    menu.appendChild(wrap); // sempre no fim
  }
  return wrap;
}

function pintarMais(menu, aberto) {
  const sidebar = menu.closest(".sidebar");
  sidebar?.classList.toggle("menu-mais-aberto", aberto);
  const btn = menu.querySelector("#btnMenuMais");
  if (!btn) return;
  btn.setAttribute("aria-expanded", String(aberto));
  const rotulo = aberto ? t("Menos") : t("Mais");
  btn.querySelector("#menuMaisRotulo").textContent = rotulo;
  btn.title = aberto ? t("Esconder os outros itens") : t("Ver os outros itens que você pode abrir");
}

/** Separa o menu em principal e "Mais". Devolve { funcao, principal, mais }. */
export async function aplicarMenuPorFuncao() {
  if (typeof document === "undefined") return null;
  const menu = document.querySelector(".sidebar .sidebar-menu");
  if (!menu) return null;
  const papel = await getRole().catch(() => null);
  const escolha = await carregarEscolhaMenu().catch(() => ({}));
  const funcao = funcaoDoPapel(papel);
  enxutoAtual = new Set(itensDaFuncao(funcao, escolha));

  const linhas = linhasDoMenu(menu);
  const permitido = (c) => (linhas.get(c) || []).some((li) => !escondida(li));
  const { principal, mais } = montarMenu(papel, escolha, permitido);
  const emMais = new Set(mais);
  for (const [chave, lis] of linhas) lis.forEach((li) => li.classList.toggle("menu-item-mais", emMais.has(chave)));
  marcarGrupos(menu);

  const wrap = botaoMais(menu);
  wrap.classList.toggle("menu-item-hidden", mais.length === 0);
  let aberto = false;
  try {
    aberto = localStorage.getItem(CHAVE_MAIS_ABERTO) === "1";
  } catch (_) {}
  pintarMais(menu, aberto && mais.length > 0);
  return { funcao, principal, mais };
}
