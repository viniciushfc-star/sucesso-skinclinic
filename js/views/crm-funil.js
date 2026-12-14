/**
 * Chamar de volta → Funil de vendas: leads por etapa, retorno do dia,
 * histórico de contatos, motivo de perda, conversão em paciente e relatório.
 * O sistema não manda mensagem sozinho: WhatsApp abre pronto para revisar.
 */
import { avisoConfiguracao, mensagemDeErro } from "../core/errors.js";
import { toast, toastErro } from "../ui/toast.js";
import { dinheiro } from "../utils/formato.js";
import { perguntar } from "../ui/pergunta.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js";
import { getOrganizationProfile } from "../services/organization-profile.service.js";
import { getTodayLocal } from "../services/metrics.service.js";
import {
  SQL_FUNIL,
  atualizarLead,
  converterEmPaciente,
  criarLead,
  listContatos,
  listLeads,
  moverEtapa,
  registrarContato,
} from "../services/funil-vendas.service.js";
import {
  CANAIS_CONTATO,
  ETAPAS_FUNIL,
  LEAD_ORIGENS,
  MOTIVOS_PERDA,
  followupsDoDia,
  labelEtapa,
  labelMotivoPerda,
  leadsSemFollowup,
  linkWhatsapp,
  proximaEtapa,
  relatorioFunil,
  textoFollowup,
} from "../utils/funil-vendas.js";
import { labelOrigemLead } from "../utils/crm-origem.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const brl = (n) => dinheiro(n);
const dataBr = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join("/");

const estado = { lista: [], etapa: "novo", clinica: "", ligado: false, editando: null, periodo: 90 };

function hoje() {
  try {
    return getTodayLocal();
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function somarDias(iso, dias) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

export async function initFunil() {
  const root = document.getElementById("crmFunil");
  if (!root) return;
  if (!estado.ligado) {
    estado.ligado = true;
    prepararForm();
    ligarEventos(root);
  }
  await carregar();
}

async function carregar() {
  const listaEl = document.getElementById("funilLista");
  if (listaEl) listaEl.innerHTML = carregandoHtml("Carregando funil…");
  try {
    const [{ lista, semTabela }, perfil] = await Promise.all([
      listLeads(),
      estado.clinica ? null : getOrganizationProfile().catch(() => null),
    ]);
    if (perfil?.name) estado.clinica = perfil.name;
    estado.lista = lista;
    if (semTabela) {
      document.getElementById("funilResumo").innerHTML = "";
      document.getElementById("funilHoje").innerHTML = "";
      document.getElementById("funilEtapas").innerHTML = "";
      listaEl.innerHTML = vazioHtml({
        icone: "lista",
        titulo: "Funil de vendas ainda não está ativo",
        texto: avisoConfiguracao(`Funil: falta ${SQL_FUNIL}.`),
      });
      return;
    }
    desenhar();
  } catch (e) {
    if (listaEl) listaEl.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(e, "Não foi possível carregar. Tente de novo."))}</p>`;
  }
}

function desenhar() {
  const h = hoje();
  const rel90 = relatorioFunil(estado.lista, { desde: somarDias(h, -90) });
  const doDia = followupsDoDia(estado.lista, h);
  const esquecidos = leadsSemFollowup(estado.lista);

  document.getElementById("funilResumo").innerHTML = `
    <div class="funil-kpis">
      <div><strong>${rel90.abertos}</strong><span>em andamento</span></div>
      <div><strong>${doDia.length}</strong><span>para retornar hoje</span></div>
      <div><strong>${rel90.conversao}%</strong><span>viraram paciente (90 dias)</span></div>
      <div><strong>${brl(rel90.valorAberto)}</strong><span>em negociação</span></div>
    </div>
    ${esquecidos.length ? `<p class="view-hint">${esquecidos.length} lead(s) sem próximo contato marcado. Registre a conversa e escolha a data.</p>` : ""}`;

  document.getElementById("funilHoje").innerHTML = doDia.length
    ? `<h4 class="funil-sub">Retornar hoje</h4>${doDia.map((l) => linhaLead(l, { mostrarEtapa: true })).join("")}`
    : "";

  const contagem = Object.fromEntries(ETAPAS_FUNIL.map((e) => [e.id, 0]));
  for (const l of estado.lista) if (contagem[l.etapa] != null) contagem[l.etapa] += 1;
  document.getElementById("funilEtapas").innerHTML = ETAPAS_FUNIL.map(
    (e) =>
      `<button type="button" class="crm-radar-chip${estado.etapa === e.id ? " is-active" : ""}" data-funil-etapa="${e.id}">${esc(e.label)} <span class="funil-n">${contagem[e.id]}</span></button>`
  ).join("");

  const daEtapa = estado.lista.filter((l) => l.etapa === estado.etapa);
  document.getElementById("funilLista").innerHTML = daEtapa.length
    ? daEtapa.map((l) => linhaLead(l)).join("")
    : vazioHtml({ icone: "lista", titulo: `Ninguém em "${labelEtapa(estado.etapa)}"`, compacto: true });

  desenharRelatorio();
}

function linhaLead(l, { mostrarEtapa = false } = {}) {
  const aberto = !["ganho", "perdido"].includes(l.etapa);
  const prox = proximaEtapa(l.etapa);
  const h = hoje();
  const detalhes = [
    l.interesse ? esc(l.interesse) : "",
    l.origem ? esc(labelOrigemLead(l.origem)) : "",
    l.campanha ? `campanha ${esc(l.campanha)}` : "",
    l.valor_estimado ? brl(l.valor_estimado) : "",
    mostrarEtapa ? esc(labelEtapa(l.etapa)) : "",
  ].filter(Boolean);
  const followup = l.proximo_contato
    ? `<span class="funil-tag${l.proximo_contato < h ? " is-atrasado" : ""}">${l.proximo_contato < h ? "Atrasado desde" : "Retornar"} ${dataBr(l.proximo_contato)}</span>`
    : "";
  const perda = l.etapa === "perdido" ? `<span class="funil-tag">${esc(labelMotivoPerda(l.motivo_perda))}</span>` : "";
  const wa = linkWhatsapp(l.phone, textoFollowup({ nome: l.nome, clinica: estado.clinica, interesse: l.interesse }));
  return `
    <div class="crm-row funil-row" data-lead-id="${esc(l.id)}">
      <div class="funil-info">
        <strong>${esc(l.nome)}</strong> ${followup}${perda}
        <div class="view-hint">${detalhes.join(" · ") || "&nbsp;"}</div>
        <div class="funil-acoes">
          ${wa ? `<a class="btn-secondary btn-sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
          ${aberto ? `<button type="button" class="btn-secondary btn-sm" data-funil-acao="contato">Registrar contato</button>` : ""}
          ${aberto && prox && prox !== "ganho" ? `<button type="button" class="btn-secondary btn-sm" data-funil-acao="avancar">${esc(labelEtapa(prox))}</button>` : ""}
          ${aberto ? `<button type="button" class="btn-primary btn-sm" data-funil-acao="ganho">Virou paciente</button>` : ""}
          ${aberto ? `<button type="button" class="btn-secondary btn-sm" data-funil-acao="perdido">Perdido</button>` : ""}
          ${!aberto ? `<button type="button" class="btn-secondary btn-sm" data-funil-acao="reabrir">Reabrir</button>` : ""}
          <button type="button" class="btn-secondary btn-sm" data-funil-acao="editar">Editar</button>
          <button type="button" class="btn-secondary btn-sm" data-funil-acao="historico">Histórico</button>
        </div>
        <div class="funil-painel" hidden></div>
      </div>
    </div>`;
}

function desenharRelatorio() {
  const el = document.getElementById("funilRelatorio");
  if (!el) return;
  const r = relatorioFunil(estado.lista, { desde: somarDias(hoje(), -estado.periodo) });
  if (!r.total) {
    el.innerHTML = `<p class="view-hint">Nenhum lead nos últimos ${estado.periodo} dias.</p>`;
    return;
  }
  const tabela = (cab, linhas) =>
    `<table class="funil-tabela"><thead><tr>${cab.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${linhas.join("")}</tbody></table>`;
  el.innerHTML = `
    <p class="view-hint">${r.total} lead(s) · ${r.ganhos} viraram paciente · ${r.perdidos} perdidos · conversão ${r.conversao}%
      ${r.diasMedioAteGanho != null ? ` · ${r.diasMedioAteGanho} dias em média até fechar` : ""} · fechado ${brl(r.valorGanho)}</p>
    <h4 class="funil-sub">Por etapa</h4>
    ${tabela(["Etapa", "Leads"], ETAPAS_FUNIL.map((e) => `<tr><td>${esc(e.label)}</td><td>${r.porEtapa[e.id]}</td></tr>`))}
    <h4 class="funil-sub">Por origem</h4>
    ${tabela(["Origem", "Leads", "Pacientes", "Conversão"], r.porOrigem.map((o) => `<tr><td>${esc(o.label)}</td><td>${o.leads}</td><td>${o.ganhos}</td><td>${o.conversao}%</td></tr>`))}
    ${r.porCampanha.length ? `<h4 class="funil-sub">Por campanha</h4>${tabela(["Campanha", "Leads", "Pacientes", "Conversão"], r.porCampanha.map((c) => `<tr><td>${esc(c.campanha)}</td><td>${c.leads}</td><td>${c.ganhos}</td><td>${c.conversao}%</td></tr>`))}` : ""}
    ${r.motivosPerda.length ? `<h4 class="funil-sub">Por que perdemos</h4>${tabela(["Motivo", "Leads"], r.motivosPerda.map((m) => `<tr><td>${esc(m.label)}</td><td>${m.n}</td></tr>`))}` : ""}`;
}

function prepararForm() {
  const origem = document.getElementById("funilOrigem");
  if (origem && !origem.options.length) {
    origem.innerHTML = `<option value="">Não sei</option>${LEAD_ORIGENS.map((o) => `<option value="${o.id}">${esc(o.label)}</option>`).join("")}`;
  }
  const prox = document.getElementById("funilProximo");
  if (prox && !prox.value) prox.value = somarDias(hoje(), 1);
}

function lerForm() {
  const v = (id) => document.getElementById(id)?.value ?? "";
  return {
    nome: v("funilNome"),
    phone: v("funilPhone"),
    email: v("funilEmail"),
    interesse: v("funilInteresse"),
    origem: v("funilOrigem"),
    campanha: v("funilCampanha"),
    valor_estimado: v("funilValor"),
    proximo_contato: v("funilProximo"),
    notas: v("funilNotas"),
  };
}

function preencherForm(l) {
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? "";
  };
  set("funilNome", l.nome);
  set("funilPhone", l.phone);
  set("funilEmail", l.email);
  set("funilInteresse", l.interesse);
  set("funilOrigem", l.origem);
  set("funilCampanha", l.campanha);
  set("funilValor", l.valor_estimado);
  set("funilProximo", l.proximo_contato);
  set("funilNotas", l.notas);
}

function abrirForm(lead = null) {
  estado.editando = lead;
  const det = document.getElementById("funilNovoDet");
  const form = document.getElementById("funilForm");
  form?.reset();
  prepararForm();
  if (lead) preencherForm(lead);
  document.getElementById("funilBtnSalvar").textContent = lead ? "Salvar alterações" : "Guardar lead";
  if (det) {
    det.open = true;
    det.scrollIntoView({ block: "start", behavior: "smooth" });
  }
}

function ligarEventos(root) {
  document.getElementById("funilBtnNovo")?.addEventListener("click", () => abrirForm(null));

  document.getElementById("funilForm")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById("funilBtnSalvar");
    btn.disabled = true;
    try {
      const dados = lerForm();
      if (estado.editando) {
        await atualizarLead(estado.editando.id, { ...dados, etapa: estado.editando.etapa });
        toast("Lead atualizado.");
      } else {
        await criarLead(dados);
        estado.etapa = "novo";
        toast("Lead no funil. Retorno marcado.");
      }
      estado.editando = null;
      document.getElementById("funilForm").reset();
      document.getElementById("funilNovoDet").open = false;
      await carregar();
    } catch (e) {
      toastErro(e, "Não salvou o lead.");
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("funilPeriodo")?.addEventListener("change", (ev) => {
    estado.periodo = Number(ev.target.value) || 90;
    desenharRelatorio();
  });

  root.addEventListener("click", async (ev) => {
    const chip = ev.target.closest("[data-funil-etapa]");
    if (chip) {
      estado.etapa = chip.dataset.funilEtapa;
      desenhar();
      return;
    }
    const btn = ev.target.closest("[data-funil-acao]");
    if (!btn) return;
    const row = btn.closest("[data-lead-id]");
    const lead = estado.lista.find((l) => l.id === row?.dataset.leadId);
    if (!lead) return;
    try {
      await acao(btn.dataset.funilAcao, lead, row, btn);
    } catch (e) {
      toastErro(e, "Não deu certo. Tente de novo.");
    }
  });
}

async function acao(tipo, lead, row, btn) {
  const painel = row.querySelector(".funil-painel");
  if (tipo === "editar") return abrirForm(lead);
  if (tipo === "avancar") {
    await moverEtapa(lead, proximaEtapa(lead.etapa));
    toast(`Agora em "${labelEtapa(proximaEtapa(lead.etapa))}".`);
    return carregar();
  }
  if (tipo === "reabrir") {
    await moverEtapa(lead, "contato");
    toast("Lead reaberto em \"Em conversa\".");
    return carregar();
  }
  if (tipo === "perdido") {
    const motivo = await perguntar({
      titulo: `Por que ${lead.nome.split(" ")[0]} não fechou?`,
      texto: "O motivo entra no relatório e mostra onde melhorar.",
      opcoes: [...MOTIVOS_PERDA.map((m) => ({ valor: m.id, rotulo: m.label })), { valor: null, rotulo: "Voltar", principal: true }],
    });
    if (!motivo) return;
    await moverEtapa(lead, "perdido", { motivo });
    toast("Marcado como perdido.");
    return carregar();
  }
  if (tipo === "ganho") {
    const ok = await perguntar({
      titulo: `${lead.nome} virou paciente?`,
      texto: lead.client_id
        ? "O lead já está ligado a um cadastro. Vamos só marcar como ganho."
        : "Vamos criar o cadastro com nome e contato; o resto você completa na ficha. A origem vai para o prontuário.",
      opcoes: [
        { valor: "sim", rotulo: "Sim, criar paciente", principal: true },
        { valor: null, rotulo: "Voltar" },
      ],
    });
    if (!ok) return;
    btn.disabled = true;
    await converterEmPaciente(lead);
    toast("Paciente cadastrada e lead fechado.");
    return carregar();
  }
  if (tipo === "contato") {
    if (!painel.hidden && painel.dataset.modo === "contato") {
      painel.hidden = true;
      return;
    }
    painel.dataset.modo = "contato";
    painel.hidden = false;
    painel.innerHTML = `
      <form class="crm-form-espera funil-contato-form">
        <label>Como foi o contato
          <select name="canal">${CANAIS_CONTATO.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join("")}</select>
        </label>
        <label>O que conversaram
          <textarea name="resumo" rows="2" placeholder="Ex.: pediu valor do pacote, vai ver com o marido"></textarea>
        </label>
        <label>Próximo contato
          <input type="date" name="proximo" value="${somarDias(hoje(), 3)}">
        </label>
        <button type="submit" class="btn-primary btn-sm">Guardar contato</button>
      </form>`;
    painel.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await registrarContato(lead, { canal: f.get("canal"), resumo: f.get("resumo"), proximoContato: f.get("proximo") || null });
        toast("Contato registrado.");
        await carregar();
      } catch (err) {
        toastErro(err, "Não registrou o contato.");
      }
    });
    return;
  }
  if (tipo === "historico") {
    if (!painel.hidden && painel.dataset.modo === "historico") {
      painel.hidden = true;
      return;
    }
    painel.dataset.modo = "historico";
    painel.hidden = false;
    painel.innerHTML = carregandoHtml("Carregando histórico…");
    const itens = await listContatos(lead.id);
    const canal = (id) => CANAIS_CONTATO.find((c) => c.id === id)?.label || id;
    painel.innerHTML = `
      <p class="view-hint">Entrou em ${dataBr(lead.created_at)}${lead.notas ? ` · ${esc(lead.notas)}` : ""}</p>
      ${itens.length ? `<ul class="funil-hist">${itens.map((c) => `<li><strong>${dataBr(c.created_at)} · ${esc(canal(c.canal))}</strong> ${esc(c.resumo || "")}</li>`).join("")}</ul>` : `<p class="view-hint">Nenhum contato registrado ainda.</p>`}`;
  }
}
