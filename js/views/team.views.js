import { avisoConfiguracao } from "../core/errors.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js"
import { t } from "../i18n/index.js"
import { getTeam } from "../services/user.service.js"
import { createInvite } from "../services/invite.service.js"
import { getOrganizationProfile } from "../services/organization-profile.service.js"
import { apiFetch, apiJson } from "../core/api-fetch.js"
import { toast, toastErro } from "../ui/toast.js"
import { openModal, closeModal, openConfirmModal } from "../ui/modal.js"
import { audit } from "../services/audit.service.js"
import { removeUserFromOrg, getActiveOrg } from "../core/org.js"
import { getOrgMembers } from "../core/org.js"
import { supabase } from "../core/supabase.js"
import { getRole } from "../services/permissions.service.js"
import { listTeamPaymentModels, upsertTeamPaymentModel } from "../services/team-payment.service.js"
import { listAfazeres, createAfazer, updateAfazer, deleteAfazer, TIPOS_AFAZERES, getAfazeresResumoPorUsuario } from "../services/afazeres.service.js"
import { getProcedureIdsByProfessional, setProceduresForProfessional } from "../services/professional-procedures.service.js"
import { listProcedures } from "../services/procedimentos.service.js"
import { getIndiceCuidado } from "../services/produto-avaliacoes.service.js"
import { getFaturamentoPorUsuario } from "../services/financeiro.service.js"
import {
  getConnectUrl,
  startGoogleCalendarConnect,
  getCalendarConnectionsStatus,
  syncCalendar,
  disconnectCalendar,
} from "../services/google-calendar.service.js"
import { navigate } from "../core/spa.js"
import { podeEditarPermissoesDe } from "../utils/permissoes-pessoa.js"
import { bindGestaoAbas } from "../utils/gestao-abas.js"
import { dinheiro, data as fmtData, dataHora as fmtDataHora } from "../utils/formato.js"

function openProfissionalPerfil(userId) {
  if (!userId) return
  sessionStorage.setItem("profissionalPerfilId", userId)
  navigate("profissional-perfil")
}

/** Rótulos de função (papel) para exibição na Equipe */
const ROLE_LABEL = {
  staff: "Acesso limitado",
  funcionario: "Acesso limitado",
  gestor: "Gestor",
  master: "Administrador",
  viewer: "Visualização",
  recepcao: "Recepção",
  profissional: "Profissional",
  contador: "Contador",
}


/* =====================
   SPA INIT
===================== */

/** Modo "gerenciar" (Convidar, Remover, Procedimentos) só para master/gestor e quando vem de Configurações */
let showManageMode = false
/** Só o administrador (dona) edita as permissões de cada pessoa. */
let podeEditarPermissoes = false
let meuUserId = ""

export async function init() {
  const fromMaster = !!sessionStorage.getItem("teamShowManage")
  if (fromMaster) sessionStorage.removeItem("teamShowManage")
  let ehDona = false
  try {
    const role = await getRole()
    showManageMode = role === "master" || role === "gestor"
    ehDona = role === "master" || role === "admin"
    podeEditarPermissoes = ehDona
    meuUserId = (await supabase.auth.getSession()).data?.session?.user?.id || ""
  } catch (_) {
    showManageMode = false
  }

  prepararAbaMenu(ehDona)
  bindUI()
  bindGestaoAbas(document.getElementById("teamAbas"), "team_open_tab", "pessoas")
  if (ehDona) {
    import("../ui/menu-funcao-editor.js")
      .then((m) => m.renderEditorMenuFuncao(document.getElementById("teamMenuFuncaoWrap")))
      .catch((e) => console.warn("[TEAM] Menu por função:", e))
  }
  toggleTeamManageUI()
  checkGoogleCalendarCallback()
  await renderTeam()
  renderAfazeres()
  renderTeamPaymentIfMaster()
  renderIndiceCuidado()
}

/** Aba "Menu" (menu de cada função, relatório de UX item 20): só a dona vê; para os demais a aba some da página. */
function prepararAbaMenu(ehDona) {
  const aba = document.getElementById("teamAbaMenu")
  const painel = document.querySelector('#teamAbas [data-gestao-pane="menu"]')
  if (ehDona) {
    aba?.classList.remove("hidden")
    return
  }
  aba?.remove()
  painel?.remove()
}

function toggleTeamManageUI() {
  const btnInviteEl = document.getElementById("btnInvite")
  const linkGerenciarWrap = document.getElementById("teamLinkGerenciarWrap")
  const teamPaymentWrap = document.getElementById("teamPaymentWrap")
  const teamAfazeresWrap = document.getElementById("teamAfazeresWrap")
  const teamIndiceCuidadoWrap = document.getElementById("teamIndiceCuidadoWrap")
  if (showManageMode) {
    if (btnInviteEl) btnInviteEl.style.display = ""
    if (linkGerenciarWrap) linkGerenciarWrap.classList.add("hidden")
    if (teamPaymentWrap) teamPaymentWrap.classList.remove("hidden")
    if (teamAfazeresWrap) teamAfazeresWrap.classList.remove("hidden")
    if (teamIndiceCuidadoWrap) teamIndiceCuidadoWrap.classList.remove("hidden")
  } else {
    if (btnInviteEl) btnInviteEl.style.display = "none"
    if (linkGerenciarWrap) linkGerenciarWrap.classList.remove("hidden")
    if (teamPaymentWrap) teamPaymentWrap.classList.add("hidden")
    if (teamAfazeresWrap) teamAfazeresWrap.classList.add("hidden")
    if (teamIndiceCuidadoWrap) teamIndiceCuidadoWrap.classList.add("hidden")
  }
}

function checkGoogleCalendarCallback() {
  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "")
  const status = params.get("google_calendar")
  if (status === "connected") {
    toast("Google Agenda conectada. Sincronize para ver ocupado/livre. Reconecte se a conexão for antiga, para a clínica poder ocupar o horário (sem dados do paciente).")
    if (window.history.replaceState) {
      const url = new URL(window.location.href)
      url.searchParams.delete("google_calendar")
      window.history.replaceState({}, "", url.pathname + url.hash + (url.search || ""))
    }
  } else if (status === "error") {
    toast("Não foi possível conectar o Google Agenda. Verifique as configurações da API.", "warn")
    if (window.history.replaceState) {
      const url = new URL(window.location.href)
      url.searchParams.delete("google_calendar")
      url.searchParams.delete("message")
      window.history.replaceState({}, "", url.pathname + url.hash + (url.search || ""))
    }
  }
}

/* =====================
   ELEMENTOS
===================== */

const btnInvite =
 document.getElementById("btnInvite")

const listaTeam =
 document.getElementById("listaTeam")


/* =====================
   BIND UI
===================== */

function bindUI(){

 const btnInvite =
  document.getElementById(
   "btnInvite"
  )

  if (btnInvite) btnInvite.onclick = () => openInvite()
  const btnAfazer = document.getElementById("btnNovoAfazer")
  if (btnAfazer) btnAfazer.onclick = () => openNovoAfazerModal()
  const teamLinkGerenciar = document.getElementById("teamLinkGerenciar")
  if (teamLinkGerenciar) {
    teamLinkGerenciar.addEventListener("click", (e) => {
      e.preventDefault()
      navigate("master")
    })
  }
}

/* =====================
   RENDER
===================== */

export async function renderTeam(){

 try{

  const { data, error } =
   await getTeam()

  if(error){
   toastErro(error)
   return
  }

  let googleStatus = { connections: [] }
  try {
    googleStatus = await getCalendarConnectionsStatus()
  } catch (_) {}
  const connectedUserIds = new Set((googleStatus.connections || []).map((c) => c.user_id))
  const lastSyncByUser = {}
  const reconnectByUser = {}
  for (const c of googleStatus.connections || []) {
    lastSyncByUser[c.user_id] = c.last_sync_at
    reconnectByUser[c.user_id] = !!c.needs_reconnect
  }

 const showManage = showManageMode
 const nameFromEmail = (email) => {
   if (!email) return "Profissional"
   const part = (email.split("@")[0] || "").replace(/[._]/g, " ")
   return part.charAt(0).toUpperCase() + part.slice(1) || email
 }
 const initialsFromEmail = (email) => {
   if (!email) return "?"
   const part = (email.split("@")[0] || "").replace(/[^a-z0-9]/gi, "")
   return (part.slice(0, 2) || "?").toUpperCase()
 }
 listaTeam.innerHTML =
 data.map(u=>{
   const connected = connectedUserIds.has(u.id)
   const lastSync = lastSyncByUser[u.id]
   const lastSyncStr = lastSync ? fmtDataHora(new Date(lastSync)) : ""
   const needsReconnect = !!reconnectByUser[u.id]
   const connectUrl = getConnectUrl(u.id)
   const rl = ROLE_LABEL[u.role] || u.role
   const nome = (u.display_name || u.nome || nameFromEmail(u.email)).replace(/</g, "&lt;")
   const iniciais = (u.avatar_url ? "" : initialsFromEmail(u.email)).replace(/</g, "&lt;")
   const emailSafe = (u.email || "").replace(/</g, "&lt;")
   return `
  <div class="item-card team-member-card">
   <div class="team-member-card-row">
     <div class="team-member-card-main" role="button" tabindex="0" data-user-id="${u.user_id || u.id}" title="Abrir perfil do profissional">
       <span class="team-member-avatar-wrap">
         ${u.avatar_url ? `<img class="team-member-avatar" src="${(u.avatar_url || "").replace(/"/g, "&quot;")}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling?.classList.remove('hidden')">` : ""}
         <span class="team-member-avatar-initials ${u.avatar_url ? "hidden" : ""}">${iniciais}</span>
       </span>
       <div class="team-member-info">
         <span class="team-member-nome">${nome}</span>
         <span class="team-member-cargo">${rl}</span>
         <span class="team-member-email" title="E-mail de login">${emailSafe}</span>
         <span class="team-member-email" data-duas-etapas="${u.user_id || u.id}"></span>
       </div>
       <span class="team-member-chevron" aria-hidden="true">›</span>
     </div>
     ${showManage ? `<div class="team-member-card-menu-wrap">
       <button type="button" class="team-member-card-menu-btn" aria-label="Abrir menu do profissional" title="Editar ou remover">⋮</button>
       <div class="team-member-card-dropdown hidden">
         <button type="button" class="team-member-card-dropdown-item btnProcedimentosProf" data-user="${u.id}" data-email="${emailSafe}">Procedimentos</button>
         ${podeEditarPermissoes && podeEditarPermissoesDe(u.role, u.user_id || u.id, meuUserId) ? `<button type="button" class="team-member-card-dropdown-item btnPermissoesPessoa" data-user="${u.user_id || u.id}" data-nome="${nome.replace(/"/g, "&quot;")}" data-role="${u.role}">Permissões</button>` : ""}
         ${podeEditarPermissoes ? `<button type="button" class="team-member-card-dropdown-item btnDuasEtapas hidden" data-user="${u.user_id || u.id}" data-nome="${nome.replace(/"/g, "&quot;")}">Perdeu o celular: desligar duas etapas</button>` : ""}
         <button type="button" class="team-member-card-dropdown-item team-member-card-dropdown-item--danger btnRemoveUser" data-user="${u.id}" data-email="${emailSafe}" data-role="${u.role}">Remover</button>
       </div>
     </div>` : ""}
   </div>
   <div class="team-card-actions">
     ${connected && needsReconnect
       ? `<a href="${connectUrl}" class="btn-primary btnGoogleConnect" data-user="${u.id}" title="Reconectar para ocupar horário sem ver a vida pessoal">Reconectar Google</a>
          <small class="team-google-last-sync">A clínica só vê ocupado, sem o título dos compromissos.</small>`
       : connected
       ? `<button type="button" class="btn-secondary btnGoogleSync" data-user="${u.id}" title="Sincronizar Google Agenda">Sincronizar</button>
          <button type="button" class="btn-small btnGoogleDisconnect" data-user="${u.id}" title="Desconectar Google Agenda">Desconectar</button>
          ${lastSyncStr ? `<small class="team-google-last-sync">Sync: ${lastSyncStr}</small>` : ""}`
       : connectUrl
         ? `<a href="${connectUrl}" class="btn-secondary btnGoogleConnect" data-user="${u.id}" title="Conectar Google Agenda">Conectar Google Agenda</a>`
         : `<span class="team-card-actions-hint" title="Clique no card acima para abrir o perfil">Clique no card para abrir o perfil do profissional</span>`}
   </div>
  </div>
 `
 }).join("")

 bindTeamCardClicks()
  bindTeamCardMenus()
  bindRemoveUser()
  bindProcedimentosProf()
  bindPermissoesPessoa()
  mostrarDuasEtapas()
  bindGoogleCalendarButtons()

  await renderTeamDesempenho()

 }catch(err){

  console.error(
   "[TEAM] erro render",
   err
  )

  toast("Erro ao carregar equipe")
 }
}

/** Bloco "Desempenho por profissional": faturamento (últimos 30 dias) e tarefas concluídas */
async function renderTeamDesempenho() {
  const wrap = document.getElementById("teamDesempenhoWrap")
  const listEl = document.getElementById("listaTeamDesempenho")
  if (!wrap || !listEl) return
  try {
    const end = new Date()
    const start = new Date()
    start.setDate(start.getDate() - 30)
    const startStr = start.toISOString().slice(0, 10)
    const endStr = end.toISOString().slice(0, 10)

    const [faturamentoPorUser, afazeresResumo, teamData] = await Promise.all([
      getFaturamentoPorUsuario(startStr, endStr),
      getAfazeresResumoPorUsuario(),
      getTeam().then((r) => (r.error ? [] : r.data || [])),
    ])
    const faturamentoMap = Object.fromEntries((faturamentoPorUser || []).map((x) => [x.user_id, x.total]))
    const afazeresMap = Object.fromEntries((afazeresResumo || []).map((x) => [x.user_id, { total: x.total, concluidos: x.concluidos }]))

    const rows = (teamData || []).map((u) => {
      const fat = faturamentoMap[u.id] ?? 0
      const af = afazeresMap[u.id] || { total: 0, concluidos: 0 }
      const fatStr = typeof fat === "number" ? dinheiro(fat) : "—"
      const afStr = af.total > 0 ? `${af.concluidos} de ${af.total} tarefas` : "—"
      return `<tr><td class="team-desempenho-email">${(u.email || "").replace(/</g, "&lt;")}</td><td>${fatStr}</td><td>${afStr}</td></tr>`
    })
    listEl.innerHTML =
      rows.length === 0
        ? vazioHtml({ icone: "equipe", titulo: t("Ninguém na equipe ainda"), texto: t("Cadastre as profissionais para ver faturamento e tarefas de cada uma."), acao: { rotulo: t("Cadastrar profissional"), alvo: "btnInvite" }, compacto: true })
        : `<table class="table-team-desempenho"><thead><tr><th>Profissional</th><th>Faturamento (30 dias)</th><th>Tarefas concluídas</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
  } catch (e) {
    console.error("[TEAM] desempenho", e)
    listEl.innerHTML = "<p class=\"view-hint\">Erro ao carregar desempenho.</p>"
  }
}

function bindGoogleCalendarButtons() {
  document.querySelectorAll(".btnGoogleSync").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const userId = btn.dataset.user
      if (!userId) return
      try {
        btn.disabled = true
        const res = await syncCalendar(userId)
        toast(res.blocksCreated != null ? `Sincronizado. ${res.blocksCreated} bloco(s) de indisponibilidade.` : "Sincronizado.")
        await renderTeam()
      } catch (e) {
        toastErro(e, "Erro ao sincronizar")
      } finally {
        btn.disabled = false
      }
    })
  })
  document.querySelectorAll(".btnGoogleDisconnect").forEach((btn) => {
    btn.addEventListener("click", () => {
      const userId = btn.dataset.user
      if (!userId) return
      openConfirmModal(
        "Desconectar Google Agenda?",
        "Os blocos de indisponibilidade vindos do Google deixarão de ser atualizados. Blocos manuais continuam.",
        async () => {
          try {
            await disconnectCalendar(userId)
            toast("Google Agenda desconectada.")
            await renderTeam()
          } catch (e) {
            toastErro(e, "Erro ao desconectar")
          }
        }
      )
    })
  })
  document.querySelectorAll(".btnGoogleConnect").forEach((a) => {
    a.addEventListener("click", async (e) => {
      e.preventDefault();
      try {
        await startGoogleCalendarConnect();
      } catch (err) {
        toastErro(err, "Erro ao conectar Google Agenda");
      }
    });
  });
}


function bindTeamCardClicks() {
  document.querySelectorAll(".team-member-card-main").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("button") || e.target.closest("a")) return
      const userId = el.dataset.userId
      if (userId) {
        toast("Abrindo perfil…")
        openProfissionalPerfil(userId)
      }
    })
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return
      e.preventDefault()
      const userId = el.dataset.userId
      if (userId) {
        toast("Abrindo perfil…")
        openProfissionalPerfil(userId)
      }
    })
  })
  document.querySelectorAll(".team-card-actions-hint").forEach((hint) => {
    hint.addEventListener("click", (e) => {
      e.preventDefault()
      const card = hint.closest(".team-member-card")
      const main = card?.querySelector(".team-member-card-main")
      const userId = main?.dataset?.userId
      if (userId) {
        toast("Abrindo perfil…")
        openProfissionalPerfil(userId)
      }
    })
  })
}

/** Menu ⋮ no canto do card: abre/fecha dropdown; fecha ao clicar fora */
function bindTeamCardMenus() {
  const lista = document.getElementById("listaTeam")
  if (!lista) return
  lista.querySelectorAll(".team-member-card").forEach((card) => {
    const menuBtn = card.querySelector(".team-member-card-menu-btn")
    const dropdown = card.querySelector(".team-member-card-dropdown")
    if (!menuBtn || !dropdown) return
    menuBtn.addEventListener("click", (e) => {
      e.preventDefault()
      e.stopPropagation()
      const isOpen = !dropdown.classList.contains("hidden")
      lista.querySelectorAll(".team-member-card-dropdown").forEach((d) => d.classList.add("hidden"))
      if (!isOpen) dropdown.classList.remove("hidden")
    })
    dropdown.addEventListener("click", (e) => e.stopPropagation())
    dropdown.querySelectorAll(".team-member-card-dropdown-item").forEach((btn) => {
      btn.addEventListener("click", () => dropdown.classList.add("hidden"))
    })
  })
  document.addEventListener("click", () => {
    lista.querySelectorAll(".team-member-card-dropdown").forEach((d) => d.classList.add("hidden"))
  })
}

function bindRemoveUser(){

 const buttons =
  document.querySelectorAll(
   ".btnRemoveUser"
  )

 buttons.forEach(btn=>{
  btn.onclick = () =>
   removeUser(
    btn.dataset.user,
    btn.dataset.email,
    btn.dataset.role
   )
 })
}

/** Mostra à administradora quem usa duas etapas e desliga para quem perdeu o celular. */
async function mostrarDuasEtapas() {
  if (!podeEditarPermissoes) return
  try {
    const { pessoas } = await apiJson("/api/seguranca-equipe", { method: "POST", json: { acao: "lista" } })
    const ligada = new Map(pessoas.map((p) => [p.user_id, p.ligada]))
    document.querySelectorAll("[data-duas-etapas]").forEach((el) => {
      if (ligada.has(el.dataset.duasEtapas)) el.textContent = ligada.get(el.dataset.duasEtapas) ? "Duas etapas: ligada" : "Duas etapas: desligada"
    })
    document.querySelectorAll(".btnDuasEtapas").forEach((btn) => {
      btn.classList.toggle("hidden", !ligada.get(btn.dataset.user) || btn.dataset.user === meuUserId)
      btn.onclick = () => openConfirmModal(
        `Desligar as duas etapas de ${btn.dataset.nome}?`,
        "Só faça isso se a própria pessoa pediu, falando com você. A conta volta a abrir só com a senha até ela ligar de novo.",
        async () => {
          try {
            await apiJson("/api/seguranca-equipe", { method: "POST", json: { acao: "desligar", pessoa: btn.dataset.user } })
            toast("Duas etapas desligadas. Peça para a pessoa ligar de novo no celular novo.")
            await mostrarDuasEtapas()
          } catch (e) {
            toastErro(e, "Não foi possível desligar.")
          }
        }
      )
    })
  } catch (e) {
    console.warn("[TEAM] duas etapas", e)
  }
}

function bindPermissoesPessoa() {
  document.querySelectorAll(".btnPermissoesPessoa").forEach((btn) => {
    btn.onclick = async () => {
      try {
        const { abrirPermissoesDaPessoa } = await import("./team-permissions.views.js")
        await abrirPermissoesDaPessoa({ userId: btn.dataset.user, nome: btn.dataset.nome, papel: btn.dataset.role })
      } catch (err) {
        toastErro(err, "Não foi possível abrir as permissões.")
      }
    }
  })
}

function bindProcedimentosProf() {
  document.querySelectorAll(".btnProcedimentosProf").forEach((btn) => {
    btn.onclick = async () => {
      const userId = btn.dataset.user
      const email = btn.dataset.email
      if (!userId) return
      const procedures = await listProcedures(true).catch(() => [])
      const selectedIds = await getProcedureIdsByProfessional(userId).catch(() => [])
      const checkboxesHtml = procedures.length === 0
        ? "<p>Nenhum procedimento cadastrado. Cadastre em Procedimentos primeiro.</p>"
        : procedures.map((p) => `<label><input type="checkbox" name="procProf" value="${p.id}" ${selectedIds.length === 0 || selectedIds.includes(p.id) ? "checked" : ""}> ${(p.name || "").replace(/</g, "&lt;")}</label>`).join("<br>")
      openModal(
        `Procedimentos que ${(email || "").slice(0, 25)} realiza`,
        `<p class="team-proc-hint">Marque os procedimentos que este profissional realiza. No agendamento, só aparecem profissionais compatíveis com o procedimento escolhido.</p><div class="team-proc-list">${checkboxesHtml}</div>`,
        async () => {
          const ids = Array.from(document.querySelectorAll("input[name=procProf]:checked")).map((c) => c.value).filter(Boolean)
          await setProceduresForProfessional(userId, ids)
          closeModal()
          toast("Procedimentos atualizados.")
        }
      )
    }
  })
}
function removeUser(
 userId,
 email,
 role
){
 openConfirmModal("Remover da clínica?", `Remover ${email} da clínica?`, async () => {
  try{

  await removeUserFromOrg(userId)

  await audit({
   action: "team.remove_user",
   tableName: "organization_users",
   recordId: userId,
   permissionUsed: "team:remove",
   metadata: {
    removed_user_email: email,
    removed_user_role: role
   }
  })

  toast("Usuário removido")
  renderTeam()

 }catch(err){

  console.error(
   "[TEAM] erro remove",
   err
  )

  toastErro(err, "Não foi possível remover esta pessoa.")
 }
 })
}


/* =====================
   MODAL
===================== */

function openInvite(){

 openModal(
  "Cadastrar profissional",
  `
   <label for="inviteEmail">E-mail da pessoa</label>
   <input id="inviteEmail" type="email" placeholder="email@exemplo.com">
   <p class="form-hint">O convite vai para este e-mail. É o mesmo que ela usa para entrar.</p>
   <label for="inviteRole">Função</label>
   <select id="inviteRole">
    <option value="profissional">Profissional (aparece na agenda depois de aceitar)</option>
    <option value="recepcao">Recepção</option>
    <option value="contador">Contador (só o financeiro, sem fichas de pacientes)</option>
    <option value="master">Administrador</option>
    <option value="staff">Acesso limitado</option>
    <option value="viewer">Visualização</option>
   </select>
   <p class="form-hint">Administrador tem o mesmo acesso que você. Profissional só entra na grade da agenda depois de aceitar.</p>
  `,
  sendInvite,
  null,
  { submitLabel: "Enviar convite" }
 )
}


/* =====================
   ACTION
===================== */

async function sendInvite() {
  const host = document.getElementById("modalFields") || document;
  const emailInput = host.querySelector("#inviteEmail");
  const roleInput = host.querySelector("#inviteRole");
  if (!emailInput?.value?.trim()) {
    toast("Informe o e-mail");
    return;
  }
  const email = emailInput.value.trim();
  const role = roleInput?.value || "recepcao";
  const orgId = getActiveOrg();
  if (!orgId) {
    toast("Organização não selecionada");
    return;
  }
  try {
    await createInvite({ orgId, email, role, inviterRole: await getRole() });
    const profile = await getOrganizationProfile().catch(() => ({}));
    const orgName = profile?.name || "";
    const res = await apiFetch("/api/send-invite-email", {
      method: "POST",
      json: { email, role, orgName },
    });
    const json = await res.json().catch(() => ({}));
    closeModal();
    renderTeam();
    if (res.ok && json.sent) {
      toast("Convite enviado. A pessoa recebe o e-mail com o link para aceitar.");
    } else {
      console.warn("[TEAM] E-mail não enviado:", json?.motivo || json?.error || res.status);
      mostrarConviteSemEmail({ email, orgName, motivo: res.ok ? json.motivo : "falha" });
    }
  } catch (err) {
    console.error("[TEAM] erro invite", err);
    toastErro(err, "Erro ao enviar convite");
  }
}

/** Convite que a própria clínica manda (WhatsApp) quando o e-mail não sai. */
export function textoConviteEquipe({ email, orgName, appUrl }) {
  const clinica = String(orgName || "").trim();
  return `Olá! Você foi convidada(o) para a equipe${clinica ? ` da ${clinica}` : ""} no SkinClinic. Acesse ${appUrl} e entre (ou crie a conta) com o e-mail ${email}. Depois é só tocar em "Entrar na clínica".`;
}

const MOTIVO_SEM_EMAIL = {
  sem_chave: "O envio de e-mail ainda não está ligado neste sistema (falta a chave do Resend na Vercel).",
  remetente_teste: "O envio de e-mail está em modo de teste: só entrega para o dono da conta do Resend. Falta cadastrar o domínio da clínica lá.",
  chave_invalida: "A chave do serviço de e-mail (Resend) não foi aceita.",
  falha: "O serviço de e-mail não respondeu agora.",
};

/** O convite já vale no sistema; aqui a pessoa leva o link por conta própria. */
function mostrarConviteSemEmail({ email, orgName, motivo }) {
  const texto = textoConviteEquipe({ email, orgName, appUrl: window.location.origin });
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  openModal(
    "Convite registrado. O e-mail não saiu",
    `
     <p>${esc(MOTIVO_SEM_EMAIL[motivo] || MOTIVO_SEM_EMAIL.falha)}</p>
     <p class="form-hint">O convite já está valendo: basta a pessoa entrar com o e-mail <strong>${esc(email)}</strong>. Mande esta mensagem para ela:</p>
     <textarea id="conviteTexto" rows="5" readonly>${esc(texto)}</textarea>
     <p><a class="btn-secondary btn-sm" href="https://wa.me/?text=${encodeURIComponent(texto)}" target="_blank" rel="noopener noreferrer">Enviar pelo WhatsApp</a></p>
    `,
    async () => {
      try {
        await navigator.clipboard.writeText(texto);
        toast("Mensagem copiada.");
      } catch (_) {
        document.getElementById("conviteTexto")?.select();
        toast("Selecione o texto e copie.");
      }
    },
    null,
    { submitLabel: "Copiar mensagem" }
  );
}

/* =====================
   MODELO DE PAGAMENTO (só master)
===================== */

/** Busca nomes em profiles para os user_ids (para exibir na forma de pagamento). */
async function getDisplayNamesByUserIds(userIds) {
  if (!userIds || userIds.length === 0) return {}
  const { data } = await supabase.from("profiles").select("id, nome").in("id", userIds)
  const map = {}
  for (const row of data || []) {
    if (row.id && (row.nome || "").trim()) map[row.id] = (row.nome || "").trim()
  }
  return map
}

async function renderTeamPaymentIfMaster() {
  const wrap = document.getElementById("teamPaymentWrap")
  const listEl = document.getElementById("listaTeamPayment")
  if (!wrap || !listEl) return
  try {
    const role = await getRole()
    if (role !== "master") {
      wrap.classList.add("hidden")
      return
    }
    wrap.classList.remove("hidden")
    const [members, models] = await Promise.all([
      getOrgMembers(),
      listTeamPaymentModels().catch(() => []),
    ])
    const userIds = (members || []).map((m) => m.user_id).filter(Boolean)
    const nomesByUser = await getDisplayNamesByUserIds(userIds)
    const modelByUser = (models || []).reduce((acc, m) => { acc[m.user_id] = m; return acc }, {})
    const labels = { fixo: "Salário fixo", percentual: "Comissão por procedimento", diaria: "Diária", combinado: "Fixo + comissão" }
    const roleLabels = {
      master: "Administrador",
      gestor: "Gestor",
      staff: "Acesso limitado",
      funcionario: "Acesso limitado",
      viewer: "Visualização",
      recepcao: "Recepção",
      profissional: "Profissional",
      contador: "Contador",
    }
    if (!members || members.length === 0) {
      listEl.innerHTML = vazioHtml({ icone: "equipe", titulo: t("Ninguém na equipe ainda"), texto: t("Cadastre a profissional para definir como ela recebe (fixo, comissão ou diária)."), acao: { rotulo: t("Cadastrar profissional"), alvo: "btnInvite" }, compacto: true })
    } else {
      listEl.innerHTML = members.map((m) => {
        const pm = modelByUser[m.user_id]
        const resumo = pm ? (labels[pm.payment_type] || pm.payment_type) + (pm.valor_fixo != null ? ` · R$ ${Number(pm.valor_fixo).toFixed(2)}` : "") + (pm.percentual_procedimento != null ? ` · ${pm.percentual_procedimento}%` : "") + (pm.valor_diaria != null ? ` · R$ ${Number(pm.valor_diaria).toFixed(2)}/dia` : "") : "Não definido"
        const roleLabel = roleLabels[m.role] || "Colaborador"
        const displayName = nomesByUser[m.user_id] || roleLabel
        return `
          <div class="team-payment-card" data-user-id="${m.user_id}" data-display-name="${(displayName || "").replace(/"/g, "&quot;")}">
            <div>
              <strong class="team-payment-card-name">${(displayName || "").replace(/</g, "&lt;")}</strong>
              <span class="team-payment-card-role">${nomesByUser[m.user_id] ? ` · ${roleLabel}` : ""}</span>
              <br><span class="team-payment-resumo">${resumo}</span>
            </div>
            <button type="button" class="btn-secondary btn-edit-payment" data-user-id="${m.user_id}" data-display-name="${(displayName || "").replace(/"/g, "&quot;")}">${pm ? "Editar" : "Definir"}</button>
          </div>
        `
      }).join("")
      listEl.querySelectorAll(".btn-edit-payment").forEach((btn) => {
        btn.onclick = () => openPaymentModal(btn.dataset.userId, btn.dataset.displayName || "Membro")
      })
    }
  } catch (e) {
    wrap.classList.add("hidden")
  }
}

function openPaymentModal(userId, displayName) {
  const titleName = (displayName || "este profissional").replace(/</g, "&lt;")
  listTeamPaymentModels().then((models) => {
    const m = (models || []).find((x) => x.user_id === userId)
    const currentType = m?.payment_type || "fixo"
    const tipos = [
      { value: "fixo", label: "Salário fixo", hint: "Valor mensal fixo combinado." },
      { value: "percentual", label: "Comissão por procedimento", hint: "Percentual sobre o valor de cada procedimento realizado." },
      { value: "diaria", label: "Diária", hint: "Valor pago por dia de trabalho." },
      { value: "combinado", label: "Fixo + comissão", hint: "Salário base + percentual sobre procedimentos." },
    ]
    const typeRadios = tipos.map((t) => `
      <label class="team-payment-type-option ${currentType === t.value ? "is-selected" : ""}" data-type="${t.value}">
        <input type="radio" name="paymentType" value="${t.value}" ${currentType === t.value ? "checked" : ""}>
        <span class="team-payment-type-label">${t.label}</span>
        <span class="team-payment-type-hint">${t.hint}</span>
      </label>
    `).join("")
    openModal(
      "Como " + titleName + " é pago?",
      `
      <p class="team-payment-modal-intro">Escolha o tipo e preencha os valores. Esses dados são só para sua análise; o sistema não processa pagamentos.</p>
      <div class="team-payment-type-group" id="paymentTypeGroup">
        ${typeRadios}
      </div>
      <div class="team-payment-fields-wrap" id="paymentFieldsWrap">
        <div class="team-payment-field" data-types="fixo,combinado">
          <label for="paymentValorFixo">Valor fixo (R$/mês)</label>
          <input type="number" id="paymentValorFixo" step="0.01" min="0" value="${m && m.valor_fixo != null ? m.valor_fixo : ""}" placeholder="Ex.: 3500">
          <span class="team-payment-field-hint">Valor bruto mensal combinado.</span>
        </div>
        <div class="team-payment-field" data-types="percentual,combinado">
          <label for="paymentPercentual">Percentual por procedimento (%)</label>
          <input type="number" id="paymentPercentual" step="0.01" min="0" max="100" value="${m && m.percentual_procedimento != null ? m.percentual_procedimento : ""}" placeholder="Ex.: 30">
          <span class="team-payment-field-hint">Sobre o valor cobrado do cliente no procedimento.</span>
        </div>
        <div class="team-payment-field" data-types="diaria,combinado">
          <label for="paymentDiaria">Valor da diária (R$)</label>
          <input type="number" id="paymentDiaria" step="0.01" min="0" value="${m && m.valor_diaria != null ? m.valor_diaria : ""}" placeholder="Ex.: 400">
          <span class="team-payment-field-hint">Valor pago por dia trabalhado.</span>
        </div>
        <div class="team-payment-field team-payment-field-obs" data-types="fixo,percentual,diaria,combinado">
          <label for="paymentObs">Observação (opcional)</label>
          <input type="text" id="paymentObs" value="${m && m.observacao ? m.observacao.replace(/"/g, "&quot;") : ""}" placeholder="Ex.: mínimo 10 procedimentos/mês, meta de faturamento">
        </div>
      </div>
      <input type="hidden" id="paymentUserId" value="${userId}">
      `,
      () => submitPaymentModel(userId)
    )
    const typeGroup = document.getElementById("paymentTypeGroup")
    const fieldsWrap = document.getElementById("paymentFieldsWrap")
    const fields = Array.from(document.querySelectorAll(".team-payment-field"))
    const updateVisibility = () => {
      const tipo = document.querySelector("input[name=paymentType]:checked")?.value || "fixo"
      fields.forEach((f) => {
        const allowed = (f.dataset.types || "").split(",").map((s) => s.trim())
        f.style.display = allowed.includes(tipo) ? "" : "none"
      })
      typeGroup.querySelectorAll(".team-payment-type-option").forEach((el) => {
        el.classList.toggle("is-selected", el.dataset.type === tipo)
      })
    }
    typeGroup?.querySelectorAll(".team-payment-type-option").forEach((label) => {
      label.addEventListener("click", () => {
        const radio = label.querySelector('input[type="radio"]')
        if (radio) radio.checked = true
        updateVisibility()
      })
    })
    document.querySelectorAll('input[name=paymentType]').forEach((r) => r.addEventListener("change", updateVisibility))
    updateVisibility()
  }).catch(() => toast("Erro ao carregar"))
}

async function submitPaymentModel(userId) {
  const tipo = document.querySelector('input[name=paymentType]:checked')?.value || document.getElementById("paymentType")?.value || "fixo"
  const valorFixo = document.getElementById("paymentValorFixo")?.value
  const percentual = document.getElementById("paymentPercentual")?.value
  const diaria = document.getElementById("paymentDiaria")?.value
  const obs = document.getElementById("paymentObs")?.value
  try {
    await upsertTeamPaymentModel({
      userId,
      paymentType: tipo,
      valorFixo: valorFixo || null,
      percentualProcedimento: percentual || null,
      valorDiaria: diaria || null,
      observacao: obs || null,
    })
    closeModal()
    renderTeamPaymentIfMaster()
    toast("Modelo de pagamento registrado.")
  } catch (e) {
    toastErro(e, "Erro ao salvar")
  }
}

/* =====================
   AFAZERES
===================== */

async function renderAfazeres() {
  const listEl = document.getElementById("listaAfazeres")
  if (!listEl) return
  try {
    const afazeres = await listAfazeres()
    const members = await getOrgMembers()
    const memberIds = new Set((members || []).map((m) => m.user_id))
    const label = (uid) => {
      if (!uid) return "—"
      const m = (members || []).find((x) => x.user_id === uid)
      return m ? (m.role || "Membro") + " (" + (uid || "").slice(0, 8) + "…)" : (uid || "").slice(0, 8) + "…"
    }
    const tipoLabel = (tipo) => TIPOS_AFAZERES[tipo] || tipo || "Geral"
    if (!afazeres || afazeres.length === 0) {
      listEl.innerHTML = vazioHtml({ icone: "check", titulo: "Nenhum afazer pendente", texto: "Anote tarefas da equipe com prazo e responsável.", acao: { rotulo: "Novo afazer", alvo: "btnNovoAfazer" }, compacto: true })
    } else {
      listEl.innerHTML = afazeres.map((a) => {
        const prazoStr = a.prazo ? fmtData(new Date(a.prazo)) : "—"
        const tipoClass = `afazer-tipo--${a.tipo || "geral"}`
        return `
          <div class="afazer-card afazer-card--${a.status} ${tipoClass}" data-id="${a.id}">
            <div>
              <span class="afazer-tipo-badge">${tipoLabel(a.tipo)}</span>
              <strong>${(a.titulo || "").replace(/</g, "&lt;")}</strong>
              <br><span class="afazer-meta">Responsável: ${label(a.responsavel_user_id)} · Prazo: ${prazoStr} · ${a.status}</span>
              ${a.descricao ? `<p class="afazer-desc">${(a.descricao || "").slice(0, 80).replace(/</g, "&lt;")}${a.descricao.length > 80 ? "…" : ""}</p>` : ""}
            </div>
            <div>
              <button type="button" class="btn-secondary btn-afazer-concluir" data-id="${a.id}" data-status="${a.status}">${a.status === "concluido" ? "Concluído" : "Concluir"}</button>
              <button type="button" class="btn-secondary btn-afazer-del" data-id="${a.id}">Excluir</button>
            </div>
          </div>
        `
      }).join("")
      listEl.querySelectorAll(".btn-afazer-concluir").forEach((btn) => {
        btn.onclick = () => toggleAfazerConcluido(btn.dataset.id, btn.dataset.status)
      })
      listEl.querySelectorAll(".btn-afazer-del").forEach((btn) => {
        btn.onclick = () => confirmDeleteAfazer(btn.dataset.id)
      })
    }
  } catch (e) {
    listEl.innerHTML = "<p class=\"team-afazeres-empty\">Erro ao carregar afazeres.</p>"
  }
}

function openNovoAfazerModal() {
  getOrgMembers().then((members) => {
    const memOpts = "<option value=\"\">Nenhum</option>" + (members || []).map((m) => `<option value="${m.user_id}">${m.role || "Membro"} (${(m.user_id || "").slice(0, 8)}…)</option>`).join("")
    const tipoOpts = Object.entries(TIPOS_AFAZERES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")
    openModal(
      "Novo afazer",
      `
      <label for="afazerTipo">Tipo de tarefa</label>
      <select id="afazerTipo">${tipoOpts}</select>
      <p class="form-hint">Tarefas como "Atendimento remoto" e "Conferência de estoque" não ocupam sala na agenda.</p>
      <label for="afazerTitulo">Título</label>
      <input type="text" id="afazerTitulo" placeholder="Ex: Análise de skincare remoto" required>
      <label for="afazerDesc">Descrição (opcional)</label>
      <textarea id="afazerDesc" rows="2" placeholder="Detalhes"></textarea>
      <label for="afazerResponsavel">Responsável</label>
      <select id="afazerResponsavel">${memOpts}</select>
      <label for="afazerPrazo">Prazo (opcional)</label>
      <input type="date" id="afazerPrazo">
      `,
      submitNovoAfazer
    )
  }).catch(() => toast("Erro ao carregar equipe"))
}

async function submitNovoAfazer() {
  const tipo = document.getElementById("afazerTipo")?.value || "geral"
  const titulo = document.getElementById("afazerTitulo")?.value?.trim()
  const descricao = document.getElementById("afazerDesc")?.value?.trim()
  const responsavel = document.getElementById("afazerResponsavel")?.value?.trim() || null
  const prazo = document.getElementById("afazerPrazo")?.value || null
  if (!titulo) { toast("Informe o título"); return }
  try {
    await createAfazer({ responsavelUserId: responsavel, titulo, descricao, prazo, tipo })
    closeModal()
    renderAfazeres()
    toast("Afazer criado.")
  } catch (e) {
    toastErro(e, "Erro ao criar")
  }
}

async function toggleAfazerConcluido(id, currentStatus) {
  const novo = currentStatus === "concluido" ? "pendente" : "concluido"
  try {
    await updateAfazer(id, { status: novo })
    renderAfazeres()
    toast(novo === "concluido" ? "Marcado como concluído." : "Reaberto.")
  } catch (e) {
    toastErro(e, "Erro")
  }
}

function confirmDeleteAfazer(id) {
  openConfirmModal("Excluir afazer?", "Excluir este afazer?", async () => {
    try {
      await deleteAfazer(id)
      renderAfazeres()
      toast("Afazer excluído.")
    } catch (e) {
      toastErro(e, "Erro ao excluir")
    }
  })
}

async function renderIndiceCuidado() {
  const wrap = document.getElementById("teamIndiceCuidadoWrap")
  const listEl = document.getElementById("listaIndiceCuidado")
  if (!wrap || !listEl) return
  try {
    const items = await getIndiceCuidado()
    if (!items || items.length === 0) {
      listEl.innerHTML = vazioHtml({ icone: "caixa", titulo: t("Nenhuma avaliação de produto ainda"), texto: t("As avaliações feitas no Estoque aparecem aqui."), acao: { rotulo: t("Abrir estoque"), view: "estoque" }, compacto: true })
      return
    }
    listEl.innerHTML = `
      <table class="team-indice-table" aria-label="Índice de cuidado por profissional">
        <thead><tr><th>Profissional</th><th>Avaliações</th><th>Média (1–5)</th></tr></thead>
        <tbody>
          ${items.map((i) => `
            <tr>
              <td>${escapeHtml(i.user_email || "—")}</td>
              <td>${i.total_avaliacoes}</td>
              <td>${i.media_nota}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `
  } catch (err) {
    console.warn("[TEAM] Índice de cuidado", err)
    listEl.innerHTML = `<p class="team-indice-empty">Não foi possível carregar. ${avisoConfiguracao("Equipe: tabela produto_avaliacoes / supabase-produto-avaliacoes.sql")}</p>`
  }
}

function escapeHtml(s) {
  if (s == null) return ""
  const div = document.createElement("div")
  div.textContent = String(s)
  return div.innerHTML
}
