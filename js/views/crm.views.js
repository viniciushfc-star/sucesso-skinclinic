import { avisoConfiguracao, mensagemDeErro } from "../core/errors.js";
import { carregandoHtml, vazioHtml, semResultadoHtml } from "../ui/estados.js";
import { t } from "../i18n/index.js";
import { toast, toastErro } from "../ui/toast.js";
import { sendWhatsapp, listWhatsappLogs } from "../services/whatsapp.service.js";
import { getAniversariantes, getClientes } from "../services/clientes.service.js";
import { listInactiveClients, listLoyaltyClients, getRadarRetorno } from "../services/crm.service.js";
import { createClientEvent, listCrmDesfechosRecentes, listLeadOrigens, listWhatsappSilencios } from "../services/client-events.service.js";
import {
  buildCrmFila,
  filaWhatsappTemplate,
  CRM_DESFECHOS,
  payloadDesfecho,
  mapaUltimoDesfecho,
  filtrarFilaPorDesfecho,
} from "../utils/crm-fila.js";
import { navigate } from "../core/spa.js";
import { addWaitlistEntry, listWaitlist, SQL_WAITLIST, updateWaitlistStatus } from "../services/waitlist.service.js";
import { htmlHintWaitlistSql } from "../utils/espera-encaixe.js";
import {
  labelOrigemLead,
  payloadLeadOrigem,
  mapaOrigemPorCliente,
  origemDaNotaEspera,
  notesComOrigem,
  idsConvertidosDesfecho,
  resumirFunilOrigem,
} from "../utils/crm-origem.js";
import { payloadSilencio, mapaSilencioPorCliente, estaEmSilencio, proximoPassoRegua } from "../utils/whatsapp-regua.js";
import { getOrganizationProfile } from "../services/organization-profile.service.js";
import { getActiveOrg } from "../core/org.js";
import { checkPermission } from "../core/permissions.js";
import { montarRetencao } from "./retencao.views.js";
import { ligarOrigemValor } from "./origem-valor.views.js";
import { initFunil } from "./crm-funil.js";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function digitsPhone(p) {
  return String(p ?? "").replace(/\D/g, "");
}

function fmtDate(iso) {
  if (!iso) return "nunca";
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  if (!d) return iso;
  return `${d}/${m}/${y}`;
}

function hojeLocalIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function clinicName(profile) {
  return profile?.name || "nossa clínica";
}

const RADAR_LABEL = {
  pacote: "Pacote",
  plano_fim: "Plano encerrado",
  nova_sem_2: "Sem 2º",
  atrasada: "Atrasada",
  sem_proxima: "Sem próxima",
  inativa: "Inativa",
};

export async function init() {
  const diasEl = document.getElementById("crmDiasInativo");
  const btnInativos = document.getElementById("crmBtnInativos");
  const listaInativos = document.getElementById("crmListaInativos");
  const listaFidel = document.getElementById("crmListaFidelidade");
  const listaAniv = document.getElementById("crmListaAniversario");
  const listaEspera = document.getElementById("crmListaEspera");
  const formEspera = document.getElementById("crmFormEspera");
  const listaRadar = document.getElementById("crmListaRadar");
  const listaFila = document.getElementById("crmListaFila");

  let radarFilter = "todos";
  let radarRows = [];
  let esperaRows = [];
  let fidelRows = [];
  let anivRows = [];
  let desfechoMap = new Map();
  let desfechoRows = [];
  let origemByClient = new Map();
  let silencioMap = new Map();

  let profile = {};
  try {
    profile = (await getOrganizationProfile()) || {};
  } catch (_) {}
  const reviewUrl = (profile.google_review_url || "").trim();
  const meta = Number(profile.fidelidade_visitas) > 0 ? Number(profile.fidelidade_visitas) : 10;
  const reviewHint = document.getElementById("crmReviewUrlHint");
  if (reviewHint) {
    reviewHint.textContent = reviewUrl
      ? `Link de avaliação: ${reviewUrl}`
      : "Cadastre o link do Google em Configurações › Fidelizar pacientes para pedir avaliação com um toque.";
  }

  async function loadInativos() {
    if (!listaInativos) return;
    listaInativos.innerHTML = carregandoHtml("Buscando quem não volta há tempo…");
    try {
      const dias = Math.max(21, Number(diasEl?.value) || 60);
      const rows = await listInactiveClients(dias);
      if (!rows.length) {
        listaInativos.innerHTML = `<p class="view-hint">Ninguém parado há ${dias} dias ou mais.</p>`;
        return;
      }
      listaInativos.innerHTML = rows
        .slice(0, 80)
        .map((c) => {
          return `<div class="crm-row">
            <div><strong>${escapeHtml(c.name)}</strong><br><span class="view-hint">${c.visits ? `${c.visits} visita(s) · última ${fmtDate(c.lastDate)}` : "Ainda não agendou"} · ${c.idleDays} dia(s) · WhatsApp na fila acima</span></div>
            ${c.id ? `<button type="button" class="btn-secondary btn-sm crm-agendar" data-id="${escapeHtml(c.id)}">Agendar</button>` : ""}
          </div>`;
        })
        .join("");
    } catch (err) {
      listaInativos.innerHTML = `<p class="view-hint">${escapeHtml(mensagemDeErro(err, "Erro ao listar inativos."))}</p>`;
    }
  }

  function agendarUrl() {
    const orgId = profile.id || getActiveOrg() || "";
    return `${window.location.origin}/agendar.html?org=${encodeURIComponent(orgId)}`;
  }

  function renderFila() {
    if (!listaFila) return;
    const chunks = [];
    for (const c of radarRows) {
      chunks.push({
        clientId: c.id,
        name: c.name,
        phone: c.phone,
        sinal: c.sinal,
        motivo: c.motivo,
      });
    }
    for (const r of esperaRows) {
      chunks.push({
        clientId: r.client_id || null,
        waitlistId: r.id,
        name: r.nome,
        phone: r.phone,
        notes: r.notes,
        sinal: "espera",
        motivo: r.procedure_name ? `Espera: ${r.procedure_name}` : "Lista de espera",
      });
    }
    for (const c of fidelRows) {
      if (c.falta > 1) continue;
      chunks.push({
        clientId: c.id,
        name: c.name,
        phone: c.phone,
        sinal: "fidelidade",
        motivo: c.falta === 0 ? `Cortesia da ${c.meta}ª visita` : `Falta ${c.falta} para a cortesia`,
      });
    }
    for (const c of anivRows) {
      chunks.push({
        clientId: c.id,
        name: c.name,
        phone: c.phone,
        sinal: "aniversario",
        motivo: c._quando || "Aniversário nesta semana",
      });
    }
    const fila = filtrarFilaPorDesfecho(buildCrmFila(chunks), desfechoMap, hojeLocalIso());
    if (!fila.length) {
      listaFila.innerHTML = "<p class=\"view-hint\">Fila vazia. WhatsApp só no clique. Depois registre o desfecho (Falei / Agendou / Sem resposta / Não quis). Agendou ou não quis some da fila por um tempo.</p>";
      return;
    }
    const clinic = clinicName(profile);
    const url = agendarUrl();
    listaFila.innerHTML = fila
      .map((c) => {
        const tel = digitsPhone(c.phone);
        const extra = c.sinal === "fidelidade" ? String(c.motivo || "") : "";
        const msg = filaWhatsappTemplate({ name: c.name, sinal: c.sinal, clinic, agendarUrl: url, extra });
        const tag = RADAR_LABEL[c.sinal] || (c.sinal === "espera" ? "Espera" : c.sinal === "fidelidade" ? "Fidelidade" : c.sinal === "aniversario" ? "Aniversário" : c.sinal);
        const last = c.clientId ? desfechoMap.get(c.clientId) : null;
        const lastHint = last?.label ? ` · último: ${last.label}` : "";
        const origemId = (c.clientId && origemByClient.get(c.clientId)) || origemDaNotaEspera(c.notes);
        const origemHint = labelOrigemLead(origemId) ? ` · origem: ${labelOrigemLead(origemId)}` : "";
        const desfechoBtns = c.clientId
          ? `<div class="crm-desfecho-acoes">${CRM_DESFECHOS.map((d) =>
              `<button type="button" class="btn-sm crm-desfecho" data-desfecho="${escapeHtml(d.id)}" data-sinal="${escapeHtml(c.sinal || "")}" data-client-id="${escapeHtml(c.clientId)}">${escapeHtml(d.label)}</button>`
            ).join("")}</div>`
          : "";
        const silente = estaEmSilencio(silencioMap, c.clientId);
        const passo = proximoPassoRegua("", silente);
        const waBtn = silente
          ? `<button type="button" class="btn-sm crm-silencio-off" data-client-id="${escapeHtml(c.clientId)}">Liberar WhatsApp</button>`
          : tel.length >= 10
            ? `<button type="button" class="btn-secondary btn-sm crm-wa" data-origem="crm_fila" data-sinal="${escapeHtml(c.sinal || "")}" data-client-id="${escapeHtml(c.clientId || "")}" data-waitlist-id="${escapeHtml(c.waitlistId || "")}" data-phone="${escapeHtml(c.phone)}" data-msg="${escapeHtml(msg)}">WhatsApp</button>`
            : "<span class=\"view-hint\">Sem telefone</span>";
        const silencioBtn = c.clientId && !silente
          ? `<button type="button" class="btn-sm crm-silencio" data-client-id="${escapeHtml(c.clientId)}">Silêncio</button>`
          : "";
        return `<div class="crm-row">
            <div><strong>${escapeHtml(c.name)}</strong> <span class="crm-radar-tag">${escapeHtml(tag)}</span><br>
            <span class="view-hint">${escapeHtml(c.motivo || "")}${escapeHtml(origemHint)}${escapeHtml(lastHint)}${silente ? " · silêncio WhatsApp" : ` · ${escapeHtml(passo.label)}`}</span>
            ${desfechoBtns}</div>
            <div class="crm-row-actions">
              ${c.clientId ? `<button type="button" class="btn-secondary btn-sm crm-agendar" data-id="${escapeHtml(c.clientId)}">Agendar</button>` : ""}
              ${waBtn}
              ${silencioBtn}
            </div>
          </div>`;
      })
      .join("");
  }

  function renderRadar() {
    if (!listaRadar) return;
    const rows = radarFilter === "todos" ? radarRows : radarRows.filter((r) => r.sinal === radarFilter);
    if (!rows.length) {
      listaRadar.innerHTML = radarFilter !== "todos" && radarRows.length
        ? semResultadoHtml({ titulo: t("Ninguém neste recorte"), texto: t("Outras pacientes estão na lista. Volte para Todos para ver quem chamar."), limpar: ["crmRadarTodos"], rotuloLimpar: t("Ver todos"), compacto: true })
        : vazioHtml({ icone: "check", titulo: t("Ninguém para chamar de volta agora"), texto: t("Bom sinal. Quem precisar de retorno aparece aqui conforme a agenda for sendo usada."), compacto: true });
      return;
    }
    listaRadar.innerHTML = rows
      .slice(0, 80)
      .map((c) => {
        const tag = RADAR_LABEL[c.sinal] || c.sinal;
        return `<div class="crm-row">
            <div><strong>${escapeHtml(c.name)}</strong> <span class="crm-radar-tag">${escapeHtml(tag)}</span><br>
            <span class="view-hint">${escapeHtml(c.motivo)} · WhatsApp na fila acima</span></div>
            <div class="crm-row-actions">
              <button type="button" class="btn-primary btn-sm crm-agendar" data-id="${c.id}">Agendar</button>
            </div>
          </div>`;
      })
      .join("");
  }

  async function loadRadar() {
    if (!listaRadar) return;
    listaRadar.innerHTML = carregandoHtml("Montando o radar de retorno…");
    try {
      const dias = Math.max(21, Number(diasEl?.value) || 60);
      radarRows = await getRadarRetorno({ minDaysInativa: dias });
      renderRadar();
      renderFila();
    } catch (err) {
      listaRadar.innerHTML = `<p class="view-hint">${escapeHtml(mensagemDeErro(err, "Erro no radar."))}</p>`;
    }
  }

  async function loadFidelidade() {
    if (!listaFidel) return;
    try {
      const rows = await listLoyaltyClients(meta);
      fidelRows = rows;
      if (!rows.length) {
        listaFidel.innerHTML = `<p class="view-hint">Ninguém perto da ${meta}ª visita ainda. A meta se configura em Configurações › Fidelizar pacientes.</p>`;
        renderFila();
        return;
      }
      listaFidel.innerHTML = rows
        .map((c) => {
          const cortesia = c.falta === 0;
          return `<div class="crm-row">
            <div><strong>${escapeHtml(c.name)}</strong><br><span class="view-hint">${c.visits} visita(s)${cortesia ? " · cortesia agora" : ` · faltam ${c.falta}`} · WhatsApp na fila se faltar 0–1 visita</span></div>
          </div>`;
        })
        .join("");
      renderFila();
    } catch (err) {
      listaFidel.innerHTML = `<p class="view-hint">${escapeHtml(mensagemDeErro(err, "Erro na fidelidade."))}</p>`;
    }
  }

  async function loadAniversario() {
    if (!listaAniv) return;
    try {
      const rows = await getAniversariantes("semana");
      anivRows = rows;
      if (!rows.length) {
        listaAniv.innerHTML = "<p class=\"view-hint\">Nenhum aniversário nesta semana (precisa ter data de nascimento no cadastro).</p>";
        renderFila();
        return;
      }
      listaAniv.innerHTML = rows
        .map((c) => {
          return `<div class="crm-row">
            <div><strong>${escapeHtml(c.name)}</strong><br><span class="view-hint">${escapeHtml(c._quando)} · WhatsApp na fila acima</span></div>
          </div>`;
        })
        .join("");
      renderFila();
    } catch (err) {
      listaAniv.innerHTML = `<p class="view-hint">${escapeHtml(mensagemDeErro(err, "Erro nos aniversários."))}</p>`;
    }
  }

  async function loadEspera() {
    if (!listaEspera) return;
    try {
      const rows = await listWaitlist("aberta");
      esperaRows = rows;
      if (!rows.length) {
        listaEspera.innerHTML = vazioHtml({ icone: "agenda", titulo: t("Ninguém na lista de espera"), texto: t("Quando a agenda lotar, coloque a pessoa aqui. Ao abrir vaga a agenda sugere o encaixe; WhatsApp só no clique."), acao: { rotulo: t("Colocar alguém na espera"), alvo: "crmEsperaNome" }, compacto: true });
        renderFila();
        return;
      }
      listaEspera.innerHTML = rows
        .map((r) => {
          const tel = digitsPhone(r.phone);
          const msg = `Oi, ${r.nome}! Abriu um horário na ${clinicName(profile)}${r.procedure_name ? ` para ${r.procedure_name}` : ""}. Ainda quer?`;
          const oid = (r.client_id && origemByClient.get(r.client_id)) || origemDaNotaEspera(r.notes);
          const origemHint = labelOrigemLead(oid) ? ` · origem: ${labelOrigemLead(oid)}` : "";
          return `<div class="crm-row">
            <div><strong>${escapeHtml(r.nome)}</strong><br><span class="view-hint">${escapeHtml(r.procedure_name || "procedimento livre")} · ${r.preferred_date ? fmtDate(r.preferred_date) : "qualquer dia"}${escapeHtml(origemHint)}</span></div>
            <div class="crm-row-actions">
              ${r.client_id ? `<button type="button" class="btn-secondary btn-sm crm-agendar" data-id="${escapeHtml(r.client_id)}" data-waitlist-id="${escapeHtml(r.id)}">Agendar</button>` : ""}
              ${tel.length >= 10 ? `<button type="button" class="btn-secondary btn-sm crm-wa" data-origem="crm_espera" data-waitlist-id="${escapeHtml(r.id)}" data-client-id="${escapeHtml(r.client_id || "")}" data-phone="${escapeHtml(r.phone)}" data-msg="${escapeHtml(msg)}">Avisar</button>` : ""}
              <button type="button" class="btn-sm crm-wait-done" data-id="${r.id}">Encaixei</button>
            </div>
          </div>`;
        })
        .join("");
      renderFila();
    } catch (err) {
      esperaRows = [];
      const msg = String(err.message || err.details || "");
      listaEspera.innerHTML = err.code === "SQL_AUSENTE" || /SQL_AUSENTE|does not exist|agenda_waitlist/i.test(msg)
        ? htmlHintWaitlistSql()
        : `<p class="view-hint">${escapeHtml(mensagemDeErro(err, "Erro na lista de espera."))}</p>`;
      renderFila();
    }
  }

  document.getElementById("crmRoot")?.addEventListener("click", async (e) => {
    const wa = e.target.closest?.(".crm-wa");
    if (wa) {
      await sendWhatsapp(wa.dataset.phone, wa.dataset.msg, {
        origem: wa.dataset.origem || "crm",
        sinal: wa.dataset.sinal || "",
        clientId: wa.dataset.clientId || "",
        waitlistId: wa.dataset.waitlistId || "",
      }).then((r) => {
        if (r?.via === "silencio") toast("Esta pessoa está em silêncio. WhatsApp não abre.");
        else toast("WhatsApp aberto. Depois registre o desfecho na linha. Nada mais sai sozinho.");
      });
      return;
    }
    const df = e.target.closest?.(".crm-desfecho");
    if (df) {
      const payload = payloadDesfecho({
        clientId: df.dataset.clientId,
        sinal: df.dataset.sinal,
        desfecho: df.dataset.desfecho,
        hoje: hojeLocalIso(),
      });
      if (!payload) {
        toast("Desfecho só na ficha de quem já é cliente.");
        return;
      }
      try {
        await createClientEvent(payload);
        toast("Desfecho na ficha. Se marcou Agendou ou Não quis, some da fila por um tempo.");
        await loadDesfechos();
      } catch (err) {
        toastErro(err, "Não salvou o desfecho.");
      }
      return;
    }
    const silOff = e.target.closest?.(".crm-silencio-off");
    if (silOff?.dataset.clientId) {
      const payload = payloadSilencio(silOff.dataset.clientId, { off: true });
      try {
        await createClientEvent(payload);
        toast("WhatsApp liberado de novo. Continua só no clique.");
        await loadSilencios();
      } catch (err) {
        toastErro(err, "Não liberou o silêncio.");
      }
      return;
    }
    const sil = e.target.closest?.(".crm-silencio");
    if (sil?.dataset.clientId) {
      const payload = payloadSilencio(sil.dataset.clientId);
      try {
        await createClientEvent(payload);
        toast("Silêncio gravado. Lembrete automático também para de mandar WhatsApp.");
        await loadSilencios();
      } catch (err) {
        toastErro(err, "Não gravou o silêncio.");
      }
      return;
    }
    const done = e.target.closest?.(".crm-wait-done");
    if (done?.dataset.id) {
      try {
        await updateWaitlistStatus(done.dataset.id, "encaixada");
        toast("Marcado como encaixado.");
        await loadEspera();
      } catch (err) {
        toastErro(err, "Não foi possível atualizar.");
      }
      return;
    }
    const agendar = e.target.closest?.(".crm-agendar");
    if (agendar?.dataset.id) {
      sessionStorage.setItem("agendaPrefillClientId", agendar.dataset.id);
      if (agendar.dataset.waitlistId) sessionStorage.setItem("agendaPrefillWaitlistId", agendar.dataset.waitlistId);
      navigate("agenda");
      toast("Abra o horário: o cliente já vem selecionado. O sistema não envia mensagem sozinho.");
    }
  });

  document.querySelectorAll(".crm-radar-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      radarFilter = btn.dataset.radar || "todos";
      document.querySelectorAll(".crm-radar-chip").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderRadar();
    });
  });

  btnInativos?.addEventListener("click", () => {
    loadInativos();
    loadRadar();
  });

  document.getElementById("crmBtnReviewLote")?.addEventListener("click", async () => {
    if (!reviewUrl) {
      toast("Cole o link do Google em Configurações › Fidelizar pacientes e salve.");
      return;
    }
    try {
      const fila = buildCrmFila([
        ...radarRows.map((c) => ({ clientId: c.id, name: c.name, phone: c.phone, sinal: c.sinal })),
        ...esperaRows.map((r) => ({ clientId: r.client_id, name: r.nome, phone: r.phone, sinal: "espera" })),
        ...fidelRows.map((c) => ({ clientId: c.id, name: c.name, phone: c.phone, sinal: "fidelidade" })),
      ]);
      const withPhone = fila.filter((c) => digitsPhone(c.phone).length >= 10).slice(0, 1);
      if (!withPhone.length) {
        toast("Ninguém com telefone na fila. Use o WhatsApp na linha da pessoa.");
        return;
      }
      const c = withPhone[0];
      await sendWhatsapp(
        c.phone,
        `Oi, ${c.name}! Obrigada pela visita. Se puder, deixa uma avaliação no Google: ${reviewUrl}`,
        { origem: "crm_fila", sinal: "avaliacao", clientId: c.clientId || "", waitlistId: c.waitlistId || "" }
      );
      toast("Pedido de avaliação aberto para a primeira pessoa da fila. O resto é um clique por linha.");
    } catch (err) {
      toastErro(err, "Não foi possível montar o pedido.");
    }
  });

  formEspera?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nome = document.getElementById("crmEsperaNome")?.value?.trim();
    const phone = document.getElementById("crmEsperaPhone")?.value?.trim();
    const procedure_name = document.getElementById("crmEsperaProc")?.value?.trim();
    const preferred_date = document.getElementById("crmEsperaData")?.value || null;
    const origemId = document.getElementById("crmEsperaOrigem")?.value || "";
    const clientSelect = document.getElementById("crmEsperaCliente");
    const clientId = clientSelect?.value || null;
    try {
      await addWaitlistEntry({
        nome: nome || clientSelect?.selectedOptions?.[0]?.text || "",
        phone,
        procedure_name,
        preferred_date,
        client_id: clientId,
        notes: notesComOrigem("", origemId),
      });
      const payload = clientId && !origemByClient.has(clientId) ? payloadLeadOrigem(clientId, origemId) : null;
      if (payload) await createClientEvent(payload);
      formEspera.reset();
      toast(payload ? "Entrou na espera. Origem no prontuário." : "Entrou na lista de espera.");
      await Promise.all([loadEspera(), loadOrigens()]);
    } catch (err) {
      toastErro(err, err.message ? undefined : avisoConfiguracao(`Lista de espera: falta ${SQL_WAITLIST}.`));
    }
  });

  const sel = document.getElementById("crmEsperaCliente");
  if (sel) {
    try {
      const clients = await getClientes();
      sel.innerHTML =
        `<option value="">Cliente avulso (preencha o nome)</option>` +
        clients
          .slice(0, 400)
          .map((c) => `<option value="${c.id}" data-phone="${escapeHtml(c.phone || "")}">${escapeHtml(c.name)}</option>`)
          .join("");
      sel.addEventListener("change", () => {
        const opt = sel.selectedOptions[0];
        const nomeEl = document.getElementById("crmEsperaNome");
        const phoneEl = document.getElementById("crmEsperaPhone");
        if (opt?.value && nomeEl && !nomeEl.value) nomeEl.value = opt.textContent || "";
        if (opt?.dataset.phone && phoneEl && !phoneEl.value) phoneEl.value = opt.dataset.phone;
      });
    } catch (_) {}
  }

  async function loadDesfechos() {
    try {
      desfechoRows = await listCrmDesfechosRecentes();
      desfechoMap = mapaUltimoDesfecho(desfechoRows);
    } catch (_) {
      desfechoRows = [];
      desfechoMap = new Map();
    }
    renderOrigemResumo();
    renderFila();
  }

  async function loadOrigens() {
    try {
      origemByClient = mapaOrigemPorCliente(await listLeadOrigens());
    } catch (_) {
      origemByClient = new Map();
    }
    renderOrigemResumo();
    renderFila();
  }

  function renderOrigemResumo() {
    const el = document.getElementById("crmOrigemResumo");
    if (!el) return;
    const invRaw = document.getElementById("crmInvestimentoOrigem")?.value;
    const inv = invRaw === "" || invRaw == null ? NaN : Number(invRaw);
    const { linhas, totalLeads, totalConv, cac } = resumirFunilOrigem({
      origemByClient,
      convertidos: idsConvertidosDesfecho(desfechoRows),
      investimento: inv,
    });
    if (!linhas.length) {
      el.innerHTML = "<p class=\"view-hint\">Nenhuma origem no prontuário ainda. Informe na espera quando a pessoa já for cliente.</p>";
      return;
    }
    const cacTxt =
      cac != null
        ? `CAC R$ ${String(cac.toFixed(2)).replace(".", ",")} (investimento ÷ quem agendou)`
        : "CAC não informado — preencha o investimento do período se quiser ver.";
    el.innerHTML =
      `<p class="view-hint">${totalLeads} lead(s) com origem · ${totalConv} com desfecho Agendou · ${escapeHtml(cacTxt)}</p>` +
      linhas
        .map(
          (r) =>
            `<div class="crm-row"><div><strong>${escapeHtml(r.label)}</strong><br><span class="view-hint">${r.leads} lead(s) · ${r.convertidos} agendou</span></div></div>`
        )
        .join("");
  }

  document.getElementById("crmBtnOrigemAtualizar")?.addEventListener("click", () => renderOrigemResumo());

  async function loadSilencios() {
    try {
      silencioMap = mapaSilencioPorCliente(await listWhatsappSilencios(), hojeLocalIso());
    } catch (_) {
      silencioMap = new Map();
    }
    renderFila();
    await renderRegua();
  }

  async function renderRegua() {
    const el = document.getElementById("crmReguaResumo");
    if (!el) return;
    try {
      const logs = await listWhatsappLogs(12);
      const nSil = silencioMap.size;
      const ultimo = logs[0];
      const passo = proximoPassoRegua(ultimo?.status || "", false);
      const hist = logs.length
        ? logs
            .map((l) => {
              const tel = escapeHtml(l.telefone || l.destino || "—");
              const st = escapeHtml(l.status || "");
              return `<div class="crm-row"><div><span class="view-hint">${tel} · ${st}</span></div></div>`;
            })
            .join("")
        : "<p class=\"view-hint\">Nenhum clique de WhatsApp ainda nesta org.</p>";
      el.innerHTML = `<p class="view-hint">${nSil} pessoa(s) em silêncio. Próximo passo sugerido (não envia): ${escapeHtml(passo.label)}</p>${hist}`;
    } catch (err) {
      el.innerHTML = `<p class="view-hint">${escapeHtml(mensagemDeErro(err, "Sem histórico."))}</p>`;
    }
  }

  await Promise.all([initFunil().catch(() => {}), loadRadar(), loadInativos(), loadFidelidade(), loadAniversario(), loadEspera(), loadDesfechos(), loadOrigens(), loadSilencios()]);

  const section = sessionStorage.getItem("crm_open_section");
  sessionStorage.removeItem("crm_open_section");
  const podeRetorno = await ligarRetorno();
  ligarOrigemValor();
  if (section === "retorno" && podeRetorno) {
    const det = document.getElementById("chamarRetornoDet");
    if (det) {
      det.open = true;
      det.scrollIntoView({ block: "start" });
    }
  } else if (section === "radar") {
    const det = document.getElementById("crmMaisDetalhes");
    if (det) det.open = true;
    document.getElementById("crmListaRadar")?.scrollIntoView({ block: "start" });
  } else if (section === "origem") {
    const det = document.getElementById("origemValorDet");
    if (det) {
      det.open = true;
      det.scrollIntoView({ block: "start" });
    }
  } else if (section === "funil") {
    document.getElementById("crmFunil")?.scrollIntoView({ block: "start" });
  } else if (section === "espera") {
    document.getElementById("crmListaEspera")?.scrollIntoView({ block: "start" });
  }
}

/**
 * Retorno das pacientes (antiga aba "Retenção" de Hoje), agora dentro de "Chamar de volta".
 * Mostra receita do clube e telefones: só para quem vê o financeiro.
 * Só calcula quando a pessoa abre o bloco.
 */
async function ligarRetorno() {
  const det = document.getElementById("chamarRetornoDet");
  const root = document.getElementById("chamarRetorno");
  if (!det || !root) return false;
  const pode = await checkPermission("financeiro:view").catch(() => false);
  det.hidden = !pode;
  det.classList.toggle("hidden", !pode);
  if (!pode) return false;
  const montar = () => montarRetencao(root).catch((e) => console.warn("[CHAMAR DE VOLTA] Retorno:", e));
  if (!det.dataset.ligado) {
    det.dataset.ligado = "1";
    det.addEventListener("toggle", () => {
      if (det.open && !det.dataset.montado) {
        det.dataset.montado = "1";
        montar();
      }
    });
  }
  // Ao voltar para a tela, recalcula se o bloco já estava aberto.
  det.dataset.montado = det.open ? "1" : "";
  if (det.open) montar();
  return true;
}
