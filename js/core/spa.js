import { openModal, closeModal, openConfirmModal } from "../ui/modal.js";
import { checkPermission, ehDonaDaClinica } from "./permissions.js";
import { getActiveOrg } from "./org.js";
import { protectPage, logout, getSession, setupSessionExpiredRedirect } from "./auth.js";
import { vigiarTelaParada } from "./entrada-segura.js";
import { getBase, redirect, replace } from "./base-path.js";
import { initPwa } from "./pwa-install.js";
import { loadTheme, toggleTheme } from "../services/theme.service.js";
import { INTERVALO_PRE_CADASTRO_MS } from "../utils/avisos-clinica.js";
import { getRegiao, t } from "../i18n/index.js";
import { iniciarIdiomaNaPagina } from "../i18n/iniciar.js";
import { carregarRegiaoClinica } from "../services/regiao-clinica.service.js";
import { iniciarBarraCelular, atualizarBarraCelular, marcarBarraAtiva } from "../ui/barra-celular.js";
import { aplicarMenuPorFuncao } from "../ui/menu-funcao.js";
import { SECOES_EMPRESA, ROTAS_EMPRESA } from "../utils/empresa-secoes.js";
import { carregarCssDaTela, esperarCssDaTela } from "./css-telas.js";

/** Títulos exibidos no header ao trocar de view */
const VIEW_TITLES = {
  dashboard: "Hoje",
  agenda: "Agenda",
  financeiro: "Financeiro",
  procedimento: "Procedimentos",
  clientes: "Pacientes",
  "cliente-perfil": "Paciente",
  "profissional-perfil": "Perfil do profissional",
  "market-radar": "Radar de mercado",
  "precificacao-taxas": "Taxas da maquininha",
  notificacoes: "Notificações",
  team: "Equipe",
  planos: "Planos",
  empresa: "Minha clínica",
  ...Object.fromEntries(Object.values(SECOES_EMPRESA).map((s) => [s.rota, s.titulo])),
  auditoria: "Auditoria",
  backup: "Backup",
  export: "Exportar e importar",
  master: "Configurações",
  copiloto: "Copiloto",
  marketing: "Marketing",
  "chamar-de-volta": "Chamar de volta",
  "calendario-conteudo": "Calendário de conteúdo",
  campanhas: "Campanhas",
  "vale-presente": "Vale-presente",
  estoque: "Estoque",
  "pedidos-profissionais": "Pedidos de profissionais",
  ocr: "Notas fiscais",
  skincare: "Skincare",
  protocolo: "Protocolo",
  "estudo-caso": "Estudo de caso",
  anamnese: "Anamnese",
  "analise-pele": "Análises de pele",
  pagamento: "Pagamento pelo app",
  "documentos-termos": "Documentos e termos",
  "modelos-mensagem": "Modelos de mensagem",
  "robo-atendimento": "Robô de atendimento",
  "para-clinicas": "Central de ajuda",
};

/* =========================
   SPA ROUTER
========================= */

/**
 * Rotas antigas que viraram outra tela. Link salvo, favorito ou botão velho
 * continuam funcionando: a URL troca para a rota nova e a tela nova abre.
 * "Relacionamento" (crm) e a aba "Retenção" de Hoje viraram "Chamar de volta" (relatório de UX, item 21).
 */
export const ROTAS_ANTIGAS = Object.freeze({
  logs: "auditoria",
  crm: "chamar-de-volta",
  relacionamento: "chamar-de-volta",
  retencao: "chamar-de-volta",
});

const routes = {
  
  bootstrap: {
    view: null,
    permission: null,
  },
  dashboard: {
    view: "dashboard.views.js",
    permission: "dashboard:view",
  },
  agenda: {
    view: "agenda.views.js",
    permission: "agenda:view",
  },
  procedimento: {
    view: "procedimento.views.js",
    permission: "procedimentos:view",
  },
  clientes: {
    view: "clientes.views.js",
    permission: "clientes:view",
  },
  "cliente-perfil": {
    view: "cliente-perfil.views.js",
    permission: "clientes:view",
  },
  "profissional-perfil": {
    view: "profissional-perfil.views.js",
    permission: "team:view",
  },
  financeiro: {
    view: "financeiro.views.js",
    permission: "financeiro:view",
  },
  "market-radar": {
    view: "market-radar.views.js",
    permission: "financeiro:view",
  },
  "precificacao-taxas": {
    view: "precificacao-taxas.views.js",
    permission: "financeiro:view",
  },
  notificacoes: {
    view: "notificacoes.views.js",
    permission: "dashboard:view",
  },
  team: {
    view: "team.views.js",
    permission: "team:view",
  },
  planos: {
    view: "planos.views.js",
    permission: "planos:view",
  },
  empresa: {
    view: "empresa.views.js",
    permission: "team:view",
    tela: "empresa",
  },
  /* "Dados da empresa" em páginas curtas: mesma tela e mesma permissão, uma rota por página. */
  ...Object.fromEntries(
    Object.values(SECOES_EMPRESA).map((s) => [s.rota, { view: "empresa.views.js", permission: "team:view", tela: "empresa" }])
  ),
  auditoria: {
    view: "logs.views.js",
    permission: "auditoria:view",
  },
  backup: {
    view: "backup.views.js",
    permission: "backup:view",
  },
  export: {
    view: "export.views.js",
    permission: "clientes:edit",
  },
  master: {
    view: "master.views.js",
    permission: "master:access",
  },
  pagamento: {
    view: "pagamento.views.js",
    permission: "financeiro:manage",
  },
  copiloto: {
    view: "copiloto.views.js",
    permission: "ia:copilot",
  },
  marketing: {
    view: "marketing.views.js",
    permission: "ia:copilot",
  },
  "chamar-de-volta": {
    view: "crm.views.js",
    permission: "clientes:manage",
  },
  "calendario-conteudo": {
    view: "calendario-conteudo.views.js",
    permission: "ia:copilot",
  },
  campanhas: {
    view: "campanhas.views.js",
    permission: "clientes:manage",
  },
  "vale-presente": {
    view: "vale-presente.views.js",
    permission: "clientes:manage",
  },
  estoque: {
    view: "estoque.views.js",
    permission: "estoque:view",
  },
  "pedidos-profissionais": {
    view: "pedidos-profissionais.views.js",
    permission: "pedidos:manage",
  },
  ocr: {
    view: "ocr.views.js",
    permission: "ia:assist",
  },
  skincare: {
    view: "skincare.views.js",
    permission: "ia:assist",
  },
  protocolo: {
    view: "protocolo.views.js",
    permission: "ia:assist",
  },
  "estudo-caso": {
    view: "estudo-caso.views.js",
    permission: "ia:assist",
  },
  anamnese: {
    view: "anamnese.views.js",
    permission: "clientes:view",
  },
  "analise-pele": {
    view: "analise-pele.views.js",
    permission: "ia:assist",
  },
  "documentos-termos": {
    view: "documentos-termos.views.js",
    permission: "master:access",
  },
  "modelos-mensagem": {
    view: "modelos-mensagem.views.js",
    permission: "master:access",
  },
  "robo-atendimento": {
    view: "robo-atendimento.views.js",
    permission: "whatsapp:send",
  },
  "para-clinicas": {
    view: "para-clinicas.views.js",
    permission: "dashboard:view",
  },
  "select-org": {
    view: "select-org.views.js",
    permission: null,
  },
  onboarding: {
    view: "onboarding.views.js",
    permission: null,
  },
  "accept-invite": {
    view: "accept-invite.views.js",
    permission: null,
  },
  login: {
    view: "login.views.js",
    permission: null,
  },
};

/* =========================
   INIT
========================= */

function isLoginPage() {
  const p = typeof window !== "undefined" ? window.location.pathname : "";
  const base = getBase();
  return p === "/" || p === base || p === base + "/" || p.endsWith("/index.html") || p === base + "/index.html";
}

/* Redireciona /onboarding para página dedicada; accept-invite e select-org para hash no index */
function normalizeSpaUrl() {
  const p = typeof window !== "undefined" ? window.location.pathname : "";
  const parts = p.split("/").filter(Boolean);
  const name = parts[parts.length - 1] || "";
  const strip = (s) => s.replace(/^\//, "").replace(/\.html$/, "");
  const baseName = strip(name);
  if (baseName === "onboarding") {
    replace("/onboarding.html");
    return true;
  }
  if (baseName === "accept-invite" || baseName === "select-org") {
    replace("/index.html#" + baseName);
    return true;
  }
  return false;
}

/**
 * Idioma, país e moeda da clínica ativa. Se mudou desde a última visita, a tela acompanha.
 * Voltar para pt-BR ou Brasil recarrega a página uma vez (os textos já trocados não "destrocam").
 */
async function sincronizarRegiao() {
  if (!getActiveOrg()) return;
  const antes = getRegiao();
  await carregarRegiaoClinica().catch(() => null);
  const agora = getRegiao();
  if (antes.idioma === agora.idioma && antes.pais === agora.pais) return;
  if ((antes.idioma !== "pt-BR" && agora.idioma === "pt-BR") || (antes.pais !== "BR" && agora.pais === "BR")) {
    location.reload();
    return;
  }
  iniciarIdiomaNaPagina();
}

async function init() {
  // Marca antes de qualquer espera: cliques feitos durante a abertura contam.
  const seqInicioApp = navSeq;
  if (window.__scSpaBooted) return;
  window.__scSpaBooted = true;

  if (normalizeSpaUrl()) return;

  // Menu responde desde o primeiro instante: antes, um clique feito enquanto o app
  // conferia a sessão era ignorado e a pessoa "voltava" para Hoje.
  bindMenu();
  // Idioma e país salvos neste aparelho valem já na primeira pintura (pt-BR/Brasil: nada muda).
  iniciarIdiomaNaPagina();

  await protectPage();
  setupSessionExpiredRedirect();

  const session = await getSession();
  if (session && !isLoginPage()) vigiarTelaParada(session.user);
  document.getElementById("btnMinhaSeguranca")?.addEventListener("click", () => {
    import("../ui/seguranca-conta.js").then((m) => m.abrirSegurancaConta());
  });
  const hash = (location.hash && location.hash.replace("#", "")) || "";

  // Em index.html sem hash → sempre mostrar login (usuário entrou na página de login)
  if (isLoginPage() && !hash) {
    bindMenu();
    bindLogout();
    hideAllViews();
    showView("login");
    history.replaceState({}, "", "#login");
    initPushNotifications();
    return;
  }

  // Em index.html sem sessão (ex.: hash #accept-invite) → mostrar login
  if (isLoginPage() && !session) {
    bindMenu();
    bindLogout();
    hideAllViews();
    showView("login");
    history.replaceState({}, "", "#login");
    initPushNotifications();
    return;
  }

  bindMenu();
  bindLogout();
  bindSidebarToggle();
  iniciarBarraCelular({ navigate });
  loadTheme();
  bindThemeButton();
  bindTutorialButton();
  bindSkipLink();
  bindApiErrorBanner();
  initPwa();
  updateThemeButtonIcon();
  /* Copilot FAB: inicializa cedo (só existe em dashboard.html) */
  if (document.getElementById("copilotFab")) {
    import("../views/notificacoes.views.js")
      .then((m) => m.initCopilotPanel?.())
      .catch((e) => console.warn("[SPA] Copilot init:", e));
  }
  // O menu monta em paralelo com a primeira tela: antes a tela Hoje só começava a
  // carregar depois do menu inteiro pronto (~9 s; tour no navegador de 13/12/2026).
  // A região (idioma/moeda) continua antes, porque a tela usa os textos e a moeda.
  const menusIniciais = refreshSidebarMenus().catch((e) => console.warn("[SPA] Menu:", e));
  await sincronizarRegiao();

  let route = hash || "dashboard";
  if (route === "logs") {
    history.replaceState({}, "", "#auditoria");
    route = "auditoria";
  }

  // Sem hash ou dashboard → bootstrap decide (dashboard / onboarding / accept-invite)
  if (route === "dashboard" || route === "") {
    try {
      const { bootstrapAfterLogin } = await import("./bootstrap.js");
      const orgAntes = getActiveOrg();
      const { next } = await bootstrapAfterLogin();
      if (getActiveOrg() && getActiveOrg() !== orgAntes) await sincronizarRegiao();
      const target = next || "dashboard";
      // A pessoa já abriu outra tela enquanto o app carregava: não volta para "Hoje".
      // (onboarding/convite continuam tendo prioridade.)
      const pessoaJaNavegou = navSeq !== seqInicioApp && target === "dashboard";
      if (target === "dashboard" && isLoginPage()) {
        redirect("/dashboard.html");
        return;
      }
      if (!pessoaJaNavegou) await navigate(target);
    } catch (err) {
      console.warn("[SPA] Bootstrap falhou, indo para criar clínica", err);
      redirect("/onboarding.html");
    }
    await menusIniciais;
    await refreshSidebarMenus();
  } else {
    if (route === "onboarding") {
      redirect("/onboarding.html");
      return;
    }
    if ((route === "accept-invite" || route === "select-org") && !session) {
      hideAllViews();
      showView("login");
      history.replaceState({}, "", "#login");
    } else {
      await navigate(route);
    }
    await menusIniciais;
    await refreshSidebarMenus();
  }

  // Health check ao carregar: se perfil da org falhar, banner já fica visível (também chamado em carregarView)
  if (session && document.getElementById("apiErrorBanner")) {
    updateAppIdentity().catch(() => {});
  }

  // Botão de trocar de clínica e convites pendentes (só no app; não segura a abertura).
  import("../ui/clinicas.js").then((m) => m.iniciarClinicas()).catch((e) => console.warn("[SPA] Clínicas:", e));

  initPushNotifications();

  if (document.getElementById("tutorialWrap")) {
    import("../ui/tutorial.js").then((m) => m.initTutorial()).catch(() => {});
  }
}

/* =========================
   MENU PERMISSIONS
========================= */

async function refreshSidebarMenus() {
  await applyMenuPermissions();
  await initCadastrarMenu();
  await initMarketingMenu();
  await initFinanceiroMenu();
  initSidebarGroup("gestaoWrap", "btnGestao", "gestaoSubmenu");
  initSidebarGroup("inteligenciaWrap", "btnInteligencia", "inteligenciaSubmenu");
  await initMenuAnamneseVisibility();
  await applyCopilotFab();
  // Menu enxuto por função: só reorganiza o que a permissão já deixou à vista (o resto vai para "Mais").
  await aplicarMenuPorFuncao().catch((e) => console.warn("[SPA] Menu por função:", e));
  await atualizarBarraCelular().catch(() => {});
}

async function applyMenuPermissions() {
  const items = document.querySelectorAll("[data-view]");
  const orgId = getActiveOrg();

  for (const item of items) {
    /* Subitens do Cadastrar: tratados em initCadastrarMenu */
    if (item.closest("#cadastrarSubmenu")) continue;

    /* Itens dentro do sidebar: não remover, só esconder a linha se sem permissão (mantém layout) */
    const isSidebarItem = item.closest(".sidebar") !== null;

    const view = item.dataset.view;
    const route = routes[view];

    if (!route) {
      if (!isSidebarItem) item.remove();
      continue;
    }

    if (route.permission === null) {
      if (!isSidebarItem) item.remove();
      continue;
    }

    let allowed = false;
    try {
      allowed = orgId ? await checkPermission(route.permission) : false;
    } catch (_) {
      allowed = false;
    }

    if (!allowed) {
      if (isSidebarItem) {
        const row = item.closest("li");
        if (row) row.classList.add("menu-item-hidden");
      } else {
        item.remove();
      }
    } else if (isSidebarItem) {
      const row = item.closest("li");
      if (row) row.classList.remove("menu-item-hidden");
    }
  }

  /* Auditoria, Taxas e Análises de pele já estão em Configurações: quem abre Configurações (a dona) não os vê de novo no menu. */
  if (await ehDonaDaClinica().catch(() => false)) {
    document.querySelectorAll(".sidebar [data-menu-em-configuracoes]").forEach((li) => li.classList.add("menu-item-hidden"));
  }
  const finWrap = document.getElementById("financeiroWrap");
  if (finWrap) {
    let canFin = false;
    try {
      canFin = orgId ? await checkPermission("financeiro:view") : false;
    } catch (_) {}
    finWrap.classList.toggle("menu-item-hidden", !canFin);
  }
  await applyCopilotFab();
  const mktWrap = document.getElementById("marketingWrap");
  if (mktWrap) {
    let canMkt = false;
    try {
      canMkt = orgId ? await checkPermission("ia:copilot") : false;
    } catch (_) {}
    mktWrap.classList.toggle("menu-item-hidden", !canMkt);
  }
}

async function applyCopilotFab() {
  const fab = document.getElementById("copilotFab");
  if (!fab) return;
  let can = false;
  try {
    can =
      (await checkPermission("ia:copilot").catch(() => false)) ||
      (await checkPermission("ia:assist").catch(() => false));
  } catch (_) {
    can = false;
  }
  window.__scCanCopilotFab = can;
  const panel = document.getElementById("copilotPanel");
  const panelOpen = panel && !panel.classList.contains("hidden");
  fab.classList.toggle("copilot-fab--hidden", !can || panelOpen);
  fab.title = "Assistente da clínica: explica números e a ficha. Não decide, não grava, não manda WhatsApp.";
  fab.setAttribute("aria-label", "Abrir assistente da clínica");
}

/**
 * Grupo colapsável (Gestão, Inteligência). Some se nenhum filho visível.
 */
function initSidebarGroup(wrapId, btnId, submenuId) {
  const wrap = document.getElementById(wrapId);
  const btn = document.getElementById(btnId);
  const submenu = document.getElementById(submenuId);
  if (!wrap || !btn || !submenu) return;
  const visible = [...submenu.querySelectorAll(":scope > li")].filter((li) => !li.classList.contains("menu-item-hidden"));
  if (!visible.length) {
    wrap.classList.add("menu-item-hidden");
    return;
  }
  wrap.classList.remove("menu-item-hidden");
  submenu.classList.add("sidebar-submenu--collapsed");
  btn.onclick = () => {
    submenu.classList.toggle("sidebar-submenu--collapsed");
    btn.setAttribute("aria-expanded", submenu.classList.contains("sidebar-submenu--collapsed") ? "false" : "true");
  };
}

/**
 * Menu Cadastrar: Clientes + Equipe unificados.
 * - Ambas permissões: expande submenu ao clicar
 * - Apenas uma: clica e navega direto
 * - Nenhuma: oculta o item
 */
async function initCadastrarMenu() {
  const wrap = document.getElementById("cadastrarWrap");
  const btn = document.getElementById("btnCadastrar");
  const submenu = document.getElementById("cadastrarSubmenu");
  if (!wrap || !btn || !submenu) return;

  let canClientes = false;
  let canTeam = false;
  try {
    canClientes = await checkPermission("clientes:view");
    canTeam = await checkPermission("team:view");
  } catch (_) {}

  if (!canClientes && !canTeam) {
    wrap.classList.add("menu-item-hidden");
    return;
  }

  wrap.classList.remove("menu-item-hidden");

  /* Esconder subitens sem permissão */
  const clientesSub = submenu.querySelector("[data-view='clientes']")?.closest("li");
  const teamSub = submenu.querySelector("[data-view='team']")?.closest("li");
  if (clientesSub) clientesSub.classList.toggle("menu-item-hidden", !canClientes);
  if (teamSub) teamSub.classList.toggle("menu-item-hidden", !canTeam);

  submenu.classList.add("sidebar-submenu--collapsed");

  if (canClientes && canTeam) {
    /* Duas opções: toggle submenu */
    btn.onclick = () => {
      submenu.classList.toggle("sidebar-submenu--collapsed");
      btn.setAttribute("aria-expanded", submenu.classList.contains("sidebar-submenu--collapsed") ? "false" : "true");
    };
  } else {
    /* Uma só: navega direto */
    const target = canClientes ? "clientes" : "team";
    btn.onclick = () => navigate(target);
    submenu.classList.add("sidebar-submenu--hidden");
  }
}

/**
 * Menu Marketing: Sugestões + Calendário (conteúdo) como submenu.
 */
async function initMarketingMenu() {
  const wrap = document.getElementById("marketingWrap");
  const btn = document.getElementById("btnMarketing");
  const submenu = document.getElementById("marketingSubmenu");
  if (!wrap || !btn || !submenu) return;

  let canMarketing = false;
  let canCalendario = false;
  let canCampanhas = false;
  try {
    canMarketing = await checkPermission(routes.marketing?.permission || "dashboard:view");
    canCalendario = await checkPermission(routes["calendario-conteudo"]?.permission || "dashboard:view");
    canCampanhas = await checkPermission(routes.campanhas?.permission || "clientes:manage");
  } catch (_) {}

  if (!canMarketing && !canCalendario && !canCampanhas) {
    wrap.classList.add("menu-item-hidden");
    return;
  }

  wrap.classList.remove("menu-item-hidden");

  const marketingSub = submenu.querySelector("[data-view='marketing']")?.closest("li");
  const calendarioSub = submenu.querySelector("[data-view='calendario-conteudo']")?.closest("li");
  if (marketingSub) marketingSub.classList.toggle("menu-item-hidden", !canMarketing);
  if (calendarioSub) calendarioSub.classList.toggle("menu-item-hidden", !canCalendario);
  for (const v of ["campanhas"]) submenu.querySelector(`[data-view='${v}']`)?.closest("li")?.classList.toggle("menu-item-hidden", !canCampanhas);

  submenu.classList.add("sidebar-submenu--collapsed");
  submenu.classList.remove("sidebar-submenu--hidden");

  const visible = [...submenu.querySelectorAll(":scope > li")].filter((li) => !li.classList.contains("menu-item-hidden"));

  if (visible.length <= 1) {
    const target = visible[0]?.querySelector("[data-view]")?.getAttribute("data-view") || "marketing";
    btn.onclick = () => navigate(target);
    submenu.classList.add("sidebar-submenu--hidden");
  } else {
    btn.onclick = () => {
      submenu.classList.toggle("sidebar-submenu--collapsed");
      btn.setAttribute("aria-expanded", submenu.classList.contains("sidebar-submenu--collapsed") ? "false" : "true");
    };
  }
}

/**
 * Menu Financeiro: Visão geral + Custo fixo como submenu (abas acessíveis sem rolar).
 */
async function initFinanceiroMenu() {
  const wrap = document.getElementById("financeiroWrap");
  const btn = document.getElementById("btnFinanceiro");
  const submenu = document.getElementById("financeiroSubmenu");
  if (!wrap || !btn || !submenu) return;

  let canFinanceiro = false;
  try {
    canFinanceiro = await checkPermission(routes.financeiro?.permission || "financeiro:view");
  } catch (_) {}

  if (!canFinanceiro) {
    wrap.classList.add("menu-item-hidden");
    return;
  }
  wrap.classList.remove("menu-item-hidden");
  submenu.classList.add("sidebar-submenu--collapsed");

  btn.onclick = () => {
    submenu.classList.toggle("sidebar-submenu--collapsed");
    btn.setAttribute("aria-expanded", submenu.classList.contains("sidebar-submenu--collapsed") ? "false" : "true");
  };
}

/**
 * Mostra o item "Anamnese" no menu só se a org tiver menu_anamnese_visible e o usuário tiver permissão.
 */
async function initMenuAnamneseVisibility() {
  const wrap = document.getElementById("menuWrapAnamnese");
  if (!wrap) return;

  let allowed = false;
  try {
    allowed = await checkPermission(routes.anamnese?.permission || "dashboard:view");
  } catch (_) {}

  let menuAnamneseVisible = false;
  try {
    const { getOrganizationProfile } = await import("../services/organization-profile.service.js");
    const profile = await getOrganizationProfile();
    menuAnamneseVisible = !!profile.menu_anamnese_visible;
  } catch (_) {}

  if (!allowed || !menuAnamneseVisible) {
    wrap.classList.add("menu-item-hidden");
  } else {
    wrap.classList.remove("menu-item-hidden");
  }
}

/* =========================
   NAVEGAÇÃO
========================= */

let navGen = 0;

async function importViewFile(file) {
  const href = `../views/${file}?v=mapa-anatomico-12`;
  try {
    return await import(href);
  } catch (err) {
    if (!/Failed to fetch/i.test(String(err?.message || err))) throw err;
    return import(`${href}&r=${Date.now()}`);
  }
}

/** Conta navegações: a abertura do app não pode passar por cima de um clique feito enquanto carregava. */
let navSeq = 0;

export async function navigate(route) {

if (!route || typeof route !== "string") {
    return;
}
  navSeq += 1;

  if (ROTAS_ANTIGAS[route]) {
    const nova = ROTAS_ANTIGAS[route];
    if (nova === "chamar-de-volta" && route === "retencao" && typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("crm_open_section", "retorno");
    }
    history.replaceState({}, "", "#" + nova);
    return navigate(nova);
  }

  if (route === "bootstrap") {
    const { bootstrapAfterLogin } = await import("./bootstrap.js");
    const { next } = await bootstrapAfterLogin();
    return navigate(next);
  }

  if (route === "onboarding") {
    redirect("/onboarding.html");
    return;
  }

  const config = routes[route];

  if (!config) {
    console.error("[SPA] Rota inexistente:", route, typeof route);
    return;
  }

  if (route === "dashboard" && isLoginPage()) {
    redirect("/dashboard.html");
    return;
  }

  // rota pública (onboarding, accept-invite, select-org)
  const gen = ++navGen;

  if (config.permission === null) {
    await renderRoute(route, gen);
    return;
  }

  // rota protegida
  let allowed = false;
  try {
    allowed = await checkPermission(config.permission);
  } catch (err) {
    console.warn("[SPA] Permissão ainda não pronta", err);
    const { toast } = await import("../ui/toast.js").catch(() => ({ toast: null }));
    toast?.(err?.message || "Não foi possível verificar sua permissão. Recarregue a página.");
    return;
  }

  if (!allowed) {
    if (gen !== navGen) return;
    // Quem não tem "Hoje" (ex.: contador) cai na primeira tela que pode abrir, sem aviso de erro.
    if (route === "dashboard") {
      for (const alt of ["financeiro", "agenda", "clientes"]) {
        const perm = routes[alt]?.permission;
        if (perm && (await checkPermission(perm).catch(() => false))) {
          if (gen !== navGen) return;
          return navigate(alt);
        }
      }
    }
    alert("Acesso negado");
    return;
  }

  if (gen !== navGen) return;
  await renderRoute(route, gen);
}

/* =========================
   RENDERIZAÇÃO
========================= */


async function renderRoute(route, gen = navGen) {
  if (gen !== navGen) return;
  const overlay = document.getElementById("viewLoadingOverlay");
  if (overlay) {
    overlay.classList.remove("hidden");
    overlay.setAttribute("aria-busy", "true");
  }
  hideAllViews();
  if (gen !== navGen) return;
  showView(route);
  /* Financeiro: definir aba antes de setActive para o menu lateral marcar o subitem certo */
  if (route === "financeiro") {
    const viewEl = document.getElementById("view-financeiro");
    if (viewEl) {
      const tab = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("financeiro_open_tab") : null;
      const allowed = ["visao-geral", "dre", "custo-fixo", "contador", "comissoes", "fechamento"];
      viewEl.dataset.currentTab = allowed.includes(tab) ? tab : "visao-geral";
    }
  }
  setActive(route);
  try {
    await carregarView(route, gen);
  } finally {
    if (gen === navGen && overlay) {
      overlay.classList.add("hidden");
      overlay.setAttribute("aria-busy", "false");
    }
    if (gen === navGen) {
      const main = document.getElementById("mainContent");
      if (main && typeof main.focus === "function") {
        try { main.focus({ preventScroll: true }); } catch (_) { main.focus(); }
      }
    }
  }
  if (gen === navGen) history.pushState({}, "", `#${route}`);
}

/* =========================
   CARREGAR VIEW
========================= */

async function carregarView(viewName, gen = navGen) {
  const config = routes[viewName];
  if (!config?.view) return;

  try {
    // Módulo e CSS da tela em paralelo; o aviso "carregando" cobre a tela até os dois chegarem.
    const [module] = await Promise.all([
      importViewFile(config.view),
      esperarCssDaTela(config.tela || viewName),
    ]);
    if (gen !== navGen) return;

    if (module?.init) {
      await module.init();
    }
    if (gen !== navGen) return;

    if (config?.permission !== null) {
      const notif = await import("../views/notificacoes.views.js").catch(() => null);
      if (notif?.initHeaderNotif && !window.__scNotifBound) {
        notif.initHeaderNotif();
        window.__scNotifBound = true;
      }
      if (notif?.initCopilotPanel && !window.__scCopilotBound) {
        notif.initCopilotPanel();
        window.__scCopilotBound = true;
      }
      if (notif?.updateBadge) await notif.updateBadge();
      await applyCopilotFab();
      if (!window.__scAvisosSync) {
        window.__scAvisosSync = true;
        import("../services/avisos.service.js")
          .then((m) => m.sincronizarAvisosClinica())
          .then(() => notif.updateBadge?.())
          .catch((e) => console.warn("[SPA] avisos", e));
        // Cadastro novo pelo link: confere de tempos em tempos com o app aberto (só com a aba visível).
        setInterval(() => {
          if (document.hidden) return;
          import("../services/avisos.service.js")
            .then((m) => m.avisarLinkCadastro())
            .then((criado) => criado && notif.updateBadge?.())
            .catch(() => {});
        }, INTERVALO_PRE_CADASTRO_MS);
      }
      updateAppIdentity().catch(() => {});
    }
    if (viewName === "dashboard") {
      const idle = typeof requestIdleCallback === "function" ? requestIdleCallback : (fn) => setTimeout(fn, 400);
      idle(() => {
        import("../views/agenda.views.js").catch(() => {});
        import("../views/clientes.views.js").catch(() => {});
        // Telas mais usadas no balcão: CSS já em casa depois que Hoje abriu.
        carregarCssDaTela("agenda");
        carregarCssDaTela("clientes");
        import("../views/crm.views.js").catch(() => {});
      });
    }
  } catch (err) {
    if (gen !== navGen) return;
    console.error("Erro ao carregar view:", err?.message || err, "(view:", viewName, "| arquivo:", config?.view + ")");
    const host = document.getElementById(`view-${viewName}`) || document.getElementById("mainContent");
    if (host) {
      const p = document.createElement("p");
      p.setAttribute("role", "alert");
      p.style.color = "#b91c1c";
      p.textContent = `Não foi possível abrir esta tela (${viewName}). Recarregue com Ctrl+F5. ${err?.message || ""}`;
      host.prepend(p);
    }
  }
}

function paintSidebarBrand(el, name, logoUrl) {
  if (!el) return;
  el.innerHTML = "";
  el.classList.remove("sidebar-logo--img");
  if (logoUrl && /^https?:\/\//i.test(logoUrl)) {
    const img = document.createElement("img");
    img.src = logoUrl;
    img.alt = name;
    img.className = "sidebar-logo-img";
    el.appendChild(img);
    el.classList.add("sidebar-logo--img");
    return;
  }
  const text = document.createElement("span");
  text.className = "sidebar-logo-text";
  text.textContent = name;
  el.appendChild(text);
  const short = document.createElement("span");
  short.className = "sidebar-logo-collapsed";
  short.setAttribute("aria-hidden", "true");
  short.textContent = (name || "S").trim().charAt(0).toUpperCase() || "S";
  el.appendChild(short);
}

/** Atualiza identidade da empresa no sidebar (nome ou logo) e título da página (co-marca). Mostra banner se API falhar. */
async function updateAppIdentity() {
  const el = document.getElementById("sidebarLogo");
  const fallback = el?.dataset.fallback || "SkinClinic";
  const banner = document.getElementById("apiErrorBanner");
  try {
    const { getOrganizationProfile } = await import("../services/organization-profile.service.js");
    const profile = await getOrganizationProfile();
    if (banner) banner.classList.add("hidden");
    if (!profile) {
      if (banner) {
        banner.classList.remove("hidden");
        banner.querySelector(".api-error-banner-text").textContent = "Dados da organização não carregaram (conexão ou configuração). Acesse Configurações ou tente novamente.";
      }
      paintSidebarBrand(el, fallback, "");
      const headerTitle = document.getElementById("mainHeaderTitle");
      if (headerTitle) headerTitle.textContent = "SkinClinic";
      document.title = "SkinClinic";
      return;
    }
    const name = (profile.name || "").trim() || fallback;
    paintSidebarBrand(el, name, profile.logo_url);
    const headerTitle = document.getElementById("mainHeaderTitle");
    if (headerTitle) headerTitle.textContent = name;
    const nomeNoBotao = document.getElementById("btnTrocarClinicaNome");
    if (nomeNoBotao) nomeNoBotao.textContent = name;
    document.title = name && name !== fallback ? `${name} – SkinClinic` : "SkinClinic";
  } catch (_) {
    if (banner) banner.classList.remove("hidden");
    paintSidebarBrand(el, fallback, "");
    const headerTitle = document.getElementById("mainHeaderTitle");
    if (headerTitle) headerTitle.textContent = "SkinClinic";
    document.title = "SkinClinic";
  }
}

/* =========================
   UI HELPERS
========================= */

function hideAllViews() {
  document.querySelectorAll("[data-mapa-anatomico]").forEach((el) => {
    el.closest(".mapa-anatomico")?._mapaAnatomico?.dispose?.();
  });
  document
    .querySelectorAll(".view")
    .forEach((v) => v.classList.add("hidden"));
}

function showView(name) {
  /* Rotas que dividem uma tela (ex.: empresa-clinica → #view-empresa) dizem qual seção mostrar. */
  const tela = routes[name]?.tela || name;
  /* CSS só desta tela (js/css/telas/): começa a baixar já; carregarView espera chegar. */
  carregarCssDaTela(tela);
  const viewEl = document.getElementById("view-" + tela);
  if (viewEl && ROTAS_EMPRESA[name]) viewEl.dataset.secao = ROTAS_EMPRESA[name];
  if (viewEl) viewEl.classList.remove("hidden");
  const contentArea = document.getElementById("mainContent");
  if (contentArea) {
    contentArea.scrollTop = 0;
  }
  const titleEl = document.getElementById("headerViewTitle");
  if (titleEl) {
    // Tela sem título cadastrado: usa o nome do menu, para não ficar o título da tela anterior.
    const doMenu = document.querySelector(`.sidebar [data-view="${name}"] .sidebar-label`)?.textContent?.trim();
    titleEl.textContent = VIEW_TITLES[name] ? t(VIEW_TITLES[name]) : doMenu || "";
  }
  if (viewEl) {
    viewEl.setAttribute("tabindex", "-1");
    viewEl.focus({ preventScroll: true });
  }
}

function setActive(view) {
  marcarBarraAtiva(view);
  document
    .querySelectorAll("[data-view]")
    .forEach((btn) => {
      btn.classList.remove("active");
      if (btn.closest("#financeiroSubmenu")) {
        const viewEl = document.getElementById("view-financeiro");
        const currentTab = viewEl?.dataset?.currentTab || "visao-geral";
        if (view === "financeiro" && btn.dataset.financeiroTab === currentTab) btn.classList.add("active");
      } else if (btn.dataset.view === view) {
        btn.classList.add("active");
      }
    });

  /* Cadastrar: expandir submenu e marcar parent quando em clientes ou team */
  const submenu = document.getElementById("cadastrarSubmenu");
  const btnCadastrar = document.getElementById("btnCadastrar");
  if (submenu && btnCadastrar) {
    if (view === "clientes" || view === "team") {
      submenu.classList.remove("sidebar-submenu--collapsed");
      btnCadastrar.setAttribute("aria-expanded", "true");
      btnCadastrar.classList.add("parent-active");
    } else {
      submenu.classList.add("sidebar-submenu--collapsed");
      btnCadastrar.setAttribute("aria-expanded", "false");
      btnCadastrar.classList.remove("parent-active");
    }
  }

  /* Marketing: expandir submenu e marcar parent quando em marketing ou calendario-conteudo */
  const marketingSubmenu = document.getElementById("marketingSubmenu");
  const btnMarketing = document.getElementById("btnMarketing");
  if (marketingSubmenu && btnMarketing) {
    if (["marketing", "calendario-conteudo", "campanhas"].includes(view)) {
      marketingSubmenu.classList.remove("sidebar-submenu--collapsed");
      btnMarketing.setAttribute("aria-expanded", "true");
      btnMarketing.classList.add("parent-active");
    } else {
      marketingSubmenu.classList.add("sidebar-submenu--collapsed");
      btnMarketing.setAttribute("aria-expanded", "false");
      btnMarketing.classList.remove("parent-active");
    }
  }

  /* Financeiro: expandir submenu e marcar parent quando em financeiro */
  const financeiroSubmenu = document.getElementById("financeiroSubmenu");
  const btnFinanceiro = document.getElementById("btnFinanceiro");
  if (financeiroSubmenu && btnFinanceiro) {
    if (view === "financeiro") {
      financeiroSubmenu.classList.remove("sidebar-submenu--collapsed");
      btnFinanceiro.setAttribute("aria-expanded", "true");
      btnFinanceiro.classList.add("parent-active");
    } else {
      financeiroSubmenu.classList.add("sidebar-submenu--collapsed");
      btnFinanceiro.setAttribute("aria-expanded", "false");
      btnFinanceiro.classList.remove("parent-active");
    }
  }

  const gestaoViews = ["procedimento", "estoque", "pedidos-profissionais", "team", "export", "market-radar", "precificacao-taxas", "auditoria"];
  const intelViews = ["copiloto", "marketing", "calendario-conteudo", "campanhas"];
  const gestaoSub = document.getElementById("gestaoSubmenu");
  const btnGestao = document.getElementById("btnGestao");
  if (gestaoSub && btnGestao) {
    if (gestaoViews.includes(view)) {
      gestaoSub.classList.remove("sidebar-submenu--collapsed");
      btnGestao.setAttribute("aria-expanded", "true");
      btnGestao.classList.add("parent-active");
    } else {
      gestaoSub.classList.add("sidebar-submenu--collapsed");
      btnGestao.setAttribute("aria-expanded", "false");
      btnGestao.classList.remove("parent-active");
    }
  }
  const intelSub = document.getElementById("inteligenciaSubmenu");
  const btnIntel = document.getElementById("btnInteligencia");
  if (intelSub && btnIntel) {
    if (intelViews.includes(view)) {
      intelSub.classList.remove("sidebar-submenu--collapsed");
      btnIntel.setAttribute("aria-expanded", "true");
      btnIntel.classList.add("parent-active");
    } else {
      intelSub.classList.add("sidebar-submenu--collapsed");
      btnIntel.setAttribute("aria-expanded", "false");
      btnIntel.classList.remove("parent-active");
    }
  }
}

/* =========================
   MENU — delegação + preventDefault para clicar sempre ir à view certa
========================= */

let menuLigado = false;
function bindMenu() {
  if (menuLigado) return;
  menuLigado = true;
  document.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-view]");
    if (!el || !el.dataset.view) return;
    e.preventDefault();
    e.stopPropagation();
    if (el.dataset.financeiroTab && typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("financeiro_open_tab", el.dataset.financeiroTab);
    }
    if (el.dataset.crmSection && typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("crm_open_section", el.dataset.crmSection);
    }
    if (el.dataset.openPlanos && typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("sc_open_planos", "1");
    }
    await navigate(el.dataset.view);
  });
}

/** Banner de erro de API: Fechar esconde; Tentar novamente chama updateAppIdentity. */
function bindApiErrorBanner() {
  const banner = document.getElementById("apiErrorBanner");
  const dismiss = banner?.querySelector(".api-error-banner-dismiss");
  const retry = document.getElementById("apiErrorBannerRetry");
  if (dismiss) dismiss.addEventListener("click", () => banner?.classList.add("hidden"));
  if (retry) retry.addEventListener("click", (e) => { e.preventDefault(); updateAppIdentity(); });
}

/** PWA: registro do SW e botão Adicionar à tela (ver initPwa). */
function registerPwaServiceWorker() {
  initPwa();
}

/* Skip link: ao clicar, foca o conteúdo principal (acessibilidade). */
function bindSkipLink() {
  const skip = document.querySelector(".skip-link");
  const main = document.getElementById("mainContent");
  if (!skip || !main) return;
  skip.addEventListener("click", (e) => {
    e.preventDefault();
    main.focus({ preventScroll: false });
    main.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

/* Botão de tema (claro/escuro): só existe no dashboard. */
function bindThemeButton() {
  const btn = document.getElementById("btnTheme");
  if (!btn) return;
  btn.addEventListener("click", () => {
    toggleTheme();
    updateThemeButtonIcon();
  });
}

/* Botão Tutorial do rodapé do menu: abre o passo a passo. Binding aqui garante que funcione mesmo se initTutorial() atrasar. */
function bindTutorialButton() {
  const btn = document.getElementById("btnTutorialIniciar");
  if (!btn) return;
  btn.addEventListener("click", () => {
    import("../ui/tutorial.js")
      .then((m) => m.startTutorial && m.startTutorial(false))
      .catch((err) => console.warn("[SPA] Tutorial", err));
  });
}

function updateThemeButtonIcon() {
  const btn = document.getElementById("btnTheme");
  if (!btn) return;
  const isDark = document.body.classList.contains("dark");
  btn.textContent = isDark ? "☀️" : "🌙";
  btn.setAttribute("title", isDark ? "Tema claro" : "Tema escuro");
  btn.setAttribute("aria-label", isDark ? "Mudar para tema claro" : "Mudar para tema escuro");
}

const SIDEBAR_COLLAPSED_KEY = "skinclinic_sidebar_collapsed";
const SIDEBAR_MOBILE_MQ = "(max-width: 800px)";

function isMobileSidebar() {
  return window.matchMedia(SIDEBAR_MOBILE_MQ).matches;
}

function persistSidebarCollapsed(sidebar) {
  if (isMobileSidebar()) return;
  localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebar.classList.contains("sidebar-collapsed") ? "1" : "0");
}

function syncSidebarBackdrop(sidebar) {
  const backdrop = document.getElementById("sidebarBackdrop");
  if (!backdrop) return;
  const open = isMobileSidebar() && !sidebar.classList.contains("sidebar-collapsed");
  backdrop.hidden = !open;
}

/* Sidebar: abre/fecha (guarda estado no localStorage). Usa delegação para garantir que o clique funcione. */
function bindSidebarToggle() {
  const sidebar = document.getElementById("sidebar");
  if (!sidebar) return;

  if (isMobileSidebar()) {
    sidebar.classList.add("sidebar-collapsed");
  } else if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") {
    sidebar.classList.add("sidebar-collapsed");
  }
  syncSidebarBackdrop(sidebar);

  window.matchMedia(SIDEBAR_MOBILE_MQ).addEventListener("change", () => {
    if (isMobileSidebar()) {
      sidebar.classList.add("sidebar-collapsed");
    } else if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") {
      sidebar.classList.add("sidebar-collapsed");
    } else {
      sidebar.classList.remove("sidebar-collapsed");
    }
    syncSidebarBackdrop(sidebar);
  });

  document.addEventListener("click", (e) => {
    if (e.target.closest("#sidebarOpenMobile")) {
      e.preventDefault();
      e.stopPropagation();
      sidebar.classList.remove("sidebar-collapsed");
      persistSidebarCollapsed(sidebar);
      syncSidebarBackdrop(sidebar);
      return;
    }
    if (e.target.closest("#sidebarBackdrop")) {
      e.preventDefault();
      sidebar.classList.add("sidebar-collapsed");
      persistSidebarCollapsed(sidebar);
      syncSidebarBackdrop(sidebar);
      return;
    }
    const toggle = e.target.closest("#sidebarToggle");
    if (!toggle) return;
    e.preventDefault();
    e.stopPropagation();
    sidebar.classList.toggle("sidebar-collapsed");
    persistSidebarCollapsed(sidebar);
    syncSidebarBackdrop(sidebar);
  });

  sidebar.addEventListener("click", (e) => {
    if (!isMobileSidebar()) return;
    const item = e.target.closest(".sidebar-item");
    if (!item || item.matches(".sidebar-item-parent")) return;
    sidebar.classList.add("sidebar-collapsed");
    syncSidebarBackdrop(sidebar);
  });
}

/* =========================
   LOGOUT
========================= */

function bindLogout() {
  const btn = document.getElementById("btnLogout");
  if (!btn) return;

  btn.addEventListener("click", () => {
    openConfirmModal("Sair?", "Deseja realmente sair da sua conta?", async () => {
      await logout();
      redirect("/index.html");
    });
  });
}

/* =========================
   PUSH
========================= */

async function initPushNotifications() {
  if (!("Notification" in window)) return;

  const perm = await Notification.requestPermission();
  if (perm !== "granted") return;

  const fakeToken = "device-" + Date.now();

  const { saveToken } = await import(
    "../services/push.service.js"
  );

  await saveToken(fakeToken, navigator.userAgent);
}

/* =========================
   BROWSER
========================= */

if (!window.__scSpaNavBound) {
  window.__scSpaNavBound = true;
  window.onpopstate = async () => {
    const hash = location.hash.replace("#", "");
    if (!hash) {
      await navigate("bootstrap");
    } else {
      await navigate(hash);
    }
  };
  window.addEventListener("hashchange", () => {
    const hash = location.hash.replace("#", "").trim();
    if (hash && (routes[hash] || ROTAS_ANTIGAS[hash])) navigate(hash);
  });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
}
