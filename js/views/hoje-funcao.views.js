/**
 * Tela Hoje por função (a dona escolheu "por função"):
 * - dona e gestora → Painel com números
 * - recepção → Lista do que fazer
 * - profissional → Linha do tempo
 * Regras em js/utils/hoje-layout.js. Os dados chegam prontos do dashboard.views.js
 * (agenda do dia, cockpit e primeiro dia, que já carregam em paralelo): nada é buscado aqui.
 * O resto da tela Hoje antiga fica em "Mais do dia" (#hojeMaisDoDia), recolhido.
 */
import { icone } from "../ui/icones.js"
import { t, traduzirFrase } from "../i18n/index.js"
import { checkPermission } from "../core/permissions.js"
import { getRole } from "../services/permissions.service.js"
import { getSession } from "../core/auth.js"
import { navigate } from "../core/spa.js"
import { markAgendaArrival } from "../services/appointments.service.js"
import { getTodayLocal } from "../services/metrics.service.js"
import { chaveSessaoFecharDia } from "../utils/fechar-dia.js"
import { proximoPassoSetup } from "../utils/golden-flow.js"
import { dinheiro, data as fmtData } from "../utils/formato.js"
import { toastErro } from "../ui/toast.js"
import {
  layoutDaFuncao,
  numerosDoPainel,
  cartoesPrecisaDeVoce,
  proximosHorarios,
  tarefasRecepcao,
  progresso,
  linhaDoTempo,
  chaveTarefasFeitas,
  lerFeitas,
  alternarFeita,
  saudacao,
} from "../utils/hoje-layout.js"

/** Texto traduzido (aceita frases já montadas com números, ex.: "Confirmar 2 horários de amanhã"). */
function tr(texto) {
  return traduzirFrase(texto) ?? t(texto)
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
}

function amanhaIso(hoje) {
  const d = new Date(String(hoje).slice(0, 10) + "T12:00:00")
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function container() {
  return document.getElementById("hojeFuncao")
}

/** Enquanto os dados chegam: cabeçalho simples, sem números falsos. */
export function mostrarCarregandoHoje() {
  const el = container()
  if (!el || el.dataset.pronto === "1") return
  el.innerHTML = `<p class="hoje-carregando" role="status">${esc(t("Carregando…"))}</p>`
}

/* ---------- ações que já existem no app ---------- */

function abrirHorarioNaAgenda(id, data) {
  if (data) sessionStorage.setItem("agendaDefaultDate", data)
  if (id) sessionStorage.setItem("agendaOpenSlotId", id)
  navigate("agenda")
}

/** Abre a finalização do atendimento (a mesma do painel do horário na Agenda). */
function abrirFinalizar(id, data) {
  if (data) sessionStorage.setItem("agendaDefaultDate", data)
  sessionStorage.setItem("agendaOpenSlotId", id)
  sessionStorage.setItem("agendaOpenAplicado", "1")
  navigate("agenda")
}

function abrirAgendaAmanha(hoje) {
  sessionStorage.setItem("agendaDefaultDate", amanhaIso(hoje))
  navigate("agenda")
}

function novoAgendamento() {
  sessionStorage.setItem("agendaAbrirNovo", "1")
  navigate("agenda")
}

/** Câmera guiada já ligada à paciente (a mesma da Agenda e da ficha). Sem paciente: abre Pacientes. */
async function tirarFoto(clientId, { procedimento = "", tipo = "antes" } = {}) {
  if (!clientId) {
    navigate("clientes")
    return
  }
  try {
    const { abrirCameraGuiadaPaciente } = await import("./fotos-padronizadas.views.js")
    await abrirCameraGuiadaPaciente(clientId, { tipo, procedimento })
  } catch (err) {
    toastErro(err, "Não foi possível abrir a câmera.")
  }
}

function abrirMaisDoDia(alvoId) {
  const det = document.getElementById("hojeMaisDoDia")
  if (det) det.open = true
  const alvo = alvoId ? document.getElementById(alvoId) : det
  alvo?.scrollIntoView({ behavior: "smooth", block: "start" })
}

/* ---------- pedaços comuns ---------- */

function cabecalho(titulo, sub = "") {
  const hoje = fmtData(new Date(), { weekday: "long", day: "numeric", month: "long" })
  return `<header class="hoje-cab">
    <p class="hoje-cab-data">${esc(hoje.charAt(0).toUpperCase() + hoje.slice(1))}</p>
    <h2 class="hoje-cab-titulo">${esc(tr(titulo))}</h2>
    ${sub ? `<p class="hoje-cab-sub">${esc(sub)}</p>` : ""}
  </header>`
}

function selo(status) {
  return `<span class="hoje-selo hoje-selo--${esc(status.key)}">${esc(tr(status.label))}</span>`
}

/* ---------- Painel com números (dona e gestora) ---------- */

function htmlPainel({ snap, setup, agenda, podeVerFinanceiro }) {
  const numeros = numerosDoPainel(snap?.kpis, { podeVerFinanceiro })
  const proximo = setup && !(setup.pct >= 100) ? proximoPassoSetup(setup.steps || []) : null
  const cartoes = cartoesPrecisaDeVoce({
    lembretesAmanha: snap?.lembretesAmanha,
    atencao: snap?.atencao,
    oportunidades: snap?.oportunidades,
    proximoPasso: proximo,
    podeVerFinanceiro,
    pixPendentes: snap?.pixPendentes,
  })
  const prox = proximosHorarios(agenda?.appointments)

  const nums = numeros
    .map((n) => `<div class="hoje-num${n.tipo === "dinheiro" ? " hoje-num--dinheiro" : ""}">
      <span class="hoje-num-valor">${esc(n.tipo === "dinheiro" ? dinheiro(n.valor, { casas: 0 }) : String(n.valor))}</span>
      <span class="hoje-num-rotulo">${esc(tr(n.rotulo))}</span>
    </div>`)
    .join("")

  const dataAttrs = (d) =>
    !d ? "" : Object.entries(d).map(([k, v]) => ` data-${k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())}="${esc(v)}"`).join("")

  const listaCartoes = cartoes.length
    ? cartoes
        .map((c) => {
          const alvo = c.id === "confirmar-amanha"
            ? ` data-hoje-acao="amanha"`
            : c.hojeAcao
              ? ` data-hoje-acao="${esc(c.hojeAcao)}"${dataAttrs(c.data)}`
              : ` data-view="${esc(c.view)}"${dataAttrs(c.data)}`
          return `<li><button type="button" class="hoje-cartao"${alvo}>
            <span class="hoje-cartao-ico">${icone(c.icone, { tamanho: 20 })}</span>
            <span class="hoje-cartao-txt"><span class="hoje-cartao-titulo">${esc(tr(c.titulo))}</span><span class="hoje-cartao-acao">${esc(tr(c.acao))}</span></span>
            <span class="hoje-cartao-seta">${icone("seta", { tamanho: 18 })}</span>
          </button></li>`
        })
        .join("")
    : `<li class="hoje-calmo"><p>${esc(t("Nada urgente agora. Bom sinal."))}</p>
        <div class="hoje-calmo-acoes"><button type="button" class="btn-secondary" data-hoje-acao="novo">${esc(t("Marcar horário"))}</button>
        <button type="button" class="btn-secondary" data-view="chamar-de-volta">${esc(t("Chamar de volta"))}</button></div></li>`

  const listaProx = prox.length
    ? `<ul class="hoje-lista-horarios">${prox
        .map((p) => `<li><button type="button" class="hoje-horario" data-hoje-acao="abrir" data-id="${esc(p.id)}" data-data="${esc(p.data)}">
          <span class="hoje-horario-hora">${esc(p.hora)}</span>
          <span class="hoje-horario-txt"><span class="hoje-horario-nome">${esc(p.nome)}</span><span class="hoje-horario-proc">${esc(p.proc)}</span></span>
          ${selo(p.status)}
        </button></li>`)
        .join("")}</ul>`
    : `<p class="hoje-vazio">${esc(t("Nenhum horário pela frente hoje."))}</p>`

  return `${cabecalho(saudacao())}
    <div class="hoje-nums hoje-nums--${numeros.length}">${nums}</div>
    <section class="hoje-bloco" aria-labelledby="hojePrecisaTit">
      <h3 class="hoje-bloco-titulo" id="hojePrecisaTit">${esc(t("Precisa de você"))}</h3>
      <ul class="hoje-cartoes">${listaCartoes}</ul>
    </section>
    <section class="hoje-bloco" aria-labelledby="hojeProxTit">
      <div class="hoje-bloco-cab"><h3 class="hoje-bloco-titulo" id="hojeProxTit">${esc(t("Próximos"))}</h3>
      <a href="#" class="hoje-link" data-view="agenda">${esc(t("Agenda"))}</a></div>
      ${listaProx}
    </section>`
}

/* ---------- Lista do que fazer (recepção) ---------- */

let abaLista = "hoje"

function htmlLista({ snap, agenda, feitas, hoje, podeAgendar }) {
  const caixaFechado = typeof sessionStorage !== "undefined" && !!sessionStorage.getItem(chaveSessaoFecharDia(hoje))
  const base = {
    appointments: agenda?.appointments,
    lembretesAmanha: snap?.lembretesAmanha,
    recados: snap?.recadosPortal,
    feitas,
    caixaFechado,
    temMovimento: snap?.fecharDia?.status && snap.fecharDia.status !== "vazio",
  }
  const doDia = tarefasRecepcao({ ...base, aba: "hoje" })
  const tarefas = abaLista === "hoje" ? doDia : tarefasRecepcao({ ...base, aba: abaLista })
  const prog = progresso(doDia)
  const abas = [
    ["agora", "Agora"],
    ["hoje", "Hoje"],
    ["amanha", "Amanhã"],
  ]
    .map(([id, rot]) => `<button type="button" role="tab" class="hoje-aba${abaLista === id ? " is-ativa" : ""}" aria-selected="${abaLista === id}" data-hoje-aba="${id}">${esc(t(rot))}</button>`)
    .join("")

  const vazio = {
    agora: "Nada para agora. Veja a aba Hoje.",
    hoje: "Nenhuma tarefa hoje.",
    amanha: "Ninguém de amanhã esperando confirmação.",
  }[abaLista]

  const itens = tarefas.length
    ? `<ul class="hoje-tarefas">${tarefas
        .map((tf) => `<li><button type="button" role="checkbox" aria-checked="${tf.feita}" class="hoje-tarefa${tf.feita ? " is-feita" : ""}" data-tarefa="${esc(tf.id)}">
          <span class="hoje-tarefa-caixa" aria-hidden="true">${tf.feita ? icone("check", { tamanho: 16 }) : ""}</span>
          <span class="hoje-tarefa-txt"><span class="hoje-tarefa-titulo">${esc(tr(tf.titulo))}</span><span class="hoje-tarefa-det">${esc(tr(tf.detalhe))}</span></span>
        </button></li>`)
        .join("")}</ul>`
    : `<p class="hoje-vazio">${esc(t(vazio))}</p>`

  return {
    tarefas,
    html: `${cabecalho("O que fazer hoje", tr(`${prog.feitas} de ${prog.total} feitas. Toque para concluir.`))}
    <div class="hoje-progresso" role="progressbar" aria-valuemin="0" aria-valuemax="${prog.total}" aria-valuenow="${prog.feitas}" aria-label="${esc(tr(`${prog.feitas} de ${prog.total} feitas`))}"><span style="width:${prog.pct}%"></span></div>
    <div class="hoje-abas" role="tablist" aria-label="${esc(t("Período"))}">${abas}</div>
    ${itens}
    <div class="hoje-grandes">
      ${podeAgendar ? `<button type="button" class="hoje-grande" data-hoje-acao="novo">${icone("calendario", { tamanho: 20 })}${esc(t("Novo agendamento"))}</button>` : ""}
      <button type="button" class="hoje-grande" data-hoje-acao="foto">${icone("camera", { tamanho: 20 })}${esc(t("Tirar foto"))}</button>
    </div>`,
  }
}

/* ---------- Linha do tempo (profissional) ---------- */

function htmlLinha({ agenda, userId, podeAgendar, podeFinalizar }) {
  const { destaque, itens } = linhaDoTempo(agenda?.appointments, userId)
  let card = ""
  if (destaque) {
    const a = destaque.item
    const h = String(a.hora || "").slice(0, 5)
    const kicker = destaque.modo === "agora" ? tr(`Atendendo agora · ${h}`) : tr(`Próximo · ${h}`)
    const nome = itens.find((i) => i.id === a.id)
    const dur = Number(a.duration_minutes) || 0
    card = `<section class="hoje-agora" aria-label="${esc(kicker)}">
      <p class="hoje-agora-kicker">${esc(kicker)}</p>
      <p class="hoje-agora-nome">${esc(nome?.nome || "—")}</p>
      <p class="hoje-agora-proc">${esc(nome?.proc || "")}${dur ? ` · ${dur} min` : ""}</p>
      <div class="hoje-agora-acoes">
        ${podeFinalizar ? `<button type="button" class="btn-primary hoje-agora-btn" data-hoje-acao="finalizar" data-id="${esc(a.id)}" data-data="${esc(nome?.data || "")}">${icone("check", { tamanho: 18 })}${esc(t("Finalizar"))}</button>` : ""}
        <button type="button" class="btn-secondary hoje-agora-btn" data-hoje-acao="foto" data-cliente="${esc(nome?.clientId || "")}" data-proc="${esc(nome?.proc || "")}">${icone("camera", { tamanho: 18 })}${esc(t("Foto"))}</button>
      </div>
    </section>`
  }
  const linha = itens.length
    ? `<ol class="hoje-tempo">${itens
        .map((i) => `<li class="hoje-tempo-item${i.passado ? " is-passado" : ""}${i.atual ? " is-atual" : ""}">
          <span class="hoje-tempo-hora">${esc(i.hora)}</span>
          <span class="hoje-tempo-ponto" aria-hidden="true"></span>
          <button type="button" class="hoje-tempo-corpo" data-hoje-acao="abrir" data-id="${esc(i.id)}" data-data="${esc(i.data)}">
            <span class="hoje-horario-txt"><span class="hoje-horario-nome">${esc(i.nome)}</span><span class="hoje-horario-proc">${esc(i.proc)}</span></span>
            ${selo(i.status)}
          </button>
        </li>`)
        .join("")}</ol>`
    : `<p class="hoje-vazio">${esc(t("Nenhum horário seu hoje."))}</p>`
  const fab = podeAgendar
    ? `<button type="button" class="hoje-fab" data-hoje-acao="novo" aria-label="${esc(t("Novo agendamento"))}">${icone("mais", { tamanho: 26 })}</button>`
    : ""
  return `${cabecalho("Seu dia")}
    ${card}
    ${linha}
    <a href="#" class="hoje-link hoje-link--grande" data-view="agenda">${esc(t("Abrir agenda completa"))}${icone("seta", { tamanho: 16 })}</a>
    ${fab}`
}

/* ---------- montar ---------- */

let ultimo = null

/**
 * Monta o layout da função da pessoa em #hojeFuncao.
 * @param {{ snap?: object, setup?: object, agenda?: {appointments:Array}, recarregar?: Function, layout?: string }} dados
 *   `layout` força um layout (só para conferir no navegador; não grava nada).
 */
export async function renderHojeFuncao(dados = {}) {
  const el = container()
  if (!el) return
  ultimo = dados
  const [papel, podeVerFinanceiro, podeAgendar, podeFinalizar, sessao] = await Promise.all([
    getRole().catch(() => ""),
    checkPermission("financeiro:view").catch(() => false),
    checkPermission("agenda:manage").catch(() => false),
    checkPermission("agenda:view").catch(() => false),
    getSession().catch(() => null),
  ])
  const layout = ["painel", "lista", "linha"].includes(dados.layout) ? dados.layout : layoutDaFuncao(papel)
  const userId = sessao?.user?.id || ""
  const hoje = dados.snap?.hoje || getTodayLocal()
  const chave = chaveTarefasFeitas(userId, hoje)
  const lerGuardadas = () => {
    try { return lerFeitas(localStorage.getItem(chave)) } catch { return [] }
  }

  el.dataset.layout = layout
  el.dataset.pronto = "1"
  const view = document.getElementById("view-dashboard")
  view?.setAttribute("data-hoje-layout", layout)

  let tarefasAtuais = []
  const pintar = () => {
    if (layout === "lista") {
      const r = htmlLista({ snap: dados.snap, agenda: dados.agenda, feitas: lerGuardadas(), hoje, podeAgendar })
      tarefasAtuais = r.tarefas
      el.innerHTML = r.html
    } else if (layout === "linha") {
      el.innerHTML = htmlLinha({ agenda: dados.agenda, userId, podeAgendar, podeFinalizar })
    } else {
      el.innerHTML = htmlPainel({ snap: dados.snap, setup: dados.setup, agenda: dados.agenda, podeVerFinanceiro })
    }
  }
  pintar()

  el.onclick = async (ev) => {
    const aba = ev.target.closest("[data-hoje-aba]")
    if (aba) {
      abaLista = aba.dataset.hojeAba
      pintar()
      el.querySelector(`[data-hoje-aba="${abaLista}"]`)?.focus()
      return
    }
    const tarefaBtn = ev.target.closest("[data-tarefa]")
    if (tarefaBtn) {
      const tf = tarefasAtuais.find((x) => x.id === tarefaBtn.dataset.tarefa)
      if (!tf) return
      await fazerTarefa(tf, { hoje, chave, lerGuardadas, podeAgendar, pintar, recarregar: dados.recarregar })
      return
    }
    const btn = ev.target.closest("[data-hoje-acao]")
    if (!btn) return
    ev.preventDefault()
    const acao = btn.dataset.hojeAcao
    if (acao === "novo") novoAgendamento()
    else if (acao === "amanha") abrirAgendaAmanha(hoje)
    else if (acao === "abrir") abrirHorarioNaAgenda(btn.dataset.id, btn.dataset.data)
    else if (acao === "finalizar") abrirFinalizar(btn.dataset.id, btn.dataset.data)
    else if (acao === "foto") {
      let cliente = btn.dataset.cliente || ""
      let proc = btn.dataset.proc || ""
      if (!cliente && layout === "lista") {
        // Recepção: a paciente de agora (ou a próxima) da lista.
        const alvo = tarefasRecepcao({ appointments: dados.agenda?.appointments, aba: "agora" }).find((x) => x.clientId)
        cliente = alvo?.clientId || ""
      }
      await tirarFoto(cliente, { procedimento: proc })
    }
  }
}

function guardarFeita(chave, lerGuardadas, id, forcar = null) {
  let lista = lerGuardadas()
  const tem = lista.includes(id)
  if (forcar === true && tem) return
  if (forcar === false && !tem) return
  lista = alternarFeita(lista, id)
  try { localStorage.setItem(chave, JSON.stringify(lista)) } catch { /* sem armazenamento */ }
}

/** Marcar uma tarefa = fazer a ação de verdade que já existe. Só "mensagens", "amanhã" e "caixa" ficam guardadas no aparelho. */
async function fazerTarefa(tf, { hoje, chave, lerGuardadas, podeAgendar, pintar, recarregar }) {
  if (tf.acao === "chegou") {
    if (tf.feita || !podeAgendar) {
      abrirHorarioNaAgenda(tf.agendaId, tf.data)
      return
    }
    try {
      await markAgendaArrival(tf.agendaId, "chegou")
      if (typeof recarregar === "function") await recarregar()
    } catch (err) {
      toastErro(err, "Não foi possível marcar a chegada.")
    }
    return
  }
  if (tf.acao === "finalizar") {
    if (tf.feita) abrirHorarioNaAgenda(tf.agendaId, tf.data)
    else abrirFinalizar(tf.agendaId, tf.data)
    return
  }
  if (tf.acao === "mensagens") {
    if (tf.feita) { guardarFeita(chave, lerGuardadas, tf.id, false); pintar(); return }
    guardarFeita(chave, lerGuardadas, tf.id, true)
    abrirMaisDoDia("cockpitAtencao")
    pintar()
    return
  }
  if (tf.acao === "amanha") {
    if (tf.feita) { guardarFeita(chave, lerGuardadas, tf.id, false); pintar(); return }
    guardarFeita(chave, lerGuardadas, tf.id, true)
    abrirAgendaAmanha(hoje)
    return
  }
  if (tf.acao === "caixa") {
    if (tf.feita) { guardarFeita(chave, lerGuardadas, tf.id, false); pintar(); return }
    // O fechamento de verdade é o "Confirmar fechamento do dia" (em Mais do dia).
    abrirMaisDoDia("cockpitFecharDia")
    return
  }
  guardarFeita(chave, lerGuardadas, tf.id)
  pintar()
}

/** Só para conferir no navegador: mostra outro layout com os mesmos dados (nada é gravado). */
export function trocarLayoutHoje(layout) {
  if (!ultimo) return
  return renderHojeFuncao({ ...ultimo, layout })
}
