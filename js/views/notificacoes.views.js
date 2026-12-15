import { icone } from "../ui/icones.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js"
import {
 getNotificacoes,
 marcarLida,
 countNaoLidas,
 deletar,
 deletarTodas
} from "../services/notificacoes.service.js"

import { perguntarCopiloto } from "../services/copiloto.service.js"
import { supabase } from "../core/supabase.js"
import { getActiveOrg } from "../core/org.js"

import { toast, toastErro } from "../ui/toast.js"
import { navigate } from "../core/spa.js"
import { destinoAviso } from "../utils/avisos-clinica.js"
import { truncarPerguntaCopiloto, explicarFichaLocal, respostaLocalCopiloto } from "../utils/copiloto-coeso.js"
import { dataHora as fmtDataHora } from "../utils/formato.js"

/* =====================
   ELEMENTOS
===================== */

const lista = document.getElementById("listaNotificacoes")
const badge = document.getElementById("badgeNotif")

let _headerNotifInited = false

/* =====================
   ÍCONE + PAINEL NO HEADER (estilo WhatsApp)
===================== */

export function initHeaderNotif() {
  if (_headerNotifInited) return
  const btnBell = document.getElementById("btnNotifBell")
  const panel = document.getElementById("notifPanel")
  const panelList = document.getElementById("notifPanelList")
  const panelClose = document.getElementById("notifPanelClose")
  const verTodas = document.getElementById("notifPanelVerTodas")
  if (!btnBell || !panel || !panelList) return
  _headerNotifInited = true

  function closePanel() {
    panel.classList.add("hidden")
  }

  function openPanel() {
    panel.classList.remove("hidden")
    renderPanelList()
  }

  function togglePanel(e) {
    e.stopPropagation()
    if (panel.classList.contains("hidden")) openPanel()
    else closePanel()
  }

  async function renderPanelList() {
    try {
      const { data, error } = await getNotificacoes()
      if (error) throw error
      const items = (data || []).slice(0, 15)
      if (items.length === 0) {
        panelList.innerHTML = vazioHtml({ icone: "sino", titulo: "Tudo em dia", texto: "Quando aparecer um número no sino, vale a pena abrir.", compacto: true })
      } else {
        panelList.innerHTML = items.map((n) => {
          const time = n.created_at ? fmtDataHora(new Date(n.created_at), { dateStyle: "short", timeStyle: "short" }) : ""
          const cls = (n.lida ? "notif-panel-item" : "notif-panel-item unread") + (destinoAviso(n.titulo) ? " notif-panel-item--link" : "")
          const titulo = escapeHtml(n.titulo || "Notificação")
          const msg = escapeHtml((n.mensagem || "").slice(0, 120)) + ((n.mensagem || "").length > 120 ? "…" : "")
          const dataTitulo = (n.titulo || "").replace(/"/g, "&quot;")
          const dataMsg = (n.mensagem || "").slice(0, 300).replace(/"/g, "&quot;")
          return `
            <div class="${cls}" data-id="${n.id}" data-lida="${!!n.lida}" data-titulo="${dataTitulo}" data-msg="${dataMsg}">
              <button type="button" class="notif-panel-item-main">
                <span class="notif-panel-item-title">${titulo}</span>
                <p class="notif-panel-item-msg">${msg}</p>
                <span class="notif-panel-item-time">${time}${destinoAviso(n.titulo) ? " · Abrir cadastro →" : ""}</span>
              </button>
              <button type="button" class="notif-panel-copilot-btn" title="Esclarecer dúvidas com o Copilot" aria-label="Falar com o Copilot">${icone("assistente", { tamanho: 16 })} Perguntar ao Copilot</button>
            </div>
          `
        }).join("")
        panelList.querySelectorAll(".notif-panel-item-main").forEach((btn) => {
          btn.onclick = async () => {
            const card = btn.closest(".notif-panel-item")
            const id = card?.dataset?.id
            if (!id) return
            try {
              await marcarLida(id)
              card.classList.remove("unread")
              card.dataset.lida = "true"
              await updateBadge()
            } catch (e) {
              toast("Erro ao marcar como lida")
            }
            if (await abrirDestinoDoAviso(card.dataset.titulo)) closePanel()
          }
        })
        panelList.querySelectorAll(".notif-panel-copilot-btn").forEach((btn) => {
          btn.onclick = (e) => {
            e.stopPropagation()
            const card = btn.closest(".notif-panel-item")
            const titulo = card?.dataset?.titulo || ""
            const msg = card?.dataset?.msg || ""
            openCopilotPanel({ titulo, mensagem: msg })
          }
        })
      }
    } catch (e) {
      panelList.innerHTML = "<p class=\"notif-panel-empty\">Erro ao carregar.</p>"
    }
  }

  btnBell.addEventListener("click", togglePanel)
  panelClose?.addEventListener("click", closePanel)
  verTodas?.addEventListener("click", () => {
    closePanel()
    navigate("notificacoes")
  })
  panel?.addEventListener("click", (e) => e.stopPropagation())
  document.addEventListener("click", () => closePanel())
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanel() })

  initCopilotPanel()
}

/**
 * Aviso do link de cadastro leva direto à ficha (ou à lista de pré-cadastros se forem vários).
 * @returns {Promise<boolean>} true = navegou
 */
async function abrirDestinoDoAviso(titulo) {
  try {
    const { rotaParaAviso } = await import("../services/avisos.service.js")
    const rota = await rotaParaAviso(titulo)
    if (!rota) return false
    if (rota.clientId) sessionStorage.setItem("clientePerfilId", rota.clientId)
    if (rota.estado) sessionStorage.setItem("clientesFiltroEstado", rota.estado)
    await navigate(rota.view)
    return true
  } catch (e) {
    console.warn("[NOTIF] destino do aviso", e?.message || e)
    return false
  }
}

/* =====================
   PAINEL CONTEXTUAL COPILOT (agente virtual abaixo de notificações)
===================== */

let _copilotPanelInited = false

/** Inicializa o painel do Copilot (FAB + handlers). Pode ser chamado por spa.js ou initHeaderNotif. */
export function initCopilotPanel() {
  if (typeof window !== "undefined") window.__scOpenCopilot = openCopilotPanel
  if (_copilotPanelInited) return
  const panel = document.getElementById("copilotPanel")
  const closeBtn = document.getElementById("copilotPanelClose")
  const sendBtn = document.getElementById("copilotPanelSend")
  const inputEl = document.getElementById("copilotPanelInput")
  const fab = document.getElementById("copilotFab")
  if (!panel || !closeBtn || !sendBtn || !inputEl) return
  _copilotPanelInited = true

  if (fab) fab.addEventListener("click", (e) => { e.stopPropagation(); openCopilotPanel() })
  if (fab) recolherFabAoRolar(fab)
  closeBtn.onclick = () => closeCopilotPanel()
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeCopilotPanel() })
  sendBtn.onclick = () => sendCopilotMessage()
  inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendCopilotMessage() } })
}

/**
 * No celular o botão do assistente some enquanto a pessoa rola para baixo (lendo)
 * e volta ao rolar para cima, para não cobrir o fim de listas e botões.
 */
function recolherFabAoRolar(fab) {
  const ultimo = new WeakMap()
  document.addEventListener("scroll", (e) => {
    if (!window.matchMedia?.("(max-width: 720px)").matches) return
    const alvo = e.target === document ? document.scrollingElement : e.target
    if (!alvo || typeof alvo.scrollTop !== "number") return
    const antes = ultimo.get(alvo) ?? 0
    const agora = alvo.scrollTop
    ultimo.set(alvo, agora)
    if (Math.abs(agora - antes) < 6) return
    fab.classList.toggle("copilot-fab--recolhido", agora > antes && agora > 40)
  }, { capture: true, passive: true })
}

let _copilotContext = { titulo: "", mensagem: "" }

export function openCopilotPanel(contexto = {}) {
  const panel = document.getElementById("copilotPanel")
  const contextEl = document.getElementById("copilotPanelContext")
  const chatEl = document.getElementById("copilotPanelChat")
  const inputEl = document.getElementById("copilotPanelInput")
  if (!panel || !contextEl || !chatEl || !inputEl) return

  _copilotContext = {
    origem: contexto.origem || "",
    titulo: contexto.titulo || "",
    mensagem: contexto.mensagem || "",
  }

  if (_copilotContext.titulo || _copilotContext.mensagem) {
    const rotulo = contexto.origem === "ficha"
      ? "Contexto desta ficha:"
      : contexto.origem === "reuniao"
        ? "Contexto da reunião de hoje:"
        : "Contexto desta notificação:";
    contextEl.innerHTML = `
      <p class="copilot-context-label">${rotulo}</p>
      <p class="copilot-context-titulo">${escapeHtml(_copilotContext.titulo)}</p>
      ${_copilotContext.mensagem ? `<p class="copilot-context-msg">${escapeHtml(_copilotContext.mensagem)}</p>` : ""}
      <p class="copilot-context-hint">Pergunte algo sobre isso ou sobre os dados da clínica.</p>
    `
  } else {
    contextEl.innerHTML = `<p class="copilot-context-hint">Pergunte algo sobre os dados da clínica. O Copilot explica e esclarece — não decide por você.</p>`
  }

  chatEl.innerHTML = ""
  inputEl.value = ""
  inputEl.placeholder = contexto.origem === "ficha"
    ? "Pergunte sobre este ciclo. A IA não grava nem decide."
    : contexto.origem === "reuniao"
      ? "Pergunte o gargalo ou o ponto forte. Sem inventar número."
      : "Pergunte os números da clínica. O assistente não decide."
  panel.classList.remove("hidden")
  const fab = document.getElementById("copilotFab")
  if (fab) fab.classList.add("copilot-fab--hidden")
  if (contexto.origem === "ficha" || contexto.origem === "reuniao") {
    const el = appendChat("assistant", explicarFichaLocal(contexto.mensagem))
    el?.classList.remove("copilot-chat-thinking")
  }
  inputEl.focus()
}

function closeCopilotPanel() {
  const panel = document.getElementById("copilotPanel")
  if (panel) panel.classList.add("hidden")
  const fab = document.getElementById("copilotFab")
  if (fab && window.__scCanCopilotFab !== false) fab.classList.remove("copilot-fab--hidden")
}

async function sendCopilotMessage() {
  const inputEl = document.getElementById("copilotPanelInput")
  const chatEl = document.getElementById("copilotPanelChat")
  if (!inputEl || !chatEl) return

  const pergunta = truncarPerguntaCopiloto(inputEl.value)
  if (!pergunta) return

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    toast("Sessão expirada")
    return
  }

  appendChat("user", pergunta)
  inputEl.value = ""

  const local = respostaLocalCopiloto({ pergunta, contexto: _copilotContext })
  if (local) {
    const el = appendChat("assistant", local)
    el?.classList.remove("copilot-chat-thinking")
    return
  }

  const thinkingEl = appendChat("assistant", "Pensando…")

    try {
    const orgId = getActiveOrg()
    const res = await perguntarCopiloto({
      pergunta,
      user_id: user.id,
      org_id: orgId || undefined,
      contextoNotificacao: _copilotContext.titulo || _copilotContext.mensagem ? { origem: _copilotContext.origem, titulo: _copilotContext.titulo, mensagem: _copilotContext.mensagem } : null
    })

    const resposta = res?.resposta || "Não foi possível obter uma resposta."
    thinkingEl.textContent = resposta
    thinkingEl.classList.remove("copilot-chat-thinking")
    const fonte = String(res?.fonte || "").trim()
    if (fonte) {
      const f = document.createElement("span")
      f.className = "copilot-chat-fonte"
      f.textContent = `Fonte: ${fonte}`
      thinkingEl.appendChild(f)
    }
  } catch (e) {
    console.error("[COPILOT] erro", e)
    thinkingEl.textContent = "Erro ao consultar o Copilot. Tente novamente."
    thinkingEl.classList.add("copilot-chat-error")
  }
}

function appendChat(role, content) {
  const chatEl = document.getElementById("copilotPanelChat")
  if (!chatEl) return null
  const div = document.createElement("div")
  div.className = `copilot-chat-msg copilot-chat-${role}`
  div.textContent = content
  if (role === "assistant") div.classList.add("copilot-chat-thinking")
  chatEl.appendChild(div)
  chatEl.scrollTop = chatEl.scrollHeight
  return div
}

function escapeHtml(str) {
  if (str == null) return ""
  const div = document.createElement("div")
  div.textContent = str
  return div.innerHTML
}


/* =====================
   RENDER
===================== */

export async function renderNotificacoes(){

 try{

  const { data, error } =
   await getNotificacoes()

  if(error){
   toastErro(error)
   return
  }

  lista.innerHTML =
   data.length===0
    ? vazioHtml({ icone: "sino", titulo: "Tudo em dia", texto: "Quando aparecer um número no sino, vale a pena abrir." })
    : `
      <button
       id="btnLimpar"
       class="btn-secondary">
       Limpar todas
      </button>

      ${data.map(n=>`
       <div
        class="item-card notif-card ${
         n.lida ? "" : "unread"
        }"
        data-id="${n.id}"
        data-titulo="${(n.titulo || "").replace(/"/g, "&quot;")}"
        data-msg="${(n.mensagem || "").slice(0, 300).replace(/"/g, "&quot;")}">

        <div class="notif-card-main">
          <b>${escapeHtml(n.titulo || "")}</b><br>
          ${escapeHtml(n.mensagem || "")}
          <button
           class="btn-del"
           data-del="${n.id}"
           title="Excluir"
           aria-label="Excluir aviso">
           ${icone("lixo", { tamanho: 18 })}
          </button>
        </div>
        <button type="button" class="notif-copilot-btn" title="Esclarecer dúvidas com o Copilot">
          ${icone("assistente", { tamanho: 16 })} Perguntar ao Copilot
        </button>
       </div>
      `).join("")}
     `

  bindActions()
  await updateBadge()

 }catch(err){

  console.error(
   "[NOTIF] erro render",
   err
  )

  toast("Erro ao carregar")
 }
}


/* =====================
   AÇÕES
===================== */

function bindActions(){

 document
  .querySelectorAll(".notif-card .notif-card-main")
  .forEach(el=>{
   el.onclick = async ()=>{
    const card = el.closest(".notif-card")
    if (!card) return
    await marcar(card.dataset.id)
    await abrirDestinoDoAviso(card.dataset.titulo)
   }
  })

 document
  .querySelectorAll(".notif-copilot-btn")
  .forEach(btn=>{
   btn.onclick = e=>{
    e.stopPropagation()
    const card = btn.closest(".notif-card")
    if (card) openCopilotPanel({ titulo: card.dataset.titulo || "", mensagem: card.dataset.msg || "" })
   }
  })

 document
  .querySelectorAll(".btn-del")
  .forEach(btn=>{
   btn.onclick = e=>{
    e.stopPropagation()
    excluir(btn.dataset.del)
   }
  })

 const btnLimpar =
  document.getElementById("btnLimpar")

 if(btnLimpar){
  btnLimpar.onclick =
   limparTudo
 }
}


async function marcar(id){

 try{

  await marcarLida(id)
  renderNotificacoes()

 }catch(err){

  console.error(
   "[NOTIF] erro marcar",
   err
  )
 }
}


async function excluir(id){

 try{

  await deletar(id)
  renderNotificacoes()

 }catch(err){

  console.error(
   "[NOTIF] erro deletar",
   err
  )
 }
}


async function limparTudo(){

 try{

  await deletarTodas()
  renderNotificacoes()
  toast("Notificações limpas!")

 }catch(err){

  console.error(
   "[NOTIF] erro limpar",
   err
  )
 }
}


/* =====================
   BADGE
===================== */

export async function updateBadge() {
  const badgeEl = document.getElementById("badgeNotif")
  if (!badgeEl) return
  try {
    const res = await countNaoLidas()
    const count = res?.count ?? 0
    const error = res?.error
    if (error) throw error
    if (count > 0) {
      badgeEl.textContent = count > 99 ? "99+" : String(count)
      badgeEl.classList.remove("hidden")
    } else {
      badgeEl.classList.add("hidden")
    }
  } catch (err) {
    console.error("[NOTIF] erro badge", err)
  }
}
