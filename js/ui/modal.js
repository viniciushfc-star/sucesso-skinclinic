const modal =
 document.getElementById("modal")

const modalTitle =
 document.getElementById("modalTitle")

const modalFields =
 document.getElementById("modalFields")

const modalForm =
 document.getElementById("modalForm")

const modalCancel =
 document.getElementById("modalCancel")

let currentOnClose = null

/** Liga cada rótulo solto ao campo logo abaixo (leitor de tela e toque no rótulo abrem o campo). */
let _rotuloSeq = 0
export function ligarRotulos(raiz) {
 if (!raiz?.querySelectorAll) return
 raiz.querySelectorAll("label:not([for])").forEach((label) => {
  if (label.querySelector("input, select, textarea")) return
  const campo = label.nextElementSibling
  if (!campo || !/^(INPUT|SELECT|TEXTAREA)$/.test(campo.tagName) || campo.type === "hidden") return
  if (!campo.id) campo.id = `campo-auto-${++_rotuloSeq}`
  label.htmlFor = campo.id
 })
}

/** Cursor no primeiro campo que dá para preencher. */
function focarPrimeiroCampo(raiz) {
 const campo = raiz?.querySelector?.(
  "input:not([type=hidden]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled])"
 )
 if (campo && campo.offsetParent !== null) {
  try { campo.focus({ preventScroll: false }) } catch (_) { campo.focus() }
 }
}

/* Esc fecha a janela aberta (primeiro a de confirmação, depois a geral). */
if (typeof document !== "undefined") {
 document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return
  const conf = document.getElementById("confirmModal")
  if (conf && !conf.classList.contains("hidden")) {
   document.getElementById("confirmCancel")?.click()
   return
  }
  if (modal && !modal.classList.contains("hidden")) {
   e.preventDefault()
   closeModal()
  }
 })
}

export function openModal(
 title,
 fields,
 onSubmit,
 onClose,
 opts
){

 try{

  currentOnClose = onClose || null
  modalTitle.innerText = title
  modalFields.innerHTML = fields
  const card = modal?.querySelector(".modal-card")
  if (card) {
    card.classList.remove("modal-card--compare", "modal-card--lista")
    if (opts?.cardClass) card.classList.add(opts.cardClass)
  }

  modal.classList.remove("hidden")
  if (modalForm) modalForm.noValidate = true
  const submitBtn = modalForm?.querySelector('button[type="submit"]')
  if (submitBtn) {
    submitBtn.classList.toggle("hidden", !!opts?.hideSubmit)
    submitBtn.textContent = opts?.submitLabel || "Salvar"
    // Uma janela anterior pode ter fechado com o "Salvar" travado (listas carregando).
    submitBtn.disabled = false
    submitBtn.removeAttribute("aria-busy")
    submitBtn.removeAttribute("title")
  }
  // Modal não fecha ao clicar no fundo (apenas Cancelar ou Salvar), para não fechar por acidente (ex.: Nova sala)
  if (!modal._noOverlayClose) {
    modal._noOverlayClose = true
    modal.addEventListener("click", (e) => { if (e.target === modal) e.stopPropagation() })
  }

  modalForm.onsubmit = e=>{
   e.preventDefault()
   onSubmit()
  }

  modalCancel.onclick = closeModal

  ligarRotulos(modalFields)
  setTimeout(() => focarPrimeiroCampo(modalFields), 0)

 }catch(err){

  console.error(
   "[MODAL] erro",
   err
  )
 }
}


export function closeModal(){
 const cb = currentOnClose
 currentOnClose = null
 if (cb) cb()
 const submitBtn = modalForm?.querySelector('button[type="submit"]')
 if (submitBtn) {
  submitBtn.classList.remove("hidden")
  submitBtn.textContent = "Salvar"
 }
 modal?.querySelector(".modal-card")?.classList.remove("modal-card--compare", "modal-card--lista")
 modal.classList.add("hidden")
}

/* Modal de confirmação (ex.: "Deseja sair?") */
let confirmResolve = null

export function openConfirmModal(title, message, onConfirm) {
  const el = document.getElementById("confirmModal")
  const titleEl = document.getElementById("confirmTitle")
  const msgEl = document.getElementById("confirmMessage")
  const btnOk = document.getElementById("confirmOk")
  const btnCancel = document.getElementById("confirmCancel")
  if (!el || !titleEl || !msgEl || !btnOk || !btnCancel) return
  titleEl.textContent = title
  msgEl.textContent = message
  el.classList.remove("hidden")
  const close = () => {
    el.classList.add("hidden")
    btnOk.onclick = null
    btnCancel.onclick = null
    if (el._backdrop) el._backdrop.onclick = null
  }
  btnOk.onclick = () => {
    close()
    if (typeof onConfirm === "function") onConfirm()
  }
  btnCancel.onclick = close
  el.addEventListener("click", function handler(e) {
    if (e.target === el) { close(); el.removeEventListener("click", handler); }
  })
  btnCancel.focus()
}

/**
 * Pergunta com a janela do app, no lugar da caixinha do navegador.
 * Devolve true (Confirmar) ou false (Cancelar, Esc ou clique fora).
 */
export function confirmar(message, { titulo = "Confirmar", ok = "Confirmar" } = {}) {
  return new Promise((resolve) => {
    const el = document.getElementById("confirmModal")
    const titleEl = document.getElementById("confirmTitle")
    const msgEl = document.getElementById("confirmMessage")
    const btnOk = document.getElementById("confirmOk")
    const btnCancel = document.getElementById("confirmCancel")
    if (!el || !titleEl || !msgEl || !btnOk || !btnCancel) {
      // Página sem a janela do app (raro): segue o caminho antigo para não travar a ação.
      resolve(typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(message) : false)
      return
    }
    const okAntes = btnOk.textContent
    titleEl.textContent = titulo
    msgEl.textContent = message
    btnOk.textContent = ok
    el.classList.remove("hidden")
    const fim = (valor) => {
      el.classList.add("hidden")
      btnOk.onclick = null
      btnCancel.onclick = null
      btnOk.textContent = okAntes
      el.removeEventListener("click", fora)
      resolve(valor)
    }
    const fora = (e) => { if (e.target === el) fim(false) }
    btnOk.onclick = () => fim(true)
    btnCancel.onclick = () => fim(false)
    el.addEventListener("click", fora)
    btnCancel.focus()
  })
}

export function closeConfirmModal() {
  const el = document.getElementById("confirmModal")
  if (el) el.classList.add("hidden")
}
