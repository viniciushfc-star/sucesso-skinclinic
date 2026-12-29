/**
 * Topo do portal: logo (ou iniciais) e nome da clínica, com atalho "Falar com a clínica".
 * Sem o SQL do topo, o portal continua igual (topo fica escondido).
 */

import { getClinicaByToken } from "./client-portal.service.js";
import { abrirTrocaDeClinica, temVariasClinicas } from "./escolher-clinica.client.js";
import { icone } from "./ui/icones.client.js";
import { iniciaisClinica as iniciais, linkWhatsApp, logoSeguro } from "../utils/portal-clinica.js";

function esc(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}

export async function renderTopoPortal() {
  const el = document.getElementById("portalTopo");
  if (!el) return;
  const c = await getClinicaByToken().catch(() => null);
  if (!c?.nome) {
    el.hidden = true;
    return;
  }
  const logo = logoSeguro(c.logo_url);
  const wa = linkWhatsApp(c.telefone);
  el.innerHTML = `
    <a href="#dashboard" class="portal-topo-marca" aria-label="Início — ${esc(c.nome)}">
      ${logo ? `<img src="${esc(logo)}" alt="" class="portal-topo-logo" referrerpolicy="no-referrer">` : `<span class="portal-topo-iniciais" aria-hidden="true">${esc(iniciais(c.nome))}</span>`}
      <span class="portal-topo-nome">${esc(c.nome)}</span>
    </a>
    ${wa ? `<a class="portal-topo-falar" href="${esc(wa)}" target="_blank" rel="noopener">${icone("telefone", { tamanho: 18 })}<span>Falar com a clínica</span></a>` : ""}
    ${temVariasClinicas() ? `<button type="button" class="portal-topo-falar" id="portalTrocarClinica">Trocar de clínica</button>` : ""}
  `;
  el.hidden = false;
  el.querySelector("#portalTrocarClinica")?.addEventListener("click", () => abrirTrocaDeClinica(document.getElementById("app")));
  // Logo quebrado vira iniciais (endereço digitado errado não deixa buraco no topo).
  el.querySelector(".portal-topo-logo")?.addEventListener("error", (e) => {
    e.target.replaceWith(Object.assign(document.createElement("span"), { className: "portal-topo-iniciais", textContent: iniciais(c.nome) }));
  });
}
