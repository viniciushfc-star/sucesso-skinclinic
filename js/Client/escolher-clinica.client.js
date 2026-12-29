/**
 * Portal: paciente cuja senha vale em mais de uma clínica escolhe em qual entrar e troca depois.
 * A lista só chega aqui depois que a senha conferiu. Cada clínica abre com um token próprio.
 */
import { minhasClinicasPortal, trocarClinicaPortal } from "./client-portal.service.js";
import { iniciaisClinica, logoSeguro } from "../utils/portal-clinica.js";
import { toast } from "./ui/toast.client.js";

/** Marca desta aba: o login valeu em mais de uma clínica (mostra "Trocar de clínica" no topo). */
export const CHAVE_VARIAS = "portal_varias_clinicas";

export function temVariasClinicas() {
  try { return sessionStorage.getItem(CHAVE_VARIAS) === "1"; } catch (_) { return false; }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export function htmlEscolhaClinica(clinicas) {
  return `
    <section class="client-completar-cadastro portal-escolha">
      <h2>Escolha a clínica</h2>
      <p class="client-hint">Sua senha vale em mais de uma clínica. Em qual você quer entrar?</p>
      <div class="clinica-opcoes">
        ${clinicas.map((c) => {
          const logo = logoSeguro(c.logo_url);
          return `<button type="button" class="clinica-opcao" data-clinica-id="${esc(c.id)}"${c.atual ? ' aria-current="true" disabled' : ""}>
            ${logo ? `<img src="${esc(logo)}" alt="" class="clinica-opcao-logo" referrerpolicy="no-referrer">` : `<span class="clinica-opcao-logo" aria-hidden="true">${esc(iniciaisClinica(c.nome))}</span>`}
            <span class="clinica-opcao-texto"><strong>${esc(c.nome || "Clínica")}</strong></span>
            ${c.atual ? '<span class="clinica-opcao-atual">Você está aqui</span>' : ""}
          </button>`;
        }).join("")}
      </div>
      <p class="client-hint">Seus dados e fotos ficam separados em cada clínica.</p>
      <button type="button" class="btn-secondary" data-escolha-voltar>Voltar</button>
    </section>`;
}

export function mostrarEscolhaClinica(appEl, clinicas, { aoEscolher, aoVoltar }) {
  appEl.innerHTML = htmlEscolhaClinica(clinicas);
  const botoes = [...appEl.querySelectorAll("[data-clinica-id]")].filter((b) => !b.disabled);
  botoes.forEach((b) => b.addEventListener("click", async () => {
    botoes.forEach((x) => (x.disabled = true));
    try {
      await aoEscolher(b.dataset.clinicaId);
    } catch (err) {
      toast(err?.message || "Não foi possível abrir esta clínica. Tente de novo.");
      botoes.forEach((x) => (x.disabled = false));
    }
  }));
  appEl.querySelector("[data-escolha-voltar]")?.addEventListener("click", aoVoltar);
}

/** Troca o token e tira da aba o que era da outra clínica (inclusive o token do link no endereço). */
export function assumirClinica(token) {
  for (const chave of Object.keys(sessionStorage)) {
    if (chave !== CHAVE_VARIAS) sessionStorage.removeItem(chave);
  }
  sessionStorage.setItem("client_portal_token", token);
  window.history.replaceState({}, "", window.location.pathname + "#dashboard");
  window.location.reload();
}

export async function abrirTrocaDeClinica(appEl) {
  if (!appEl) return;
  try {
    const clinicas = await minhasClinicasPortal();
    if (!clinicas.some((c) => !c.atual)) {
      toast("Para abrir outra clínica, entre de novo com e-mail e senha.");
      return;
    }
    mostrarEscolhaClinica(appEl, clinicas, {
      aoEscolher: async (id) => assumirClinica(await trocarClinicaPortal(id)),
      aoVoltar: () => window.location.reload(),
    });
  } catch (err) {
    toast(err?.message || "Não foi possível abrir esta clínica. Tente de novo.");
  }
}
