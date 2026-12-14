/**
 * "O mês" da clínica: sessões, clientes, entradas, procedimentos, lucro/hora e metas.
 * Mora num lugar só: Financeiro → Visão geral (relatório de UX, item 21).
 * Antes era também a aba "Mês" da tela Hoje; lá ficou só o atalho "Ver o mês".
 */
import { getCockpitMesSnapshot } from "../services/cockpit.service.js"

function escapeHtml(s) {
  if (!s) return ""
  const div = document.createElement("div")
  div.textContent = s
  return div.innerHTML
}

export async function montarResumoMes() {
  const kpisEl = document.getElementById("cockpitMesKpis")
  const rankEl = document.getElementById("cockpitMesRanking")
  const hintEl = document.getElementById("cockpitMesHint")
  const metasEl = document.getElementById("cockpitMesMetas")
  const lucroEl = document.getElementById("cockpitMesLucroHora")
  if (!kpisEl) return
  const snap = await getCockpitMesSnapshot()
  const k = snap.kpis
  kpisEl.innerHTML = `
    <div class="cockpit-kpi"><b>${k.sessoes}</b><span>sessões no mês</span></div>
    <div class="cockpit-kpi"><b>${k.clientes}</b><span>clientes</span></div>
    <div class="cockpit-kpi"><b>R$ ${Number(k.faturamento || 0).toFixed(2).replace(".", ",")}</b><span>entradas no mês</span></div>`
  if (rankEl) {
    if (!snap.ranking.length) {
      rankEl.innerHTML = `<p class="cockpit-empty">Ainda sem procedimentos com baixa neste mês. Use a Agenda e dê baixa no Financeiro.</p>`
    } else {
      rankEl.innerHTML = snap.ranking
        .map((p) => `<div class="cockpit-row" data-view="procedimento"><span>${escapeHtml(p.procedure_name)}</span><span class="muted">${p.total} · R$ ${Number(p.receita || 0).toFixed(2).replace(".", ",")}</span></div>`)
        .join("")
    }
  }
  if (hintEl) {
    const risco = snap.produtosRisco.length
    hintEl.innerHTML = risco
      ? `${risco} produto(s) com aumento de custo recente. Revise em <a href="#" data-view="procedimento">Procedimentos</a>. O sistema não altera preço.`
      : "Sem alerta de margem em risco neste recorte."
  }
  if (lucroEl) {
    lucroEl.textContent = snap.lucroHora?.copy || "Lucro/hora não informado."
  }
  if (metasEl) {
    const rows = snap.metasMes || []
    if (!rows.length) {
      metasEl.innerHTML = `<p class="cockpit-empty">Sem meta de receita/lucro neste mês. Master cadastra em Financeiro → Reserva e metas. Projeção, não garantia.</p>`
    } else {
      metasEl.innerHTML = rows
        .map((m) => {
          const label = m.tipo === "lucro_mensal" ? "Lucro" : "Receita"
          const copy = escapeHtml(m.ritmo?.copy || "")
          const cls = m.ritmo?.onTrack === false ? "cockpit-row cockpit-row--insight meta-offtrack" : "cockpit-row cockpit-row--insight"
          return `<button type="button" class="${cls}" data-view="financeiro"><span class="cockpit-row-text"><strong>${label}</strong><span class="cockpit-row-reason">${copy}</span></span></button>`
        })
        .join("")
    }
  }
}
