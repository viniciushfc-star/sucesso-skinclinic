/**
 * Barra fixa embaixo no celular (relatório de UX, item 19).
 * O HTML está em dashboard.html (#barraCelular); aqui: permissões, botão aceso,
 * folha "+" e esconder com teclado aberto. No computador a barra fica escondida pelo CSS.
 */
import { checkPermission } from "../core/permissions.js";
import { recursoDisponivel } from "../core/regiao.js";
import { t } from "../i18n/index.js";
import { ITENS_BARRA, BARRA_MEDIA, itensVisiveis, acoesVisiveis, itemAtivo } from "../utils/barra-celular.js";
import { estaNoMenuPrincipal } from "./menu-funcao.js";

let navegar = null;
let ligada = false;
let rotaAtual = "";
/** Permissões já lidas (a folha "+" usa as mesmas). */
let permissoes = {};

const pode = (p) => !!permissoes[p];

function barra() {
  return typeof document !== "undefined" ? document.getElementById("barraCelular") : null;
}

/** Liga a barra (uma vez). `navigate` vem do SPA. */
export function iniciarBarraCelular({ navigate } = {}) {
  const el = barra();
  if (!el) return;
  if (navigate) navegar = navigate;
  if (ligada) return;
  ligada = true;
  document.body.classList.add("tem-barra-celular");

  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-barra-rota]");
    if (btn) {
      e.preventDefault();
      navegar?.(btn.dataset.barraRota);
      return;
    }
    if (e.target.closest("#barraCelularMais")) {
      e.preventDefault();
      abrirFolhaMais();
    }
  });

  ligarTeclado();
}

/** Mostra só os botões que a pessoa pode usar. Chamado junto com as permissões do menu. */
export async function atualizarBarraCelular() {
  const el = barra();
  if (!el) return;
  const lista = new Set(ITENS_BARRA.map((i) => i.permissao));
  ["agenda:manage", "clientes:manage", "clientes:edit", "financeiro:manage"].forEach((p) => lista.add(p));
  const lidas = await Promise.all(
    [...lista].map(async (p) => [p, await checkPermission(p).catch(() => false)])
  );
  permissoes = Object.fromEntries(lidas);

  const visiveis = new Set(itensVisiveis(pode, estaNoMenuPrincipal).map((i) => i.id));
  el.querySelectorAll("[data-barra-item]").forEach((btn) => {
    btn.closest("li").hidden = !visiveis.has(btn.dataset.barraItem);
  });
  const mais = document.getElementById("barraCelularMais");
  if (mais) mais.closest("li").hidden = acoesVisiveis(pode, recursoDisponivel, estaNoMenuPrincipal).length === 0;
  el.dataset.itens = String(el.querySelectorAll("li:not([hidden])").length);
  el.hidden = visiveis.size === 0;
  marcarBarraAtiva(rotaAtual);
}

/** Acende o botão da tela aberta (classe + aria-current). */
export function marcarBarraAtiva(rota) {
  rotaAtual = rota || "";
  const el = barra();
  if (!el) return;
  const ativo = itemAtivo(rotaAtual);
  el.querySelectorAll("[data-barra-item]").forEach((btn) => {
    const sim = btn.dataset.barraItem === ativo;
    btn.classList.toggle("barra-celular-item--ativo", sim);
    if (sim) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

/* ---------- Folha "+": ações rápidas ---------- */

const ICONES_ACAO = {
  "novo-horario": '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/>',
  "nova-paciente": '<circle cx="10" cy="8" r="4"/><path d="M3 20.5c.8-4 3.6-6.5 7-6.5 1.6 0 3 .5 4.2 1.4M18 14v6M15 17h6"/>',
  "cobrar-pix": '<path d="M12 3l9 9-9 9-9-9z"/><path d="M8.5 12h7"/>',
};

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function abrirFolhaMais() {
  const acoes = acoesVisiveis(pode, recursoDisponivel, estaNoMenuPrincipal);
  if (!acoes.length) return;
  document.getElementById("barraFolhaMais")?.remove();
  const d = document.createElement("dialog");
  d.id = "barraFolhaMais";
  d.className = "barra-folha";
  d.setAttribute("aria-labelledby", "barraFolhaTitulo");
  d.innerHTML = `
    <h2 class="barra-folha-titulo" id="barraFolhaTitulo">${esc(t("Ações rápidas"))}</h2>
    <ul class="barra-folha-lista">
      ${acoes
        .map(
          (a) => `<li><button type="button" class="barra-folha-acao" data-acao="${a.id}">
        <svg class="sc-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES_ACAO[a.id] || ""}</svg>
        <span>${esc(t(a.rotulo))}</span></button></li>`
        )
        .join("")}
    </ul>
    <button type="button" class="btn-secondary barra-folha-fechar">${esc(t("Fechar"))}</button>`;
  document.body.appendChild(d);

  const fechar = () => {
    if (d.open) d.close();
    d.remove();
    document.getElementById("barraCelularMais")?.setAttribute("aria-expanded", "false");
    document.getElementById("barraCelularMais")?.focus?.();
  };
  d.addEventListener("cancel", (e) => {
    e.preventDefault();
    fechar();
  });
  // Toque fora da folha (no fundo escuro) fecha.
  d.addEventListener("click", (e) => {
    if (e.target === d) fechar();
  });
  d.querySelector(".barra-folha-fechar").onclick = fechar;
  d.querySelectorAll("[data-acao]").forEach((btn) => {
    btn.onclick = () => {
      fechar();
      executarAcao(btn.dataset.acao);
    };
  });
  document.getElementById("barraCelularMais")?.setAttribute("aria-expanded", "true");
  d.showModal();
}

/** Abre a ação. As telas leem o pedido no sessionStorage ao abrir (mesmo jeito do "agendaPrefillClientId"). */
export async function executarAcao(id) {
  if (id === "novo-horario") {
    sessionStorage.setItem("agendaAbrirNovo", "1");
    await navegar?.("agenda");
    return;
  }
  if (id === "nova-paciente") {
    sessionStorage.setItem("clientesAbrirNovo", "1");
    await navegar?.("clientes");
    return;
  }
  if (id === "cobrar-pix") {
    if (!recursoDisponivel("pix") || !pode("financeiro:manage")) return;
    const [{ statusPix }, { abrirCobrancaPix }, { toast }] = await Promise.all([
      import("../services/pagamento-app.service.js"),
      import("../views/cobranca-pix.js"),
      import("./toast.js"),
    ]);
    const pix = await statusPix().catch(() => ({ pix_ativo: false }));
    if (!pix?.pix_ativo) {
      toast(t("O Pix do app ainda não está ligado. A dona liga em Configurações → Empresa → Receber pagamentos."));
      return;
    }
    const pago = await abrirCobrancaPix({ teste: !!pix.pix_teste });
    if (pago) toast(t("Pix recebido. Já entrou no financeiro."));
  }
}

/* ---------- Teclado aberto: a barra some ---------- */

function ehCampoDeTexto(el) {
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName !== "INPUT") return false;
  return !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/i.test(el.type || "");
}

function ligarTeclado() {
  const mq = window.matchMedia?.(BARRA_MEDIA);
  const marcar = (aberto) => document.body.classList.toggle("teclado-aberto", !!aberto && !!mq?.matches);
  document.addEventListener("focusin", (e) => {
    if (ehCampoDeTexto(e.target)) marcar(true);
  });
  document.addEventListener("focusout", () => {
    // Espera o foco ir para o próximo campo antes de mostrar a barra de novo.
    setTimeout(() => marcar(ehCampoDeTexto(document.activeElement)), 50);
  });
  // Teclado que fica aberto sem foco num campo (alguns Android): a tela visível encolhe muito.
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener("resize", () => {
      const encolheu = window.innerHeight - vv.height > 150;
      marcar(encolheu || ehCampoDeTexto(document.activeElement));
    });
  }
}
