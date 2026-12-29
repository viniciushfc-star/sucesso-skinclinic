/**
 * Topo do app para quem está em mais de uma clínica:
 * botão com o nome da clínica atual (só com duas ou mais) e aviso de convite pendente.
 */
import { getActiveOrg, acceptInviteAndSetActive } from "../core/org.js";
import { getSession } from "../core/auth.js";
import { listarMinhasClinicas, trocarDeClinica, vigiarTrocaEmOutraAba } from "../core/clinicas.js";
import { getPendingInvites } from "../services/invite.service.js";
import { audit } from "../services/audit.service.js";
import { inviteRoleLabel } from "../core/permissions.map.js";
import { userFacingError } from "../core/errors.js";
import { iniciaisClinica, logoSeguro } from "../utils/portal-clinica.js";
import { t } from "../i18n/index.js";
import { openModal } from "./modal.js";
import { toast } from "./toast.js";

const HORAS_DEPOIS = 24;
const chaveDepois = (id) => `convite_depois:${id}`;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** "Depois" vale um dia: o convite volta a aparecer, sem insistir a cada tela. */
export function conviteAdiado(id, agora = Date.now()) {
  try {
    return agora - (Number(localStorage.getItem(chaveDepois(id))) || 0) < HORAS_DEPOIS * 3600000;
  } catch (_) {
    return false;
  }
}

function adiarConvite(id) {
  try { localStorage.setItem(chaveDepois(id), String(Date.now())); } catch (_) {}
}

export function htmlListaClinicas(clinicas, atual, convites = []) {
  const marca = (c) => {
    const logo = logoSeguro(c.logo_url);
    return logo
      ? `<img src="${esc(logo)}" alt="" class="clinica-opcao-logo" referrerpolicy="no-referrer">`
      : `<span class="clinica-opcao-logo" aria-hidden="true">${esc(iniciaisClinica(c.nome))}</span>`;
  };
  return `
    <div class="clinica-opcoes">
      ${clinicas.map((c) => `
        <button type="button" class="clinica-opcao" data-clinica-id="${esc(c.id)}"${c.id === atual ? ' aria-current="true" disabled' : ""}>
          ${marca(c)}
          <span class="clinica-opcao-texto"><strong>${esc(c.nome)}</strong><small>${esc(t(inviteRoleLabel(c.papel)))}</small></span>
          ${c.id === atual ? `<span class="clinica-opcao-atual">${esc(t("Você está aqui"))}</span>` : ""}
        </button>`).join("")}
    </div>
    ${convites.length ? `<h4>${esc(t("Convites para você"))}</h4><div class="clinica-opcoes">${convites.map((c) => `
        <button type="button" class="clinica-opcao" data-convite-id="${esc(c.id)}">
          ${marca({ nome: c.organization_name, logo_url: c.logo_url })}
          <span class="clinica-opcao-texto"><strong>${esc(c.organization_name)}</strong><small>${esc(t(inviteRoleLabel(c.role)))}</small></span>
          <span class="clinica-opcao-atual">${esc(t("Entrar na clínica"))}</span>
        </button>`).join("")}</div>` : ""}`;
}

/** Cobre a tela da clínica anterior enquanto a outra abre. Devolve a função que descobre. */
function cobrirTela() {
  const capa = document.createElement("div");
  capa.className = "clinica-trocando";
  capa.setAttribute("role", "status");
  capa.textContent = t("Abrindo a clínica…");
  document.body.appendChild(capa);
  return () => capa.remove();
}

async function abrirClinica(id) {
  const descobrir = cobrirTela();
  try {
    await trocarDeClinica(id);
  } catch (err) {
    descobrir();
    toast(userFacingError(err, "Não foi possível abrir esta clínica. Tente de novo."), "error");
  }
}

async function entrarPeloConvite(convite) {
  const descobrir = cobrirTela();
  const antes = getActiveOrg();
  try {
    await acceptInviteAndSetActive(convite);
    await audit({
      action: "team.accept_invite",
      tableName: "organization_invites",
      recordId: convite.id,
      permissionUsed: "team:invite",
      metadata: { org_id: convite.org_id, role_assigned: convite.role, invited_email: convite.email || null },
    });
    await trocarDeClinica(convite.org_id);
  } catch (err) {
    if (getActiveOrg() !== antes) {
      // Já entrou na clínica nova: a tela de trás é da anterior e não pode voltar.
      window.location.reload();
      return;
    }
    descobrir();
    toast(userFacingError(err, "Não foi possível aceitar o convite."), "error");
  }
}

function mostrarBotao(clinicas, convites) {
  const btn = document.getElementById("btnTrocarClinica");
  const atual = clinicas.find((c) => c.id === getActiveOrg());
  if (!btn || clinicas.length < 2) return;
  const nome = document.getElementById("btnTrocarClinicaNome");
  if (nome) nome.textContent = atual?.nome || t("Escolher clínica");
  btn.hidden = false;
  document.getElementById("mainHeaderTitle")?.classList.add("sr-only");
  btn.onclick = () => {
    openModal(t("Trocar de clínica"), htmlListaClinicas(clinicas, getActiveOrg(), convites), () => {}, null, { hideSubmit: true });
    const campos = document.getElementById("modalFields");
    campos?.querySelectorAll("[data-clinica-id]").forEach((b) => (b.onclick = () => abrirClinica(b.dataset.clinicaId)));
    campos?.querySelectorAll("[data-convite-id]").forEach((b) => {
      b.onclick = () => entrarPeloConvite(convites.find((c) => c.id === b.dataset.conviteId));
    });
  };
}

function mostrarConvite(convites) {
  const el = document.getElementById("avisoConvite");
  if (!el) return;
  const convite = convites.find((c) => !conviteAdiado(c.id));
  el.hidden = !convite;
  if (!convite) return;
  el.innerHTML = `
    <p>${esc(t("Você recebeu um convite para a equipe de"))} <strong>${esc(convite.organization_name)}</strong> (${esc(t(inviteRoleLabel(convite.role)))}).
      <span>${esc(t("Você continua na clínica atual e pode trocar quando quiser."))}</span></p>
    <div class="aviso-convite-acoes">
      <button type="button" class="btn-primary" id="btnConviteEntrar">${esc(t("Entrar na clínica"))}</button>
      <button type="button" class="btn-secondary" id="btnConviteDepois">${esc(t("Depois"))}</button>
    </div>`;
  el.querySelector("#btnConviteEntrar").onclick = () => entrarPeloConvite(convite);
  el.querySelector("#btnConviteDepois").onclick = () => {
    adiarConvite(convite.id);
    mostrarConvite(convites);
  };
}

export async function iniciarClinicas() {
  if (!document.getElementById("btnTrocarClinica")) return;
  vigiarTrocaEmOutraAba();
  const email = (await getSession())?.user?.email;
  if (!email) return;
  const [clinicas, convites] = await Promise.all([
    listarMinhasClinicas().catch(() => []),
    getPendingInvites(email).catch(() => []),
  ]);
  // Sem clínica nenhuma, quem cuida do convite é a abertura do app.
  if (!clinicas.length) return;
  const novos = convites.filter((c) => !clinicas.some((k) => k.id === c.org_id));
  mostrarBotao(clinicas, novos);
  mostrarConvite(novos);
}
