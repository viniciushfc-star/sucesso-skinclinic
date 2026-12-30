/* =====================
   IMPORTS
===================== */

import { icone } from "../ui/icones.js"
import { avisoConfiguracao, mensagemParaTela, mensagemDeErro } from "../core/errors.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js"
import { openModal, closeModal, openConfirmModal, confirmar }
from "../ui/modal.js"

import { supabase }
from "../core/supabase.js"

import { tornarSelectBuscavel, normalizarBusca } from "../ui/busca-select.js"
import { ligarBuscaProdutos } from "../ui/produto-estoque-select.js"
import { toast, toastErro }
from "../ui/toast.js"

import { sendWhatsapp, mensagemAgendamentoDoHorario, refMensagemAgendamento }
from "../services/whatsapp.service.js"

import { getActiveOrg, withOrg } from "../core/org.js"
import { retryUnknownColumns } from "../utils/supabase-unknown-col.js"
import { listClientesForSelect, createClient } from "../services/clientes.service.js"
import { bindPhoneMask } from "../utils/input-masks.js"

import {
 listAppointmentsByDate,
 listAppointmentsByMonth,
 listAppointmentsByRange,
 getAgendaItemById,
 getClientAgendaResumo,
 getAvailableProfessionals,
 checkProfessionalAvailable,
 checkSalaAvailable,
 checkProfessionalAvailableWithRespiro,
 getAvailableSalas,
 createExternalBlock,
 deleteExternalBlock,
 listExternalBlocksForRange,
 markAgendaArrival,
 releaseAppointment
} from "../services/appointments.service.js"

import { listSalas, listSalasQueSuportamTipo } from "../services/salas.service.js"
import { getAgendaConfig } from "../services/agenda-config.service.js"
import { getProcedure, getProcedureStockUsage, listProcedures, getPreparoProcedimento } from "../services/procedimentos.service.js"
import { resumoAluguelNaAgenda, textoAluguelNaAgenda } from "../utils/aluguel-dia.js"
import {
  custoMedioPorNomeFromResumo,
  custoRealFromBaixaLinhas,
  labelUnidadeQtd,
  linhaBaixaFromUsage,
  quantidadeConsumoBaixa,
} from "../utils/estoque-custo.js"
import { getProfessionalIdsWhoCanDoProcedure } from "../services/professional-procedures.service.js"

import { getOrgMembers } from "../core/org.js"

import { audit } from "../services/audit.service.js"

import { listPlanosTerapeuticos } from "../services/planos-terapeuticos.service.js"
import { buildPlanoAgendaSlots, expandPlanoSessoes } from "../utils/plano-agenda.js"

import { navigate } from "../core/spa.js"
import { PAGAMENTO_APP_ENABLED } from "../core/feature-flags.js"
import { statusPix, situacaoPix, simularPagamentoPix } from "../services/pagamento-app.service.js"
import { marcarAtendidoAgenda, gerarPixAtendimentoApi, concluirAtendimentoApi } from "../services/finalizar-atendimento.service.js"
import { calcularTotalAtendimento, ROTULOS_LINHA, rotuloBotaoFinal } from "../utils/finalizar-atendimento.js"
import { textoPixParaPaciente } from "../utils/pix-texto.js"
import { normalizarCodigoVale } from "../utils/vale-presente.js"
import { beneficioClube } from "../services/clube.service.js"
import { avaliacoesApi } from "../services/avaliacoes.service.js"
import { valeApi } from "../services/vale-campanhas.service.js"
import { listEvolutionPhotosByClient, addEvolutionPhoto } from "../services/evolution-photos.service.js"
import { checkPermission } from "../core/permissions.js"
import { t } from "../i18n/index.js"
import { abrirCobrancaPix } from "./cobranca-pix.js"
import { abrirCameraGuiada, abrirCameraGuiadaPaciente } from "./fotos-padronizadas.views.js"
import { recursoDisponivel } from "../core/regiao.js"
import { data as fmtData, dataHora as fmtDataHora, dinheiroSemMilhar, nomesDiasSemana, nomesMeses, simboloMoeda } from "../utils/formato.js"
import { seloDoSinal } from "../utils/sinal-agendamento.js"
import { aposBaixaAvaliacoes, pedirAvaliacaoNoClique } from "./avaliacoes-indicacao.views.js"
import { redirect } from "../core/base-path.js"

import { getEntradasByAgendaId } from "../services/financeiro.service.js"

import { listPacotesComSaldoByClient, listPacotesByClient } from "../services/pacotes.service.js"
import { carregarJornada, htmlFaixaAlertas, abrirNovoAlerta } from "./jornada-ficha.js"
import { linhaJornadaHorario, alertaDaIntercorrencia, normalizarParametrosSessao, CAMPOS_PARAMETROS_SESSAO } from "../utils/jornada-tratamento.js"
import { marcarNaoCompareceu, criarAlerta } from "../services/jornada.service.js"
import { createClientEvent } from "../services/client-events.service.js"
import { payloadCombinadoConsulta } from "../utils/consulta-combinado.js"
import { payloadSessaoProntuario } from "../utils/prontuario-sessao.js"
import { sugerirPacoteNaAgenda, sugerirProximaAcaoNaBaixa } from "../utils/ciclo-ouro.js"
import { previstoVsRealizado } from "../utils/comissao-apuracao.js"
import { economiaSessaoPacote, textoEconomiaSessao } from "../utils/pacote-consumo-economia.js"
import {
  escolherCustoMaterial,
  economiaAtendimento,
  simularDescontoParcela,
  textoEconomiaAtendimento,
  textoSimulacaoBaixa,
} from "../utils/economia-atendimento.js"

import { createConfirmation } from "../services/confirmations.service.js"
import { getAniversariantes } from "../services/clientes.service.js"
import { getProtocolos, getProtocolosAplicadosByAgendaId, createProtocoloAplicado, getAlertaEstoqueProtocolo } from "../services/protocolo-db.service.js"
import { getCustoRealProcedimento, getResumoPorProduto } from "../services/estoque-entradas.service.js"
import { getTaxas, getTaxaForParcelas } from "../services/precificacao-taxas.service.js"
import { getOrganizationProfile } from "../services/organization-profile.service.js"
import { buildMessage, buildEmailLembrete, duracaoTexto, orientacaoTexto } from "../services/message-templates.service.js"
import { getTemplateHeaders } from "../services/importacao-lote.service.js"
import { irParaImportacaoComPrevia } from "../utils/import-ritmo.js"
import { listAfazeresByPrazo } from "../services/afazeres.service.js"
import { listWaitlist, SQL_WAITLIST, updateWaitlistStatus } from "../services/waitlist.service.js"
import { htmlHintWaitlistSql, matchWaitlistToSlot } from "../utils/espera-encaixe.js"
import { proximaAcaoDoHorario } from "../utils/sala-espera.js"
import { filaWhatsappTemplate } from "../utils/crm-fila.js"
import { occupyProfessionalCalendar } from "../services/google-calendar.service.js"
import { rotuloLembrete, origemLembreteWhatsapp } from "../utils/confirmacao-tentativa.js"
import { abrirGravacaoConsulta } from "./transcricao-consulta.views.js"
import { labelOcupado, isBloqueioManual, ORIGENS_BLOQUEIO, normalizarOrigemBloqueio, minutosEntre, rangesOverlap } from "../utils/agenda-ocupacao.js"

/* =====================
   ESTADO (calendário + dia selecionado)
===================== */

let selectedDate = ""
let calendarYear = 0
let calendarMonth = 0

// Em pt-BR: "Dom", "Seg"… e "Janeiro"… como sempre; em outro idioma vêm do navegador.
const WEEKDAYS = nomesDiasSemana()
const MONTHS = nomesMeses()

let agendaPanelEl = null

function getTodayStr() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

function ensureAgendaPanel() {
  if (agendaPanelEl) return
  const view = document.getElementById("view-agenda")
  if (!view) return
  agendaPanelEl = document.createElement("div")
  agendaPanelEl.id = "agendaSlotPanel"
  agendaPanelEl.className = "agenda-panel agenda-panel--hidden"
  agendaPanelEl.setAttribute("aria-label", "Detalhe do agendamento")
  view.appendChild(agendaPanelEl)
}

export async function init() {
  ensureAgendaPanel()
  const prefDate = sessionStorage.getItem("agendaDefaultDate")
  sessionStorage.removeItem("agendaDefaultDate")
  if (prefDate && /^\d{4}-\d{2}-\d{2}$/.test(prefDate)) {
    selectedDate = prefDate
    calendarYear = Number(prefDate.slice(0, 4))
    calendarMonth = Number(prefDate.slice(5, 7))
  } else {
    selectedDate = getTodayStr()
    const t = new Date()
    calendarYear = t.getFullYear()
    calendarMonth = t.getMonth() + 1
  }
  bindUI()
  getOrgMembers().catch(() => {})
  const openSlotId = sessionStorage.getItem("agendaOpenSlotId")
  const openAplicado = sessionStorage.getItem("agendaOpenAplicado") === "1"
  sessionStorage.removeItem("agendaOpenSlotId")
  sessionStorage.removeItem("agendaOpenAplicado")
  renderCalendarAndDay()
    .then(async () => {
      if (!openSlotId) return
      await openSlotPanel(openSlotId)
      if (!openAplicado) return
      const item = await getAgendaItemById(openSlotId)
      if (!item || item.item_type === "event") return
      closeSlotPanel()
      await openFinalizarAtendimento(item)
    })
    .catch((err) => {
    console.error("[AGENDA] erro render", err)
    toast("Erro ao carregar agenda")
  })
  renderAniversariantes()
  // "+ Novo horário" da barra do celular também abre a janela já ao chegar.
  const pedidoDaBarra = sessionStorage.getItem("agendaAbrirNovo") === "1"
  sessionStorage.removeItem("agendaAbrirNovo")
  if (sessionStorage.getItem("agendaPrefillClientId") || pedidoDaBarra) {
    openCreateModal().catch(() => {})
  }
}

function bindUI() {
  const btnNovo = document.getElementById("btnNovoAgendamento")
  if (btnNovo) btnNovo.onclick = () => openCreateModal()
  const btnBloq = document.getElementById("btnBloquearHorario")
  if (btnBloq) btnBloq.onclick = () => openBloqueioModal()

  const prev = document.getElementById("agendaPrevMonth")
  if (prev) prev.onclick = () => { changeMonth(-1); renderCalendarAndDay() }
  const next = document.getElementById("agendaNextMonth")
  if (next) next.onclick = () => { changeMonth(1); renderCalendarAndDay() }
  const prevWeek = document.getElementById("agendaPrevWeek")
  if (prevWeek) prevWeek.onclick = () => { shiftWeek(-1); renderCalendarAndDay() }
  const nextWeek = document.getElementById("agendaNextWeek")
  if (nextWeek) nextWeek.onclick = () => { shiftWeek(1); renderCalendarAndDay() }
  const goToday = document.getElementById("agendaGoToday")
  if (goToday) goToday.onclick = () => { goToToday(); renderCalendarAndDay() }

  const btnImport = document.getElementById("btnImportarAgenda")
  if (btnImport) {
    btnImport.onclick = () => irParaImportacaoComPrevia("agenda", navigate)
  }

  const btnModelo = document.getElementById("btnModeloAgenda")
  if (btnModelo) {
    btnModelo.onclick = (e) => {
      e.preventDefault()
      const headers = getTemplateHeaders("agenda")
      const line = headers.join(";")
      const blob = new Blob([line + "\n"], { type: "text/csv" })
      const a = document.createElement("a")
      a.href = URL.createObjectURL(blob)
      a.download = "modelo_agenda.csv"
      a.click()
      toast("Modelo baixado!")
    }
  }

  const btnEspera = document.getElementById("btnAgendaListaEspera")
  if (btnEspera) {
    btnEspera.onclick = () => navigate("chamar-de-volta")
  }

  const filtroProf = document.getElementById("agendaFiltroProfissional")
  if (filtroProf && !filtroProf.dataset.bound) {
    filtroProf.dataset.bound = "1"
    filtroProf.addEventListener("change", () => renderCalendarAndDay())
  }
}

function changeMonth(delta) {
  calendarMonth += delta
  if (calendarMonth > 12) { calendarMonth = 1; calendarYear++ }
  if (calendarMonth < 1) { calendarMonth = 12; calendarYear-- }
}

function goToToday() {
  const t = new Date()
  selectedDate = getTodayStr()
  calendarYear = t.getFullYear()
  calendarMonth = t.getMonth() + 1
}

/* =====================
   RENDER CALENDÁRIO + LISTA DO DIA
===================== */

export async function renderAgenda() {
  renderCalendarAndDay()
}

async function renderCalendarAndDay() {
  try {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      toast("Sessão expirada")
      redirect("/index.html")
      return
    }

    const filtroEl = document.getElementById("agendaFiltroProfissional")
    const professionalId = filtroEl?.value?.trim() || null

    if (filtroEl && filtroEl.options.length <= 1) {
      const members = await getOrgMembers()
      const uid = await agendaUserId()
      const opts = (members || []).map((m, i) => {
        const label = memberLabel(m, i, uid)
        return `<option value="${m.user_id}">${String(label).replace(/</g, "&lt;")}</option>`
      })
      filtroEl.innerHTML = "<option value=\"\">Todos</option>" + opts.join("")
      if (professionalId) filtroEl.value = professionalId
    }

    const monthData = await listAppointmentsByMonth(calendarYear, calendarMonth, professionalId)
    const countsByDay = {}
    for (const row of monthData) {
      const d = row.data
      if (d) countsByDay[d] = (countsByDay[d] || 0) + 1
    }

    renderCalendar(countsByDay)
    const weekItems = await renderWeekGrid(professionalId)
    await renderDayList(selectedDate, professionalId, weekItems)
  } catch (err) {
    console.error("[AGENDA] erro render", err)
    toast("Erro ao carregar agenda")
  }
}

function renderCalendar(countsByDay) {
  const titleEl = document.getElementById("agendaMonthTitle")
  const gridEl = document.getElementById("agendaCalendar")
  if (!titleEl || !gridEl) return

  titleEl.textContent = `${MONTHS[calendarMonth - 1]} ${calendarYear}`

  const first = new Date(calendarYear, calendarMonth - 1, 1)
  const firstWeekday = first.getDay()
  const daysInMonth = new Date(calendarYear, calendarMonth, 0).getDate()

  let html = `<div class="agenda-calendar-week agenda-calendar-week--head">`
  for (const w of WEEKDAYS) html += `<span class="agenda-calendar-cell agenda-calendar-cell--head">${w}</span>`
  html += `</div>`

  let day = 1
  let rowDays = 0
  let row = `<div class="agenda-calendar-week">`
  for (let i = 0; i < firstWeekday; i++) {
    row += `<span class="agenda-calendar-cell agenda-calendar-cell--empty"></span>`
    rowDays++
  }
  while (day <= daysInMonth) {
    const dateStr = `${calendarYear}-${String(calendarMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    const count = countsByDay[dateStr] || 0
    const isSelected = dateStr === selectedDate
    const isToday = dateStr === getTodayStr()
    row += `<button type="button" class="agenda-calendar-cell agenda-calendar-cell--day ${isSelected ? "agenda-calendar-cell--selected" : ""} ${isToday ? "agenda-calendar-cell--today" : ""}" data-date="${dateStr}" title="${count} agendamento(s)">
      <span class="agenda-calendar-day-num">${day}</span>
      ${count > 0 ? `<span class="agenda-calendar-dot" aria-hidden="true">${count > 9 ? "9+" : count}</span>` : ""}
    </button>`
    rowDays++
    day++
    if (rowDays === 7) {
      html += row + `</div>`
      row = `<div class="agenda-calendar-week">`
      rowDays = 0
    }
  }
  if (rowDays > 0) {
    for (let i = rowDays; i < 7; i++) row += `<span class="agenda-calendar-cell agenda-calendar-cell--empty"></span>`
    html += row + `</div>`
  }
  gridEl.innerHTML = html

  gridEl.querySelectorAll(".agenda-calendar-cell--day").forEach((btn) => {
    btn.onclick = () => {
      selectedDate = btn.dataset.date
      renderCalendarAndDay()
    }
  })
}

function isoFromDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function parseDateStr(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map((n) => parseInt(n, 10))
  return new Date(y, m - 1, d)
}

function addDaysStr(dateStr, days) {
  const dt = parseDateStr(dateStr)
  dt.setDate(dt.getDate() + days)
  return isoFromDate(dt)
}

function mondayOf(dateStr) {
  const dt = parseDateStr(dateStr)
  const day = dt.getDay()
  const diff = day === 0 ? -6 : 1 - day
  dt.setDate(dt.getDate() + diff)
  return isoFromDate(dt)
}

function shiftWeek(deltaWeeks) {
  selectedDate = addDaysStr(mondayOf(selectedDate), deltaWeeks * 7)
  const dt = parseDateStr(selectedDate)
  calendarYear = dt.getFullYear()
  calendarMonth = dt.getMonth() + 1
}

const WEEK_START_HOUR = 8
const WEEK_END_HOUR = 20
const WEEK_DAY_COUNT = 6
const ROLE_AGENDA = { master: "Administrador", gestor: "Gestor", recepcao: "Recepção", profissional: "Profissional", funcionario: "Equipe", staff: "Colaborador", viewer: "Visualização" }

async function agendaUserId() {
  const { data } = await supabase.auth.getUser()
  return data?.user?.id || ""
}

function profPrimeiroNome(members, userId) {
  const m = (members || []).find((x) => x.user_id === userId)
  const full = String(m?.display_name || "").trim()
  if (full) return full.split(/\s+/)[0]
  return ""
}

function memberLabel(m, i = 0, currentUserId = "") {
  const name = String(m?.display_name || "").trim()
  if (name) return m?.user_id === currentUserId ? `${name} (você)` : name
  const role = ROLE_AGENDA[m?.role] || m?.role || `Profissional ${i + 1}`
  if (m?.user_id && m.user_id === currentUserId) return `${role} (você)`
  return role
}

function htmlQuemVendeuSelect(members, currentUserId, selectedId = "") {
  const opts = (members || []).map((m, i) => {
    const sel = selectedId && m.user_id === selectedId ? " selected" : ""
    return `<option value="${m.user_id}"${sel}>${escapeHtml(memberLabel(m, i, currentUserId))}</option>`
  }).join("")
  return `
   <label for="soldByUser">Quem vendeu (opcional)</label>
   <select id="soldByUser">
    <option value="">A mesma que aplica</option>
    ${opts}
   </select>
   <p class="form-hint">Quem fechou com a paciente. Quem aplica é o campo Profissional acima. Não muda preço e não paga sozinho.</p>`
}

function readSoldByUserId() {
  const v = document.getElementById("soldByUser")?.value?.trim() || ""
  return v || null
}

function nomeMembroPorId(members, userId, currentUserId = "") {
  if (!userId) return ""
  const list = members || []
  const i = list.findIndex((m) => m.user_id === userId)
  if (i < 0) return ""
  return memberLabel(list[i], i, currentUserId)
}

function escapeHtml(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function htmlWeekAptBlock(apt, { showProf = false, members = [] } = {}) {
  const cliente = apt.clientes || apt.clients || {}
  const isEvent = apt.item_type === "event"
  const nome = isEvent ? apt.event_title || "Evento" : cliente.nome || cliente.name || "—"
  const proc = isEvent ? apt.event_type || "" : apt.procedimento || ""
  const kind = isEvent ? "event" : "ok"
  const horaTxt = String(apt.hora || "").slice(0, 5)
  const prof = showProf && !isEvent ? profPrimeiroNome(members, apt.user_id) : ""
  const retorno = !isEvent && apt.is_retorno ? " agenda-week-block--retorno" : ""
  const sub = [proc, prof].filter(Boolean).join(" · ")
  return `<button type="button" class="agenda-week-block agenda-week-block--${kind}${retorno}" data-id="${apt.id}">
            <b>${escapeHtml(horaTxt)} ${escapeHtml(nome)}</b>
            <span>${escapeHtml(sub)}</span>
          </button>`
}

/** De quem mostrar os horários ocupados: a profissional filtrada ou, se a conta tem uma pessoa só (autônoma), ela. */
function userIdDosBlocos(professionalId, members) {
  if (professionalId) return professionalId
  const lista = (members || []).filter((m) => m?.user_id)
  return lista.length === 1 ? lista[0].user_id : null
}

function confirmarApagarBloqueio(blockId) {
  if (!blockId) return
  openConfirmModal("Apagar bloqueio?", "O horário volta a ficar livre na agenda.", async () => {
    try {
      await deleteExternalBlock(blockId)
      closeModal()
      toast("Bloqueio apagado.")
      renderCalendarAndDay()
    } catch (e) {
      console.error("[AGENDA] apagar bloqueio", e)
      toast("Não foi possível apagar o bloqueio.")
    }
  })
}

/** Modal "Bloquear horário": a profissional marca o horário que ficou ocupado em outra plataforma. */
async function openBloqueioModal({ date, hora } = {}) {
  const members = (await getOrgMembers().catch(() => [])) || []
  const uid = await agendaUserId()
  const filtro = document.getElementById("agendaFiltroProfissional")?.value?.trim() || ""
  const padrao = filtro || uid
  const profSelect = members.length > 1
    ? `<label for="bloqueioProf">Profissional</label>
       <select id="bloqueioProf">${members.map((m, i) => `<option value="${escapeHtml(m.user_id)}"${m.user_id === padrao ? " selected" : ""}>${escapeHtml(memberLabel(m, i, uid))}</option>`).join("")}</select>`
    : ""
  const origens = ORIGENS_BLOQUEIO.map((o, i) => `<label class="agenda-bloqueio-origem"><input type="radio" name="bloqueioOrigem" value="${escapeHtml(o)}"${i === 0 ? " checked" : ""}> ${escapeHtml(o)}</label>`).join("")
  const h = String(hora || "09:00").slice(0, 5)
  const [hh, mm] = h.split(":").map(Number)
  const fimPadrao = `${String(Math.min(23, (hh || 0) + 1)).padStart(2, "0")}:${String(mm || 0).padStart(2, "0")}`

  openModal(
    "Bloquear horário",
    `<p class="form-hint">Atendeu por outra plataforma? Marque aqui e o horário fica ocupado no SkinClinic. Sem nome de cliente.</p>
     ${profSelect}
     <fieldset class="agenda-bloqueio-origens"><legend>Onde foi marcado</legend>${origens}</fieldset>
     <input type="text" id="bloqueioOutro" maxlength="40" placeholder="Nome da plataforma (opcional)" class="hidden">
     <label for="bloqueioData">Data</label>
     <input type="date" id="bloqueioData" value="${escapeHtml(date || selectedDate || getTodayStr())}">
     <div class="agenda-bloqueio-horas">
       <div><label for="bloqueioIni">Das</label><input type="time" id="bloqueioIni" value="${escapeHtml(h)}"></div>
       <div><label for="bloqueioFim">Até</label><input type="time" id="bloqueioFim" value="${escapeHtml(fimPadrao)}"></div>
     </div>`,
    async () => {
      const userId = document.getElementById("bloqueioProf")?.value || padrao
      const escolha = document.querySelector('input[name="bloqueioOrigem"]:checked')?.value || "Outro"
      const outro = document.getElementById("bloqueioOutro")?.value || ""
      const origem = normalizarOrigemBloqueio(escolha === "Outro" && outro.trim() ? outro : escolha)
      const data = document.getElementById("bloqueioData")?.value
      const ini = document.getElementById("bloqueioIni")?.value
      const fim = document.getElementById("bloqueioFim")?.value
      const dur = minutosEntre(ini, fim)
      if (!userId) return toast("Selecione a profissional.")
      if (!data || !ini) return toast("Informe a data e o horário.")
      if (!dur) return toast("O horário final precisa ser depois do inicial.")
      try {
        await createExternalBlock(userId, data, ini, dur, origem)
        closeModal()
        selectedDate = data
        toast(`Horário bloqueado (${origem}).`)
        renderCalendarAndDay()
      } catch (e) {
        console.error("[AGENDA] bloqueio", e)
        toastErro(e, "Não foi possível bloquear o horário.")
      }
    },
    null,
    { submitLabel: "Bloquear" }
  )

  const outroEl = document.getElementById("bloqueioOutro")
  document.querySelectorAll('input[name="bloqueioOrigem"]').forEach((r) => {
    r.onchange = () => outroEl?.classList.toggle("hidden", r.value !== "Outro" || !r.checked)
  })
}

function htmlWeekOcupado(b) {
  const ini = new Date(b.start_at)
  const fim = new Date(b.end_at)
  const t0 = `${String(ini.getHours()).padStart(2, "0")}:${String(ini.getMinutes()).padStart(2, "0")}`
  const t1 = `${String(fim.getHours()).padStart(2, "0")}:${String(fim.getMinutes()).padStart(2, "0")}`
  const manual = isBloqueioManual(b) && b.id
  const extra = manual ? ` agenda-week-block--bloqueio" data-ext-id="${escapeHtml(b.id)}` : ""
  const title = manual ? "Bloqueio manual — toque para apagar" : "Agenda pessoal — sem detalhes"
  return `<span class="agenda-week-block agenda-week-block--ocupado${extra}" title="${title}">
            <b>${escapeHtml(labelOcupado(b))}</b>
            <span>${t0}–${t1}</span>
          </span>`
}

function weekDayStripHtml(start) {
  const dayNames = nomesDiasSemana().slice(1)
  let html = `<div class="agenda-week-daystrip" role="tablist" aria-label="Dia da semana">`
  for (let i = 0; i < WEEK_DAY_COUNT; i++) {
    const ds = addDaysStr(start, i)
    const [, m, d] = ds.split("-")
    const isSelected = ds === selectedDate
    const isToday = ds === getTodayStr()
    html += `<button type="button" class="agenda-week-head${isSelected ? " is-selected" : ""}${isToday ? " is-today" : ""}" data-date="${ds}" role="tab" aria-selected="${isSelected ? "true" : "false"}">${dayNames[i]} <span>${d}/${m}</span></button>`
  }
  html += `</div>`
  return html
}

function bindWeekGridClicks(grid, { bindDayHeads = true } = {}) {
  if (bindDayHeads) {
    grid.querySelectorAll(".agenda-week-head[data-date]").forEach((btn) => {
      btn.onclick = () => {
        selectedDate = btn.dataset.date
        renderCalendarAndDay()
      }
    })
  }
  grid.querySelectorAll(".agenda-week-block").forEach((el) => {
    el.onclick = (e) => {
      e.stopPropagation()
      if (el.dataset.extId) return confirmarApagarBloqueio(el.dataset.extId)
      if (!el.dataset.id) return
      openSlotPanel(el.dataset.id)
    }
  })
  grid.querySelectorAll(".agenda-week-cell").forEach((cell) => {
    cell.onclick = () => {
      if (cell.dataset.date) selectedDate = cell.dataset.date
      openCreateModal({
        hora: cell.dataset.hour,
        professionalId: cell.dataset.userId || undefined,
        date: cell.dataset.date || selectedDate,
      })
    }
  })
}

function formatConflitoHtml(c, extraLabel) {
  const proc = escapeHtml(c?.procedimento || "—")
  const inicio = escapeHtml(c?.inicio || "")
  const fim = escapeHtml(c?.fim || "")
  const motivo = c?.motivo ? ` ${escapeHtml(c.motivo)}` : ""
  const extra = c?.respiroNecessario
    ? ` (+${Number(c.respiroNecessario) || 0} min ${extraLabel || "de deslocamento/descanso"})`
    : ""
  return `${proc} às ${inicio}–${fim}${extra}${motivo}`
}

async function renderWeekGrid(professionalId = null) {
  const grid = document.getElementById("agendaWeekGrid")
  const weekTitle = document.getElementById("agendaWeekTitle")
  if (!grid) return []

  const start = mondayOf(selectedDate)
  const end = addDaysStr(start, WEEK_DAY_COUNT - 1)
  const a = parseDateStr(start)
  const b = parseDateStr(end)
  if (weekTitle) {
    weekTitle.textContent =
      a.getMonth() === b.getMonth()
        ? `${a.getDate()}–${b.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()}`
        : `${a.getDate()} ${MONTHS[a.getMonth()].slice(0, 3)} – ${b.getDate()} ${MONTHS[b.getMonth()].slice(0, 3)} ${b.getFullYear()}`
  }

  let items = []
  let externals = []
  const members = await getOrgMembers().catch(() => [])
  try {
    items = await listAppointmentsByRange(start, end, professionalId)
    const donoBlocos = userIdDosBlocos(professionalId, members)
    if (donoBlocos) {
      externals = await listExternalBlocksForRange(start, end, donoBlocos).catch(() => [])
    }
  } catch (err) {
    console.error("[AGENDA] semana", err)
    grid.innerHTML = `<p class="agenda-empty">Não foi possível carregar a semana.</p>`
    return []
  }

  const byDate = {}
  for (const row of items) {
    if (!row?.data) continue
    ;(byDate[row.data] ||= []).push(row)
  }

  const hint = document.querySelector(".agenda-week-hint")
  const cols = !professionalId ? (members || []).filter((m) => m.user_id) : []
  const dayItems = byDate[selectedDate] || []
  if (cols.length && dayItems.some((a) => !a.user_id)) {
    cols.push({ user_id: "", display_name: "Clínica" })
  }
  const useProfCols = !professionalId && cols.length > 0

  if (hint) {
    hint.textContent = useProfCols
      ? "Cada coluna é uma profissional. Cinza = ocupado no Google dela (sem o que está escrito lá). Clique no vazio para marcar nela."
      : "Clique no vazio para marcar. Filtre a profissional no topo para ver o ocupado da agenda pessoal (Google), sem detalhes."
  }
  grid.classList.toggle("agenda-week--cols", useProfCols)
  grid.setAttribute("aria-label", useProfCols ? "Agenda do dia por profissional" : "Agenda da semana")

  if (useProfCols) {
    const n = cols.length
    grid.style.setProperty("--agenda-cols", String(n))
    const extByUser = {}
    await Promise.all(
      cols
        .filter((m) => m.user_id)
        .map(async (m) => {
          extByUser[m.user_id] = await listExternalBlocksForRange(selectedDate, selectedDate, m.user_id).catch(() => [])
        })
    )
    let html = weekDayStripHtml(start)
    html += `<div class="agenda-week-row agenda-week-row--head agenda-week-row--prof"><span class="agenda-week-gutter"></span>`
    const uid = await agendaUserId()
    const colLabels = cols.map((m, i) => profPrimeiroNome([m], m.user_id) || memberLabel(m, i, uid))
    colLabels.forEach((label) => {
      html += `<span class="agenda-week-colh" title="${escapeHtml(label)}">${escapeHtml(label)}</span>`
    })
    html += `</div>`
    for (let h = WEEK_START_HOUR; h <= WEEK_END_HOUR; h++) {
      const hh = String(h).padStart(2, "0")
      html += `<div class="agenda-week-row agenda-week-row--prof"><span class="agenda-week-gutter">${hh}:00</span>`
      cols.forEach((m, i) => {
        const hourStart = new Date(`${selectedDate}T${hh}:00:00`)
        const hourEnd = new Date(hourStart.getTime() + 60 * 60000)
        const hourItems = dayItems.filter((apt) => {
          if (Math.floor(parseHoraToMinutes(apt.hora) / 60) !== h) return false
          return String(apt.user_id || "") === String(m.user_id || "")
        })
        const clinicBlocks = hourItems.map((apt) => htmlWeekAptBlock(apt, { showProf: false, members })).join("")
        const ocupados = (extByUser[m.user_id] || [])
          .filter((b) =>
            rangesOverlap(hourStart.getTime(), hourEnd.getTime(), new Date(b.start_at).getTime(), new Date(b.end_at).getTime())
          )
          .map((b) => htmlWeekOcupado(b))
          .join("")
        const livre = clinicBlocks || ocupados ? "" : " Livre"
        html += `<div class="agenda-week-cell" data-date="${selectedDate}" data-hour="${hh}:00" data-user-id="${escapeHtml(m.user_id || "")}" aria-label="${escapeHtml(colLabels[i])} ${hh}:00${livre}">${clinicBlocks}${ocupados}</div>`
      })
      html += `</div>`
    }
    grid.innerHTML = html
    bindWeekGridClicks(grid)
    return items
  }

  grid.style.removeProperty("--agenda-cols")
  let html = `<div class="agenda-week-row agenda-week-row--head"><span class="agenda-week-gutter"></span>`
  const dayNames = nomesDiasSemana().slice(1)
  for (let i = 0; i < WEEK_DAY_COUNT; i++) {
    const ds = addDaysStr(start, i)
    const [, m, d] = ds.split("-")
    const isSelected = ds === selectedDate
    const isToday = ds === getTodayStr()
    html += `<button type="button" class="agenda-week-head${isSelected ? " is-selected" : ""}${isToday ? " is-today" : ""}" data-date="${ds}">${dayNames[i]} <span>${d}/${m}</span></button>`
  }
  html += `</div>`

  for (let h = WEEK_START_HOUR; h <= WEEK_END_HOUR; h++) {
    const hh = String(h).padStart(2, "0")
    html += `<div class="agenda-week-row"><span class="agenda-week-gutter">${hh}:00</span>`
    for (let i = 0; i < WEEK_DAY_COUNT; i++) {
      const ds = addDaysStr(start, i)
      const hourStart = new Date(`${ds}T${hh}:00:00`)
      const hourEnd = new Date(hourStart.getTime() + 60 * 60000)
      const hourItems = (byDate[ds] || []).filter((apt) => Math.floor(parseHoraToMinutes(apt.hora) / 60) === h)
      const clinicBlocks = hourItems.map((apt) => htmlWeekAptBlock(apt, { showProf: !professionalId, members })).join("")
      const ocupados = (externals || [])
        .filter((b) => rangesOverlap(hourStart.getTime(), hourEnd.getTime(), new Date(b.start_at).getTime(), new Date(b.end_at).getTime()))
        .map((b) => htmlWeekOcupado(b))
        .join("")
      // "is-selected" marca a coluna do dia escolhido: no celular só ela aparece (ver CSS da agenda).
      html += `<div class="agenda-week-cell${ds === selectedDate ? " is-selected" : ""}" data-date="${ds}" data-hour="${hh}:00">${clinicBlocks}${ocupados}</div>`
    }
    html += `</div>`
  }

  grid.innerHTML = html
  bindWeekGridClicks(grid)
  return items
}

/** Converte "09:00" ou "9:00" em minutos desde meia-noite. */
function parseHoraToMinutes(horaStr) {
  if (!horaStr) return 0
  const s = String(horaStr).trim().slice(0, 5)
  const [h, m] = s.split(":").map((n) => parseInt(n, 10) || 0)
  return h * 60 + m
}

function htmlAcoesLembrete(a) {
  if (a.item_type === "event") return ""
  const r = rotuloLembrete(a)
  if (!r.enviar) {
    return `<span class="agenda-lembrete-enviado" title="${escapeHtml(r.title)}" role="img" aria-label="${escapeHtml(r.title)}">${icone("check", { tamanho: 16 })}</span>`
  }
  const primeira = a.reminder_sent_at
    ? `<span class="agenda-lembrete-enviado" title="1ª tentativa enviada; ainda sem confirmação">1ª</span>`
    : ""
  const glyph = r.n >= 2 ? "2ª" : icone("prancheta", { tamanho: 18 })
  return `${primeira}<button type="button" class="btn-lembrete btn-icon-sm" data-id="${a.id}" data-tentativa="${r.n}" title="${escapeHtml(r.title)}" aria-label="${escapeHtml(r.title)}">${glyph}</button>`
}

/** Timeline: 6h–22h (horário comercial), blocos maiores estilo Google. */
function renderDayList(date, professionalId = null, weekItems = null) {
  const listaAgenda = document.getElementById("listaAgenda")
  const dayTitleEl = document.getElementById("agendaDayTitle")
  if (!listaAgenda) return

  if (dayTitleEl) {
    const [y, m, d] = date.split("-")
    dayTitleEl.textContent = `Agendamentos do dia ${d}/${m}/${y}`
  }

  const dayFromWeek = Array.isArray(weekItems)
    ? weekItems.filter((a) => a?.data === date)
    : null
  const appointmentsP = dayFromWeek
    ? Promise.resolve(dayFromWeek)
    : listAppointmentsByDate(date, professionalId)

  Promise.all([
    appointmentsP,
    getOrgMembers()
      .catch(() => [])
      .then((members) => {
        const dono = userIdDosBlocos(professionalId, members)
        return dono ? listExternalBlocksForRange(date, date, dono).catch(() => []) : []
      }),
    listProcedures(true).catch(() => []),
  ])
    .then(async ([data, externals, procedures]) => {
      const cliente = (a) => a.clientes || a.clients || {}
      const hora = (a) => a.hora ?? ""
      const isEvent = (a) => a.item_type === "event"
      const items = data || []
      const members = !professionalId ? await getOrgMembers().catch(() => []) : []

      if (items.length === 0 && !(externals || []).length) {
        listaAgenda.innerHTML = `
          ${vazioHtml({ icone: "agenda", titulo: "Dia livre na agenda", texto: "Clique num horário da grade ou crie um novo.", acao: { rotulo: "Novo horário", alvo: "btnNovoAgendamento" } })}
        `
        renderAgendaAfazeres(date)
        return
      }

      const rows = items
        .slice()
        .sort((a, b) => parseHoraToMinutes(a.hora) - parseHoraToMinutes(b.hora))
        .map((a) => {
          const nome = isEvent(a)
            ? (a.event_title || "Evento")
            : (cliente(a).nome || cliente(a).name || "—")
          const proc = isEvent(a) ? (a.event_type || "") : (a.procedimento || "")
          const prof = !professionalId && !isEvent(a) ? profPrimeiroNome(members, a.user_id) : ""
          const linha = [proc, prof, a.is_retorno ? "retorno" : ""].filter(Boolean).join(" · ")
          return `
    <div class="calendar-event agenda-day-row ${isEvent(a) ? "calendar-event--event" : "calendar-event--procedure"} ${a.is_retorno ? "calendar-event--retorno" : ""}"
         data-id="${a.id}"
         data-tel="${(cliente(a).telefone || cliente(a).phone || "").replace(/"/g, "&quot;")}"
         data-email="${(cliente(a).email || "").replace(/"/g, "&quot;")}">
      <div class="agenda-day-row-time">${escapeHtml(hora(a))}</div>
      <div class="agenda-day-row-main">
        <strong>${escapeHtml(nome)}</strong>
        <span>${escapeHtml(linha)}</span>
      </div>
      <div class="calendar-event-block-actions">
        ${htmlAcoesLembrete(a)}
        ${!isEvent(a) ? `<button type="button" class="btn-email-lembrete btn-icon-sm" data-id="${a.id}" title="E-mail" aria-label="Lembrete por e-mail">${icone("email", { tamanho: 18 })}</button>` : ""}
        ${!isEvent(a) ? `<button type="button" class="btn-whats btn-icon-sm" title="WhatsApp" aria-label="Lembrete por WhatsApp">${icone("whatsapp", { tamanho: 18 })}</button>` : ""}
      </div>
    </div>`
        })
        .join("")

      const ocupadoRows = (externals || []).map((b) => {
        const ini = new Date(b.start_at)
        const fim = new Date(b.end_at)
        const t0 = `${String(ini.getHours()).padStart(2, "0")}:${String(ini.getMinutes()).padStart(2, "0")}`
        const t1 = `${String(fim.getHours()).padStart(2, "0")}:${String(fim.getMinutes()).padStart(2, "0")}`
        const manual = isBloqueioManual(b) && b.id
        const apagar = manual
          ? `<div class="agenda-day-row-actions"><button type="button" class="btn-icon-sm btn-apagar-bloqueio" data-ext-id="${escapeHtml(b.id)}" title="Apagar bloqueio" aria-label="Apagar bloqueio">${icone("x", { tamanho: 16 })}</button></div>`
          : ""
        const title = manual ? "Bloqueio manual (outra plataforma)" : "Agenda pessoal — a clínica não vê o conteúdo"
        return `
    <div class="calendar-event agenda-day-row calendar-event--ocupado" title="${title}">
      <div class="agenda-day-row-time">${t0}–${t1}</div>
      <div class="agenda-day-row-main"><strong>${escapeHtml(labelOcupado(b))}</strong></div>
      ${apagar}
    </div>`
      }).join("")

      const aluguelTxt = textoAluguelNaAgenda(resumoAluguelNaAgenda(items, procedures))
      const aluguelBanner = aluguelTxt
        ? `<p class="agenda-aluguel-dia">${escapeHtml(aluguelTxt)}</p>`
        : ""
      listaAgenda.innerHTML = `${aluguelBanner}<div class="agenda-day-list">${rows}${ocupadoRows}</div>`

      listaAgenda.querySelectorAll(".btn-apagar-bloqueio[data-ext-id]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation()
          confirmarApagarBloqueio(btn.dataset.extId)
        }
      })
      bindEditEvents()
      bindLembreteButtons(items, date)
      bindEmailLembreteButtons(items, date)
      notificarSemResponsavel().catch(() => {})
      renderAgendaAfazeres(date)
    })
    .catch((err) => {
      console.error("[AGENDA] erro lista dia", err)
      listaAgenda.innerHTML = `<p class="agenda-empty">Erro ao carregar agendamentos.</p>`
    })
}

/** Preenche o bloco "Tarefas do dia" na agenda (afazeres com prazo nesta data; não ocupam horário). */
async function renderAgendaAfazeres(date) {
  const wrap = document.getElementById("agendaAfazeresWrap")
  const listEl = document.getElementById("listaAgendaAfazeres")
  if (!wrap || !listEl) return
  try {
    const afazeres = await listAfazeresByPrazo(date)
    const members = await getOrgMembers()
    const roleByUser = (members || []).reduce((acc, m) => { acc[m.user_id] = m.role; return acc }, {})
    const roleLabels = { master: "Administrador", gestor: "Gestor", staff: "Colaborador", viewer: "Visualização" }
    const { data: { user } } = await supabase.auth.getUser()
    const currentUserId = user?.id

    if (!afazeres || afazeres.length === 0) {
      listEl.innerHTML = "<p class=\"agenda-afazeres-empty\">Nenhuma tarefa com prazo neste dia.</p>"
      return
    }
    listEl.innerHTML = afazeres.map((a) => {
      const role = roleByUser[a.responsavel_user_id]
      const roleLabel = roleLabels[role] || role || "—"
      const responsavelLabel = a.responsavel_user_id === currentUserId ? "Você" : roleLabel
      const statusLabel = a.status === "concluido" ? "Concluída" : a.status === "em_andamento" ? "Em andamento" : "Pendente"
      return `
        <div class="calendar-event calendar-event--afazer" data-afazer-id="${a.id}">
          <div class="calendar-event-time calendar-event-time--afazer" aria-hidden="true">${icone("alfinete", { tamanho: 16 })}</div>
          <div class="calendar-event-name">
            ${escapeHtml(a.titulo || "Tarefa")}
            <span class="calendar-event-afazer-meta">Responsável: ${responsavelLabel} · ${statusLabel}</span>
          </div>
        </div>
      `
    }).join("")
  } catch (e) {
    console.warn("[AGENDA] afazeres do dia", e)
    listEl.innerHTML = "<p class=\"agenda-afazeres-empty\">Erro ao carregar tarefas do dia.</p>"
  }
}

/** Liga botões "Enviar lembrete" nos itens do dia: mensagem com link de confirmação e registro de envio. */
function bindLembreteButtons(items, date) {
  const listaAgenda = document.getElementById("listaAgenda")
  if (!listaAgenda || !items?.length) return
  listaAgenda.querySelectorAll(".btn-lembrete").forEach((btn) => {
    const id = btn.dataset.id
    const item = items.find((a) => a.id === id)
    if (!item) return
    btn.onclick = async (e) => {
      e.stopPropagation()
      const profile = await getOrganizationProfile().catch(() => ({}))
      const cliente = item.clientes || item.clients || {}
      const nome = cliente.nome || cliente.name || "Cliente"
      const tel = cliente.telefone || cliente.phone || ""
      const hora = item.hora || ""
      const [y, m, d] = (date || selectedDate).split("-")
      const dataFmt = `${d}/${m}/${y}`
      let linkConfirmar = ""
      try {
        const conf = await createConfirmation(id)
        if (conf?.token) {
          const base = typeof window !== "undefined" && window.location?.origin ? window.location.origin : ""
          linkConfirmar = `${base}/portal.html?confirmToken=${encodeURIComponent(conf.token)}`
        }
      } catch (err) {
        console.warn("[AGENDA] createConfirmation falhou, enviando lembrete sem link", err)
      }
      const vars = { nome_cliente: nome, data: dataFmt, hora, nome_clinica: profile.name || "Clínica", link_confirmar: linkConfirmar }
      const texto = await buildMessage("lembrete_agendamento", vars, { useConfirmar: !!linkConfirmar })
      const segunda = Number(btn.dataset.tentativa) >= 2
      try {
        navigator.clipboard.writeText(texto)
      } catch (_) {}
      if (tel) {
        const num = String(tel).replace(/\D/g, "")
        if (num.length >= 10) sendWhatsapp(num, texto, { origem: origemLembreteWhatsapp(btn.dataset.tentativa), clientId: item.cliente_id || item.client_id || "" })
      }
      toast(segunda
        ? "Segunda tentativa: confira o WhatsApp antes de enviar. Nada sai sozinho."
        : "Lembrete com link de confirmação. Confira o WhatsApp antes de enviar.")
      try {
        await withOrg(supabase.from("agenda").update({ reminder_sent_at: new Date().toISOString() }).eq("id", id))
        renderDayList(date || selectedDate)
      } catch (_) {
        // Coluna reminder_sent_at pode não existir ainda
      }
    }
  })
}

/** Botão E-mail: abre o cliente de e-mail com mensagem personalizada (custo zero). */
function bindEmailLembreteButtons(items, date) {
  const listaAgenda = document.getElementById("listaAgenda")
  if (!listaAgenda || !items?.length) return
  listaAgenda.querySelectorAll(".btn-email-lembrete").forEach((btn) => {
    const id = btn.dataset.id
    const item = items.find((a) => a.id === id)
    if (!item) return
    btn.onclick = async (e) => {
      e.stopPropagation()
      const cliente = item.clientes || item.clients || {}
      const email = (cliente.email || "").trim()
      if (!email) {
        toast("Cliente sem e-mail cadastrado. Cadastre no perfil do cliente.")
        return
      }
      const profile = await getOrganizationProfile().catch(() => ({}))
      const nome = cliente.nome || cliente.name || "Cliente"
      const hora = item.hora || ""
      const [y, m, d] = (date || selectedDate).split("-")
      const dataFmt = `${d}/${m}/${y}`
      let linkConfirmar = ""
      try {
        const conf = await createConfirmation(id)
        if (conf?.token) {
          const base = typeof window !== "undefined" && window.location?.origin ? window.location.origin : ""
          linkConfirmar = `${base}/portal.html?confirmToken=${encodeURIComponent(conf.token)}`
        }
      } catch (_) {}
      const vars = { nome_cliente: nome, data: dataFmt, hora, nome_clinica: profile.name || "Clínica", link_confirmar: linkConfirmar }
      const { subject: assunto, body: corpo } = await buildEmailLembrete(vars, linkConfirmar)
      const mailto = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`
      window.location.href = mailto
      try {
        await withOrg(supabase.from("agenda").update({ reminder_sent_at: new Date().toISOString() }).eq("id", id))
        renderDayList(date || selectedDate)
      } catch (_) {}
      toast("E-mail aberto. Envie pelo seu programa de e-mail (custo zero).")
    }
  })
}

/**
 * Se houver agendamentos (hoje + 7 dias) sem profissional, cria notificação.
 * "Se ninguém está responsável, o sistema avisa." — não acusa, não bloqueia.
 */
async function notificarSemResponsavel() {
  const orgId = getActiveOrg()
  if (!orgId) return
  const today = getTodayStr()
  const endDate = new Date()
  endDate.setDate(endDate.getDate() + 7)
  const end = endDate.toISOString().slice(0, 10)
  const { data: items } = await withOrg(
    supabase.from("agenda").select("id").gte("data", today).lte("data", end).is("user_id", null)
  )
  if (!items || items.length === 0) return
  const { avisarSemResponsavel } = await import("../services/avisos.service.js")
  await avisarSemResponsavel(items.length)
}

/** Monta mensagem de aniversário (usa modelo da org se existir; senão padrão com ou sem brinde). */
async function buildMensagemAniversario(nomeCliente, brindeHabilitado, nomeEmpresa) {
  const vars = { nome_cliente: nomeCliente, nome_clinica: nomeEmpresa || "Clínica", data: "", hora: "", link_confirmar: "" }
  return buildMessage("aniversario", vars, { brindeAniversario: !!brindeHabilitado })
}

/** Carrega e exibe aniversariantes do dia / desta semana; botão Enviar mensagem (copia + WhatsApp). */
async function renderAniversariantes() {
  const wrap = document.getElementById("agendaAniversariantesWrap")
  const listEl = document.getElementById("agendaAniversariantesList")
  if (!wrap || !listEl) return
  try {
    const [aniversariantes, profile] = await Promise.all([
      getAniversariantes("semana"),
      getOrganizationProfile().catch(() => ({}))
    ])
    const brinde = !!profile.brinde_aniversario_habilitado
    const nomeEmpresa = profile.name || "Clínica"
    if (!aniversariantes.length) {
      listEl.innerHTML = "<p class=\"agenda-aniversariantes-empty\">Nenhum aniversariante nesta semana.</p>"
      return
    }
    listEl.innerHTML = aniversariantes
      .map(
        (c) => {
          const nome = (c.name || "").trim() || "Cliente"
          const quando = c._quando || ""
          return `
    <div class="agenda-aniversariante-item">
      <span class="agenda-aniversariante-nome">${escapeHtml(nome)}</span>
      <span class="agenda-aniversariante-quando">${escapeHtml(quando)}</span>
      <button type="button" class="btn-enviar-msg-aniversario" data-client-id="${escapeHtml(String(c.id || "")).replace(/"/g, "&quot;")}" data-nome="${escapeHtml(nome).replace(/"/g, "&quot;")}" data-phone="${escapeHtml(String(c.phone || "")).replace(/"/g, "&quot;")}">Enviar mensagem</button>
    </div>`
        }
      )
      .join("")
    listEl.querySelectorAll(".btn-enviar-msg-aniversario").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation()
        const nome = btn.dataset.nome || "Cliente"
        const msg = await buildMensagemAniversario(nome, brinde, nomeEmpresa)
        const phone = (btn.dataset.phone || "").replace(/\D/g, "")
        try {
          navigator.clipboard.writeText(msg)
          toast("Mensagem copiada. Cole no WhatsApp ou e-mail.")
        } catch (_) {
          toast("Copie a mensagem manualmente.")
        }
        if (phone.length >= 10) sendWhatsapp(phone, msg, { origem: "agenda_aniversario", clientId: btn.dataset.clientId || "" })
      })
    })
  } catch (e) {
    console.error("[AGENDA] aniversariantes", e)
    listEl.innerHTML = "<p class=\"agenda-aniversariantes-empty\">Erro ao carregar aniversariantes.</p>"
  }
}

/* =====================
   MODAIS
===================== */

function bindAgendaEsperaWa(scope) {
  (scope || document).querySelectorAll(".agenda-espera-wa").forEach((btn) => {
    if (btn.dataset.boundWa) return
    btn.dataset.boundWa = "1"
    btn.addEventListener("click", async () => {
      try {
        await sendWhatsapp(btn.dataset.phone, btn.dataset.msg, {
          origem: "agenda_espera",
          clientId: btn.dataset.clientId || "",
          waitlistId: btn.dataset.waitlistId || "",
        })
        toast("WhatsApp aberto. Confira antes de enviar.")
      } catch (e) {
        toastErro(e, "Não foi possível abrir o WhatsApp.")
      }
    })
  })
}

async function preencherEsperaEncaixeNoModal() {
  const box = document.getElementById("agendaEsperaEncaixe")
  if (!box) return
  const data = document.getElementById("data")?.value || ""
  const proc = (document.getElementById("proc")?.value || "").trim()
  if (!data) {
    box.innerHTML = ""
    return
  }
  let espera = []
  try {
    espera = await listWaitlist("aberta")
  } catch (err) {
    box.innerHTML = err?.code === "SQL_AUSENTE" ? htmlHintWaitlistSql() : ""
    return
  }
  const matches = matchWaitlistToSlot(espera, { data, procedimento: proc })
  if (!matches.length) {
    box.innerHTML = ""
    return
  }
  const profile = await getOrganizationProfile().catch(() => ({}))
  const clinic = profile?.name || "nossa clínica"
  const hora = document.getElementById("hora")?.value || ""
  const extra = `${data} ${hora}`.trim()
  box.innerHTML = `<p class="agenda-baixa-hint">Quem espera um horário neste dia. Encaixar preenche o formulário. WhatsApp só no clique.</p><ul class="agenda-espera-match">${
    matches.slice(0, 5).map((w) => {
      const tel = String(w.phone || "").replace(/\D/g, "")
      const msg = filaWhatsappTemplate({
        name: w.nome,
        sinal: "espera",
        clinic,
        extra,
      })
      const encaixar = `<button type="button" class="btn-sm agenda-espera-encaixar" data-waitlist-id="${escapeAttr(w.id)}" data-client-id="${escapeAttr(w.client_id || "")}" data-proc="${escapeAttr(w.procedure_name || "")}">Encaixar ${escapeHtml(w.nome || "")}</button>`
      const wa = tel.length >= 10
        ? `<button type="button" class="btn-secondary btn-sm agenda-espera-wa" data-waitlist-id="${escapeAttr(w.id)}" data-client-id="${escapeAttr(w.client_id || "")}" data-phone="${escapeAttr(w.phone || "")}" data-msg="${escapeAttr(msg)}">Avisar</button>`
        : ""
      return `<li>${encaixar} ${wa}</li>`
    }).join("")
  }</ul>`
  bindAgendaEsperaWa(box)
  box.querySelectorAll(".agenda-espera-encaixar").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cliente = document.getElementById("cliente")
      if (btn.dataset.clientId && cliente) {
        cliente.value = btn.dataset.clientId
        cliente.dispatchEvent(new Event("change"))
      } else if (!btn.dataset.clientId) {
        toast("Essa pessoa ainda não está no cadastro. Escolha o cliente no campo acima.")
      }
      if (btn.dataset.proc) definirProcedimentoNoForm({ nome: btn.dataset.proc })
      const waitEl = document.getElementById("agendaWaitlistId")
      if (waitEl) waitEl.value = btn.dataset.waitlistId || ""
      toast("Encaixe no formulário. Confira e salve. Nada foi enviado no WhatsApp.")
    })
  })
}

/* =====================
   JANELA "NOVO / EDITAR AGENDAMENTO"
   Ordem da recepção: Paciente → Procedimento → Dia e hora → Profissional e sala → Mais opções.
   A janela abre na hora; as listas carregam dentro dela.
===================== */

/** Valor da opção "Outro (escrever)" do procedimento: não é id do catálogo. */
const PROC_OUTRO = "__outro__"

const AGENDA_CONFIG_PADRAO = { sala_obrigatoria: true, profissional_obrigatorio: true, respiro_sala_minutos: 10, respiro_profissional_minutos: 5 }

/** Id do procedimento do catálogo escolhido na janela (null para "Outro" ou nada). */
function lerProcedureIdDoForm() {
 const v = (document.getElementById("procCatalog")?.value || "").trim()
 return v && v !== PROC_OUTRO ? v : null
}

/** true enquanto as listas da janela ainda estão carregando (não deixa salvar sem elas). */
function agendaFormCarregando() {
 return document.getElementById("agendaForm")?.dataset.carregando === "1"
}

/**
 * Escolhe o procedimento na janela: pelo id do catálogo, pelo nome igual a um do catálogo
 * ou, se não achar, em "Outro (escrever)" com o nome digitado.
 * `texto` e `duracao` mantêm o que já estava salvo (editar).
 */
function definirProcedimentoNoForm({ procedureId = "", nome = "", texto = null, duracao = null, casarNome = true } = {}) {
 const sel = document.getElementById("procCatalog")
 const procEl = document.getElementById("proc")
 if (!sel) return
 const opcoes = [...sel.options]
 let alvo = ""
 if (procedureId && opcoes.some((o) => o.value === procedureId)) alvo = procedureId
 else if (nome) {
  const n = normalizarBusca(nome)
  const achou = casarNome && opcoes.find((o) => o.dataset.name && normalizarBusca(o.dataset.name) === n)
  alvo = achou ? achou.value : PROC_OUTRO
 }
 if (!alvo) return
 sel.value = alvo
 sel.dispatchEvent(new Event("change"))
 // A parte síncrona do "change" já rodou: agora vale o que estava salvo.
 if (alvo === PROC_OUTRO && procEl) procEl.value = nome
 if (texto && procEl) procEl.value = texto
 const durEl = document.getElementById("procDuration")
 if (duracao && durEl) {
  durEl.value = duracao
  durEl.dispatchEvent(new Event("change"))
 }
}

function htmlFormAgendamento({ modo, data, hora, duracao = 60, procTexto = "", waitlistId = "", retorno = false, modeloMarcado = true, modeloPct = "" }) {
 const novo = modo === "novo"
 const suf = novo ? "" : "Edit"
 return `
  <div id="agendaForm" class="agenda-form" data-carregando="1">
   <div class="agenda-form-bloco">
    <label for="cliente" class="agenda-form-titulo">Paciente</label>
    <select id="cliente">
     <option value="">Carregando pacientes…</option>
    </select>
    <p id="agendaModeloAviso" class="form-hint hidden"></p>
    <button type="button" class="btn-link" id="btnAgendaNovoPaciente" aria-expanded="false" aria-controls="agendaNovoPacienteWrap">Cadastrar paciente agora</button>
    <div id="agendaNovoPacienteWrap" class="hidden agenda-novo-paciente">
     <label for="agendaNovoNome">Nome</label>
     <input type="text" id="agendaNovoNome" autocomplete="name">
     <label class="field-label" for="agendaNovoPhone">WhatsApp</label>
     <input type="tel" id="agendaNovoPhone" inputmode="tel" placeholder="(00) 00000-0000" maxlength="15">
     <button type="button" class="btn-secondary" id="btnAgendaSalvarPaciente">Salvar paciente</button>
    </div>
   </div>

   <div class="agenda-form-bloco">
    <label for="procCatalog" class="agenda-form-titulo">Procedimento</label>
    <select id="procCatalog">
     <option value="">Carregando procedimentos…</option>
    </select>
    <div id="agendaProcOutroWrap" class="hidden">
     <label for="proc">Nome do procedimento</label>
     <input id="proc" placeholder="Ex.: Limpeza de pele" value="${escapeAttr(procTexto || "")}">
    </div>
    <p id="agendaProcInfo" class="form-hint" aria-live="polite"></p>
    ${novo ? `<input type="hidden" id="agendaWaitlistId" value="${escapeAttr(waitlistId)}">
    <div id="agendaEsperaEncaixe" class="agenda-espera-encaixe" aria-live="polite"></div>` : ""}
   </div>

   <div class="agenda-form-bloco">
    <p class="agenda-form-titulo">Dia e hora</p>
    <div class="agenda-form-linha">
     <div>
      <label for="data">Dia</label>
      <input type="date" id="data" value="${escapeAttr(data || "")}" required>
     </div>
     <div>
      <label for="hora">Hora</label>
      <input type="time" id="hora" value="${escapeAttr(hora || "")}" required>
     </div>
    </div>
   </div>

   <div class="agenda-form-bloco">
    <p class="agenda-form-titulo">Profissional e sala</p>
    <p id="agendaDisponiveis" class="agenda-disponiveis-msg" aria-live="polite"></p>
    <label for="profissional">Profissional<span id="agendaProfObrig"></span></label>
    <select id="profissional">
     <option value="">Carregando…</option>
    </select>
    <div id="agendaProfHint"></div>
    <p id="agendaProfStatus" class="agenda-prof-status" aria-live="polite"></p>
    <label for="sala">Sala ou cabine<span id="agendaSalaObrig"></span></label>
    <select id="sala">
     <option value="">Carregando…</option>
    </select>
    <p id="agendaSalaStatus" class="agenda-sala-status" aria-live="polite"></p>
   </div>

   <details class="agenda-modal-mais">
    <summary>Mais opções</summary>
    <label for="procDuration">Duração (minutos)</label>
    <input type="number" id="procDuration" min="5" step="5" value="${Number(duracao) || 60}">
    <p class="form-hint">Vem do procedimento. Mude só se este horário for mais curto ou mais longo.</p>

    <div id="agendaSoldByWrap"></div>

    ${novo ? `<label for="agendaPlano">Plano terapêutico (opcional)</label>
    <select id="agendaPlano"><option value="">Nenhum — só este horário</option></select>
    <p id="agendaPlanoPreview" class="agenda-plano-preview"></p>
    <label class="agenda-plano-sessoes hidden" id="agendaPlanoSessoesWrap">
     <input type="checkbox" id="agendaPlanoSessoes" checked>
     Agendar as demais sessões a cada 7 dias (mesmo horário). Conflito pula a sessão.
    </label>` : ""}

    <div class="agenda-retorno-option">
     <label><input type="checkbox" id="agendaIsRetorno" ${retorno ? "checked" : ""}> Retorno (não gera receita)</label>
     <p class="agenda-retorno-hint">Marque para consultas de retorno (ex.: pós-botox). O horário ocupa a agenda, mas não entra no faturamento previsto.</p>
    </div>

    <div id="agendaModeloWrap${suf}" class="agenda-modelo-wrap hidden">
     <p class="agenda-modelo-title">Paciente modelo</p>
     <label><input type="checkbox" id="agendaAplicarDescontoModelo${suf}" ${modeloMarcado ? "checked" : ""}> Aplicar desconto modelo neste agendamento</label>
     <label for="agendaDescontoModeloPct${suf}">Desconto neste agendamento (%)</label>
     <input type="number" id="agendaDescontoModeloPct${suf}" min="0" max="100" step="0.5" value="${modeloPct != null ? escapeAttr(String(modeloPct)) : ""}" placeholder="Ex.: 30">
    </div>

    <p class="agenda-modal-respiro-hint" id="agendaRespiroHint"></p>

    ${novo ? `<div class="agenda-external-block">
     <label>
      <input type="checkbox" id="onlyExternalBlock">
      Marcar apenas como indisponível (compromisso externo do profissional, sem cliente)
     </label>
     <p class="agenda-external-block-hint">
      O horário aparecerá como ocupado na disponibilidade do profissional, mas não criará atendimento na agenda da clínica.
     </p>
    </div>` : ""}
   </details>
  </div>
 `
}

/**
 * Carrega as listas dentro da janela já aberta e liga o comportamento:
 * procedimento único com "Outro (escrever)", disponibilidade automática e sugestão
 * de profissional e sala livres.
 */
async function ligarFormAgendamento(ctx = {}) {
 const { modo, excludeId = null } = ctx
 const novo = modo === "novo"
 const suf = novo ? "" : "Edit"
 const form = document.getElementById("agendaForm")
 if (!form) return
 // A janela já está na tela; só o "Salvar" espera as listas (paciente, procedimento, profissional, sala).
 const salvarBtn = document.querySelector('#modal button[type="submit"]')
 if (salvarBtn) {
  salvarBtn.disabled = true
  salvarBtn.setAttribute("aria-busy", "true")
  salvarBtn.title = "Carregando as listas…"
 }

 const [clientes, members, uid, salas, config, procedures, planos] = await Promise.all([
  listClientesForSelect().catch(() => []),
  getOrgMembers().catch(() => []),
  agendaUserId().catch(() => ""),
  listSalas().catch(() => []),
  getAgendaConfig().catch(() => AGENDA_CONFIG_PADRAO),
  listProcedures(true).catch(() => []),
  novo ? listPlanosTerapeuticos().catch(() => []) : Promise.resolve([]),
 ])
 // Fechou a janela (ou abriu outra) enquanto carregava.
 if (!form.isConnected) return
 const cfg = config || AGENDA_CONFIG_PADRAO

 const clienteSelect = document.getElementById("cliente")
 const procSel = document.getElementById("procCatalog")
 const procEl = document.getElementById("proc")
 const outroWrap = document.getElementById("agendaProcOutroWrap")
 const procInfo = document.getElementById("agendaProcInfo")
 const dataEl = document.getElementById("data")
 const horaEl = document.getElementById("hora")
 const profEl = document.getElementById("profissional")
 const salaEl = document.getElementById("sala")
 const durEl = document.getElementById("procDuration")

 // Paciente
 const opcaoCliente = (c) => `<option value="${escapeAttr(c.id)}" ${c.id === ctx.clienteId ? "selected" : ""} data-busca="${escapeAttr([c.phone, c.cpf].filter(Boolean).join(" ").replace(/"/g, ""))}" data-modelo="${c.is_paciente_modelo ? "1" : "0"}" data-discount="${c.model_discount_pct != null ? escapeAttr(String(c.model_discount_pct)) : ""}">${escapeHtml(c.nome || c.name || "")}${c.is_paciente_modelo ? " (modelo)" : ""}</option>`
 // Editar não tem opção vazia (o horário sempre tem paciente).
 clienteSelect.innerHTML = (novo ? `<option value="">Escolha a paciente…</option>` : "") + (clientes || []).map(opcaoCliente).join("")

 const modeloWrap = document.getElementById(`agendaModeloWrap${suf}`)
 const descontoModeloPctEl = document.getElementById(`agendaDescontoModeloPct${suf}`)
 const modeloAviso = document.getElementById("agendaModeloAviso")
 function updateModeloWrap() {
  const opt = clienteSelect?.selectedOptions?.[0]
  const isModelo = opt?.dataset?.modelo === "1"
  if (modeloWrap) modeloWrap.classList.toggle("hidden", !isModelo)
  if (modeloAviso) {
   modeloAviso.classList.toggle("hidden", !isModelo)
   modeloAviso.textContent = isModelo ? "Paciente modelo: o desconto dela está em “Mais opções”." : ""
  }
  if (isModelo && descontoModeloPctEl && opt?.dataset?.discount !== undefined && opt.dataset.discount !== "") {
   descontoModeloPctEl.value = opt.dataset.discount
  }
 }
 tornarSelectBuscavel(clienteSelect, { placeholder: "Digite o nome ou telefone…" })
 clienteSelect.addEventListener("change", updateModeloWrap)
 updateModeloWrap()
 bindAgendaCadastroRapido(clienteSelect)

 // Procedimento: um campo só (catálogo com busca + "Outro (escrever)")
 const opcaoProc = (p) => `<option value="${escapeAttr(p.id)}" data-name="${escapeAttr(p.name || "")}" data-duration="${Number(p.duration_minutes) || 60}">${escapeHtml(p.name || "")}</option>`
 procSel.innerHTML = `<option value="">Escolha o procedimento…</option>`
  + `<option value="${PROC_OUTRO}" data-busca="outro escrever texto livre">Outro (escrever)</option>`
  + (procedures || []).map(opcaoProc).join("")
 tornarSelectBuscavel(procSel, { placeholder: "Digite o procedimento…", vazio: "Nenhum procedimento com esse nome. Escolha “Outro (escrever)”." })

 function atualizarInfoProc() {
  if (!procInfo) return
  const v = procSel.value
  const min = Number(durEl?.value) || 60
  procInfo.textContent = v ? `Duração: ${min} min. Para mudar, abra “Mais opções”.` : ""
 }
 // Editar: ao abrir, não refiltra (não some com a profissional/sala já salvas).
 let montando = true
 procSel.addEventListener("change", async () => {
  const v = procSel.value
  const outro = v === PROC_OUTRO
  outroWrap?.classList.toggle("hidden", !outro)
  if (outro) {
   if (procEl?.dataset.doCatalogo === "1") procEl.value = ""
   if (procEl) procEl.dataset.doCatalogo = ""
   if (!montando && procEl) procEl.focus()
  } else if (v) {
   const opt = procSel.selectedOptions[0]
   if (procEl) {
    procEl.value = opt?.dataset.name || opt?.textContent || ""
    procEl.dataset.doCatalogo = "1"
   }
   if (durEl) durEl.value = opt?.dataset.duration || 60
  } else {
   if (procEl) procEl.value = ""
   if (durEl) durEl.value = 60
  }
  atualizarInfoProc()
  agendarDisponibilidade()
  if (novo || !montando) {
   await filterSalasAndProfsByProcedure(lerProcedureIdDoForm() || "", salaEl, profEl, salas, members)
   agendarDisponibilidade()
  }
  if (novo) await preencherEsperaEncaixeNoModal()
 })
 if (procEl) procEl.addEventListener("change", () => { if (novo) preencherEsperaEncaixeNoModal() })

 // Profissional e sala
 const profObrig = cfg.profissional_obrigatorio && (members || []).length
 const salaObrig = cfg.sala_obrigatoria && (salas || []).length
 document.getElementById("agendaProfObrig").textContent = profObrig ? " *" : ""
 document.getElementById("agendaSalaObrig").textContent = salaObrig ? " *" : ""
 profEl.innerHTML = `<option value="">Escolha a profissional…</option>` + (members || []).map((m, i) => `<option value="${escapeAttr(m.user_id)}">${escapeHtml(memberLabel(m, i, uid))}</option>`).join("")
 salaEl.innerHTML = (salas || []).length
  ? `<option value="">Escolha a sala…</option>` + salas.map((s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.nome || "")}</option>`).join("")
  : `<option value="">Nenhuma sala cadastrada</option>`
 if ((members || []).length < 2) {
  document.getElementById("agendaProfHint").innerHTML = `<p class="form-hint">Se a profissional já aceitou o convite e não aparece, fale com o suporte.</p>`
 }
 if (ctx.professionalId && [...profEl.options].some((o) => o.value === ctx.professionalId)) profEl.value = ctx.professionalId
 if (ctx.salaId && [...salaEl.options].some((o) => o.value === ctx.salaId)) salaEl.value = ctx.salaId

 // "Mais opções"
 document.getElementById("agendaSoldByWrap").innerHTML = htmlQuemVendeuSelect(members, uid, ctx.soldByUserId || "")
 document.getElementById("agendaRespiroHint").innerHTML = `<strong>Respiro automático:</strong> ${Number(cfg.respiro_sala_minutos) || 0} min para sala, ${Number(cfg.respiro_profissional_minutos) || 0} min para profissional.`
  + (novo
   ? `<br><small>Profissional esporádico com Google: a clínica vê só ocupado/livre (sem o conteúdo da agenda pessoal). Ao salvar, o horário entra no Google dele como “Atendimento na clínica”, com folga para chegar e para o próximo compromisso.</small>`
   : `<br><small>Agenda pessoal (Google): só aparece ocupado, sem detalhes. O horário da clínica também ocupa o Google dele, com tempo de deslocamento.</small>`)

 // Disponibilidade automática: muda procedimento, dia, hora ou duração → confere sozinha.
 let profSugerido = false
 let salaSugerida = false
 let seqDisp = 0
 let timerDisp = null
 function agendarDisponibilidade() {
  clearTimeout(timerDisp)
  timerDisp = setTimeout(() => { atualizarDisponibilidade() }, 250)
 }
 async function atualizarDisponibilidade() {
  const meu = ++seqDisp
  const msg = document.getElementById("agendaDisponiveis")
  if (!msg || !form.isConnected) return
  const date = dataEl?.value
  const time = horaEl?.value
  if (!date || !time) {
   msg.textContent = "Escolha o dia e a hora para ver quem está livre."
   msg.className = "agenda-disponiveis-msg"
   return
  }
  const duration = Number(durEl?.value) || 60
  const procedureId = lerProcedureIdDoForm()
  msg.textContent = "Vendo quem está livre nesse horário…"
  msg.className = "agenda-disponiveis-msg"
  let profIds = []
  let salasLivres = []
  try {
   ;[profIds, salasLivres] = await Promise.all([
    getAvailableProfessionals(date, time, duration, procedureId),
    (salas || []).length ? getAvailableSalas(date, time, duration, excludeId, procedureId) : Promise.resolve([]),
   ])
  } catch (_) {
   if (meu === seqDisp && form.isConnected) {
    msg.textContent = "Não deu para ver quem está livre agora. Pode escolher e salvar: a agenda confere antes de gravar."
    msg.className = "agenda-disponiveis-msg"
   }
   return
  }
  if (meu !== seqDisp || !form.isConnected) return

  const profOpcoes = [...profEl.options].map((o) => o.value).filter(Boolean)
  const salaOpcoes = [...salaEl.options].map((o) => o.value).filter(Boolean)
  const profsLivres = (profIds || []).filter((id) => profOpcoes.includes(id))
  const salasL = (salasLivres || []).filter((s) => salaOpcoes.includes(s.id))
  const salaIdsLivres = salasL.map((s) => s.id)

  // Sugere quem está livre, sem passar por cima do que a recepção escolheu.
  if ((!profEl.value || (profSugerido && !profsLivres.includes(profEl.value))) && profsLivres.length) {
   profEl.value = profsLivres[0]
   profSugerido = true
  }
  if ((!salaEl.value || (salaSugerida && !salaIdsLivres.includes(salaEl.value))) && salaIdsLivres.length) {
   salaEl.value = salaIdsLivres[0]
   salaSugerida = true
  }

  const nomeOpcao = (sel, v) => [...sel.options].find((o) => o.value === v)?.textContent?.trim() || ""
  const partes = []
  if (profOpcoes.length) {
   partes.push(profsLivres.length
    ? `Profissionais livres: ${escapeHtml(profsLivres.map((id) => nomeOpcao(profEl, id)).join(", "))}.`
    : "Nenhuma profissional livre nesse horário.")
  }
  if (salaOpcoes.length) {
   partes.push(salasL.length
    ? `Salas livres: ${escapeHtml(salasL.map((s) => s.nome).join(", "))}.`
    : "Nenhuma sala livre nesse horário.")
  }
  const faltaAlgo = (profOpcoes.length && !profsLivres.length) || (salaOpcoes.length && !salasL.length)
  if (faltaAlgo) partes.push("Tente outra hora ou outro dia.")
  else if (profSugerido || salaSugerida) partes.push("Já deixamos escolhido quem está livre. Pode trocar.")
  msg.innerHTML = partes.join(" ")
  msg.className = "agenda-disponiveis-msg " + (faltaAlgo ? "agenda-disponiveis-empty" : "agenda-disponiveis-ok")

  refreshProfStatus(profEl, dataEl, horaEl, durEl, excludeId)
  refreshSalaStatus(salaEl, dataEl, horaEl, durEl, excludeId)
 }

 profEl.addEventListener("change", () => {
  profSugerido = false
  refreshProfStatus(profEl, dataEl, horaEl, durEl, excludeId)
 })
 salaEl.addEventListener("change", () => {
  salaSugerida = false
  refreshSalaStatus(salaEl, dataEl, horaEl, durEl, excludeId)
 })
 ;[dataEl, horaEl].forEach((el) => el?.addEventListener("change", () => {
  agendarDisponibilidade()
  if (novo) preencherEsperaEncaixeNoModal()
 }))
 durEl?.addEventListener("change", () => { atualizarInfoProc(); agendarDisponibilidade() })

 // Plano terapêutico (só no novo)
 const planoEl = document.getElementById("agendaPlano")
 if (novo && planoEl) {
  const proceduresById = new Map((procedures || []).map((p) => [p.id, p]))
  planoEl.innerHTML = `<option value="">Nenhum — só este horário</option>` + (planos || []).map((pl) =>
   `<option value="${escapeAttr(pl.id)}">${escapeHtml(pl.nome || "Plano")}</option>`
  ).join("")
  const planoPreviewEl = document.getElementById("agendaPlanoPreview")
  const planoSessoesWrap = document.getElementById("agendaPlanoSessoesWrap")
  const refreshPlanoPreview = () => {
   const plano = (planos || []).find((p) => p.id === planoEl.value)
   if (!plano) {
    if (planoPreviewEl) planoPreviewEl.textContent = ""
    if (planoSessoesWrap) planoSessoesWrap.classList.add("hidden")
    return
   }
   const sessoes = expandPlanoSessoes(plano.procedimentos, proceduresById)
   if (planoPreviewEl) {
    const nomes = sessoes.map((s, i) => `${i + 1}. ${s.procedimento || "procedimento"}`).join(" · ")
    planoPreviewEl.textContent = sessoes.length
     ? `${sessoes.length} sessão(ões): ${nomes}`
     : "Este plano ainda não tem procedimentos."
   }
   if (planoSessoesWrap) planoSessoesWrap.classList.toggle("hidden", sessoes.length < 2)
   const first = sessoes[0]
   if (first?.procedure_id) definirProcedimentoNoForm({ procedureId: first.procedure_id })
  }
  planoEl.addEventListener("change", refreshPlanoPreview)
  if (ctx.planoId && [...planoEl.options].some((o) => o.value === ctx.planoId)) {
   planoEl.value = ctx.planoId
   const mais = form.querySelector(".agenda-modal-mais")
   if (mais) mais.open = true
   refreshPlanoPreview()
  }
 }

 // Procedimento vindo de fora (ficha, lista de espera, plano) ou já salvo (editar).
 if (ctx.procedureId || ctx.procedimento) {
  definirProcedimentoNoForm({
   procedureId: ctx.procedureId || "",
   nome: ctx.procedimento || "",
   texto: novo ? null : (ctx.procedimento || null),
   duracao: novo ? null : (ctx.duracao || null),
   casarNome: novo,
  })
 }
 montando = false

 form.dataset.carregando = ""
 if (salvarBtn && form.isConnected) {
  salvarBtn.disabled = false
  salvarBtn.removeAttribute("aria-busy")
  salvarBtn.removeAttribute("title")
 }
 atualizarInfoProc()
 await atualizarDisponibilidade()
 if (novo) await preencherEsperaEncaixeNoModal()
}

async function openCreateModal(opts = {}){
 try {
  if (opts.date) selectedDate = opts.date
  const prefillClient = opts.clientId || sessionStorage.getItem("agendaPrefillClientId") || ""
  if (sessionStorage.getItem("agendaPrefillClientId")) sessionStorage.removeItem("agendaPrefillClientId")
  const prefillPlano = opts.planoId || sessionStorage.getItem("agendaPrefillPlanoId") || ""
  if (sessionStorage.getItem("agendaPrefillPlanoId")) sessionStorage.removeItem("agendaPrefillPlanoId")
  const prefillWaitlist = opts.waitlistId || sessionStorage.getItem("agendaPrefillWaitlistId") || ""
  if (sessionStorage.getItem("agendaPrefillWaitlistId")) sessionStorage.removeItem("agendaPrefillWaitlistId")

  // Abre na hora; as listas carregam dentro da janela.
  openModal(
   "Novo agendamento",
   htmlFormAgendamento({
    modo: "novo",
    data: selectedDate || getTodayStr(),
    hora: opts.hora || "09:00",
    waitlistId: prefillWaitlist,
   }),
   createAgenda
  )
  await ligarFormAgendamento({
   modo: "novo",
   clienteId: prefillClient,
   professionalId: opts.professionalId || "",
   procedureId: opts.procedureId || "",
   procedimento: opts.procedimento || "",
   planoId: prefillPlano,
   soldByUserId: opts.soldByUserId || "",
  })
 } catch (err) {
  console.error("[AGENDA] abrir novo horário", err)
  toastErro(err, "Não foi possível abrir o agendamento.")
 }
}

function bindAgendaCadastroRapido(clienteSelect) {
  const wrap = document.getElementById("agendaNovoPacienteWrap")
  const btnAbrir = document.getElementById("btnAgendaNovoPaciente")
  bindPhoneMask(document.getElementById("agendaNovoPhone"))
  btnAbrir?.addEventListener("click", (e) => {
    e.preventDefault()
    wrap?.classList.toggle("hidden")
    const aberto = !wrap?.classList.contains("hidden")
    btnAbrir.setAttribute("aria-expanded", aberto ? "true" : "false")
    if (aberto) document.getElementById("agendaNovoNome")?.focus()
  })
  document.getElementById("btnAgendaSalvarPaciente")?.addEventListener("click", async (e) => {
    e.preventDefault()
    const name = document.getElementById("agendaNovoNome")?.value?.trim()
    const phone = document.getElementById("agendaNovoPhone")?.value?.trim()
    if (!name || !phone) {
      toast("Nome e WhatsApp para cadastrar neste horário.")
      return
    }
    try {
      const c = await createClient({ name, phone })
      if (!clienteSelect || !c?.id) return
      const opt = document.createElement("option")
      opt.value = c.id
      opt.textContent = c.name || name
      opt.selected = true
      clienteSelect.appendChild(opt)
      wrap?.classList.add("hidden")
      btnAbrir?.setAttribute("aria-expanded", "false")
      clienteSelect.dispatchEvent(new Event("change"))
      toast("Paciente cadastrado. Confira o horário e salve.")
    } catch (err) {
      toastErro(err, "Não foi possível cadastrar.")
    }
  })
}

/**
 * Filtra as listas de sala e profissional pelo procedimento (sala que suporta o tipo; profissional que realiza).
 * Mantém o que já estava escolhido quando continua compatível.
 */
async function filterSalasAndProfsByProcedure(procedureId, salaEl, profEl, salas, members) {
  if (!salaEl || !profEl) return
  const allSalas = salas || []
  const allMembers = members || []
  const salaAntes = salaEl.value
  const profAntes = profEl.value
  const emptyOptionSala = allSalas.length ? '<option value="">Escolha a sala…</option>' : '<option value="">Nenhuma sala cadastrada</option>'
  const emptyOptionProf = '<option value="">Escolha a profissional…</option>'
  const uid = await agendaUserId()
  let salasFiltradas = allSalas
  let membersFiltrados = allMembers
  if (procedureId && procedureId.trim() !== "") {
    try {
      const proc = await getProcedure(procedureId)
      const tipo = proc?.tipo_procedimento || null
      if (tipo) salasFiltradas = await listSalasQueSuportamTipo(tipo)
    } catch (_) {
      salasFiltradas = allSalas
    }
    let profIds = null
    try {
      profIds = await getProfessionalIdsWhoCanDoProcedure(procedureId)
    } catch (_) {
      profIds = null
    }
    if (profIds && profIds.length > 0) membersFiltrados = allMembers.filter(m => profIds.includes(m.user_id))
  }
  // O usuário pode ter trocado a escolha enquanto a consulta rodava.
  const salaAtual = salaEl.value || salaAntes
  const profAtual = profEl.value || profAntes
  salaEl.innerHTML = emptyOptionSala + salasFiltradas.map(s => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.nome || "")}</option>`).join("")
  profEl.innerHTML = emptyOptionProf + membersFiltrados.map((m, i) => {
    return `<option value="${escapeAttr(m.user_id)}">${escapeHtml(memberLabel(m, i, uid))}</option>`
  }).join("")
  if (salaAtual && salasFiltradas.some((s) => s.id === salaAtual)) salaEl.value = salaAtual
  if (profAtual && membersFiltrados.some((m) => m.user_id === profAtual)) profEl.value = profAtual
}

/** Monta HTML com botões "Escolher" para cada profissional disponível no horário (para trocar no select). */
async function buildDisponiveisButtons(date, time, duration, procedureId, profSelectEl, dataEl, horaEl, procDurationEl, excludeAgendaId = null) {
 const ids = await getAvailableProfessionals(date, time, duration, procedureId)
 if (!ids.length) return ""
 const members = await getOrgMembers()
 const roleLabel = (r) => ({ master: "Administrador", gestor: "Gestor", staff: "Colaborador", viewer: "Visualização" }[r] || r)
 return ids.map((uid) => {
  const m = members.find((x) => x.user_id === uid)
  const label = roleLabel(m?.role) || (uid || "").slice(0, 8) + "…"
  const safeLabel = escapeHtml(label)
  return `<button type="button" class="agenda-prof-disponivel-btn" data-user-id="${escapeHtml(uid)}" title="Escolher ${safeLabel}">${safeLabel}</button>`
 }).join(" ")
}

async function refreshProfStatus(profEl, dataEl, horaEl, procDurationEl, excludeAgendaId = null) {
 const statusEl = document.getElementById("agendaProfStatus")
 if (!statusEl || !profEl?.value) {
  if (statusEl) statusEl.textContent = ""
  return
 }
 const date = dataEl?.value
 const time = horaEl?.value
 if (!date || !time) {
  statusEl.textContent = "Informe data e hora para ver se está disponível."
  return
 }
 const duration = procDurationEl?.value ? Number(procDurationEl.value) : 60
 const procedureId = lerProcedureIdDoForm()
 statusEl.textContent = "Verificando…"
 try {
  const result = await checkProfessionalAvailableWithRespiro(profEl.value, date, time, duration, excludeAgendaId)
  if (result.disponivel) {
   statusEl.textContent = "Livre nesse horário (já contando o intervalo de descanso)."
   statusEl.className = "agenda-prof-status agenda-prof-ok"
  } else {
   const c = result.conflito
   const conflitoText = formatConflitoHtml(c)
   const disponiveisBtns = await buildDisponiveisButtons(date, time, duration, procedureId, profEl, dataEl, horaEl, procDurationEl, excludeAgendaId)
   statusEl.innerHTML = `<strong>Ocupada nesse horário:</strong> ${conflitoText}. ${disponiveisBtns ? `<span class="agenda-prof-disponiveis-label">Livres nesse horário (toque para trocar):</span> ${disponiveisBtns}` : "Escolha outra profissional ou outra hora."}`
   statusEl.className = "agenda-prof-status agenda-prof-busy"
   statusEl.querySelectorAll(".agenda-prof-disponivel-btn").forEach((btn) => {
    btn.onclick = () => {
     profEl.value = btn.dataset.userId || ""
     refreshProfStatus(profEl, dataEl, horaEl, procDurationEl, excludeAgendaId)
    }
   })
  }
 } catch (e) {
  statusEl.textContent = ""
 }
}

async function refreshSalaStatus(salaEl, dataEl, horaEl, procDurationEl, excludeAgendaId = null) {
 const statusEl = document.getElementById("agendaSalaStatus")
 if (!statusEl || !salaEl?.value) {
  if (statusEl) statusEl.textContent = ""
  return
 }
 const date = dataEl?.value
 const time = horaEl?.value
 if (!date || !time) {
  statusEl.textContent = "Informe data e hora para verificar sala."
  return
 }
 const duration = procDurationEl?.value ? Number(procDurationEl.value) : 60
 statusEl.textContent = "Verificando…"
 try {
  const result = await checkSalaAvailable(salaEl.value, date, time, duration, excludeAgendaId)
  if (result.disponivel) {
   statusEl.textContent = "Sala livre nesse horário (já contando o tempo de arrumar)."
   statusEl.className = "agenda-sala-status agenda-sala-ok"
  } else {
   const c = result.conflito
   statusEl.innerHTML = `<strong>Sala ocupada nesse horário:</strong> ${formatConflitoHtml(c, "de organização")}. Escolha outra sala ou outra hora.`
   statusEl.className = "agenda-sala-status agenda-sala-busy"
  }
 } catch (e) {
  statusEl.textContent = ""
 }
}


/* =====================
   PAINEL LATERAL (clique no horário ocupado)
===================== */

function closeSlotPanel(){
 if (!agendaPanelEl) return
 agendaPanelEl.classList.add("agenda-panel--hidden")
 agendaPanelEl.innerHTML = ""
 }

async function openSlotPanel(id){

 closeSlotPanel()
 if (!agendaPanelEl) ensureAgendaPanel()
 if (!agendaPanelEl) return

 try{

  const item = await getAgendaItemById(id)
  const isEvent = item.item_type === "event"
  const cliente = item.clientes || item.clients || {}
  const clientId = item.cliente_id || item.client_id

  let baixasJaRegistradas = []
  if (!isEvent && item.id) {
   try { baixasJaRegistradas = await getEntradasByAgendaId(item.id) } catch (_) {}
  }
  let protocolosDestaAgenda = []
  if (!isEvent && item.id) {
   try { protocolosDestaAgenda = await getProtocolosAplicadosByAgendaId(item.id) } catch (_) {}
  }
  const temBaixa = baixasJaRegistradas.length > 0
  // Pix em stand by: o botão só aparece quando o servidor tem operadora configurada.
  const pix = isEvent || temBaixa || !recursoDisponivel("pix") ? { pix_ativo: false } : await statusPix().catch(() => ({ pix_ativo: false }))
  // Sinal é Pix pelo Asaas: só existe para clínica no Brasil.
  const seloSinal = isEvent || !recursoDisponivel("pix") ? null : seloDoSinal(item)
  const podeCobrarSinal = !isEvent && !temBaixa && pix.pix_ativo && !item.cancelled_at && item.sinal_status !== "pago"
  const primeiraBaixa = baixasJaRegistradas[0]
  const valorBaixa = primeiraBaixa && (primeiraBaixa.valor_recebido != null && primeiraBaixa.valor_recebido !== "" ? Number(primeiraBaixa.valor_recebido) : Number(primeiraBaixa.valor))
  const dataBaixaFmt = primeiraBaixa && primeiraBaixa.data ? fmtData(new Date(primeiraBaixa.data + "T12:00:00")) : ""
  const temRegistro = protocolosDestaAgenda.length > 0
  const podeFinanceiro = isEvent ? false : await checkPermission("financeiro:manage").catch(() => false)
  const acao = proximaAcaoDoHorario(item, { temBaixa, temRegistro })
  // Um botão só: "Finalizar atendimento" (o que foi feito + pagamento). Anotado e sem baixa: "Receber pagamento".
  const podeFinalizar = !isEvent && !temBaixa && !item.cancelled_at
  const btnFinalizar = (classe) => acao.primary === "pagamento"
    ? (podeFinanceiro ? `<button type="button" class="${classe}" id="agendaPanelBtnFinalizar" data-passo="2">${escapeHtml(t("Receber pagamento"))}</button>` : "")
    : `<button type="button" class="${classe}" id="agendaPanelBtnFinalizar" data-passo="1">${escapeHtml(t("Finalizar atendimento"))}</button>`
  const finalizarEmDestaque = acao.primary === "baixa" || acao.primary === "pagamento"
  const proximaHtml = !isEvent && !temBaixa
    ? `<div class="agenda-panel__proxima">
        <p class="agenda-panel__proxima-kicker">Próxima ação</p>
        <p class="agenda-panel__hint">${escapeHtml(acao.hint)}</p>
        ${acao.primary === "chegou" ? `<button type="button" class="btn-primary" id="agendaPanelBtnChegou">Chegou</button>` : ""}
        ${acao.primary === "atendimento" ? `<button type="button" class="btn-primary" id="agendaPanelBtnAtendimento">Em atendimento</button>` : ""}
        ${finalizarEmDestaque && podeFinalizar ? btnFinalizar("btn-primary agenda-panel__btn-finalizar") : ""}
        ${acao.primary === "pagamento" && !podeFinanceiro ? `<p class="agenda-panel__hint">${escapeHtml(t("A recepção registra o pagamento."))}</p>` : ""}
        ${finalizarEmDestaque && PAGAMENTO_APP_ENABLED ? `<button type="button" class="btn-secondary" id="agendaPanelBtnCobrancaApp">Cobrar pelo app</button>` : ""}
      </div>`
    : ""
  const baixaRegistradaHtml = temBaixa
   ? `<div class="agenda-panel__baixa-ja-registrada">
       <p class="agenda-panel__baixa-ja-msg">Baixa já registrada${dataBaixaFmt ? ` em ${dataBaixaFmt}` : ""}${primeiraBaixa?.semValor ? "" : `: ${dinheiroSemMilhar(valorBaixa || 0)}`}</p>
       ${baixasJaRegistradas.length > 1 ? `<p class="agenda-panel__baixa-ja-dup">Há ${baixasJaRegistradas.length} lançamentos para este agendamento. Exclua os duplicados em <strong>Financeiro</strong>.</p>` : ""}
       <a href="#" data-view="financeiro" class="agenda-panel__link-financeiro">Ver no Financeiro</a>
      </div>`
   : ""

  const membersPainel = await getOrgMembers().catch(() => [])
  const uidPainel = await agendaUserId()
  const nomeAplica = nomeMembroPorId(membersPainel, item.user_id, uidPainel)
  const nomeVendeu = nomeMembroPorId(membersPainel, item.sold_by_user_id, uidPainel)
  const papeisHtml = !isEvent && (nomeAplica || nomeVendeu)
    ? `<p class="agenda-panel__hint">${nomeVendeu && item.sold_by_user_id && item.sold_by_user_id !== item.user_id
      ? `Vendeu: ${escapeHtml(nomeVendeu)} · Aplica: ${escapeHtml(nomeAplica || "—")}`
      : (nomeAplica ? `Profissional: ${escapeHtml(nomeAplica)}` : "")}</p>`
    : ""

  // Mensagem de agendamento concluído: quem mandou e quando; se ainda não foi, avisa.
  let msgAgendamentoHtml = ""
  const hojeIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  if (!isEvent && clientId && !item.cancelled_at && !temBaixa && String(item.data || "") >= hojeIso) {
    const envio = await mensagemAgendamentoDoHorario(item.id).catch(() => null)
    if (envio) {
      const quem = nomeMembroPorId(membersPainel, envio.user_id, uidPainel) || "alguém da equipe"
      const acao = envio.via === "api" ? "enviada" : "aberta no WhatsApp"
      msgAgendamentoHtml = `<p class="agenda-panel__hint agenda-panel__msg-ok">${icone("check")} Mensagem de agendamento ${acao} por ${escapeHtml(quem)} em ${escapeHtml(fmtDataHora(envio.created_at))}.</p>`
    } else {
      msgAgendamentoHtml = `<div class="agenda-panel__msg-pendente" role="status">
        <p class="agenda-panel__hint">${icone("alerta")} A mensagem de agendamento ainda não foi enviada para a paciente.</p>
        <button type="button" class="btn-secondary" id="agendaPanelBtnMsgAgendamento">Enviar mensagem de agendamento</button>
      </div>`
    }
  }

  let resumoHtml = ""
  if (!isEvent && clientId) {
   const resumo = await getClientAgendaResumo(clientId, item.id).catch(() => ({ anterior: null, atual: null, proximo: null }))
   const fmt = (r) => r ? `${r.data} ${r.hora} — ${(r.procedimento || "—").replace(/</g, "&lt;")}` : "—"
   resumoHtml = `
     <div class="agenda-panel__resumo" aria-label="Resumo do fluxo do cliente">
      <h4 class="agenda-panel__resumo-title">Resumo do fluxo (para melhor experiência)</h4>
      <p class="agenda-panel__resumo-line"><strong>Anterior:</strong> ${fmt(resumo.anterior)}</p>
      <p class="agenda-panel__resumo-line agenda-panel__resumo-atual"><strong>Hoje / Atual:</strong> ${fmt(resumo.atual)}</p>
      <p class="agenda-panel__resumo-line"><strong>Próximo:</strong> ${fmt(resumo.proximo)}</p>
     </div>`
  }

  // Jornada do tratamento (lote 163): alertas em destaque, sessão X de Y e faltas.
  let jornadaFaixaHtml = ""
  let jornadaLinhaHtml = ""
  if (!isEvent && clientId) {
   const pacotesCli = await listPacotesByClient(clientId).catch(() => [])
   const jornada = await carregarJornada(clientId, { pacotes: pacotesCli }).catch(() => null)
   if (jornada) {
    jornadaFaixaHtml = htmlFaixaAlertas(jornada.alertas, { compacta: true })
    const linha = linhaJornadaHorario(jornada.tratamentos, item)
    const faltasTxt = jornada.faltas.total ? `${jornada.faltas.total} falta${jornada.faltas.total > 1 ? "s" : ""} no histórico (não compareceu ou desmarcou em cima da hora)` : ""
    // A linha do tratamento já traz as faltas dele; sem pacote, mostra as faltas gerais.
    const texto = linha || faltasTxt
    if (texto) jornadaLinhaHtml = `<p class="agenda-panel__hint agenda-panel__jornada">${escapeHtml(texto)}</p>`
   }
  }
  const podeMarcarFalta = !isEvent && clientId && !temBaixa && !item.cancelled_at && !item.faltou_em && !item.arrived_at && !item.atendido_em && String(item.data || "") <= hojeIso

  agendaPanelEl.innerHTML = `
   <div class="agenda-panel__backdrop" id="agendaPanelBackdrop"></div>
   <div class="agenda-panel__content">
    <div class="agenda-panel__header">
     <h3>${isEvent ? (item.event_title || "Evento") : "Agendamento"}</h3>
     <button type="button" class="agenda-panel__close" id="agendaPanelClose" aria-label="Fechar">×</button>
    </div>
    <div class="agenda-panel__body">
     <p class="agenda-panel__meta">${item.data} às ${item.hora || ""}</p>
     ${isEvent
       ? `<p class="agenda-panel__event-type">${item.event_type || "—"}</p>`
       : `
     <p class="agenda-panel__client-label">Cliente</p>
     ${clientId
       ? `<button type="button" class="agenda-panel__client agenda-panel__client--link" id="agendaPanelClientLink" title="Abrir a ficha da paciente">${escapeHtml(cliente.nome || cliente.name || "—")}</button>`
       : `<p class="agenda-panel__client">${escapeHtml(cliente.nome || cliente.name || "—")}</p>`}
     ${jornadaFaixaHtml}
     <p class="agenda-panel__procedure">${(item.procedimento || "—").replace(/</g, "&lt;")}</p>
     ${item.faltou_em ? `<p class="agenda-panel__sinal agenda-panel__faltou">${icone("alerta")} Não compareceu (marcado em ${escapeHtml(fmtDataHora(item.faltou_em))})</p>` : ""}
     ${jornadaLinhaHtml}
     ${papeisHtml}
     ${item.plano_id && item.sessao_plano && item.sessoes_plano ? `<p class="agenda-panel__hint">Plano: sessão ${item.sessao_plano} de ${item.sessoes_plano}</p>` : ""}
     ${(cliente.telefone || cliente.phone) ? `<p class="agenda-panel__phone">${String(cliente.telefone || cliente.phone).replace(/</g, "&lt;")}</p>` : ""}
     ${msgAgendamentoHtml}
     ${resumoHtml}
    ${seloSinal ? `<p class="agenda-panel__sinal ${seloSinal.classe}">${escapeHtml(seloSinal.texto)}</p>` : ""}
    ${proximaHtml}
    ${baixaRegistradaHtml}
    ${clientId && !isEvent && !item.cancelled_at ? `<button type="button" class="btn-secondary agenda-panel__btn-foto" id="agendaPanelBtnFoto">${icone("camera")} ${escapeHtml(t("Tirar foto"))}</button>` : ""}
    ${protocolosDestaAgenda.length ? `<p class="agenda-panel__hint">Já há ${protocolosDestaAgenda.length} registro(s) de protocolo nesta sessão.</p>` : ""}
    <details class="agenda-panel__mais">
      <summary>Outras ações</summary>
      <p class="agenda-panel__hint">Anamnese e histórico completo: abra o perfil do cliente.</p>
      <button type="button" class="btn-secondary agenda-panel__btn-profile" id="agendaPanelBtnProfile">Abrir perfil do cliente (e Anamnese)</button>
      ${clientId ? `<button type="button" class="btn-secondary" id="agendaPanelBtnOrcamento">Orçamento</button>` : ""}
      ${clientId && !isEvent ? `<button type="button" class="btn-secondary" id="agendaPanelBtnGravar">${icone("microfone")} Gravar consulta</button>` : ""}
      ${podeFinalizar && !finalizarEmDestaque ? btnFinalizar("btn-secondary agenda-panel__btn-finalizar") : ""}
      ${PAGAMENTO_APP_ENABLED && !temBaixa && !finalizarEmDestaque ? `<button type="button" class="btn-secondary" id="agendaPanelBtnCobrancaApp">Cobrar pelo app</button>` : ""}
      ${podeCobrarSinal ? `<button type="button" class="btn-secondary" id="agendaPanelBtnSinal">${item.sinal_status === "pendente" || item.sinal_status === "atrasado" ? "Ver Pix do sinal" : "Cobrar sinal"}</button>` : ""}
      ${!isEvent && !temBaixa && acao.primary !== "chegou" ? `<button type="button" class="btn-secondary" id="agendaPanelBtnChegou">Chegou</button>` : ""}
      ${!isEvent && !temBaixa && acao.primary !== "atendimento" ? `<button type="button" class="btn-secondary" id="agendaPanelBtnAtendimento">Em atendimento</button>` : ""}
      ${clientId && !isEvent ? `<button type="button" class="btn-secondary" id="agendaPanelBtnAlerta">${icone("alerta")} Anotar alerta da paciente</button>` : ""}
      ${podeMarcarFalta ? `<button type="button" class="btn-secondary" id="agendaPanelBtnFaltou">Não compareceu</button>` : ""}
      ${!isEvent ? `<button type="button" class="btn-secondary" id="agendaPanelBtnCancelar">Cancelar horário</button>` : ""}
      <button type="button" class="btn-secondary" id="agendaPanelBtnReview">Pedir avaliação no Google</button>
    </details>
     `
     }
     <button type="button" class="btn-secondary agenda-panel__btn-edit" id="agendaPanelBtnEdit">Editar</button>
    </div>
   </div>
  `

  agendaPanelEl.classList.remove("agenda-panel--hidden")

  document.getElementById("agendaPanelBackdrop").onclick = closeSlotPanel
  document.getElementById("agendaPanelClose").onclick = closeSlotPanel

  const abrirFicha = () => {
    sessionStorage.setItem("clientePerfilId", clientId)
    sessionStorage.setItem("anamnese_agenda_id", item.id)
    sessionStorage.setItem("anamnese_client_id", clientId)
    sessionStorage.setItem("anamnese_procedimento", item.procedimento || "")
    closeSlotPanel()
    navigate("cliente-perfil")
  }
  const btnProfile = document.getElementById("agendaPanelBtnProfile")
  if (btnProfile && clientId) btnProfile.onclick = abrirFicha
  const linkCliente = document.getElementById("agendaPanelClientLink")
  if (linkCliente && clientId) linkCliente.onclick = abrirFicha
  const btnMsgAgendamento = document.getElementById("agendaPanelBtnMsgAgendamento")
  if (btnMsgAgendamento && clientId) {
    btnMsgAgendamento.onclick = async () => {
      btnMsgAgendamento.disabled = true
      try {
        await oferecerMensagemAgendamento({
          agendaId: item.id,
          clienteId: clientId,
          data: item.data,
          hora: item.hora,
          procedimento: item.procedimento || "",
          procedureId: item.procedure_id || "",
          duracaoMin: item.duration_minutes,
          profissionalId: item.user_id || "",
          perguntar: false,
        })
        await openSlotPanel(id)
      } catch (e) {
        btnMsgAgendamento.disabled = false
        toastErro(e, "Não foi possível abrir a mensagem.")
      }
    }
  }
  const btnOrcamento = document.getElementById("agendaPanelBtnOrcamento")
  if (btnOrcamento && clientId) {
   btnOrcamento.onclick = () => {
    sessionStorage.setItem("clientePerfilId", clientId)
    sessionStorage.setItem("clientePerfilOpenTab", "orcamentos")
    closeSlotPanel()
    navigate("cliente-perfil")
   }
  }
  const btnGravar = document.getElementById("agendaPanelBtnGravar")
  if (btnGravar && clientId && !isEvent) {
   btnGravar.onclick = () => {
    closeSlotPanel()
    abrirGravacaoConsulta({ client: { id: clientId, name: cliente?.name || "" }, agendaId: item.id || id })
   }
  }
  // Um lugar só para fotos: a mesma câmera guiada da ficha, já ligada à paciente deste horário.
  const btnFoto = document.getElementById("agendaPanelBtnFoto")
  if (btnFoto && clientId && !isEvent) {
   btnFoto.onclick = async () => {
    closeSlotPanel()
    await abrirCameraGuiadaPaciente(clientId, {
     // Já atendido: a foto da sessão é o "depois"; antes disso, o "antes".
     tipo: temRegistro || temBaixa ? "depois" : "antes",
     procedimento: item.procedimento || "",
     // Foto salva: volta para o painel do horário.
     onSalvo: () => openSlotPanel(id),
    })
   }
  }
  const btnFinalizarEl = document.getElementById("agendaPanelBtnFinalizar")
  if (btnFinalizarEl && clientId && !isEvent) {
   btnFinalizarEl.onclick = async () => {
    closeSlotPanel()
    await openFinalizarAtendimento(item, { passo: btnFinalizarEl.dataset.passo === "2" ? 2 : 1 })
   }
  }

  document.getElementById("agendaPanelBtnEdit").onclick = () => {
   closeSlotPanel()
   openEditModal(id)
  }

  const btnCobrancaApp = document.getElementById("agendaPanelBtnCobrancaApp")
  if (btnCobrancaApp && PAGAMENTO_APP_ENABLED) {
    btnCobrancaApp.onclick = () => {
      sessionStorage.setItem("cobrancaAgendaId", item.id || "")
      sessionStorage.setItem("cobrancaClientId", item.client_id || "")
      closeSlotPanel()
      navigate("pagamento")
    }
  }
  const btnSinal = document.getElementById("agendaPanelBtnSinal")
  if (btnSinal && podeCobrarSinal) {
    btnSinal.onclick = async () => {
      const pago = await abrirCobrancaPix({
        sinal: true,
        agendaId: item.id,
        clientId: clientId || null,
        nome: cliente.name || cliente.nome || "",
        telefone: cliente.phone || cliente.telefone || "",
        valor: item.sinal_valor || 0,
        data: item.data,
        hora: item.hora,
        teste: pix.pix_teste,
      })
      await openSlotPanel(id)
      if (pago) toast("Sinal pago: o horário ficou confirmado.")
    }
  }
  const btnAlerta = document.getElementById("agendaPanelBtnAlerta")
  if (btnAlerta) {
    btnAlerta.onclick = () => abrirNovoAlerta(clientId, { agendaId: item.id, onSalvo: () => openSlotPanel(id) })
  }
  const btnFaltou = document.getElementById("agendaPanelBtnFaltou")
  if (btnFaltou) {
    btnFaltou.onclick = async () => {
      if (!await confirmar("Marcar que a paciente não compareceu? Fica registrado quem marcou e conta como falta no tratamento. O pacote não é descontado sozinho.")) return
      try {
        await marcarNaoCompareceu(item.id)
        toast("Falta registrada na jornada da paciente.")
        await openSlotPanel(id)
        renderAgenda()
      } catch (err) {
        toast(mensagemParaTela(err))
      }
    }
  }
  const btnCancelar = document.getElementById("agendaPanelBtnCancelar")
  if (btnCancelar && !isEvent) {
    btnCancelar.onclick = async () => {
      await cancelarHorarioComEspera(item)
    }
  }
  const bindEspera = (elId, phase) => {
    const b = document.getElementById(elId)
    if (!b || isEvent) return
    b.onclick = async () => {
      try {
        await markAgendaArrival(id, phase)
        toast(phase === "chegou" ? "Marcado como chegou." : "Em atendimento.")
        await openSlotPanel(id)
      } catch (err) {
        const msg = String(err?.message || err)
        if (/arrived_at|started_at|schema cache|column/i.test(msg)) {
          toast(avisoConfiguracao("Sala de espera: falta supabase-sala-espera-colar.sql. " + msg))
          return
        }
        toastErro(err, "Não foi possível atualizar a espera.")
      }
    }
  }
  bindEspera("agendaPanelBtnChegou", "chegou")
  bindEspera("agendaPanelBtnAtendimento", "em_atendimento")
  const btnReview = document.getElementById("agendaPanelBtnReview")
  if (btnReview && !isEvent) {
    btnReview.onclick = async () => {
      // Link da pesquisa (estrelas). Sem o SQL novo, manda o link do Google direto.
      if (!(await pedirAvaliacaoNoClique(item))) await pedirAvaliacaoGoogle(item)
    }
  }

  const linkFinanceiro = agendaPanelEl.querySelector(".agenda-panel__link-financeiro")
  if (linkFinanceiro) {
    linkFinanceiro.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeSlotPanel();
      navigate("financeiro");
    });
  }

 }catch(err){

  console.error("[AGENDA] erro painel", err)
  toast("Erro ao carregar detalhe")
 }
}


async function openEditModal(id){
 try{
  const { data, error } =
   await supabase
    .from("agenda")
    .select("*")
    .eq("id",id)
    .single()

  if(error || !data) return

  // Mesma janela do "Novo agendamento"; abre na hora e as listas carregam dentro dela.
  openModal(
   "Editar agendamento",
   htmlFormAgendamento({
    modo: "editar",
    data: data.data,
    hora: data.hora || "",
    duracao: data.duration_minutes || 60,
    procTexto: data.procedimento || "",
    retorno: !!data.is_retorno,
    modeloMarcado: !!data.is_modelo_agendamento,
    modeloPct: data.desconto_modelo_pct != null ? data.desconto_modelo_pct : "",
   }),
   () => updateAgenda(id)
  )
  await ligarFormAgendamento({
   modo: "editar",
   excludeId: id,
   clienteId: data.cliente_id || "",
   professionalId: data.user_id || "",
   salaId: data.sala_id || "",
   procedureId: data.procedure_id || "",
   procedimento: data.procedimento || "",
   duracao: data.duration_minutes || null,
   soldByUserId: data.sold_by_user_id || "",
  })
 }catch(err){
  console.error("[AGENDA] erro edit", err)
  toastErro(err, "Não foi possível abrir o agendamento.")
 }
}

async function cancelarHorarioComEspera(item) {
  if (!item?.id) return
  if (!await confirmar("Cancelar este horário? A vaga some da agenda. Se houver lista de espera, você escolhe se avisa no WhatsApp.")) return
  let espera = []
  let waitlistSqlAusente = false
  try {
    espera = await listWaitlist("aberta")
  } catch (err) {
    waitlistSqlAusente = err?.code === "SQL_AUSENTE"
    espera = []
  }
  const matches = matchWaitlistToSlot(espera, {
    data: item.data,
    procedimento: item.procedimento,
  })
  try {
    await releaseAppointment(item.id)
  } catch (err) {
    const msg = String(err?.message || err)
    if (/cancelled_at|schema cache|column/i.test(msg)) {
      toast("O cancelamento precisa da coluna cancelled_at na agenda. Confira o SQL de confirmação.")
      return
    }
    toastErro(err, "Não foi possível cancelar.")
    return
  }
  occupyProfessionalCalendar(item.id, "release").catch(() => {})
  await audit({
    action: "agenda.cancel",
    tableName: "agenda",
    recordId: item.id,
    permissionUsed: "agenda:manage",
    metadata: { espera_compativel: matches.length },
  }).catch(() => {})
  closeSlotPanel()
  renderAgenda()
  if (!matches.length) {
    toast(waitlistSqlAusente
      ? `Horário cancelado. ${avisoConfiguracao(`Lista de espera: falta ${SQL_WAITLIST}.`)}`
      : "Horário cancelado. Ninguém compatível na lista de espera agora.")
    return
  }
  const profile = await getOrganizationProfile().catch(() => ({}))
  const clinic = profile?.name || "nossa clínica"
  const slotData = item.data || ""
  const slotHora = String(item.hora || "").slice(0, 5)
  const linhas = matches.slice(0, 5).map((w) => {
    const tel = String(w.phone || "").replace(/\D/g, "")
    const msg = filaWhatsappTemplate({
      name: w.nome,
      sinal: "espera",
      clinic,
      extra: `${slotData} ${slotHora}`.trim(),
    })
    const encaixar = `<button type="button" class="btn-sm agenda-espera-encaixar-vaga" data-waitlist-id="${escapeAttr(w.id)}" data-client-id="${escapeAttr(w.client_id || "")}" data-proc="${escapeAttr(w.procedure_name || "")}" data-date="${escapeAttr(slotData)}" data-hora="${escapeAttr(slotHora)}">Encaixar ${escapeHtml(w.nome || "")}</button>`
    const wa = tel.length >= 10
      ? `<button type="button" class="btn-secondary agenda-espera-wa" data-waitlist-id="${escapeAttr(w.id)}" data-client-id="${escapeAttr(w.client_id || "")}" data-phone="${escapeAttr(w.phone || "")}" data-msg="${escapeAttr(msg)}">Avisar</button>`
      : `<span class="view-hint">sem telefone</span>`
    return `<li>${encaixar} ${wa}</li>`
  }).join("")
  openModal(
    "Horário liberado — lista de espera",
    `<p class="agenda-baixa-hint">Há quem espera um horário nesta faixa. Encaixar abre o formulário no horário livre. O WhatsApp só sai se você clicar. Nada é enviado sozinho.</p><ul class="agenda-espera-match">${linhas}</ul>`,
    () => closeModal(),
    null,
    { hideSubmit: true }
  )
  bindAgendaEsperaWa()
  document.querySelectorAll(".agenda-espera-encaixar-vaga").forEach((btn) => {
    btn.addEventListener("click", () => {
      const waitlistId = btn.dataset.waitlistId || ""
      const clientId = btn.dataset.clientId || ""
      const procedimento = btn.dataset.proc || ""
      const date = btn.dataset.date || ""
      const hora = btn.dataset.hora || ""
      closeModal()
      openCreateModal({ date, hora, clientId, procedimento, waitlistId }).catch(() => {})
    })
  })
}

function escapeAttr(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
}

async function pedirAvaliacaoGoogle(item, { silenciosoSeVazio = false } = {}) {
  const profile = await getOrganizationProfile().catch(() => ({}))
  const url = (profile?.google_review_url || "").trim()
  if (!url) {
    if (!silenciosoSeVazio) toast("Cadastre o link do Google em Configurações › Fidelizar pacientes.")
    return
  }
  const cliente = item.clientes || item.clients || {}
  const nome = cliente.nome || cliente.name || ""
  const tel = cliente.telefone || cliente.phone || ""
  const msg = `Oi${nome ? `, ${nome}` : ""}! Obrigada pela visita. Se puder, avalia a gente no Google: ${url}`
  if (!String(tel).replace(/\D/g, "").length) {
    if (!silenciosoSeVazio) toast("Cliente sem telefone. Copie o link do Google em Configurações › Fidelizar pacientes.")
    return
  }
  await sendWhatsapp(tel, msg, { origem: "agenda_avaliacao", clientId: item.cliente_id || item.client_id || "" })
  toast("Pedido de avaliação no WhatsApp.")
}

function receitaBaixaLinhaHtml(linha, nomesEstoque) {
  const skuOpts = ["<option value=\"\">— produto do estoque —</option>"]
    .concat((nomesEstoque || []).map((n) => {
      const sel = !linha.vaga && linha.nome && n === linha.nome ? " selected" : ""
      return `<option value="${escapeHtml(n)}"${sel}>${escapeHtml(n)}</option>`
    }))
    .join("")
  const titulo = linha.vaga
    ? `${escapeHtml(linha.papel || "item")} (escolhe no dia)`
    : escapeHtml(linha.nome || "Produto")
  const usa = linha.usa != null ? linha.usa : ""
  const rende = linha.rende != null ? linha.rende : ""
  const un = escapeHtml(labelUnidadeQtd(linha.unidade, linha.usa))
  return `<li class="protocolo-produto-line baixa-receita-line" data-vaga="${linha.vaga ? "1" : "0"}" data-unidade="${escapeHtml(linha.unidade || "un")}">
    <span class="baixa-receita-papel">${titulo}${un ? ` · ${un}` : ""}</span>
    <select class="baixa-receita-sku" aria-label="Produto">${skuOpts}</select>
    <label class="baixa-receita-mini">Usa<input type="number" class="baixa-receita-usa" min="0" step="any" value="${usa}" placeholder="Nesta ficha"></label>
    <label class="baixa-receita-mini">Cabe<input type="number" class="baixa-receita-rende" min="0" step="any" value="${rende}" placeholder="Embalagem"></label>
    <label class="baixa-receita-mini">Lote<input type="text" class="baixa-receita-lote" maxlength="60" autocomplete="off" placeholder="Opcional"></label>
    <button type="button" class="btn-sm btn-remove-produto" aria-label="Remover">×</button>
  </li>`
}

function preencherReceitaNaLista(listEl, usage, nomesEstoque) {
  if (!listEl) return
  const linhas = (usage || []).map((u) => linhaBaixaFromUsage(u)).filter((l) => l.vaga || l.nome)
  if (!linhas.length) return
  listEl.insertAdjacentHTML("afterbegin", linhas.map((l) => receitaBaixaLinhaHtml(l, nomesEstoque)).join(""))
  listEl.querySelectorAll(".btn-remove-produto").forEach((btn) => {
    btn.onclick = () => btn.closest("li")?.remove()
  })
}

async function registrarEventoSessaoProntuario(item, { produtos = [], intercorrencia = "" } = {}) {
  const clientId = item.client_id || item.cliente_id || item.clients?.id
  if (!clientId) return
  const payload = payloadSessaoProntuario({
    procedimento: item.procedimento,
    produtos,
    intercorrencia,
    agendaId: item.id,
    procedureId: item.procedure_id,
  })
  if (!payload) return
  await createClientEvent({ client_id: clientId, ...payload })
}

function collectReceitaBaixaLinhas(root) {
  const out = []
  root?.querySelectorAll(".baixa-receita-line").forEach((li) => {
    const sku = (li.querySelector(".baixa-receita-sku")?.value || "").trim()
    if (!sku) return
    const usa = Number(li.querySelector(".baixa-receita-usa")?.value)
    const rende = Number(li.querySelector(".baixa-receita-rende")?.value)
    const q = quantidadeConsumoBaixa({ usa, rende })
    if (q == null) return
    const lote = (li.querySelector(".baixa-receita-lote")?.value || "").trim()
    out.push({ produto_nome: sku, quantidade: q, ...(lote ? { lote } : {}) })
  })
  return out
}

/* =========================================================
   Finalizar atendimento: (1) o que foi feito, (2) pagamento.
   A conta e a baixa saem do servidor (a mesma para o botão e para o Pix).
========================================================= */

/** Rascunho do passo 1 enquanto a foto guiada está aberta. */
const rascunhosFinalizar = new Map()

function linhaProdutoManualHtml(nome, qty, lote = "") {
  return `<li class="protocolo-produto-line" data-produto="${escapeHtml(nome)}" data-quantidade="${escapeHtml(String(qty))}" data-lote="${escapeHtml(lote)}">
    <span>${escapeHtml(nome)} × ${escapeHtml(String(qty))}${lote ? ` · ${escapeHtml(t("lote"))} ${escapeHtml(lote)}` : ""}</span>
    <button type="button" class="btn-sm btn-remove-produto" aria-label="${escapeHtml(t("Remover"))}">×</button>
  </li>`
}

function ligarRemoverProdutos(listEl) {
  listEl?.querySelectorAll(".btn-remove-produto").forEach((btn) => {
    btn.onclick = () => btn.closest("li")?.remove()
  })
}

/** Materiais do passo 1: linhas da receita da ficha + os adicionados à mão. */
function collectProdutosPasso1(listEl) {
  const out = collectReceitaBaixaLinhas(listEl)
  listEl?.querySelectorAll(".protocolo-produto-line:not(.baixa-receita-line)").forEach((li) => {
    const nome = (li.dataset.produto || "").trim()
    if (!nome) return
    const lote = (li.dataset.lote || "").trim()
    out.push({ produto_nome: nome, quantidade: parseFloat(li.dataset.quantidade) || 1, ...(lote ? { lote } : {}) })
  })
  return out
}

function passosHtml(atual, podeFinanceiro) {
  const itens = [t("O que foi feito"), ...(podeFinanceiro ? [t("Pagamento")] : [])]
  return `<ol class="fin-passos" aria-label="${escapeHtml(t("Passos"))}">${itens.map((txt, i) => `<li class="${i + 1 === atual ? "is-atual" : ""}"${i + 1 === atual ? ' aria-current="step"' : ""}>${i + 1}. ${escapeHtml(txt)}</li>`).join("")}</ol>`
}

/**
 * Botão único do painel. Passo 1 (o que foi feito) e, para quem cuida do financeiro,
 * passo 2 (pagamento). Com o passo 1 já salvo, abre direto no pagamento.
 */
async function openFinalizarAtendimento(item, { passo = 1 } = {}) {
  const clientId = item.cliente_id || item.client_id
  if (!clientId) {
    toast(t("Este agendamento não tem cliente."))
    return
  }
  const podeFinanceiro = await checkPermission("financeiro:manage").catch(() => false)
  if (passo === 2 && podeFinanceiro) return openPassoPagamento(item, { podeFinanceiro })
  return openPassoFeito(item, { podeFinanceiro })
}

async function openPassoFeito(item, { podeFinanceiro }) {
  const clientId = item.cliente_id || item.client_id
  const cliente = item.clientes || item.clients || {}
  const nomeCliente = cliente.nome || cliente.name || t("Cliente")
  const rascunho = rascunhosFinalizar.get(item.id) || null

  let protocolos = []
  let produtosEstoque = []
  let usageReceita = []
  await Promise.all([
    getProtocolos().then((r) => { protocolos = r || [] }).catch(() => {}),
    getResumoPorProduto().then((resumo) => {
      produtosEstoque = (resumo || []).map((r) => (r.produto_nome || "").trim()).filter(Boolean).sort((a, b) => a.localeCompare(b))
    }).catch(() => {}),
    item.procedure_id && !rascunho
      ? getProcedureStockUsage(item.procedure_id).then((u) => { usageReceita = u || [] }).catch(() => {})
      : null,
  ])

  openModal(
    t("Finalizar atendimento"),
    `
    ${passosHtml(1, podeFinanceiro)}
    <p class="fin-resumo"><strong>${escapeHtml(nomeCliente)}</strong> · ${escapeHtml(item.data || getTodayStr())}${item.hora ? ` ${escapeHtml(String(item.hora).slice(0, 5))}` : ""}</p>
    <label for="finDescricao">${escapeHtml(t("Procedimento"))}</label>
    <textarea id="finDescricao" rows="2">${escapeHtml(rascunho?.descricao ?? item.procedimento ?? "")}</textarea>
    <label>${escapeHtml(t("Materiais e lotes usados"))}</label>
    <p class="agenda-baixa-hint">${escapeHtml(t("A receita do procedimento vem preenchida. Confirme as quantidades; o estoque baixa uma vez só."))}</p>
    <ul id="finProdutosList" class="protocolo-produtos-list"></ul>
    <div class="protocolo-produtos-add fin-add-produto">
      <select id="finProdutoSelect" aria-label="${escapeHtml(t("Produto do estoque"))}">
        <option value="">${escapeHtml(t("— Outro produto do estoque —"))}</option>
        ${produtosEstoque.map((nome) => `<option value="${escapeHtml(nome)}">${escapeHtml(nome)}</option>`).join("")}
      </select>
      <input type="number" id="finProdutoQty" min="0.01" step="0.01" value="1" aria-label="${escapeHtml(t("Quantidade"))}">
      <input type="text" id="finProdutoLote" maxlength="60" autocomplete="off" placeholder="${escapeHtml(t("Lote"))}" aria-label="${escapeHtml(t("Lote"))}">
      <button type="button" class="btn-secondary" id="finAddProduto">${escapeHtml(t("Adicionar"))}</button>
    </div>
    <label for="finObservacao">${escapeHtml(t("Observação"))}</label>
    <textarea id="finObservacao" rows="2" placeholder="${escapeHtml(t("Ex.: áreas, técnica, orientação dada"))}">${escapeHtml(rascunho?.observacao || "")}</textarea>
    <details class="agenda-baixa-mais fin-parametros"${rascunho?.parametros ? " open" : ""}>
      <summary>${escapeHtml(t("Parâmetros da sessão (área, fluência, ponteira, reação)"))}</summary>
      <p class="agenda-baixa-hint">${escapeHtml(t("Opcional. Fica na tabela de sessões da jornada da paciente."))}</p>
      ${CAMPOS_PARAMETROS_SESSAO.map((c) => `<label for="finParam_${c.key}">${escapeHtml(t(c.label))}</label>
      <input type="text" id="finParam_${c.key}" class="fin-param" data-param="${c.key}" maxlength="200" autocomplete="off" placeholder="${escapeHtml(t(c.placeholder))}" value="${escapeHtml(rascunho?.parametros?.[c.key] || "")}">`).join("")}
    </details>
    <button type="button" class="btn-secondary fin-foto" id="finFoto">${icone("camera")} ${escapeHtml(t("Foto guiada"))}</button>
    <details class="agenda-baixa-mais"${rascunho?.intercorrencia || rascunho?.protocoloId ? " open" : ""}>
      <summary>${escapeHtml(t("Mais opções"))}</summary>
      <label for="finIntercorrencia">${escapeHtml(t("Reação ou efeito adverso"))}</label>
      <textarea id="finIntercorrencia" rows="2" placeholder="${escapeHtml(t("Fica na ficha para o próximo procedimento"))}">${escapeHtml(rascunho?.intercorrencia || "")}</textarea>
      <label for="finProtocolo">${escapeHtml(t("Protocolo cadastrado (opcional)"))}</label>
      <select id="finProtocolo">
        <option value="">${escapeHtml(t("— Nenhum —"))}</option>
        ${protocolos.map((p) => `<option value="${escapeHtml(p.id)}"${rascunho?.protocoloId === p.id ? " selected" : ""}>${escapeHtml(p.nome)}</option>`).join("")}
      </select>
      <p class="agenda-baixa-hint"><button type="button" class="btn-link" id="finAbrirFicha">${escapeHtml(t("Abrir ficha completa da paciente"))}</button></p>
    </details>
    ${podeFinanceiro ? `<button type="button" class="btn-link fin-depois" id="finSalvarDepois">${escapeHtml(t("Salvar e receber depois"))}</button>` : `<p class="agenda-baixa-hint">${escapeHtml(t("O pagamento fica com a recepção."))}</p>`}
    `,
    () => salvarPassoFeito(item, { podeFinanceiro, receberAgora: podeFinanceiro }),
    null,
    { submitLabel: podeFinanceiro ? t("Continuar para o pagamento") : t("Salvar"), cardClass: "modal-card--finalizar" }
  )

  const listEl = document.getElementById("finProdutosList")
  if (rascunho?.produtos?.length) {
    listEl.innerHTML = rascunho.produtos.map((p) => linhaProdutoManualHtml(p.produto_nome, p.quantidade, p.lote || "")).join("")
    ligarRemoverProdutos(listEl)
  } else {
    preencherReceitaNaLista(listEl, usageReceita, produtosEstoque)
  }
  // Produto escolhido do estoque com busca (sem digitar o nome): a baixa cai no item certo.
  ligarBuscaProdutos(listEl, ".baixa-receita-sku")
  ligarBuscaProdutos(document.getElementById("finProdutoSelect"))
  rascunhosFinalizar.delete(item.id)

  document.getElementById("finAddProduto")?.addEventListener("click", (e) => {
    e.preventDefault()
    const sel = document.getElementById("finProdutoSelect")
    const qtyEl = document.getElementById("finProdutoQty")
    const loteEl = document.getElementById("finProdutoLote")
    const nome = (sel?.value || "").trim()
    if (!nome) {
      toast(t("Escolha um produto."))
      return
    }
    const qty = Math.max(0.01, parseFloat(qtyEl?.value) || 1)
    listEl.insertAdjacentHTML("beforeend", linhaProdutoManualHtml(nome, qty, (loteEl?.value || "").trim()))
    ligarRemoverProdutos(listEl)
    if (sel) sel.value = ""
    if (qtyEl) qtyEl.value = "1"
    if (loteEl) loteEl.value = ""
  })

  document.getElementById("finSalvarDepois")?.addEventListener("click", (e) => {
    e.preventDefault()
    salvarPassoFeito(item, { podeFinanceiro, receberAgora: false })
  })

  document.getElementById("finFoto")?.addEventListener("click", async (e) => {
    e.preventDefault()
    rascunhosFinalizar.set(item.id, {
      descricao: document.getElementById("finDescricao")?.value || "",
      observacao: document.getElementById("finObservacao")?.value || "",
      intercorrencia: document.getElementById("finIntercorrencia")?.value || "",
      protocoloId: document.getElementById("finProtocolo")?.value || "",
      produtos: collectProdutosPasso1(listEl),
      parametros: coletarParametrosSessao(),
    })
    const [photos, procedures] = await Promise.all([
      listEvolutionPhotosByClient(clientId).catch(() => []),
      listProcedures().catch(() => []),
    ])
    abrirCameraGuiada({
      clientId,
      photos,
      procedures: (procedures || []).map((p) => ({ id: p.id, name: p.name || p.nome || "" })),
      addPhoto: addEvolutionPhoto,
      // Foto salva: volta para o passo 1 com o que já estava preenchido.
      onSalvo: () => openPassoFeito(item, { podeFinanceiro }),
    })
  })

  document.getElementById("finAbrirFicha")?.addEventListener("click", (e) => {
    e.preventDefault()
    sessionStorage.setItem("clientePerfilId", clientId)
    sessionStorage.setItem("clientePerfilOpenTab", "protocolo")
    sessionStorage.setItem("clientePerfilAgendaId", item.id)
    closeModal()
    navigate("cliente-perfil")
  })
}

/** Parâmetros digitados no Finalizar atendimento (null quando vazio). */
function coletarParametrosSessao() {
  const p = {}
  document.querySelectorAll(".fin-param").forEach((el) => { p[el.dataset.param] = el.value })
  return normalizarParametrosSessao(p)
}

/** Passo 1: grava no prontuário (o estoque baixa aqui, uma vez só) e marca "atendido". */
async function salvarPassoFeito(item, { podeFinanceiro, receberAgora }) {
  const clientId = item.cliente_id || item.client_id
  const protocoloId = document.getElementById("finProtocolo")?.value?.trim() || null
  const descricao = document.getElementById("finDescricao")?.value?.trim() || ""
  const observacao = document.getElementById("finObservacao")?.value?.trim() || ""
  const intercorrencia = document.getElementById("finIntercorrencia")?.value?.trim() || ""
  const produtos_usados = collectProdutosPasso1(document.getElementById("finProdutosList"))
  if (!protocoloId && !descricao && produtos_usados.length === 0) {
    toast(t("Diga o que foi feito, um material ou um protocolo."))
    return
  }
  try {
    if (protocoloId) {
      const { alertas } = await getAlertaEstoqueProtocolo(protocoloId).catch(() => ({ alertas: [] }))
      if (alertas.length > 0) {
        const msg = alertas.map((a) => `${a.produto_nome} (${t("precisa")} ${a.quantidade_necessaria}, ${t("saldo")} ${a.saldo_estimado})`).join("; ")
        toast(`${t("Estoque baixo (não bloqueia)")}: ${msg}`, "warning")
      }
    }
    const obs = [observacao, intercorrencia ? `Intercorrência: ${intercorrencia}` : ""].filter(Boolean).join("\n")
    const salvo = await createProtocoloAplicado({
      clientId,
      protocoloId: protocoloId || undefined,
      agendaId: item.id,
      observacao: obs || undefined,
      descricao: descricao || item.procedimento || "Procedimento",
      aplicado_em: item.data ? `${item.data}T12:00:00.000Z` : undefined,
      produtos_usados,
      parametros_sessao: coletarParametrosSessao(),
    })
    // Intercorrência vira alerta da paciente (destaque para o próximo atendimento).
    const alertaInter = alertaDaIntercorrencia({ intercorrencia, procedimento: item.procedimento, data: item.data })
    if (alertaInter) {
      await criarAlerta({ clientId, agendaId: item.id, protocoloAplicadoId: salvo?.id || null, ...alertaInter }).catch((e) => {
        console.warn("[AGENDA] alerta da intercorrência", e)
        toast(t("A intercorrência ficou no prontuário, mas o alerta em destaque não gravou:") + " " + mensagemParaTela(e), "warning")
      })
    }
    try {
      await registrarEventoSessaoProntuario(item, { produtos: produtos_usados, intercorrencia })
    } catch (e) {
      console.warn("[AGENDA] evento prontuario", e)
    }
    // "Atendido, aguardando pagamento" (sem o SQL novo, o registro no prontuário já marca).
    await marcarAtendidoAgenda(item.id).catch(() => {})
    item.atendido_em = item.atendido_em || new Date().toISOString()
    if (salvo?.consumo_erros?.length) {
      toast(t("Anotado no prontuário. O estoque não baixou:") + " " + salvo.consumo_erros.join("; "), "warning")
    }
    if (podeFinanceiro && receberAgora) {
      await openPassoPagamento(item, { podeFinanceiro, produtos: produtos_usados })
      return
    }
    closeModal()
    toast(t("Anotado no prontuário. O horário fica aguardando pagamento."))
    renderAgenda()
  } catch (err) {
    console.error("[AGENDA] finalizar passo 1", err)
    toast(mensagemParaTela(err))
  }
}

const FORMAS_PAGAMENTO = [
  ["pix", "Pix"],
  ["cartao_credito", "Cartão de crédito"],
  ["cartao_debito", "Cartão de débito"],
  ["dinheiro", "Dinheiro"],
  ["transferencia", "Transferência"],
  ["boleto", "Boleto"],
  ["outro", "Outro"],
]

function submitDoModal() {
  return document.getElementById("modalForm")?.querySelector('button[type="submit"]') || null
}

/** Passo 2: a conta já calculada, a forma de pagamento e o Pix ali mesmo. */
async function openPassoPagamento(item, { podeFinanceiro = true, produtos = null } = {}) {
  const jaTemBaixa = await getEntradasByAgendaId(item.id).then((r) => r.length > 0).catch(() => false)
  if (jaTemBaixa || item.baixa_em) {
    closeModal()
    toast(t("Este atendimento já teve a baixa. Confira no Financeiro."))
    return
  }
  const clientId = item.client_id || item.cliente_id || item.clients?.id
  const cliente = item.clientes || item.clients || {}
  const nomeCliente = cliente.nome || cliente.name || t("Cliente")
  const telefone = cliente.phone || cliente.telefone || ""

  const [procedure, pacotesComSaldo, clube, creditosR, taxasOrg, pix, resumo, custoRealInfo] = await Promise.all([
    item.procedure_id ? getProcedure(item.procedure_id).catch(() => null) : null,
    clientId ? listPacotesComSaldoByClient(clientId).catch(() => []) : [],
    clientId ? beneficioClube({ clientId, procedureId: item.procedure_id, agendaId: item.id, valor: 0 }) : null,
    clientId ? avaliacoesApi("creditos", { client_id: clientId }).catch(() => null) : null,
    getTaxas().catch(() => null),
    recursoDisponivel("pix") ? statusPix().catch(() => ({ pix_ativo: false })) : { pix_ativo: false },
    getResumoPorProduto().catch(() => []),
    item.procedure_id ? getCustoRealProcedimento(item.procedure_id).catch(() => ({ custoReal: null, incompleto: false })) : { custoReal: null, incompleto: false },
  ])
  const custosMap = custoMedioPorNomeFromResumo(resumo || [])
  let valorProcedimento = procedure?.valor_cobrado != null && procedure?.valor_cobrado !== "" ? Number(procedure.valor_cobrado) : null
  if (valorProcedimento != null && item.is_modelo_agendamento && item.desconto_modelo_pct != null) {
    valorProcedimento = valorProcedimento * (1 - Number(item.desconto_modelo_pct) / 100)
  }
  const temPreco = valorProcedimento != null && valorProcedimento > 0
  const sinalPago = item.sinal_status === "pago" ? Number(item.sinal_valor) || 0 : 0
  const creditos = (creditosR?.creditos || []).filter((c) => c && c.status !== "usado")
  const temCredito = creditos.some((c) => Number(c.saldo) > 0)
  const clubeCredito = clube && !clube.ja_usado && clube.credito?.disponivel > 0
  const clubeDesconto = clube && !clube.ja_usado && Number(clube.desconto_pct) > 0
  const valeLigado = recursoDisponivel("asaas")
  const pixAtivo = !!pix?.pix_ativo && recursoDisponivel("pix")
  const sugerido = sugerirPacoteNaAgenda(item.procedure_id, pacotesComSaldo)

  const est = {
    clube: clubeCredito ? "credito" : clubeDesconto ? "desconto" : null,
    usarCredito: temCredito,
    vale: null,
  }

  openModal(
    t("Finalizar atendimento"),
    `
    ${passosHtml(2, podeFinanceiro)}
    <p class="fin-resumo"><strong>${escapeHtml(nomeCliente)}</strong> · ${escapeHtml(item.procedimento || t("Procedimento"))}</p>
    ${temPreco ? "" : `<label for="finValorManual">${escapeHtml(t("Valor do procedimento"))} (${escapeHtml(simboloMoeda())})</label>
    <input type="number" id="finValorManual" step="0.01" min="0" inputmode="decimal" placeholder="${escapeHtml(t("Procedimento sem preço cadastrado"))}">`}
    <div class="fin-descontos">
      ${pacotesComSaldo.length ? `<label for="finPacote">${escapeHtml(t("Sessão de pacote"))}</label>
      <select id="finPacote">
        <option value="">${escapeHtml(t("Não usar pacote"))}</option>
        ${pacotesComSaldo.map((p) => `<option value="${escapeHtml(p.id)}" data-valor-pago="${p.valor_pago != null ? escapeHtml(String(p.valor_pago)) : ""}" data-sessoes="${escapeHtml(String(p.total_sessoes || 1))}" data-restantes="${escapeHtml(String(p.sessoes_restantes ?? ""))}" data-custo="${p.custo_material_estimado != null ? escapeHtml(String(p.custo_material_estimado)) : ""}" data-comissao="${p.comissao_profissional_pct != null ? escapeHtml(String(p.comissao_profissional_pct)) : ""}" data-margem-alvo="${p.margem_minima_desejada != null ? escapeHtml(String(p.margem_minima_desejada)) : ""}"${sugerido === p.id ? " selected" : ""}>${escapeHtml(p.nome_pacote || t("Pacote"))} — ${escapeHtml(String(p.sessoes_restantes))} ${escapeHtml(t("restantes"))}</option>`).join("")}
      </select>` : ""}
      <div id="finSoSemPacote">
        ${clube && clube.ja_usado ? `<p class="agenda-baixa-hint">${escapeHtml(t("Clube: o benefício já foi usado neste atendimento."))}</p>` : ""}
        ${clubeCredito ? `<label class="pg-sinal-liga"><input type="checkbox" id="finClubeCredito" checked> ${escapeHtml(t("Usar 1 sessão do clube"))} (${escapeHtml(clube.plano_nome || "")})</label>` : ""}
        ${clubeDesconto ? `<label class="pg-sinal-liga"><input type="checkbox" id="finClubeDesconto"${clubeCredito ? "" : " checked"}> ${escapeHtml(t("Desconto do clube"))} ${escapeHtml(String(clube.desconto_pct).replace(".", ","))}%</label>` : ""}
        ${clube?.aviso ? `<p class="agenda-baixa-hint">${escapeHtml(clube.aviso)}</p>` : ""}
        ${temCredito ? `<label class="pg-sinal-liga"><input type="checkbox" id="finUsarCredito" checked> ${escapeHtml(t("Usar crédito de indicação"))}</label>` : ""}
        ${valeLigado ? `<label for="finValeCodigo">${escapeHtml(t("Vale-presente (código)"))}</label>
        <div class="vale-link"><input type="text" id="finValeCodigo" placeholder="VP-XXXX-XXXX" maxlength="14" autocomplete="off" autocapitalize="characters">
        <button type="button" class="btn-secondary btn-sm" id="finValeAplicar">${escapeHtml(t("Usar vale"))}</button></div>
        <p class="agenda-baixa-hint" id="finValeInfo" aria-live="polite"></p>` : ""}
      </div>
      ${item.sinal_status === "pendente" || item.sinal_status === "atrasado" ? `<p class="agenda-baixa-hint">${escapeHtml(t("O sinal ainda não foi pago: ele não entra no desconto."))}</p>` : ""}
    </div>
    <div class="fin-conta" id="finConta" aria-live="polite"></div>
    <label for="finForma">${escapeHtml(t("Forma de pagamento"))}</label>
    <select id="finForma">
      <option value="">${escapeHtml(t("— Escolha —"))}</option>
      ${FORMAS_PAGAMENTO.filter(([v]) => v !== "pix" || recursoDisponivel("pix")).map(([v, rot]) => `<option value="${v}">${escapeHtml(t(rot))}</option>`).join("")}
    </select>
    <p class="agenda-baixa-hint" id="finFormaHint" hidden></p>
    <details class="agenda-baixa-mais">
      <summary>${escapeHtml(t("Mais opções"))}</summary>
      <label for="finAcrescimo">${escapeHtml(t("Acréscimo (produto a mais, outro procedimento)"))}</label>
      <input type="number" id="finAcrescimo" step="0.01" min="0" inputmode="decimal" value="">
      <label for="finDescricaoFin">${escapeHtml(t("Descrição no financeiro"))}</label>
      <input type="text" id="finDescricaoFin" maxlength="140" placeholder="${escapeHtml(item.procedimento || t("Atendimento"))}">
      <label for="finValorRecebido">${escapeHtml(t("Valor recebido (se foi diferente do total)"))}</label>
      <input type="number" id="finValorRecebido" step="0.01" min="0" inputmode="decimal">
      <label for="finData">${escapeHtml(t("Data do recebimento"))}</label>
      <input type="date" id="finData" value="${getTodayStr()}">
      <p id="baixaEconomiaHint" class="agenda-baixa-economia"></p>
      <details class="agenda-baixa-simulacao">
        <summary>${escapeHtml(t("Ver simulação de desconto e parcelas"))}</summary>
        <p class="agenda-baixa-hint">${escapeHtml(t("Só para conferir: não muda o valor nem o catálogo."))}</p>
        <label for="baixaSimDesconto">${escapeHtml(t("Desconto simulado (%)"))}</label>
        <input type="number" id="baixaSimDesconto" min="0" max="100" step="0.5" value="0">
        <label for="baixaSimParcelas">${escapeHtml(t("Se fosse crédito em"))}</label>
        <select id="baixaSimParcelas">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `<option value="${n}">${n}x</option>`).join("")}</select>
        <p id="baixaSimulacaoHint" class="agenda-baixa-simulacao-txt"></p>
      </details>
    </details>
    <div class="fin-pix" id="finPix" hidden>
      ${pix?.pix_teste ? `<p class="pix-aviso-teste">${escapeHtml(t("Modo de teste: este Pix não recebe dinheiro de verdade."))}</p>` : ""}
      <p class="pix-valor" id="finPixValor"></p>
      <img id="finPixQr" class="pix-qr" alt="${escapeHtml(t("QR Code do Pix"))}" hidden>
      <label for="finPixCodigo">${escapeHtml(t("Pix copia e cola"))}</label>
      <textarea id="finPixCodigo" rows="3" readonly></textarea>
      <div class="pix-acoes">
        <button type="button" class="btn-primary" id="finPixCopiar">${escapeHtml(t("Copiar código"))}</button>
        ${telefone ? `<a class="btn-secondary" id="finPixWhats" target="_blank" rel="noopener noreferrer">${escapeHtml(t("Enviar pelo WhatsApp"))}</a>` : ""}
      </div>
      <p class="pix-status" id="finPixStatus" aria-live="polite">${escapeHtml(t("Aguardando o pagamento… Quando cair, a baixa sai sozinha, com os descontos."))}</p>
      <div class="pix-acoes">
        ${pix?.pix_teste ? `<button type="button" class="btn-secondary" id="finPixSimular">${escapeHtml(t("Simular pagamento (teste)"))}</button>` : ""}
        <button type="button" class="btn-link" id="finPixManual">${escapeHtml(t("Recebeu de outro jeito? Dar baixa sem o Pix"))}</button>
      </div>
    </div>
    `,
    () => enviarPassoPagamento(),
    () => pararPix(),
    { submitLabel: t("Finalizar"), cardClass: "modal-card--finalizar" }
  )

  const $ = (id) => document.getElementById(id)
  const pacoteEl = $("finPacote")
  let timerPix = null
  let enviando = false
  function pararPix() {
    clearInterval(timerPix)
    timerPix = null
  }
  const pacoteOpt = () => (pacoteEl?.value ? pacoteEl.selectedOptions?.[0] : null)
  const escolhas = () => {
    const opt = pacoteOpt()
    return {
      pacote_id: opt ? pacoteEl.value : null,
      acrescimo: Number($("finAcrescimo")?.value) || 0,
      valor_manual: temPreco ? null : Number($("finValorManual")?.value) || null,
      clube: opt ? null : est.clube,
      usar_credito: !opt && est.usarCredito,
      vale_codigo: !opt && est.vale ? est.vale.codigo : null,
      descricao: ($("finDescricaoFin")?.value || "").trim() || null,
    }
  }
  const calcLocal = () => {
    const opt = pacoteOpt()
    const e = escolhas()
    return calcularTotalAtendimento({
      valorProcedimento: temPreco ? valorProcedimento : e.valor_manual,
      acrescimo: e.acrescimo,
      pacote: opt ? { id: pacoteEl.value, valor_pago: opt.dataset.valorPago, total_sessoes: opt.dataset.sessoes } : null,
      clube: opt || !clube ? null : est.clube === "credito" ? { usarCredito: true } : est.clube === "desconto" ? { descontoPct: clube.desconto_pct } : null,
      creditos: !opt && est.usarCredito ? creditos : null,
      valeDesconto: !opt && est.vale ? (est.vale.tipo === "procedimento" ? est.vale.desconto : est.vale.saldo) : 0,
      valeCodigo: est.vale?.codigo || "",
      sinalPago,
    })
  }
  const rotuloLinha = (l) => {
    if (l.chave === "clube") return `${t("Clube")} (${l.credito ? t("sessão do mês") : `${String(clube?.desconto_pct ?? "").replace(".", ",")}%`})`
    if (l.chave === "vale") return `${t("Vale-presente")} ${l.codigo || ""}`.trim()
    return t(ROTULOS_LINHA[l.chave] || l.chave)
  }
  const custoEscolhido = () => {
    const opt = pacoteOpt()
    const estimadoPacote = opt?.dataset?.custo === "" ? null : opt?.dataset?.custo
    const estimado = estimadoPacote != null && estimadoPacote !== "" ? estimadoPacote : procedure?.custo_material_estimado
    if (produtos && produtos.length) {
      const dia = custoRealFromBaixaLinhas(produtos, custosMap)
      return escolherCustoMaterial({ real: dia.custoReal, incompleto: dia.incompleto, estimado, fonteReal: "sessao" })
    }
    return escolherCustoMaterial({ real: custoRealInfo?.custoReal, incompleto: custoRealInfo?.incompleto, estimado })
  }
  const atualizarConta = () => {
    const opt = pacoteOpt()
    const semPacote = $("finSoSemPacote")
    if (semPacote) semPacote.hidden = !!opt
    const calc = calcLocal()
    const contaEl = $("finConta")
    if (contaEl) {
      contaEl.innerHTML = `<dl class="fin-linhas">${calc.linhas
        .filter((l) => l.chave !== "procedimento" || l.valor > 0 || opt)
        .map((l) => `<div class="fin-linha${l.valor < 0 ? " fin-linha--desconto" : ""}"><dt>${escapeHtml(rotuloLinha(l))}</dt><dd>${l.valor < 0 ? "− " : ""}${escapeHtml(dinheiroSemMilhar(Math.abs(l.valor)))}</dd></div>`)
        .join("")}
        <div class="fin-linha fin-linha--total"><dt>${escapeHtml(t("Total a receber"))}</dt><dd>${escapeHtml(dinheiroSemMilhar(calc.totalReceber))}</dd></div></dl>`
    }
    const forma = $("finForma")?.value || ""
    const btn = submitDoModal()
    if (btn) btn.textContent = t(rotuloBotaoFinal({ forma, pixAtivo, totalReceber: calc.totalReceber }))
    const hint = $("finFormaHint")
    if (hint) {
      const semPixApp = forma === "pix" && !pixAtivo
      hint.hidden = !semPixApp
      hint.textContent = semPixApp ? t("O Pix do app não está ligado: registre aqui o Pix que caiu na conta da clínica.") : ""
    }
    // Economia do atendimento e simulação (só leitura, em Mais opções).
    const taxaForma = !taxasOrg ? 0 : forma === "cartao_debito" ? getTaxaForParcelas(taxasOrg, 1, "debito") : forma === "cartao_credito" ? getTaxaForParcelas(taxasOrg, Number($("baixaSimParcelas")?.value) || 1, "credito") : 0
    const receita = calc.comPacote ? calc.valorLancar + calc.descontos.sinal : calc.valorAtendimento
    const custo = custoEscolhido()
    const eco = economiaAtendimento({
      receita,
      custoMaterial: custo.valor,
      fonteCusto: custo.fonte,
      comissaoPct: (opt?.dataset?.comissao || procedure?.comissao_profissional_pct) ?? taxasOrg?.comissao_profissional_padrao_pct,
      taxaPct: taxaForma,
      margemAlvoPct: (opt?.dataset?.margemAlvo || procedure?.margem_minima_desejada) ?? taxasOrg?.margem_alvo_padrao_pct,
    })
    const ecoEl = $("baixaEconomiaHint")
    if (ecoEl) {
      ecoEl.textContent = opt
        ? textoEconomiaSessao(economiaSessaoPacote({ valorPagoPacote: opt.dataset.valorPago, totalSessoes: opt.dataset.sessoes, acrescimo: Number($("finAcrescimo")?.value) || 0, custoMaterialSessao: opt.dataset.custo === "" ? null : opt.dataset.custo, comissaoPct: opt.dataset.comissao, margemAlvoPct: opt.dataset.margemAlvo }))
        : textoEconomiaAtendimento(eco)
      ecoEl.classList.toggle("agenda-baixa-economia--alerta", !opt && !!eco.abaixoAlvo)
    }
    const nParc = Number($("baixaSimParcelas")?.value) || 1
    const sim = simularDescontoParcela({ receita: calc.valorAtendimento, descontoPct: Number($("baixaSimDesconto")?.value) || 0, taxaPct: taxasOrg ? getTaxaForParcelas(taxasOrg, nParc, "credito") : 0 })
    const simEl = $("baixaSimulacaoHint")
    if (simEl) simEl.textContent = textoSimulacaoBaixa(sim)
    return calc
  }

  for (const id of ["finValorManual", "finAcrescimo", "baixaSimDesconto"]) $(id)?.addEventListener("input", atualizarConta)
  for (const id of ["finPacote", "finForma", "baixaSimParcelas"]) $(id)?.addEventListener("change", atualizarConta)
  $("finClubeCredito")?.addEventListener("change", (e) => {
    est.clube = e.target.checked ? "credito" : null
    if (e.target.checked && $("finClubeDesconto")) $("finClubeDesconto").checked = false
    atualizarConta()
  })
  $("finClubeDesconto")?.addEventListener("change", (e) => {
    est.clube = e.target.checked ? "desconto" : null
    if (e.target.checked && $("finClubeCredito")) $("finClubeCredito").checked = false
    atualizarConta()
  })
  $("finUsarCredito")?.addEventListener("change", (e) => {
    est.usarCredito = e.target.checked
    atualizarConta()
  })
  $("finValeAplicar")?.addEventListener("click", async (e) => {
    e.preventDefault()
    const info = $("finValeInfo")
    const codigo = normalizarCodigoVale($("finValeCodigo")?.value || "")
    est.vale = null
    if (!codigo) {
      if (info) info.textContent = t("Código inválido. Ele tem este formato: VP-XXXX-XXXX.")
      atualizarConta()
      return
    }
    try {
      const antes = calcLocal().depoisCredito
      const r = await valeApi("conferir", { codigo, valor: antes, procedure_id: item.procedure_id || null })
      est.vale = { codigo, tipo: r.tipo, saldo: Number(r.saldo) || 0, desconto: Number(r.desconto) || 0 }
      if (info) info.textContent = r.tipo === "procedimento"
        ? t("Vale de {proc}: desconta {valor}.", { proc: r.procedimento || t("procedimento"), valor: dinheiroSemMilhar(r.desconto) })
        : t("Saldo {saldo}: desconta {valor} e sobram {resto}.", { saldo: dinheiroSemMilhar(r.saldo), valor: dinheiroSemMilhar(r.desconto), resto: dinheiroSemMilhar(r.saldo_depois) })
    } catch (err) {
      if (info) info.textContent = mensagemDeErro(err)
    }
    atualizarConta()
  })
  atualizarConta()

  // Depois da baixa (manual ou Pix): pesquisa, indicação, combinado e próxima sessão.
  const depoisDaBaixa = async (msg) => {
    pararPix()
    const opt = pacoteOpt()
    const restantes = opt && opt.dataset.restantes !== "" ? Math.max(0, Number(opt.dataset.restantes) - 1) : 0
    closeModal()
    toast(msg)
    renderAgenda()
    const aval = await aposBaixaAvaliacoes(item)
    if (aval.texto) toast(aval.texto.trim())
    if (!aval.disponivel) await pedirAvaliacaoGoogle(item, { silenciosoSeVazio: true })
    oferecerCombinadoAposBaixa(item, restantes)
  }

  const concluirManual = async () => {
    const forma = $("finForma")?.value || ""
    const calc = calcLocal()
    if (!(calc.valorAtendimento > 0) && !pacoteOpt()) {
      toast(t("Informe o valor do procedimento."))
      return
    }
    if (calc.totalReceber > 0 && !forma) {
      toast(t("Escolha a forma de pagamento."))
      $("finForma")?.focus()
      return
    }
    const r = await concluirAtendimentoApi(item.id, escolhas(), {
      forma,
      valor_recebido: ($("finValorRecebido")?.value || "").trim() || null,
      data: $("finData")?.value || getTodayStr(),
      descricao: ($("finDescricaoFin")?.value || "").trim(),
    })
    if (r.ja_feito) {
      pararPix()
      closeModal()
      toast(t("Este atendimento já tinha baixa (o Pix pode ter caído antes). Nada foi lançado de novo."))
      renderAgenda()
      return
    }
    await audit({
      action: "financeiro.create",
      tableName: "financeiro",
      recordId: r.financeiro_id || null,
      permissionUsed: "financeiro:manage",
      metadata: { origem: "finalizar_atendimento", agenda_id: item.id, valor: r.calc?.valorLancar ?? null, pacote_id: escolhas().pacote_id },
    }).catch(() => {})
    // Recebeu menos que o total: avisa o que ficou em aberto (não cria outra entrada).
    const recebidoTxt = ($("finValorRecebido")?.value || "").trim()
    const aberto = previstoVsRealizado({ valor: calc.totalReceber, valorRecebido: recebidoTxt === "" ? undefined : Number(recebidoTxt) })
    const extraAberto = aberto.emAberto ? `Ficou em aberto ${dinheiroSemMilhar(aberto.aberto)}. Não lança outra entrada sozinha.` : ""
    await depoisDaBaixa([t("Atendimento finalizado e pagamento registrado."), ...(r.avisos || []), extraAberto].filter(Boolean).join(" "))
  }

  const mostrarPix = (cobranca) => {
    const area = $("finPix")
    if (!area) return
    area.hidden = false
    submitDoModal()?.classList.add("hidden")
    $("finPixValor").textContent = dinheiroSemMilhar(cobranca.valor)
    $("finPixCodigo").value = cobranca.copia_e_cola || ""
    if (cobranca.qr_base64) {
      $("finPixQr").src = `data:image/png;base64,${cobranca.qr_base64}`
      $("finPixQr").hidden = false
    }
    const wa = $("finPixWhats")
    if (wa) {
      let dig = String(telefone).replace(/\D/g, "")
      if (dig.length === 10 || dig.length === 11) dig = "55" + dig
      // Só abre no clique: nada sai sozinho.
      wa.href = `https://wa.me/${dig}?text=${encodeURIComponent(textoPixParaPaciente({ nome: nomeCliente, valor: cobranca.valor, copiaECola: cobranca.copia_e_cola }))}`
    }
    $("finPixCopiar").onclick = async () => {
      try {
        await navigator.clipboard.writeText(cobranca.copia_e_cola || "")
        toast(t("Código Pix copiado."))
      } catch {
        $("finPixCodigo").select()
        toast(t("Selecione e copie o código."))
      }
    }
    const pago = () => depoisDaBaixa(t("Pix recebido: atendimento finalizado, com os descontos."))
    $("finPixSimular")?.addEventListener("click", async () => {
      try {
        await simularPagamentoPix(cobranca.id)
        await pago()
      } catch (err) {
        toast(mensagemParaTela(err))
      }
    })
    $("finPixManual").onclick = async () => {
      if (!(await confirmar(t("Dar baixa sem o Pix? O Pix gerado deixa de valer aqui. Se a paciente pagar mesmo assim, a clínica é avisada.")))) return
      pararPix()
      try {
        await concluirManual()
      } catch (err) {
        toast(mensagemParaTela(err))
      }
    }
    pararPix()
    timerPix = setInterval(async () => {
      try {
        const s = await situacaoPix(cobranca.id)
        if (s.status === "pago") await pago()
      } catch (_) { /* tenta de novo no próximo ciclo */ }
    }, 5000)
  }

  async function enviarPassoPagamento() {
    if (enviando) return
    enviando = true
    try {
      const forma = $("finForma")?.value || ""
      const calc = atualizarConta()
      if (forma === "pix" && pixAtivo && calc.totalReceber > 0) {
        const r = await gerarPixAtendimentoApi(item.id, escolhas())
        for (const a of r.avisos || []) toast(a, "warning")
        if (r.calc && Math.abs(Number(r.calc.totalReceber) - calc.totalReceber) > 0.009) {
          toast(t("O total foi conferido de novo: {valor}.", { valor: dinheiroSemMilhar(r.calc.totalReceber) }), "warning")
        }
        mostrarPix(r.cobranca)
        return
      }
      await concluirManual()
    } catch (err) {
      console.error("[AGENDA] finalizar pagamento", err)
      toast(mensagemParaTela(err))
    } finally {
      enviando = false
    }
  }
}

function oferecerCombinadoAposBaixa(item, sessoesRestantes) {
  const clientId = item.client_id || item.cliente_id || item.clients?.id
  const depois = () => oferecerProximaSessaoAposBaixa(item, sessoesRestantes)
  if (!clientId) {
    depois()
    return
  }
  openModal(
    "Combinado da consulta (opcional)",
    `
    <p class="agenda-baixa-hint">Só o que ficou combinado, em poucas linhas. Não cole rascunho de IA. WhatsApp não sai daqui.</p>
    <label for="combinadoTexto">O que combinamos</label>
    <textarea id="combinadoTexto" rows="3" maxlength="400" placeholder="Ex.: retorno em 15 dias; manter hidratação"></textarea>
    <label for="combinadoRetorno">Retorno sugerido (opcional)</label>
    <input type="date" id="combinadoRetorno">
    `,
    async () => {
      const payload = payloadCombinadoConsulta({
        proximoPasso: document.getElementById("combinadoTexto")?.value,
        retornoEm: document.getElementById("combinadoRetorno")?.value,
        agendaId: item.id,
      })
      if (payload) {
        try {
          await createClientEvent({ client_id: clientId, ...payload })
          toast("Combinado no prontuário.")
        } catch (e) {
          toastErro(e, "Não foi possível gravar o combinado.")
        }
      }
      closeModal()
    },
    depois
  )
}

async function oferecerProximaSessaoAposBaixa(item, sessoesRestantes) {
  const clientId = item.client_id || item.cliente_id || item.clients?.id
  if (!clientId) return
  let temAgendaFutura = false
  try {
    const resumo = await getClientAgendaResumo(clientId, item.id)
    temAgendaFutura = !!(resumo?.proximo)
  } catch (_) {}
  const sug = sugerirProximaAcaoNaBaixa({
    sessoesRestantes,
    temAgendaFutura,
    dataAtual: item.data || getTodayStr(),
  })
  if (!sug.oferecer) return
  const quando = sug.dataSugerida || ""
  const msg = `${sug.titulo} Sugerimos ${quando || "a próxima semana"}, mesmo horário. Confirmar abre o agendamento — WhatsApp não sai sozinho.`
  openConfirmModal("Marcar a próxima sessão?", msg, () => {
    openCreateModal({
      date: sug.dataSugerida || getTodayStr(),
      hora: String(item.hora || "").slice(0, 5),
      clientId,
      procedureId: item.procedure_id || "",
      procedimento: item.procedimento || "",
      professionalId: item.user_id || "",
    })
  })
}

async function insertAgendaRow(payload) {
  const { data, error } = await retryUnknownColumns(
    payload,
    (row) => supabase.from("agenda").insert(row).select("id").single(),
    { immutable: ["org_id", "data", "hora", "procedimento"] }
  )
  if (error) throw error
  if (data?.id && payload.user_id) {
    occupyProfessionalCalendar(data.id).then((r) => {
      if (r?.needs_reconnect) toast("Este profissional precisa reconectar o Google. A clínica não vê o título dos compromissos pessoais.")
    }).catch(() => {})
  }
  return data
}

/* =====================
   AÇÕES
===================== */

async function createAgenda(){
 if (agendaFormCarregando()) {
  toast("Espere um instante: as listas ainda estão carregando.")
  return
 }

 const dataInput = document.getElementById("data")
 const horaInput = document.getElementById("hora")
 const clienteInput = document.getElementById("cliente")
 const procInput = document.getElementById("proc")
 const salaInput = document.getElementById("sala")
 const profissionalInput = document.getElementById("profissional")
 const procDurationEl = document.getElementById("procDuration")
 const onlyExternalBlockEl = document.getElementById("onlyExternalBlock")

 try{

  const { data:{ user }} = await supabase.auth.getUser()

  if(!user){
   toast("Sessão expirada")
   return
  }

  const orgId = getActiveOrg()
  if (!orgId) {
   toast("Selecione uma organização")
   return
  }

  const profissionalId = profissionalInput ? (profissionalInput.value || "").trim() : null
  const salaId = salaInput ? (salaInput.value || "").trim() : null
  const durationMinutes = procDurationEl && procDurationEl.value ? Number(procDurationEl.value) : 60

  const onlyExternal = !!(onlyExternalBlockEl && onlyExternalBlockEl.checked)

  if (onlyExternal) {
   if (!profissionalId) {
    toast("Selecione o profissional para marcar indisponibilidade.")
    return
   }
   if (!dataInput.value || !horaInput.value) {
    toast("Informe data e hora para marcar indisponibilidade.")
    return
   }
   try {
    await createExternalBlock(profissionalId, dataInput.value, horaInput.value, durationMinutes, "Outro")
    closeModal()
    renderAgenda()
    toast("Horário marcado como indisponível (agenda externa).")
   } catch (e) {
    console.error("[AGENDA] erro ao criar bloqueio externo", e)
    toast("Erro ao marcar indisponibilidade.")
   }
   return
  }

  let cfgAgenda = { sala_obrigatoria: false, profissional_obrigatorio: false }
  try { cfgAgenda = await getAgendaConfig() } catch (_) {}
  const temSalaOpcao = salaInput && [...salaInput.options].some((o) => o.value)
  const temProfOpcao = profissionalInput && [...profissionalInput.options].some((o) => o.value)
  if (cfgAgenda.sala_obrigatoria && temSalaOpcao && !salaId) {
   toast("Selecione a sala.")
   return
  }
  if (cfgAgenda.profissional_obrigatorio && temProfOpcao && !profissionalId) {
   toast("Selecione o profissional.")
   return
  }

  // Validar disponibilidade de sala com respiro
  if (salaId) {
   const salaCheck = await checkSalaAvailable(salaId, dataInput.value, horaInput.value, durationMinutes)
   if (!salaCheck.disponivel) {
    toast(`Sala indisponível: ${salaCheck.conflito.procedimento} às ${salaCheck.conflito.inicio}`)
    return
   }
  }

  // Validar disponibilidade de profissional com respiro
  const procedureIdCreate = lerProcedureIdDoForm()
  if (profissionalId) {
   const profCheck = await checkProfessionalAvailableWithRespiro(profissionalId, dataInput.value, horaInput.value, durationMinutes)
   if (!profCheck.disponivel) {
    const statusEl = document.getElementById("agendaProfStatus")
    const c = profCheck.conflito
    const conflitoText = formatConflitoHtml(c)
    const disponiveisBtns = await buildDisponiveisButtons(dataInput.value, horaInput.value, durationMinutes, procedureIdCreate, profissionalInput, dataInput, horaInput, procDurationEl, null)
    if (statusEl && disponiveisBtns) {
     statusEl.innerHTML = `<strong>Indisponível:</strong> ${conflitoText}. <span class="agenda-prof-disponiveis-label">Escolha quem está disponível:</span> ${disponiveisBtns}`
     statusEl.className = "agenda-prof-status agenda-prof-busy"
     statusEl.scrollIntoView({ behavior: "smooth", block: "nearest" })
     statusEl.querySelectorAll(".agenda-prof-disponivel-btn").forEach((btn) => {
      btn.onclick = () => {
       profissionalInput.value = btn.dataset.userId || ""
       refreshProfStatus(profissionalInput, dataInput, horaInput, procDurationEl)
      }
     })
    }
    toast("Profissional indisponível. Escolha um dos disponíveis acima e salve de novo.")
    return
   }
  }

  const procedureId = procedureIdCreate
  const isRetornoEl = document.getElementById("agendaIsRetorno")
  const isRetorno = !!(isRetornoEl && isRetornoEl.checked)
  const aplicarDescontoModelo = document.getElementById("agendaAplicarDescontoModelo")?.checked ?? false
  const descontoModeloPctRaw = document.getElementById("agendaDescontoModeloPct")?.value?.trim()
  const descontoModeloPct = aplicarDescontoModelo && descontoModeloPctRaw !== "" ? (parseFloat(descontoModeloPctRaw) || null) : null

  const planoId = (document.getElementById("agendaPlano")?.value || "").trim()
  const agendarDemais = !!document.getElementById("agendaPlanoSessoes")?.checked
  let slots = [{
    data: dataInput.value,
    hora: horaInput.value,
    procedimento: procInput.value || null,
    duration_minutes: durationMinutes,
    procedure_id: procedureId,
    sessao_plano: planoId ? 1 : null,
    sessoes_plano: planoId ? 1 : null,
    plano_id: planoId || null,
  }]
  if (planoId) {
    try {
      const planos = await listPlanosTerapeuticos()
      const plano = (planos || []).find((p) => p.id === planoId)
      const procedures = await listProcedures(true)
      const proceduresById = new Map((procedures || []).map((p) => [p.id, p]))
      const sessoes = expandPlanoSessoes(plano?.procedimentos, proceduresById).map((s) => ({ ...s, plano_id: planoId }))
      if (sessoes.length) {
        slots = buildPlanoAgendaSlots({
          startDate: dataInput.value,
          startTime: horaInput.value,
          sessoes,
          onlyFirst: !agendarDemais || sessoes.length < 2,
        })
        slots = slots.map((s, i) => (i === 0 ? {
          ...s,
          procedimento: procInput.value || s.procedimento,
          duration_minutes: durationMinutes || s.duration_minutes,
          procedure_id: procedureId || s.procedure_id,
          plano_id: planoId,
        } : { ...s, plano_id: planoId }))
      }
    } catch (e) {
      console.warn("[AGENDA] plano", e)
    }
  }

  const clienteId = (clienteInput.value || "").trim()
  if (!procInput?.value?.trim() && !procedureId) {
    toast("Escolha o procedimento (ou “Outro” e escreva o nome).")
    return
  }
  if (!dataInput.value || !horaInput.value) {
    toast("Informe data e hora.")
    return
  }
  let criados = 0
  let pulados = 0
  let primeiroAgendaId = ""
  for (const slot of slots) {
    const dur = slot.duration_minutes || durationMinutes
    if (salaId && criados > 0) {
      const salaCheckSlot = await checkSalaAvailable(salaId, slot.data, slot.hora, dur)
      if (!salaCheckSlot.disponivel) {
        pulados += 1
        continue
      }
    }
    if (profissionalId && criados > 0) {
      const profCheckSlot = await checkProfessionalAvailableWithRespiro(profissionalId, slot.data, slot.hora, dur)
      if (!profCheckSlot.disponivel) {
        pulados += 1
        continue
      }
    }
    const payload = {
      data: slot.data,
      hora: slot.hora,
      procedimento: slot.procedimento || null,
      org_id: orgId,
      duration_minutes: dur,
      user_id: profissionalId || null,
      sala_id: salaId || null,
      is_retorno: isRetorno,
      is_modelo_agendamento: !!aplicarDescontoModelo && descontoModeloPct != null,
      desconto_modelo_pct: descontoModeloPct,
      sold_by_user_id: readSoldByUserId(),
    }
    if (clienteId) payload.cliente_id = clienteId
    if (slot.procedure_id) payload.procedure_id = slot.procedure_id
    if (slot.plano_id) {
      payload.plano_id = slot.plano_id
      payload.sessao_plano = slot.sessao_plano
      payload.sessoes_plano = slot.sessoes_plano
    }
    const linha = await insertAgendaRow(payload)
    if (!primeiroAgendaId && linha?.id) primeiroAgendaId = linha.id
    criados += 1
  }

  if (!criados) {
    toast("Nenhum horário foi criado.")
    return
  }

  await supabase
   .from("notificacoes")
   .insert({
    user_id:user.id,
    titulo:"Novo agendamento",
    mensagem:
     "Agendado para "
     + dataInput.value
     + " às "
     + horaInput.value
   })

  await audit({
    action: "agenda.create",
    tableName: "agenda",
    recordId: null,
    permissionUsed: "agenda:manage",
    metadata: {
      data: dataInput.value,
      hora: horaInput.value
    }
  })

  const waitlistId = (document.getElementById("agendaWaitlistId")?.value || "").trim()
  if (waitlistId) {
    await updateWaitlistStatus(waitlistId, "encaixada").catch(() => {})
  }

  const primeiro = slots[0] || {}
  closeModal()
  renderAgenda()
  if (clienteId) {
    oferecerMensagemAgendamento({
      agendaId: primeiroAgendaId,
      clienteId,
      data: primeiro.data || dataInput.value,
      hora: primeiro.hora || horaInput.value,
      procedimento: primeiro.procedimento || procInput.value || "",
      procedureId: primeiro.procedure_id || procedureId || "",
      duracaoMin: primeiro.duration_minutes || durationMinutes,
      profissionalId,
    }).catch((e) => console.warn("[AGENDA] mensagem de agendamento", e))
  }
  toast(pulados
    ? `${criados} sessão(ões) do plano na agenda; ${pulados} pulada(s) por conflito.`
    : criados > 1
      ? `${criados} sessões do plano na agenda.`
      : waitlistId
        ? "Horário criado e pessoa retirada da lista de espera."
        : "Agendamento criado!")

 }catch(err){

  console.error("[AGENDA] erro create", err)
  toastErro(err, "Erro ao criar o horário.")
 }
}


/** Endereço da clínica numa linha, a partir de Empresa. */
export function enderecoClinicaTexto(perfil = {}) {
  const rua = [perfil.endereco, perfil.complemento].map((x) => String(x || "").trim()).filter(Boolean).join(" - ")
  const cidade = [perfil.cidade, perfil.estado].map((x) => String(x || "").trim()).filter(Boolean).join("/")
  const cep = String(perfil.cep || "").trim()
  return [rua, cidade, cep].filter(Boolean).join(", ")
}

/**
 * Depois de criar o horário: pergunta se quer mandar "agendamento concluído" no WhatsApp.
 * Texto vem de Modelos de mensagem (ou o padrão). Nada sai sem a recepção confirmar.
 */
async function oferecerMensagemAgendamento({ agendaId = "", clienteId, data, hora, procedimento, procedureId, duracaoMin, profissionalId = "", perguntar = true }) {
  const { data: cli } = await withOrg(supabase.from("clients").select("name, phone").eq("id", clienteId).maybeSingle())
  const tel = String(cli?.phone || "").replace(/\D/g, "")
  if (tel.length < 10) {
    if (!perguntar) toast("Esta paciente não tem WhatsApp na ficha.")
    return
  }
  // {profissional} (só em modelo próprio): o nome cadastrado, nunca "(você)" nem o cargo.
  const membros = profissionalId ? await getOrgMembers().catch(() => []) : []
  const profissional = String(membros.find((m) => m.user_id === profissionalId)?.display_name || "").trim()
  const perfil = (await getOrganizationProfile().catch(() => null)) || {}
  const preparo = procedureId ? await getPreparoProcedimento(procedureId).catch(() => "") : ""
  const [y, m, d] = String(data || "").split("-")
  const primeiroNome = String(cli?.name || "Cliente").trim().split(/\s+/)[0]
  const texto = await buildMessage("agendamento_confirmado", {
    nome_cliente: primeiroNome,
    data: d ? `${d}/${m}/${y}` : "",
    hora: String(hora || "").slice(0, 5),
    procedimento,
    profissional,
    duracao: duracaoTexto(duracaoMin),
    orientacao: orientacaoTexto(preparo),
    nome_clinica: perfil.name || "Clínica",
    endereco_clinica: enderecoClinicaTexto(perfil),
  })
  // Fica registrado quem mandou e quando, ligado ao horário (o painel avisa se ainda não foi).
  const enviar = async () => {
    try { navigator.clipboard.writeText(texto) } catch (_) {}
    await sendWhatsapp(tel, texto, {
      origem: "agendamento_confirmado",
      clientId: clienteId,
      detalhe: agendaId ? refMensagemAgendamento(agendaId) : "",
    })
  }
  if (!perguntar) return enviar()
  openConfirmModal(
    "Avisar a paciente no WhatsApp?",
    `Abre o WhatsApp de ${primeiroNome} com a mensagem de agendamento concluído pronta. Você confere antes de enviar. O texto se muda em Modelos de mensagem.`,
    () => { enviar() }
  )
}

async function updateAgenda(id){
 if (agendaFormCarregando()) {
  toast("Espere um instante: as listas ainda estão carregando.")
  return
 }

 const dataInput = document.getElementById("data")
 const horaInput = document.getElementById("hora")
 const clienteInput = document.getElementById("cliente")
 const procInput = document.getElementById("proc")
 const procDurationEl = document.getElementById("procDuration")
 const profissionalInput = document.getElementById("profissional")
 const salaInput = document.getElementById("sala")

 const profissionalId = profissionalInput ? (profissionalInput.value || "").trim() : null
 const salaId = salaInput ? (salaInput.value || "").trim() : null
 const durationMinutes = procDurationEl && procDurationEl.value ? Number(procDurationEl.value) : 60

 try{

  // Validar disponibilidade de sala com respiro (excluindo o próprio agendamento)
  if (salaId) {
   const salaCheck = await checkSalaAvailable(salaId, dataInput.value, horaInput.value, durationMinutes, id)
   if (!salaCheck.disponivel) {
    toast(`Sala indisponível: ${salaCheck.conflito.procedimento} às ${salaCheck.conflito.inicio}`)
    return
   }
  }

  // Validar disponibilidade de profissional com respiro
  const procedureIdEdit = lerProcedureIdDoForm()
  if (profissionalId) {
   const profCheck = await checkProfessionalAvailableWithRespiro(profissionalId, dataInput.value, horaInput.value, durationMinutes, id)
   if (!profCheck.disponivel) {
    const statusElEdit = document.getElementById("agendaProfStatus")
    const c = profCheck.conflito
    const conflitoText = formatConflitoHtml(c)
    const disponiveisBtns = await buildDisponiveisButtons(dataInput.value, horaInput.value, durationMinutes, procedureIdEdit, profissionalInput, dataInput, horaInput, procDurationEl, id)
    if (statusElEdit && disponiveisBtns) {
     statusElEdit.innerHTML = `<strong>Indisponível:</strong> ${conflitoText}. <span class="agenda-prof-disponiveis-label">Escolha quem está disponível:</span> ${disponiveisBtns}`
     statusElEdit.className = "agenda-prof-status agenda-prof-busy"
     statusElEdit.scrollIntoView({ behavior: "smooth", block: "nearest" })
     statusElEdit.querySelectorAll(".agenda-prof-disponivel-btn").forEach((btn) => {
      btn.onclick = () => {
       profissionalInput.value = btn.dataset.userId || ""
       refreshProfStatus(profissionalInput, dataInput, horaInput, procDurationEl, id)
      }
     })
    }
    toast("Profissional indisponível. Escolha um dos disponíveis acima e salve de novo.")
    return
   }
  }

  const isRetornoEl = document.getElementById("agendaIsRetorno")
  const isRetorno = !!(isRetornoEl && isRetornoEl.checked)
  const aplicarDescontoModeloEdit = document.getElementById("agendaAplicarDescontoModeloEdit")?.checked ?? false
  const descontoModeloPctRawEdit = document.getElementById("agendaDescontoModeloPctEdit")?.value?.trim()
  const descontoModeloPctEdit = aplicarDescontoModeloEdit && descontoModeloPctRawEdit !== "" ? (parseFloat(descontoModeloPctRawEdit) || null) : null

  const payload = {
   data: dataInput.value,
   hora: horaInput.value,
   cliente_id: clienteInput.value,
   procedimento: procInput.value,
   duration_minutes: durationMinutes,
   user_id: profissionalId || null,
   sala_id: salaId || null,
   is_retorno: isRetorno,
   is_modelo_agendamento: !!aplicarDescontoModeloEdit && descontoModeloPctEdit != null,
   desconto_modelo_pct: descontoModeloPctEdit,
   sold_by_user_id: readSoldByUserId(),
  }
  if (procedureIdEdit) payload.procedure_id = procedureIdEdit

  const { error } = await retryUnknownColumns(
    payload,
    (row) => withOrg(supabase.from("agenda").update(row).eq("id", id)),
    { immutable: ["data", "hora"] }
  )

  if(error) throw error

  await audit({
    action: "agenda.update",
    tableName: "agenda",
    recordId: id,
    permissionUsed: "agenda:manage",
    metadata: { id }
  })

  closeModal()
  renderAgenda()
  toast("Agendamento atualizado!")
  occupyProfessionalCalendar(id).then((r) => {
    if (r?.needs_reconnect) toast("Este profissional precisa reconectar o Google. A clínica não vê o título dos compromissos pessoais.")
  }).catch(() => {})

 }catch(err){

  console.error("[AGENDA] erro update", err)
  toast("Erro ao atualizar")
 }
}


/* =====================
   EVENTS
===================== */

function bindEditEvents(){

 document
  .querySelectorAll(
   ".calendar-event"
  )
  .forEach(card=>{
   card.onclick =
    () => {
      if (!card.dataset.id) return
      openSlotPanel(card.dataset.id)
    }
  })

 document
  .querySelectorAll(
   ".btn-whats"
  )
  .forEach(btn=>{
   btn.onclick = e=>{
    e.stopPropagation()

    const card = btn.closest(".calendar-event")
    const tel = card?.dataset?.tel
    const appointmentId = card?.dataset?.id

    enviarWhats(tel, appointmentId)
   }
  })
}


/* =====================
   WHATSAPP
===================== */

async function enviarWhats(tel, appointmentId) {
  if (!tel) {
    toast("Cliente sem telefone");
    return;
  }

  let mensagem = "Olá! Lembrete do seu atendimento.";
  let item = null;
  if (appointmentId) {
    try {
      const profile = await getOrganizationProfile().catch(() => ({}));
      item = await getAgendaItemById(appointmentId).catch(() => null);
      const cliente = item?.clientes || item?.clients || {};
      const nome = cliente.nome || cliente.name || "Cliente";
      const hora = item?.hora || "";
      const dataStr = item?.data || selectedDate || "";
      const [y, m, d] = dataStr.split("-");
      const dataFmt = y && m && d ? `${d}/${m}/${y}` : "";
      let linkConfirmar = "";
      const conf = await createConfirmation(appointmentId);
      if (conf?.token) {
        const base = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "";
        linkConfirmar = `${base}/portal.html?confirmToken=${encodeURIComponent(conf.token)}`;
      }
      const vars = { nome_cliente: nome, data: dataFmt, hora, nome_clinica: profile.name || "Clínica", link_confirmar: linkConfirmar };
      mensagem = await buildMessage("lembrete_agendamento", vars, { useConfirmar: !!linkConfirmar });
    } catch (err) {
      console.warn("[AGENDA] enviarWhats buildMessage ou createConfirmation", err);
    }
  }

  const result = await sendWhatsapp(tel, mensagem, {
    origem: "agenda_whats",
    clientId: item?.cliente_id || item?.client_id || "",
  });
  if (appointmentId) {
    try {
      await withOrg(supabase.from("agenda").update({ reminder_sent_at: new Date().toISOString() }).eq("id", appointmentId));
      renderDayList(selectedDate);
    } catch (_) {}
  }
  toast(result?.via === "api"
    ? "Lembrete enviado pelo WhatsApp da clínica."
    : (result?.success ? "WhatsApp aberto. Envie a mensagem para o cliente." : "Verifique o número do cliente."));
}
