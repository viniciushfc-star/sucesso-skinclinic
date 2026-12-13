/**
 * Portal: clube de assinatura da paciente.
 * Vê os planos da clínica, aceita as condições, autoriza o Pix Automático no banco
 * (QR Code) e pode cancelar quando quiser.
 */
import { toast } from "./ui/toast.client.js";
import { perguntar } from "../ui/pergunta.js";
import { t } from "../i18n/index.js";
import { carregando } from "./ui/icones.client.js";
import { brl, resumoPlano, rotuloStatus, termoAdesao } from "../utils/clube-assinatura.js";

const app = document.getElementById("app");

function esc(s) {
  const div = document.createElement("div");
  div.textContent = s == null ? "" : String(s);
  return div.innerHTML;
}

function token() {
  const t = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("client_portal_token") : null;
  if (!t) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  return t;
}

/** Chama /api/clube-portal. acao: "ver" | "assinar" | "cancelar". */
export async function clubePortal(acao, corpo = {}) {
  const { getApiBase } = await import("../core/api-base.js");
  const res = await fetch(`${getApiBase()}/api/clube-portal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...corpo, token: token(), acao }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível carregar o clube.");
    err.precisaCpf = !!json.precisa_cpf;
    throw err;
  }
  return json;
}

export async function init() {
  app.innerHTML = carregando("Carregando o clube…");
  let d;
  try {
    d = await clubePortal("ver");
  } catch (err) {
    app.innerHTML = `<section class="client-header"><h2>Clube</h2><p class="client-hint">${esc(err.message)}</p></section>`;
    return;
  }
  desenhar(d);
}

export function destroy() {}

function voltar() {
  return '<button type="button" class="btn-secondary" id="clubeVoltar">Voltar</button>';
}

function ligarVoltar() {
  document.getElementById("clubeVoltar")?.addEventListener("click", () => { window.location.hash = "#dashboard"; });
}

function desenhar(d) {
  const a = d.assinatura;
  if (a) return desenharAssinatura(d, a);
  if (!d.disponivel || !d.planos.length) {
    app.innerHTML = `<section class="client-header"><h2>Clube</h2><p class="client-hint">A clínica ainda não tem planos de assinatura.</p>${voltar()}</section>`;
    ligarVoltar();
    return;
  }
  app.innerHTML = `
    <section class="client-header"><h2>Clube ${esc(d.clinica)}</h2>
      <p class="client-hint">Assine um plano mensal e aproveite as sessões incluídas e os descontos. Cancele quando quiser.</p></section>
    <ul class="clube-portal-planos">
      ${d.planos.map((p) => `
        <li class="clube-portal-plano">
          <h3>${esc(p.nome)}</h3>
          <p><strong>${brl(p.valor_mensal)}/mês</strong></p>
          <p class="client-hint">${esc(resumoPlano(p))}</p>
          ${p.descricao ? `<p class="client-hint">${esc(p.descricao)}</p>` : ""}
          <button type="button" class="btn-primary" data-plano="${esc(p.id)}">Quero assinar</button>
        </li>`).join("")}
    </ul>
    ${voltar()}`;
  ligarVoltar();
  app.querySelectorAll("[data-plano]").forEach((b) => b.addEventListener("click", () => aceite(d, d.planos.find((p) => p.id === b.dataset.plano))));
}

function aceite(d, plano) {
  app.innerHTML = `
    <section class="client-header"><h2>${esc(plano.nome)}</h2>
      <p class="client-hint">${esc(termoAdesao({ plano, clinica: d.clinica || "a clínica" }))}</p></section>
    <section class="clube-portal-aceite">
      ${d.tem_cpf ? "" : '<label>Seu CPF (o banco pede para o Pix Automático)<input type="text" id="clubeCpf" inputmode="numeric" maxlength="14"></label>'}
      <label class="clube-portal-check"><input type="checkbox" id="clubeAceite"> Li e aceito as condições do clube.</label>
      <button type="button" class="btn-primary" id="clubeAssinar" disabled>Continuar para o pagamento</button>
      <button type="button" class="btn-secondary" id="clubeVoltarPlanos">Voltar</button>
    </section>`;
  const ok = document.getElementById("clubeAceite");
  const btn = document.getElementById("clubeAssinar");
  ok.addEventListener("change", () => { btn.disabled = !ok.checked; });
  document.getElementById("clubeVoltarPlanos").addEventListener("click", () => desenhar(d));
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const r = await clubePortal("assinar", { plano_id: plano.id, aceite: true, cpf: document.getElementById("clubeCpf")?.value || "" });
      toast("Falta só autorizar no app do seu banco.");
      desenharAssinatura({ ...d, teste: r.teste }, r.assinatura);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  });
}

function desenharAssinatura(d, a) {
  const st = rotuloStatus(a.status);
  const pend = a.status === "pendente";
  app.innerHTML = `
    <section class="client-header"><h2>${esc(a.plano?.nome || "Meu clube")}</h2>
      <p><span class="clube-st ${st.classe}">${esc(st.texto)}</span> · ${brl(a.valor_mensal)}/mês</p></section>
    ${pend && a.copia_e_cola ? `
      <section class="clube-portal-pix">
        <p><strong>Para ativar:</strong> abra o app do seu banco, escolha Pix › Ler QR Code (ou Pix Copia e Cola) e autorize o Pix Automático. A primeira mensalidade é paga agora; as próximas saem sozinhas todo mês.</p>
        ${a.qr_base64 ? `<img class="cobranca-pix-qr" alt="QR Code do Pix Automático" src="data:image/png;base64,${esc(a.qr_base64)}">` : ""}
        <textarea readonly rows="3" class="clube-copia">${esc(a.copia_e_cola)}</textarea>
        <button type="button" class="btn-secondary" id="clubeCopiar">Copiar código</button>
        ${d.teste ? '<p class="client-hint">Modo de teste: nenhum valor é cobrado de verdade.</p>' : ""}
      </section>` : ""}
    ${a.link_pagamento ? `<p class="client-hint">Pague a mensalidade por este <a href="${esc(a.link_pagamento)}" target="_blank" rel="noopener">link</a>.</p>` : ""}
    ${a.status === "atrasada" ? '<p class="client-hint">Sua mensalidade está em aberto. Se precisar, fale com a clínica.</p>' : ""}
    ${a.creditos?.length ? `<section><h3>Suas sessões</h3><ul>${a.creditos.map((c) => `<li>${esc(c.nome)}: ${c.disponivel} disponível${c.disponivel === 1 ? "" : "s"}</li>`).join("")}</ul></section>` : ""}
    <section class="clube-portal-acoes">
      <button type="button" class="btn-secondary" id="clubeCancelar">Cancelar assinatura</button>
      ${voltar()}
    </section>`;
  ligarVoltar();
  document.getElementById("clubeCopiar")?.addEventListener("click", () => navigator.clipboard?.writeText(a.copia_e_cola).then(() => toast("Código copiado.")));
  document.getElementById("clubeCancelar").addEventListener("click", async () => {
    const ok = await perguntar({
      titulo: t("Cancelar sua assinatura?"),
      texto: t("As próximas mensalidades não serão cobradas."),
      opcoes: [
        { valor: true, rotulo: t("Sim, cancelar assinatura"), principal: true },
        { valor: false, rotulo: t("Manter a assinatura") },
      ],
    });
    if (!ok) return;
    try {
      await clubePortal("cancelar", { assinatura_id: a.id });
      toast("Assinatura cancelada. A clínica foi avisada.");
      init();
    } catch (err) {
      toast(err.message);
    }
  });
}

/** Botão "Clube" no painel do portal, só quando a clínica tem planos ou a paciente assina. */
export async function botaoClubeNoPainel() {
  let d;
  try {
    d = await clubePortal("ver");
  } catch {
    return;
  }
  if (!d.assinatura && !(d.disponivel && d.planos.length)) return;
  const acoes = document.querySelector(".portal-acoes-grid");
  if (!acoes || document.getElementById("btnClubePortal")) return;
  const { icone } = await import("./ui/icones.client.js");
  acoes.insertAdjacentHTML("beforeend", `<button type="button" id="btnClubePortal" class="portal-acao">${icone("check")}<span>${d.assinatura ? "Meu clube" : "Clube de assinatura"}</span></button>`);
  document.getElementById("btnClubePortal").addEventListener("click", () => { window.location.hash = "#clube"; });
}
