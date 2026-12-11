/**
 * Clube de assinatura da paciente — regras puras (navegador e servidor).
 * Planos, créditos do mês, desconto na baixa, situação e métricas.
 * Nada aqui cancela ou bloqueia: mensalidade atrasada só gera aviso.
 */

export const REGRAS_CREDITO = Object.freeze(["expira", "acumula"]);
export const MODOS = Object.freeze(["pix_automatico", "assinatura"]);
export const STATUS_COM_BENEFICIO = Object.freeze(["ativa", "atrasada"]);
export const VALOR_MAXIMO = 100000;

const centavos = (v) => Math.round(Number(v) * 100) / 100;
const pct = (v) => Math.min(100, Math.max(0, centavos(Number(v) || 0)));
const txt = (s, n) => String(s ?? "").trim().slice(0, n);

export const brl = (v) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;

/**
 * Confere e limpa o plano que a clínica digitou.
 * @returns {{ ok: true, plano: object } | { ok: false, erro: string }}
 */
export function normalizarPlano(d = {}) {
  const nome = txt(d.nome, 80);
  if (!nome) return { ok: false, erro: "Dê um nome ao plano." };
  const valor = centavos(String(d.valor_mensal ?? "").replace(",", "."));
  if (!(valor > 0) || valor > VALOR_MAXIMO) return { ok: false, erro: "Informe o valor mensal do plano." };
  const beneficios = (Array.isArray(d.beneficios) ? d.beneficios : [])
    .map((b) => ({
      procedure_id: b?.procedure_id ? String(b.procedure_id) : null,
      nome: txt(b?.nome, 80),
      quantidade: Math.min(99, Math.max(0, Math.floor(Number(b?.quantidade) || 0))),
    }))
    .filter((b) => b.quantidade > 0 && (b.procedure_id || b.nome));
  const regra = REGRAS_CREDITO.includes(d.creditos_regra) ? d.creditos_regra : "expira";
  const descProc = pct(d.desconto_procedimentos_pct);
  const descProd = pct(d.desconto_produtos_pct);
  if (!beneficios.length && !descProc && !descProd) return { ok: false, erro: "Escolha ao menos um benefício: sessões no mês ou desconto." };
  return {
    ok: true,
    plano: {
      nome,
      descricao: txt(d.descricao, 500) || null,
      valor_mensal: valor,
      beneficios,
      desconto_procedimentos_pct: descProc,
      desconto_produtos_pct: descProd,
      creditos_regra: regra,
      ativo: d.ativo !== false,
    },
  };
}

/** Frase curta do plano: "R$ 199,00/mês · 1 Limpeza de pele por mês · 10% em produtos". */
export function resumoPlano(p = {}) {
  const partes = [`${brl(p.valor_mensal)}/mês`];
  for (const b of p.beneficios || []) partes.push(`${b.quantidade} ${b.nome || "sessão"} por mês`);
  if (Number(p.desconto_procedimentos_pct) > 0) partes.push(`${fmtPct(p.desconto_procedimentos_pct)} em procedimentos`);
  if (Number(p.desconto_produtos_pct) > 0) partes.push(`${fmtPct(p.desconto_produtos_pct)} em produtos`);
  return partes.join(" · ");
}

const fmtPct = (v) => `${String(Number(v)).replace(".", ",")}%`;

/** Mês de referência no horário de Brasília: "2026-12". */
export function mesDe(data = new Date()) {
  const d = new Date(new Date(data).getTime() - 3 * 3600000);
  return d.toISOString().slice(0, 7);
}

/**
 * Créditos disponíveis por procedimento.
 *   expira  → o que o plano dá por mês menos o usado neste mês.
 *   acumula → o que o plano dá × meses pagos menos tudo o que já foi usado.
 * @returns {Array<{ procedure_id, nome, por_mes, usados, disponivel }>}
 */
export function saldoCreditos({ plano, usos = [], mesesPagos = 0, mes = mesDe() } = {}) {
  const creditos = (usos || []).filter((u) => u.tipo === "credito");
  return (plano?.beneficios || []).map((b) => {
    const doProc = creditos.filter((u) => mesmoBeneficio(u, b));
    const usadosMes = doProc.filter((u) => u.mes === mes).reduce((s, u) => s + (Number(u.quantidade) || 1), 0);
    const usadosTodos = doProc.reduce((s, u) => s + (Number(u.quantidade) || 1), 0);
    const disponivel =
      plano.creditos_regra === "acumula" ? b.quantidade * Math.max(0, Number(mesesPagos) || 0) - usadosTodos : b.quantidade - usadosMes;
    return { procedure_id: b.procedure_id, nome: b.nome, por_mes: b.quantidade, usados: plano.creditos_regra === "acumula" ? usadosTodos : usadosMes, disponivel: Math.max(0, disponivel) };
  });
}

function mesmoBeneficio(uso, b) {
  if (b.procedure_id) return uso.procedure_id === b.procedure_id;
  return !uso.procedure_id;
}

/**
 * O que a baixa mostra para uma assinante.
 * @returns {null | { plano_nome, status, aviso, credito: null | { nome, disponivel }, desconto_pct, valor_com_desconto }}
 */
export function beneficioNaBaixa({ assinatura, plano, usos = [], mesesPagos = 0, procedureId = null, valor = 0, mes = mesDe() } = {}) {
  if (!assinatura || !plano || !STATUS_COM_BENEFICIO.includes(assinatura.status)) return null;
  const saldo = saldoCreditos({ plano, usos, mesesPagos, mes });
  const doProc = procedureId ? saldo.find((s) => s.procedure_id === procedureId) : null;
  const descPct = Number(plano.desconto_procedimentos_pct) || 0;
  return {
    assinatura_id: assinatura.id,
    plano_nome: plano.nome,
    status: assinatura.status,
    aviso: assinatura.status === "atrasada" ? "Mensalidade em atraso. A clínica decide se usa o benefício hoje." : "",
    credito: doProc ? { nome: doProc.nome, disponivel: doProc.disponivel, por_mes: doProc.por_mes } : null,
    desconto_pct: descPct,
    valor_com_desconto: valorComBeneficio({ valor, descontoPct: descPct }),
  };
}

/** Valor que a baixa lança: crédito usado zera; senão aplica o desconto. */
export function valorComBeneficio({ valor, usarCredito = false, descontoPct = 0 } = {}) {
  if (usarCredito) return 0;
  const v = Math.max(0, Number(valor) || 0);
  return centavos(v * (1 - pct(descontoPct) / 100));
}

/* ---------- Situação ---------- */

const STATUS = {
  pendente: { texto: "Aguardando autorização", classe: "clube-st--pendente" },
  ativa: { texto: "Ativa", classe: "clube-st--ativa" },
  atrasada: { texto: "Mensalidade em atraso", classe: "clube-st--atrasada" },
  cancelada: { texto: "Cancelada", classe: "clube-st--cancelada" },
  recusada: { texto: "Não autorizada pelo banco", classe: "clube-st--cancelada" },
};

export function rotuloStatus(status) {
  return STATUS[status] || { texto: status || "—", classe: "" };
}

/** Assinatura que ainda vale (não cancelada nem recusada). */
export const assinaturaViva = (a) => !!a && ["pendente", "ativa", "atrasada"].includes(a.status);

/** Evento de autorização do Pix Automático → nova situação. */
export function statusPorEvento(evento) {
  const e = String(evento || "");
  if (e.endsWith("AUTHORIZATION_ACTIVATED")) return "ativa";
  if (e.endsWith("AUTHORIZATION_CANCELLED") || e.endsWith("AUTHORIZATION_EXPIRED")) return "cancelada";
  if (e.endsWith("AUTHORIZATION_REFUSED")) return "recusada";
  if (e.endsWith("PAYMENT_INSTRUCTION_REFUSED")) return "atrasada";
  return null;
}

/** Quem cancelou, pelo motivo que o banco manda. */
export function canceladaPorMotivo(motivo) {
  if (motivo === "REQUESTED_BY_PAYER_USER") return "paciente";
  if (motivo === "REQUESTED_BY_RECEIVER_USER") return "clinica";
  return "banco";
}

/* ---------- Métricas ---------- */

/**
 * @param {{ assinaturas: object[], cobrancas: object[], agora?: Date }} p
 *   cobrancas: mensalidades (tipo clube) com status e pago_em.
 */
export function metricasClube({ assinaturas = [], cobrancas = [], agora = new Date() } = {}) {
  const mes = mesDe(agora);
  const vivas = assinaturas.filter((a) => a.status === "ativa" || a.status === "atrasada");
  const canceladasMes = assinaturas.filter((a) => a.status === "cancelada" && a.cancelada_em && mesDe(a.cancelada_em) === mes);
  const recebidoMes = cobrancas.filter((c) => c.status === "pago" && c.pago_em && mesDe(c.pago_em) === mes).reduce((s, c) => s + (Number(c.valor_pago ?? c.valor) || 0), 0);
  const ativasInicioMes = vivas.length + canceladasMes.length;
  return {
    assinantes: vivas.length,
    pendentes: assinaturas.filter((a) => a.status === "pendente").length,
    atrasadas: assinaturas.filter((a) => a.status === "atrasada").length,
    mrr: centavos(vivas.reduce((s, a) => s + (Number(a.valor_mensal) || 0), 0)),
    recebido_mes: centavos(recebidoMes),
    cancelamentos_mes: canceladasMes.length,
    cancelamentos_total: assinaturas.filter((a) => a.status === "cancelada").length,
    taxa_cancelamento_mes: ativasInicioMes ? Math.round((canceladasMes.length / ativasInicioMes) * 1000) / 10 : 0,
  };
}

/** Texto que a paciente lê antes de aceitar (portal e recepção). */
export function termoAdesao({ plano, clinica = "a clínica", modo = "pix_automatico" } = {}) {
  const como =
    modo === "pix_automatico"
      ? "Você autoriza no app do seu banco um Pix Automático mensal. A primeira mensalidade é paga agora, pelo QR Code; as próximas saem sozinhas todo mês, no mesmo valor."
      : "Todo mês chega uma cobrança por Pix ou boleto, no mesmo valor.";
  return `${plano?.nome || "Clube"} — ${clinica}: ${resumoPlano(plano || {})}. ${como} Você pode cancelar quando quiser, pelo portal ou falando com a clínica; o cancelamento vale para as próximas mensalidades.`;
}
