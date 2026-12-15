/**
 * Cockpit operacional: o que olhar agora (não gráficos).
 * Falha de tabela/permissão vira lista vazia — o dia continua.
 */

import { listAppointmentsByDate, listSinaisPixPendentes } from "./appointments.service.js";
import { listProcedures } from "./procedimentos.service.js";
import { listInactiveClients, getRadarRetorno } from "./crm.service.js";
import { listWaitlist } from "./waitlist.service.js";
import { listAnalisesPele } from "./analise-pele.service.js";
import { resumoContratosHoje } from "./contratos.service.js";
import { listRecadosPortalRecentes } from "./client-events.service.js";
import { listPendenciasEstoque } from "./estoque-produtos.service.js";
import { agruparRecadosPortal } from "../utils/rotina-retorno.js";
import { listContasAPagar } from "./contas-a-pagar.service.js";
import { listParcelasVencidas } from "./contas-receber.service.js";
import { getTodayLocal, getPeriodRange, getDashboardMetricsForUser, getRankingProcedimentosComReceita } from "./metrics.service.js";
import { getMargemEmRisco } from "./audit.service.js";
import { horaAgenda, statusAgendaItem } from "./cockpit-status.js";
import { buildAttentionInsights, buildOpportunityInsights } from "./intelligence.service.js";
import { explainFinanceiroMetas } from "./financeiro-metas.service.js";
import { lucroHoraOpportunity, rankLucroHora, summarizeLucroHora } from "../utils/lucro-hora.js";
import { getEntradasHojeComAgenda } from "./financeiro.service.js";
import { listConsumoEstoque } from "./estoque-entradas.service.js";
import { dataOntemIso, linhasMudancaVsOntem } from "../utils/mudanca-ontem.js";
import { explicarVariacao, somaConsumoNoDia } from "../utils/ia-executive.js";
import { montarReuniaoHoje } from "../utils/reuniao-hoje.js";
import { amanhaIso, pendentesLembrete, montarFecharDia } from "../utils/fechar-dia.js";
import { resumoPixPendentes } from "../utils/hoje-layout.js";

export { statusAgendaItem, horaAgenda };

async function soft(fn) {
  try {
    const v = await fn();
    return v ?? [];
  } catch {
    return [];
  }
}

function hhmmNow() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function isEvent(a) {
  return a.item_type === "event";
}

function clienteNome(a) {
  const c = a.clients || a.clientes || {};
  return c.name || c.nome || "—";
}

function previstoDoDia(appointments, procMap) {
  let previsto = 0;
  for (const a of appointments || []) {
    if (isEvent(a) || a.is_retorno) continue;
    if (a.procedure_id && procMap[a.procedure_id]?.valor_cobrado != null) {
      let v = Number(procMap[a.procedure_id].valor_cobrado);
      if (!Number.isNaN(v) && v > 0) {
        if (a.is_modelo_agendamento && a.desconto_modelo_pct != null) {
          v = v * (1 - Number(a.desconto_modelo_pct) / 100);
        }
        previsto += v;
      }
    }
  }
  return previsto;
}

function somaRecebidoBaixas(entradas) {
  return (entradas || []).reduce((s, e) => {
    const v = e.valor_recebido != null && e.valor_recebido !== "" ? Number(e.valor_recebido) : Number(e.valor) || 0;
    return s + (Number.isFinite(v) ? v : 0);
  }, 0);
}

export async function getCockpitSnapshot() {
  const hoje = getTodayLocal();
  const ontem = dataOntemIso(hoje);
  const now = hhmmNow();

  const amanha = amanhaIso(hoje);
  const [appointments, appointmentsOntem, appointmentsAmanha, entradasHoje, entradasOntem, consumos, procedures, inativos, espera, analises, contas, radar, margem, contratos, recados, pendEstoque, receberVencidas, sinaisPix] = await Promise.all([
    soft(() => listAppointmentsByDate(hoje)),
    soft(() => listAppointmentsByDate(ontem)),
    soft(() => listAppointmentsByDate(amanha)),
    soft(() => getEntradasHojeComAgenda(hoje)),
    soft(() => getEntradasHojeComAgenda(ontem)),
    soft(() => listConsumoEstoque(500)),
    soft(() => listProcedures(true)),
    soft(() => listInactiveClients(90)),
    soft(() => listWaitlist("aberta")),
    soft(() => listAnalisesPele("pending_validation")),
    soft(() => listContasAPagar()),
    soft(() => getRadarRetorno({ minDaysInativa: 60 })),
    soft(() => getMargemEmRisco(30)),
    soft(() => resumoContratosHoje()),
    soft(() => listRecadosPortalRecentes(72)),
    soft(() => listPendenciasEstoque()),
    soft(() => listParcelasVencidas(hoje)),
    // Pix de sinal esperando pagamento: única consulta nova da tela Hoje, em paralelo com as outras.
    soft(() => listSinaisPixPendentes(hoje)),
  ]);

  const procMap = (procedures || []).reduce((acc, p) => {
    acc[p.id] = p;
    return acc;
  }, {});

  let confirmados = 0;
  let atrasos = 0;
  const itens = [];

  for (const a of appointments) {
    const st = statusAgendaItem(a, now);
    if (st.key === "ok") confirmados += 1;
    if (st.key === "atraso") atrasos += 1;
    itens.push({
      id: a.id,
      hora: horaAgenda(a),
      nome: isEvent(a) ? a.event_title || "Evento" : clienteNome(a),
      proc: isEvent(a) ? a.event_type || "" : a.procedimento || "Agendamento",
      status: st,
      clientId: a.cliente_id || a.client_id || null,
    });
  }
  const previsto = previstoDoDia(appointments, procMap);
  const previstoOntem = previstoDoDia(appointmentsOntem, procMap);

  const contasVencidas = (contas || []).filter((c) => {
    if (!c || c.status === "pago" || c.data_pago) return false;
    const d = String(c.data_vencimento || "").slice(0, 10);
    return d && d <= hoje;
  });

  const radarFila = (radar || []).filter((r) => r.sinal && r.sinal !== "inativa");
  const produtosRisco = [...new Set((margem || []).map((x) => x.produto_nome).filter(Boolean))];
  const primeiroImpacto = (margem || []).flatMap((x) => x.impactos || []).find((i) => i.procedure_name);
  const margemLinha =
    primeiroImpacto && primeiroImpacto.margemAntes != null && primeiroImpacto.margemDepois != null
      ? `${primeiroImpacto.procedure_name}: margem ${Number(primeiroImpacto.margemAntes).toFixed(1).replace(".", ",")}% → ${Number(primeiroImpacto.margemDepois).toFixed(1).replace(".", ",")}%`
      : primeiroImpacto
        ? `${primeiroImpacto.procedure_name} usa o insumo que subiu`
        : "";
  const rankedLucro = rankLucroHora(procedures);
  const lucroHoraCard = lucroHoraOpportunity(rankedLucro);
  const recebido = somaRecebidoBaixas(entradasHoje);
  const esperaN = (espera || []).length;
  const inativosN = (inativos || []).length;
  const analisesN = (analises || []).length;
  const semResponsavel = (appointments || []).filter((a) => !isEvent(a) && !a.user_id).length;
  const atencao = buildAttentionInsights({
    atrasos,
    contasVencidas: contasVencidas.length,
    analisesPendentes: analisesN,
    inativos: inativosN,
    produtosRisco: produtosRisco.length,
    margemLinha,
    contratosAssinados: contratos?.assinadosRecentes || [],
    contratosAguardando: contratos?.aguardando || [],
    recadosPortal: agruparRecadosPortal(recados || []),
    estoquePendencias: {
      parecidos: (pendEstoque?.parecidos || []).length,
      semValidade: (pendEstoque?.semValidade || []).length,
    },
    receberAtrasado: {
      parcelas: (receberVencidas || []).length,
      valor: (receberVencidas || []).reduce((s, p) => s + (Number(p.valor) || 0), 0),
      pacientes: [...new Map((receberVencidas || []).filter((p) => p.client_id).map((p) => [p.client_id, { nome: p.cliente_nome }])).values()],
    },
  });
  const oportunidades = buildOpportunityInsights({
    espera: esperaN,
    radar: radarFila.length,
    lucroHora: lucroHoraCard,
  });
  const lucroHora = summarizeLucroHora(rankedLucro);

  return {
    hoje,
    analisesPendentes: analisesN,
    kpis: {
      hojeCount: appointments.length,
      confirmados,
      atrasos,
      previsto,
      recebido,
    },
    mudancaOntem: linhasMudancaVsOntem({
      agendaHoje: appointments.length,
      agendaOntem: (appointmentsOntem || []).length,
      previstoHoje: previsto,
      previstoOntem,
      entradasHoje: somaRecebidoBaixas(entradasHoje),
      entradasOntem: somaRecebidoBaixas(entradasOntem),
    }),
    executive: explicarVariacao({
      agendaHoje: appointments.length,
      agendaOntem: (appointmentsOntem || []).length,
      previstoHoje: previsto,
      previstoOntem,
      recebidoHoje: somaRecebidoBaixas(entradasHoje),
      recebidoOntem: somaRecebidoBaixas(entradasOntem),
      baixasHoje: (entradasHoje || []).length,
      baixasOntem: (entradasOntem || []).length,
      consumoHoje: somaConsumoNoDia(consumos, hoje),
      consumoOntem: somaConsumoNoDia(consumos, ontem),
    }),
    ontem,
    agenda: itens,
    // Recados do portal (já buscados acima): a lista da recepção mostra "Responder mensagens".
    recadosPortal: (recados || []).length,
    pixPendentes: resumoPixPendentes(sinaisPix),
    atencao,
    oportunidades,
    lucroHora,
    fecharDia: montarFecharDia({
      data: hoje,
      hojeCount: appointments.length,
      previsto,
      recebido,
      atrasos,
    }),
    lembretesAmanha: pendentesLembrete(appointmentsAmanha).map((a) => ({
      hora: horaAgenda(a),
      nome: clienteNome(a),
    })),
    reuniao: montarReuniaoHoje({
      hojeCount: appointments.length,
      confirmados,
      atrasos,
      previsto,
      recebido,
      espera: esperaN,
      inativos: inativosN,
      analisesPendentes: analisesN,
      semResponsavel,
      atencao,
      oportunidades,
      lucroHora,
    }),
  };
}

export async function getCockpitMesSnapshot() {
  const { startDate, endDate } = getPeriodRange("month");
  const ym = String(startDate || "").slice(0, 7);
  const [metrics, ranking, margem, metas, procedures] = await Promise.all([
    (async () => {
      try {
        return await getDashboardMetricsForUser({ startDate, endDate });
      } catch {
        return { clientes: 0, agendamentosHoje: 0, faturamentoMes: 0 };
      }
    })(),
    (async () => {
      try {
        return await getRankingProcedimentosComReceita(startDate, endDate, 5);
      } catch {
        return [];
      }
    })(),
    (async () => {
      try {
        return await getMargemEmRisco(30);
      } catch {
        return [];
      }
    })(),
    soft(() => explainFinanceiroMetas()),
    soft(() => listProcedures(true)),
  ]);

  const produtosRisco = [...new Set((margem || []).map((x) => x.produto_nome).filter(Boolean))];
  const metasMes = (metas || []).filter(
    (m) =>
      (m.tipo === "receita_mensal" || m.tipo === "lucro_mensal") &&
      String(m.periodo_ref || m.start || "").startsWith(ym)
  );

  return {
    startDate,
    endDate,
    kpis: {
      clientes: metrics.clientes ?? 0,
      sessoes: metrics.agendamentosHoje ?? 0,
      faturamento: metrics.faturamentoMes ?? 0,
    },
    ranking: ranking || [],
    produtosRisco,
    metasMes,
    lucroHora: summarizeLucroHora(rankLucroHora(procedures)),
  };
}
