/**
 * Anamnese à distância — a paciente preenche a ficha no portal; a clínica vê no prontuário.
 * Em etapas: escolhe a área, responde poucas perguntas por tela (Sim/Não com um toque)
 * e envia na última. As respostas ficam na página ao voltar e avançar.
 */
import { submitAnamneseByToken, listAnamnesePortalByToken } from "./client-portal.service.js";
import { toast } from "./ui/toast.client.js";
import { PORTAL_FUNCAO_OPCOES, etapasDaFichaPortal } from "../constants/anamnese-portal-ficha.js";
import { data as fmtData } from "../utils/formato.js";

const app = document.getElementById("app");

export async function init() {
  renderEscolherArea();
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Sim/Não em botões sobre um <select> escondido (o valor enviado continua o mesmo). */
function simNaoHtml(id, c) {
  const complemento = c.type === "sim_nao_complement"
    ? `<input type="text" id="${id}_complement" data-ficha-key="${c.key}_complement" class="portal-sn-complemento" placeholder="${escapeHtml(c.complementPlaceholder || "Qual?")}" hidden>`
    : "";
  return `<div class="portal-campo portal-campo--sn">
    <span class="portal-sn-pergunta" id="${id}_rotulo">${escapeHtml(c.label)}</span>
    <div class="portal-sn" role="radiogroup" aria-labelledby="${id}_rotulo">
      <button type="button" class="portal-sn-btn" data-sn-para="${id}" data-sn-valor="sim" role="radio" aria-checked="false">Sim</button>
      <button type="button" class="portal-sn-btn" data-sn-para="${id}" data-sn-valor="nao" role="radio" aria-checked="false">Não</button>
    </div>
    <select id="${id}" data-ficha-key="${c.key}" class="portal-sn-select" tabindex="-1" aria-hidden="true"><option value=""></option><option value="sim">Sim</option><option value="nao">Não</option></select>
    ${complemento}
  </div>`;
}

function campoHtml(c) {
  const id = "portal_ficha_" + c.key;
  if (c.type === "sim_nao" || c.type === "sim_nao_complement") return simNaoHtml(id, c);
  if (c.type === "select") {
    const opts = (c.options || []).filter((o) => !o.legado).map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join("");
    return `<div class="portal-campo"><label for="${id}">${escapeHtml(c.label)}</label><select id="${id}" data-ficha-key="${c.key}"><option value="">—</option>${opts}</select></div>`;
  }
  if (c.type === "textarea") {
    return `<div class="portal-campo"><label for="${id}">${escapeHtml(c.label)}</label><textarea id="${id}" data-ficha-key="${c.key}" rows="3" placeholder="${escapeHtml(c.placeholder || "")}"></textarea></div>`;
  }
  return `<div class="portal-campo"><label for="${id}">${escapeHtml(c.label)}</label><input type="text" id="${id}" data-ficha-key="${c.key}" placeholder="${escapeHtml(c.placeholder || "")}"></div>`;
}

function barraEtapas(n, total, titulo) {
  return `<div class="portal-etapas" role="progressbar" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${n}" aria-label="Etapa ${n} de ${total}">
    <div class="portal-etapas-barra"><span style="width:${Math.round((n / total) * 100)}%"></span></div>
    <p class="portal-etapas-texto">Etapa ${n} de ${total} · ${escapeHtml(titulo)}</p>
  </div>`;
}

function collectFicha(etapas) {
  const ficha = {};
  for (const c of etapas.flatMap((e) => e.campos)) {
    const el = app.querySelector(`[data-ficha-key="${c.key}"]`);
    const val = (el?.value || "").trim();
    if (val) ficha[c.key] = val;
    if (c.type === "sim_nao_complement" && val === "sim") {
      const extra = (app.querySelector(`[data-ficha-key="${c.key}_complement"]`)?.value || "").trim();
      if (extra) ficha[c.key + "_complement"] = extra;
    }
  }
  return ficha;
}

async function renderEscolherArea() {
  if (!app) return;
  let historico = [];
  try {
    historico = await listAnamnesePortalByToken();
  } catch (_) {
    historico = [];
  }
  const histHtml = historico.length
    ? `<h3>Já enviadas</h3><ul class="portal-anamnese-hist">${historico
        .map((h) => `<li>${escapeHtml(fmtData(new Date(h.created_at)))} · ${escapeHtml(h.funcao_nome || h.funcao_slug)}</li>`)
        .join("")}</ul>`
    : "";
  app.innerHTML = `
    <section class="client-header">
      <h2>Ficha antes da consulta</h2>
      <p class="client-hint">Leva poucos minutos. A clínica recebe no seu prontuário e confere com você na consulta.</p>
      <p><a href="#dashboard">← Voltar ao painel</a></p>
    </section>
    <section class="portal-anamnese">
      <p class="portal-anamnese-pergunta">Sobre o que é a sua consulta?</p>
      <div class="portal-areas">
        ${PORTAL_FUNCAO_OPCOES.map((o) => `<button type="button" class="portal-area-btn" data-area="${escapeHtml(o.slug)}">${escapeHtml(o.label)}</button>`).join("")}
      </div>
      ${histHtml}
    </section>
  `;
  app.querySelectorAll(".portal-area-btn").forEach((b) => b.addEventListener("click", () => renderFicha(b.dataset.area)));
}

function renderFicha(slug) {
  const etapas = etapasDaFichaPortal(slug);
  const area = PORTAL_FUNCAO_OPCOES.find((o) => o.slug === slug)?.label || "";
  const total = etapas.length;
  app.innerHTML = `
    <section class="client-header">
      <h2>Ficha · ${escapeHtml(area)}</h2>
      <p class="client-hint">Responda o que souber. Isso não substitui a avaliação na clínica.</p>
    </section>
    <section class="portal-anamnese">
      ${etapas
        .map((e, i) => `<div class="portal-etapa" data-etapa="${i}"${i ? " hidden" : ""}>
          ${barraEtapas(i + 1, total, e.titulo)}
          ${e.campos.map(campoHtml).join("")}
          ${i === total - 1 ? `<div class="portal-campo"><label for="portalAnamneseObs">Mais alguma coisa que a clínica deva saber? (opcional)</label><textarea id="portalAnamneseObs" rows="3"></textarea></div>` : ""}
          <div class="portal-etapa-acoes">
            <button type="button" class="btn-secondary" data-voltar>${i ? "Voltar" : "Trocar a área"}</button>
            ${i < total - 1
              ? `<button type="button" class="btn-primary" data-avancar>Continuar</button>`
              : `<button type="button" class="btn-primary" id="btnEnviarAnamnesePortal">Enviar para a clínica</button>`}
          </div>
        </div>`)
        .join("")}
    </section>
  `;

  const mostrar = (i) => {
    app.querySelectorAll(".portal-etapa").forEach((el) => { el.hidden = Number(el.dataset.etapa) !== i; });
    app.querySelector(`.portal-etapa[data-etapa="${i}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  app.querySelectorAll(".portal-etapa").forEach((el) => {
    const i = Number(el.dataset.etapa);
    el.querySelector("[data-voltar]")?.addEventListener("click", () => (i ? mostrar(i - 1) : renderEscolherArea()));
    el.querySelector("[data-avancar]")?.addEventListener("click", () => mostrar(i + 1));
  });

  // Sim/Não: toca para marcar, toca de novo para desmarcar; "Qual?" só aparece no Sim.
  // Ligado uma vez só: a tela é redesenhada ao trocar de área.
  if (!app._snLigado) app._snLigado = true, app.addEventListener("click", (e) => {
    const b = e.target.closest?.(".portal-sn-btn");
    if (!b) return;
    const sel = document.getElementById(b.dataset.snPara);
    if (!sel) return;
    sel.value = sel.value === b.dataset.snValor ? "" : b.dataset.snValor;
    b.parentElement.querySelectorAll(".portal-sn-btn").forEach((x) => {
      const on = x.dataset.snValor === sel.value;
      x.classList.toggle("is-on", on);
      x.setAttribute("aria-checked", String(on));
    });
    const comp = document.getElementById(`${b.dataset.snPara}_complement`);
    if (comp) {
      comp.hidden = sel.value !== "sim";
      if (!comp.hidden) comp.focus();
    }
  });

  document.getElementById("btnEnviarAnamnesePortal").onclick = async (ev) => {
    const btn = ev.currentTarget;
    const ficha = collectFicha(etapas);
    if (!Object.keys(ficha).length) {
      toast("Responda pelo menos uma pergunta antes de enviar.");
      return;
    }
    const obs = document.getElementById("portalAnamneseObs")?.value || "";
    btn.disabled = true;
    try {
      await submitAnamneseByToken({ funcao_slug: slug, ficha, observacoes: obs });
      app.innerHTML = `
        <section class="client-header">
          <h2>Ficha enviada</h2>
          <p class="client-hint">Obrigada! A clínica já pode ver suas respostas e vai conferir com você na consulta.</p>
        </section>
        <section class="portal-anamnese">
          <a href="#dashboard" class="btn-primary">Voltar ao início</a>
        </section>`;
    } catch (err) {
      console.error("[PORTAL ANAMNESE]", err);
      toast(err?.message || "Não foi possível enviar agora. Tente de novo em instantes.");
      btn.disabled = false;
    }
  };
}
