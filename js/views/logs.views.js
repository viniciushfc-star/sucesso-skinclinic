import { icone } from "../ui/icones.js";
import { vazioHtml, semResultadoHtml } from "../ui/estados.js";
import { t } from "../i18n/index.js";
import { avisoConfiguracao } from "../core/errors.js";
import { supabase } from "../core/supabase.js";
import { withOrg, getActiveOrg } from "../core/org.js";
import { toast, toastErro } from "../ui/toast.js";
import { checkPermission } from "../core/permissions.js";
import { redirect } from "../core/base-path.js";
import { apiFetch } from "../core/api-fetch.js";
import { resumoMetadataAuditoria } from "../utils/audit-resumo.js";
import { dataHora as fmtDataHora } from "../utils/formato.js";
import { horaDoLog } from "../utils/audit-resumo.js";
import { ACAO_FICHA_ABERTA } from "../services/ficha-aberta.service.js";

/** Nome da paciente das aberturas de ficha, buscado na hora (não fica gravado na auditoria). */
async function nomesDasFichas(rows) {
  const ids = [...new Set(rows.filter((l) => l.action === ACAO_FICHA_ABERTA).map((l) => l.record_id))];
  if (!ids.length) return new Map();
  const { data } = await withOrg(supabase.from("clients").select("id, name")).in("id", ids);
  return new Map((data || []).map((c) => [c.id, c.name]));
}

const PAGE_SIZE = 30;
const auditLogsState = { allRows: [], offset: 0, hasMore: false };

function escapeOps(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function renderOpsSnapshot() {
  const box = document.getElementById("opsSnapshot");
  if (!box) return;
  const orgId = getActiveOrg();
  if (!orgId) {
    box.innerHTML = "<p class=\"ops-snapshot-empty\">Selecione uma organização para ver custo de IA e erros da API.</p>";
    return;
  }
  try {
    const can = await checkPermission("auditoria:view");
    if (!can) {
      box.innerHTML = "";
      return;
    }
    const res = await apiFetch(`/api/ops-summary?org_id=${encodeURIComponent(orgId)}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      box.innerHTML = `<p class="ops-snapshot-empty">Não foi possível carregar o resumo operacional (${res.status}).</p>`;
      return;
    }
    const usd = Number(json?.ai?.monthUsd || 0);
    const feats = (json?.ai?.byFeature || [])
      .slice(0, 6)
      .map((f) => `${escapeOps(f.feature)} US$ ${Number(f.costUsd || 0).toFixed(4)}`)
      .join(" · ");
    const lat = json?.latencia?.texto || "P95: não informado (sem amostra neste isolate)."
    const login = json?.login?.texto || "Falha de login: não informado."
    const job = json?.job?.texto || "Job de lembrete: não informado neste recorte."
    const errs = json?.errors || [];
    const errHtml = errs.length
      ? `<ul class="ops-error-list">${errs
          .slice(0, 8)
          .map((e) => {
            const when = e.created_at ? fmtDataHora(new Date(e.created_at)) : "";
            return `<li><span class="ops-error-status">${escapeOps(e.status)}</span> ${escapeOps(e.kind)} ${escapeOps(e.route || "")} <span class="ops-error-when">${escapeOps(when)}</span></li>`;
          })
          .join("")}</ul>`
      : vazioHtml({ icone: "check", titulo: t("Nenhuma falha registrada"), texto: t("Quando o sistema, um aviso automático ou uma integração falhar nesta clínica, aparece aqui."), compacto: true });
    box.innerHTML = `
      <div class="ops-snapshot-card">
        <p class="ops-snapshot-ai"><strong>IA neste mês:</strong> US$ ${usd.toFixed(4)}${feats ? ` <span class="ops-snapshot-feats">(${feats})</span>` : ""}</p>
        <p class="ops-snapshot-saude">${escapeOps(lat)}</p>
        <p class="ops-snapshot-saude">${escapeOps(login)}</p>
        <p class="ops-snapshot-saude">${escapeOps(job)}</p>
        <p class="ops-snapshot-lead">Últimos erros da API, falhas de webhook e jobs (sem corpo da requisição, sem e-mail de login).</p>
        ${errHtml}
      </div>`;
  } catch (_) {
    box.innerHTML = "<p class=\"ops-snapshot-empty\">Resumo operacional indisponível.</p>";
  }
}

/* =====================
   SPA INIT
===================== */

export function init() {
  document.getElementById("logsFilterAck")?.addEventListener("change", () => { auditLogsState.allRows = []; auditLogsState.offset = 0; renderLogs(); });
  document.getElementById("logsFilterPeriod")?.addEventListener("change", () => { auditLogsState.allRows = []; auditLogsState.offset = 0; renderLogs(); });
  document.getElementById("logsFilterType")?.addEventListener("change", () => { auditLogsState.allRows = []; auditLogsState.offset = 0; renderLogs(); });
  document.getElementById("btnExportarAuditoriaCsv")?.addEventListener("click", exportarAuditoriaCsv);
  document.getElementById("btnLogsLoadMore")?.addEventListener("click", loadMoreLogs);
  renderLogs();
  renderOpsSnapshot();
}

/* =====================
   RENDER
===================== */

export async function renderLogs() {
  const listaLogs = document.getElementById("listaLogs");
  if (!listaLogs) return;

  try {
    const orgId = getActiveOrg();
    if (!orgId) {
      listaLogs.innerHTML = "<p class=\"logs-forbidden\">Selecione uma organização para ver a auditoria.</p>";
      return;
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      toast("Sessão expirada");
      redirect("/index.html");
      return;
    }

    const canViewLogs = await checkPermission("auditoria:view");
    if (!canViewLogs) {
      listaLogs.innerHTML = "<p class=\"logs-forbidden\">Sem permissão para ver a auditoria. Master e gestor podem visualizar.</p>";
      return;
    }

    const canAck = await checkPermission("auditoria:acknowledge");
    const filterAck = document.getElementById("logsFilterAck")?.value || "all";
    const filterPeriod = document.getElementById("logsFilterPeriod")?.value || "all";
    const filterType = document.getElementById("logsFilterType")?.value || "all";

    const isLoadMore = auditLogsState.allRows.length > 0 && auditLogsState.offset > 0;
    if (!isLoadMore) {
      auditLogsState.allRows = [];
      auditLogsState.offset = 0;
    }

    let q = supabase
      .from("audit_logs")
      .select(`
        id,
        action,
        table_name,
        record_id,
        user_email,
        role_technical,
        job_title,
        permission_used,
        metadata,
        created_at,
        acknowledged_by,
        acknowledged_at,
        acknowledged_by_email,
        starred_by,
        starred_at,
        starred_by_email
      `)
      .order("created_at", { ascending: false })
      .range(auditLogsState.offset, auditLogsState.offset + PAGE_SIZE - 1);

    q = withOrg(q);

    // Abrir ficha é rotina: só aparece quando a pessoa escolhe esse tipo, para não esconder o resto.
    if (filterType === "ficha") q = q.eq("action", ACAO_FICHA_ABERTA);
    else q = q.neq("action", ACAO_FICHA_ABERTA);
    if (filterType !== "all" && filterType !== "outros" && filterType !== "ficha") {
      q = applyActionTypeFilter(q, filterType);
    }

    if (filterPeriod === "7") {
      const since = new Date();
      since.setDate(since.getDate() - 7);
      const sinceStr = since.toISOString().replace(/\.\d{3}Z$/, "Z");
      q = q.gte("created_at", sinceStr);
    } else if (filterPeriod === "30") {
      const since = new Date();
      since.setDate(since.getDate() - 30);
      const sinceStr = since.toISOString().replace(/\.\d{3}Z$/, "Z");
      q = q.gte("created_at", sinceStr);
    }

    const { data, error } = await q;

    if (error) throw error;

    const page = data || [];
    auditLogsState.hasMore = page.length >= PAGE_SIZE;
    auditLogsState.offset += page.length;
    auditLogsState.allRows = auditLogsState.allRows.concat(page);

    let rows = auditLogsState.allRows;
    if (filterAck === "pending") {
      rows = rows.filter((l) => !l.acknowledged_at);
    }
    if (filterType === "outros") {
      rows = rows.filter((l) => isAcaoOutros(l.action));
    }

    const nomes = await nomesDasFichas(rows);

    // Filtro sem resultado: oferece limpar. Sem filtro: explica o que aparece aqui.
    const filtrosUsados = [["logsFilterPeriod", filterPeriod], ["logsFilterType", filterType], ["logsFilterAck", filterAck]].filter(([, v]) => v !== "all").map(([id]) => id);
    const emptyMsg = rows.length === 0
      ? (filtrosUsados.length
        ? semResultadoHtml({
          titulo: filterAck === "pending" ? t("Nenhum item esperando o seu ok") : t("Nenhum registro com esses filtros"),
          texto: filterAck === "pending" ? t("Tudo já foi conferido. Limpe os filtros para ver o histórico.") : undefined,
          limpar: filtrosUsados,
          rotuloLimpar: t("Limpar filtros"),
        })
        : vazioHtml({ icone: "documento", titulo: t("Nenhum registro ainda"), texto: t("Cada alteração feita na clínica (financeiro, pacientes, agenda, equipe) fica anotada aqui com quem fez e quando.") }))
      : null;

    listaLogs.innerHTML = emptyMsg
      ? emptyMsg
      : rows.map((l) => {
          const userLabel = l.metadata?.completed_by_client
            ? "Cliente: " + escapeHtml(l.metadata?.client_name || l.record_id || "—") + " (completou cadastro)"
            : escapeHtml(l.user_email || "sistema");
          const severity = getSeverity(l);
          const detalhe = l.action === ACAO_FICHA_ABERTA
            ? "Abriu a ficha de " + (nomes.get(l.record_id) || "paciente que não está mais no cadastro")
            : resumoMetadataAuditoria(l.metadata);
          const isStarred = !!l.starred_at;
          const okLine = l.acknowledged_at
            ? `<div class="logs-item-ok">${icone("check", { tamanho: 14 })} Ok por ${escapeHtml(l.acknowledged_by_email || "gestor")} em ${fmtDataHora(new Date(l.acknowledged_at))}</div>`
            : "";
          const btnOk = canAck && !l.acknowledged_at && l.action !== ACAO_FICHA_ABERTA
            ? ` <button type="button" class="btn-secondary btn-sm btn-log-ok" data-id="${l.id}" title="Registrar que o gestor deu ok">Dar ok</button>`
            : "";
          const canStar = canAck;
          const starBtn = canStar
            ? `<button type="button" class="logs-star-btn" data-id="${l.id}" data-starred="${isStarred ? "1" : "0"}" title="${
                isStarred ? "Remover estrela" : "Marcar como importante"
              }" aria-label="${isStarred ? "Remover estrela" : "Marcar como importante"}" aria-pressed="${isStarred ? "true" : "false"}">${icone("estrela", { tamanho: 18 })}</button>`
            : "";
          return `
  <div class="logs-item logs-item--${severity}" data-id="${l.id}">
    <div class="logs-item-header">
      <span class="logs-item-action">${escapeHtml(l.action)}</span>${starBtn}${btnOk}
    </div>
    <div class="logs-item-body">
      <span class="logs-item-meta"><strong>Usuário:</strong> ${userLabel}</span>
      <span class="logs-item-meta"><strong>Cargo:</strong> ${escapeHtml(l.job_title || "—")} (${escapeHtml(l.role_technical || "—")})</span>
      <span class="logs-item-meta"><strong>Permissão:</strong> ${escapeHtml(l.permission_used || "—")}</span>
      <span class="logs-item-meta"><strong>Tabela:</strong> ${escapeHtml(l.table_name || "—")}</span>
      <span class="logs-item-meta"><strong>Registro:</strong> ${escapeHtml(l.record_id || "—")}</span>
      <span class="logs-item-date">${fmtDataHora(horaDoLog(l.created_at))}</span>
      ${detalhe ? `<span class="logs-item-detail">${escapeHtml(detalhe)}</span>` : ""}
      ${okLine}
    </div>
  </div>`;
        }).join("");

    document.querySelectorAll(".btn-log-ok").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        const id = btn.dataset.id;
        if (!id) return;
        await acknowledgeLog(id);
      });
    });
    document.querySelectorAll(".logs-star-btn").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        const id = btn.dataset.id;
        if (!id) return;
        const current = btn.dataset.starred === "1";
        await toggleStar(id, current);
      });
    });

    const loadMoreWrap = document.getElementById("logsLoadMoreWrap");
    const btnLoadMore = document.getElementById("btnLogsLoadMore");
    if (loadMoreWrap && btnLoadMore) {
      if (auditLogsState.hasMore) {
        loadMoreWrap.classList.remove("hidden");
        loadMoreWrap.querySelector("button")?.focus();
      } else {
        loadMoreWrap.classList.add("hidden");
      }
    }
  } catch (err) {
    console.error("[LOGS] erro render", err);
    auditLogsState.allRows = [];
    auditLogsState.offset = 0;
    auditLogsState.hasMore = false;
    const loadMoreWrap = document.getElementById("logsLoadMoreWrap");
    if (loadMoreWrap) loadMoreWrap.classList.add("hidden");
    const code = err?.code || "";
    const msg = (err?.message || "").toString();
    const status = err?.status || err?.response?.status;
    const isRlsOrConfig =
      status === 400 ||
      status === 403 ||
      /PGRST|RLS|permission|policy|app\.org_id|configuration parameter|42704/i.test(code + " " + msg);
    if (listaLogs && isRlsOrConfig) {
      listaLogs.innerHTML = `
        <p class="logs-forbidden">
          Não foi possível carregar a auditoria. ${avisoConfiguracao("Auditoria: audit_logs / supabase-audit-logs-rls-fix.sql. " + msg)}
        </p>
      `;
    } else {
      toast("Erro ao carregar logs");
    }
  }
}

async function loadMoreLogs() {
  auditLogsState.offset = auditLogsState.allRows.length;
  await renderLogs();
}

function exportarAuditoriaCsv() {
  const filterAck = document.getElementById("logsFilterAck")?.value || "all";
  let rows = auditLogsState.allRows || [];
  if (filterAck === "pending") rows = rows.filter((l) => !l.acknowledged_at);
  if (rows.length === 0) {
    toast("Nenhum registro para exportar. Ajuste os filtros ou carregue mais.");
    return;
  }
  const headers = ["Data", "Ação", "Usuário", "Cargo", "Permissão", "Tabela", "Registro", "Ok em"];
  const lines = rows.map((l) => {
    const userLabel = l.metadata?.completed_by_client ? "Cliente (cadastro)" : (l.user_email || "");
    const okEm = l.acknowledged_at ? fmtDataHora(new Date(l.acknowledged_at)) : "";
    return [
      fmtDataHora(horaDoLog(l.created_at)),
      escapeCsv(l.action || ""),
      escapeCsv(userLabel),
      escapeCsv((l.job_title || "") + " (" + (l.role_technical || "") + ")"),
      escapeCsv(l.permission_used || ""),
      escapeCsv(l.table_name || ""),
      escapeCsv(String(l.record_id || "")),
      escapeCsv(okEm),
    ].join(";");
  });
  const csv = "\uFEFF" + headers.join(";") + "\n" + lines.join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "auditoria_" + new Date().toISOString().slice(0, 10) + ".csv";
  a.click();
  URL.revokeObjectURL(a.href);
  toast("CSV exportado");
}

function escapeCsv(s) {
  const t = String(s).replace(/"/g, '""');
  return t.includes(";") || t.includes("\n") || t.includes('"') ? `"${t}"` : t;
}

async function acknowledgeLog(auditId) {
  const orgId = getActiveOrg();
  if (!orgId) {
    toast("Sessão inválida");
    return;
  }

  try {
    const res = await apiFetch("/api/audit-log", {
      method: "POST",
      json: { op: "acknowledge", id: auditId },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Erro ao registrar ok");
    toast("Ok registrado");
    renderLogs();
  } catch (err) {
    console.error("[LOGS] acknowledge", err);
    toastErro(err, "Erro ao registrar ok");
  }
}

async function toggleStar(auditId, currentStarred) {
  const orgId = getActiveOrg();
  if (!orgId) {
    toast("Sessão inválida");
    return;
  }

  try {
    const res = await apiFetch("/api/audit-log", {
      method: "POST",
      json: { op: "star", id: auditId, starred: !currentStarred },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Erro ao atualizar estrela");
    toast(currentStarred ? "Estrela removida" : "Marcado como importante");
    renderLogs();
  } catch (err) {
    console.error("[LOGS] toggleStar", err);
    toastErro(err, "Erro ao atualizar estrela");
  }
}

/** Classifica severidade para cor do card. */
function getSeverity(l) {
  const action = String(l.action || "").toLowerCase();
  const perm = String(l.permission_used || "").toLowerCase();

  // Alta: clientes sensíveis, equipe, permissões, remoções
  if (
    action.includes("cliente.state_change") ||
    action.includes("cliente.update") ||
    perm.startsWith("clientes:edit") ||
    action.includes("team.remove") ||
    action.includes("team.permissions") ||
    action.includes("team.accept_invite")
  ) {
    return "high";
  }

  // Média: financeiro, protocolos, estoque, agenda
  if (
    action.includes("financeiro") ||
    perm.startsWith("financeiro:") ||
    action.includes("protocolo") ||
    action.includes("plano.") ||
    action.includes("estoque") ||
    action.includes("agenda.")
  ) {
    return "medium";
  }

  return "low";
}

function applyActionTypeFilter(q, type) {
  if (type === "procedimento") {
    return q.or("action.ilike.%procedimento%,action.ilike.%protocolo%");
  }
  const map = {
    financeiro: "%financeiro%",
    cliente: "%cliente%",
    plano: "%plano%",
    agenda: "%agenda%",
    equipe: "%team%",
    estoque: "%estoque%",
  };
  const pattern = map[type];
  return pattern ? q.ilike("action", pattern) : q;
}

const TIPOS_CONHECIDOS = /financeiro|cliente|procedimento|protocolo|plano\.|agenda\.|team\.|estoque/;

function isAcaoOutros(action) {
  return !TIPOS_CONHECIDOS.test(String(action || "").toLowerCase());
}

function escapeHtml(s) {
  if (s == null) return "";
  const div = document.createElement("div");
  div.textContent = String(s);
  return div.innerHTML;
}
