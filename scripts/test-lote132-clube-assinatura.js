/**
 * Lote 132 — Clube de assinatura da paciente (Pix Automático do Asaas).
 * Banco em memória, provedor de teste ("simulado") e Asaas simulado: nada sai para a internet.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  beneficioNaBaixa,
  canceladaPorMotivo,
  mesDe,
  metricasClube,
  normalizarPlano,
  resumoPlano,
  saldoCreditos,
  statusPorEvento,
  termoAdesao,
  valorComBeneficio,
} from "../js/utils/clube-assinatura.js";
import {
  EVENTOS_ASAAS,
  cancelarAssinaturaAsaas,
  criarAssinaturaAsaas,
  criarPixAutomaticoAsaas,
  garantirEventosWebhook,
  lerAvisoAsaas,
  proximoMes,
} from "../lib/asaas.js";
import { lancamentoDoPix } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import {
  assinar,
  avisoAtraso,
  avisoAutorizacao,
  beneficioDaPaciente,
  cancelar,
  cobrancaDaMensalidade,
  conferirMensalidadesAtrasadas,
  mensagemClube,
  painel,
  registrarUso,
  salvarPlano,
} from "../lib/clube-assinatura.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* ---------- Banco em memória ---------- */
function bancoFalso(tabelas = {}) {
  const db = Object.fromEntries(Object.entries(tabelas).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let seq = 0;
  const from = (nome) => {
    db[nome] = db[nome] || [];
    const filtros = [];
    let op = "select";
    let dados = null;
    let limite = null;
    const q = {
      select() { return q; },
      insert(row) { op = "insert"; dados = row; return q; },
      update(row) { op = "update"; dados = row; return q; },
      eq(c, v) { filtros.push((r) => r[c] === v); return q; },
      lt(c, v) { filtros.push((r) => r[c] != null && r[c] < v); return q; },
      gte(c, v) { filtros.push((r) => r[c] != null && r[c] >= v); return q; },
      is(c, v) { filtros.push((r) => (r[c] ?? null) === v); return q; },
      not(c, _op, v) { filtros.push((r) => (r[c] ?? null) !== v); return q; },
      in(c, vs) { filtros.push((r) => vs.includes(r[c])); return q; },
      order() { return q; },
      limit(n) { limite = n; return q; },
      async maybeSingle() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      async single() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      then(ok, err) { return q.run().then(ok, err); },
      async run() {
        const alvo = db[nome].filter((r) => filtros.every((f) => f(r)));
        if (op === "insert") {
          const linhas = (Array.isArray(dados) ? dados : [dados]).map((r) => ({ id: r.id || `${nome}_${++seq}`, created_at: new Date().toISOString(), ...r }));
          db[nome].push(...linhas);
          return { data: linhas, error: null };
        }
        if (op === "update") {
          alvo.forEach((r) => Object.assign(r, dados));
          return { data: alvo, error: null };
        }
        return { data: limite ? alvo.slice(0, limite) : alvo, error: null };
      },
    };
    return q;
  };
  return { db, from, rpc: async () => ({ data: null, error: null }) };
}

const ORG = "org_1";
const PLANO_DADOS = {
  nome: "Clube Pele Bonita",
  valor_mensal: "199",
  beneficios: [{ procedure_id: "proc_limpeza", nome: "Limpeza de pele", quantidade: 1 }],
  desconto_procedimentos_pct: 10,
  desconto_produtos_pct: 10,
  creditos_regra: "expira",
};

function cenario({ cpf = "52998224725" } = {}) {
  return bancoFalso({
    clients: [{ id: "cli_1", org_id: ORG, name: "Ana Souza", cpf, email: null }],
    clube_planos: [],
    clube_assinaturas: [],
    clube_usos: [],
    cobrancas_app: [],
    financeiro: [],
    notificacoes: [],
  });
}

let envAntes;
beforeEach(() => {
  envAntes = process.env.PAGAMENTO_PROVEDOR;
  process.env.PAGAMENTO_PROVEDOR = "simulado";
});
afterEach(() => {
  if (envAntes === undefined) delete process.env.PAGAMENTO_PROVEDOR;
  else process.env.PAGAMENTO_PROVEDOR = envAntes;
});

/* ---------- Regras puras ---------- */
describe("Clube — planos e benefícios", () => {
  it("plano: confere nome, valor e benefícios; resumo em português", () => {
    const n = normalizarPlano(PLANO_DADOS);
    assert.equal(n.ok, true);
    assert.equal(n.plano.valor_mensal, 199);
    assert.equal(resumoPlano(n.plano), "R$ 199,00/mês · 1 Limpeza de pele por mês · 10% em procedimentos · 10% em produtos");
    assert.equal(normalizarPlano({ ...PLANO_DADOS, nome: "" }).ok, false);
    assert.equal(normalizarPlano({ ...PLANO_DADOS, valor_mensal: "0" }).ok, false);
    assert.equal(normalizarPlano({ nome: "X", valor_mensal: 10 }).ok, false, "sem benefício nenhum");
    assert.equal(normalizarPlano({ ...PLANO_DADOS, creditos_regra: "outra" }).plano.creditos_regra, "expira");
    assert.equal(normalizarPlano({ ...PLANO_DADOS, desconto_produtos_pct: 150 }).plano.desconto_produtos_pct, 100);
  });

  it("créditos que expiram: valem só no mês", () => {
    const plano = normalizarPlano(PLANO_DADOS).plano;
    const usos = [{ tipo: "credito", procedure_id: "proc_limpeza", quantidade: 1, mes: "2026-11" }];
    assert.equal(saldoCreditos({ plano, usos, mesesPagos: 2, mes: "2026-11" })[0].disponivel, 0);
    assert.equal(saldoCreditos({ plano, usos, mesesPagos: 2, mes: "2026-12" })[0].disponivel, 1);
  });

  it("créditos que acumulam: somam os meses pagos", () => {
    const plano = normalizarPlano({ ...PLANO_DADOS, creditos_regra: "acumula" }).plano;
    const usos = [{ tipo: "credito", procedure_id: "proc_limpeza", quantidade: 1, mes: "2026-11" }];
    assert.equal(saldoCreditos({ plano, usos, mesesPagos: 3, mes: "2026-12" })[0].disponivel, 2);
    assert.equal(saldoCreditos({ plano, usos: [], mesesPagos: 0, mes: "2026-12" })[0].disponivel, 0);
  });

  it("na baixa: crédito, desconto e aviso de atraso; cancelada não tem benefício", () => {
    const plano = { id: "p", ...normalizarPlano(PLANO_DADOS).plano };
    const b = beneficioNaBaixa({ assinatura: { id: "a", status: "ativa" }, plano, procedureId: "proc_limpeza", valor: 200, mes: "2026-12" });
    assert.equal(b.credito.disponivel, 1);
    assert.equal(b.valor_com_desconto, 180);
    assert.equal(b.aviso, "");
    assert.match(beneficioNaBaixa({ assinatura: { status: "atrasada" }, plano }).aviso, /atraso/);
    assert.equal(beneficioNaBaixa({ assinatura: { status: "cancelada" }, plano }), null);
    assert.equal(beneficioNaBaixa({ assinatura: { status: "pendente" }, plano }), null);
    assert.equal(valorComBeneficio({ valor: 200, usarCredito: true }), 0);
    assert.equal(valorComBeneficio({ valor: 199.9, descontoPct: 10 }), 179.91);
  });

  it("métricas: assinantes, receita recorrente do mês e cancelamentos", () => {
    const agora = new Date("2026-12-15T12:00:00-03:00");
    const m = metricasClube({
      agora,
      assinaturas: [
        { status: "ativa", valor_mensal: 199 },
        { status: "atrasada", valor_mensal: 99 },
        { status: "pendente", valor_mensal: 199 },
        { status: "cancelada", valor_mensal: 199, cancelada_em: "2026-12-02T12:00:00Z" },
        { status: "cancelada", valor_mensal: 199, cancelada_em: "2026-10-02T12:00:00Z" },
      ],
      cobrancas: [
        { status: "pago", valor: 199, pago_em: "2026-12-05T12:00:00Z" },
        { status: "pago", valor: 199, pago_em: "2026-11-05T12:00:00Z" },
      ],
    });
    assert.deepEqual(
      { a: m.assinantes, mrr: m.mrr, rec: m.recebido_mes, c: m.cancelamentos_mes, t: m.cancelamentos_total, p: m.pendentes, at: m.atrasadas },
      { a: 2, mrr: 298, rec: 199, c: 1, t: 2, p: 1, at: 1 }
    );
    assert.equal(m.taxa_cancelamento_mes, 33.3);
    assert.equal(mesDe("2026-12-01T01:00:00Z"), "2026-11", "horário de Brasília");
  });

  it("eventos do Pix Automático viram situação; motivo diz quem cancelou", () => {
    assert.equal(statusPorEvento("PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED"), "ativa");
    assert.equal(statusPorEvento("PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED"), "cancelada");
    assert.equal(statusPorEvento("PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED"), "cancelada");
    assert.equal(statusPorEvento("PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED"), "recusada");
    assert.equal(statusPorEvento("PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED"), "atrasada");
    assert.equal(statusPorEvento("PAYMENT_CREATED"), null);
    assert.equal(canceladaPorMotivo("REQUESTED_BY_PAYER_USER"), "paciente");
    assert.equal(canceladaPorMotivo("FRAUD_SUSPECTED"), "banco");
    assert.match(termoAdesao({ plano: normalizarPlano(PLANO_DADOS).plano, clinica: "Clínica X" }), /cancelar quando quiser/);
  });
});

/* ---------- Asaas simulado ---------- */
function asaasFalso(respostas) {
  const chamadas = [];
  const fetchFn = async (url, init) => {
    const caminho = url.replace(/^https:\/\/api-sandbox\.asaas\.com\/v3/, "");
    chamadas.push({ metodo: init.method, caminho, corpo: init.body ? JSON.parse(init.body) : null });
    const r = respostas(init.method, caminho) ?? {};
    const status = r.__status || 200;
    return { ok: status < 400, status, json: async () => r };
  };
  return { chamadas, opts: { fetchFn, env: { ASAAS_AMBIENTE: "sandbox", ASAAS_WEBHOOK_TOKEN: "tok" } } };
}

describe("Clube — Asaas", () => {
  it("Pix Automático: autorização mensal no modo SUBSCRIPTION, com novas tentativas e QR da 1ª", async () => {
    const { chamadas, opts } = asaasFalso((m, c) => {
      if (c.startsWith("/customers?")) return { data: [{ id: "cus_1" }] };
      if (m === "POST" && c === "/pix/automatic/authorizations") return { id: "aut_1", status: "CREATED", subscriptionId: "sub_1", payload: "000201...", encodedImage: "img" };
    });
    const r = await criarPixAutomaticoAsaas("k", { cliente: { id: "cli_1", nome: "Ana", cpf: "52998224725" }, valor: 199, descricao: "Clube Pele Bonita", contrato: "ab-12_cd", inicio: "2026-01-31" }, opts);
    const corpo = chamadas.find((c) => c.caminho === "/pix/automatic/authorizations").corpo;
    assert.equal(corpo.customerId, "cus_1");
    assert.equal(corpo.frequency, "MONTHLY");
    assert.equal(corpo.paymentCreationMode, "SUBSCRIPTION");
    assert.equal(corpo.retryPolicy, "ALLOW_THREE_IN_SEVEN_DAYS");
    assert.equal(corpo.value, 199);
    assert.equal(corpo.startDate, "2026-02-28", "próximas mensalidades a partir do mês seguinte");
    assert.equal(corpo.contractId, "ab-12cd");
    assert.deepEqual(corpo.immediateQrCode, { expirationSeconds: 86400, originalValue: 199, description: "Clube Pele Bonita" });
    assert.deepEqual(r, { cliente_ref: "cus_1", autorizacao_ref: "aut_1", assinatura_ref: "sub_1", copia_e_cola: "000201...", qr_base64: "img", link: null });
  });

  it("Pix Automático sem QR na resposta: busca a autorização uma vez", async () => {
    const { chamadas, opts } = asaasFalso((m, c) => {
      if (c.startsWith("/customers?")) return { data: [{ id: "cus_1" }] };
      if (m === "POST") return { id: "aut_2" };
      if (m === "GET" && c === "/pix/automatic/authorizations/aut_2") return { id: "aut_2", payload: "PIX", subscriptionId: "sub_2" };
    });
    const r = await criarPixAutomaticoAsaas("k", { cliente: { id: "c", cpf: "52998224725" }, valor: 50, inicio: "2026-12-10" }, opts);
    assert.equal(r.copia_e_cola, "PIX");
    assert.equal(r.assinatura_ref, "sub_2");
    assert.equal(chamadas.filter((c) => c.metodo === "GET" && c.caminho.startsWith("/pix/")).length, 1);
  });

  it("alternativa: assinatura mensal comum, a paciente escolhe Pix ou boleto", async () => {
    const { chamadas, opts } = asaasFalso((m, c) => {
      if (c.startsWith("/customers?")) return { data: [{ id: "cus_1" }] };
      if (m === "POST" && c === "/subscriptions") return { id: "sub_9" };
      if (c.startsWith("/subscriptions/sub_9/payments")) return { data: [{ invoiceUrl: "https://asaas/i/1" }] };
    });
    const r = await criarAssinaturaAsaas("k", { cliente: { id: "c", cpf: "52998224725" }, valor: 199, descricao: "Clube", referencia: "ass_1", inicio: "2026-12-10" }, opts);
    const corpo = chamadas.find((c) => c.caminho === "/subscriptions").corpo;
    assert.deepEqual({ b: corpo.billingType, cy: corpo.cycle, d: corpo.nextDueDate, ref: corpo.externalReference }, { b: "UNDEFINED", cy: "MONTHLY", d: "2026-12-10", ref: "ass_1" });
    assert.equal(r.link, "https://asaas/i/1");
  });

  it("cancelar apaga autorização e assinatura; já apagada no Asaas conta como ok", async () => {
    const { chamadas, opts } = asaasFalso((m, c) => (c.includes("sub_x") ? { __status: 404 } : {}));
    const r = await cancelarAssinaturaAsaas("k", { autorizacao_ref: "aut_1", assinatura_ref: "sub_x" }, opts);
    assert.equal(r.ok, true);
    assert.deepEqual(chamadas.map((c) => `${c.metodo} ${c.caminho}`), ["DELETE /pix/automatic/authorizations/aut_1", "DELETE /subscriptions/sub_x"]);
    const { opts: o2 } = asaasFalso(() => ({ __status: 400, errors: [{ description: "Não pode." }] }));
    assert.deepEqual(await cancelarAssinaturaAsaas("k", { autorizacao_ref: "a" }, o2), { ok: false, erro: "Não pode." });
  });

  it("aviso antigo da clínica ganha os eventos do clube", async () => {
    const { chamadas, opts } = asaasFalso((m, c) => (c === "/webhooks" && m === "GET" ? { data: [{ id: "wh_1", url: "https://x/api/pagamento-webhook", events: ["PAYMENT_RECEIVED"] }] } : {}));
    assert.deepEqual(await garantirEventosWebhook("k", "https://x", opts), { ok: true, atualizado: true });
    const put = chamadas.find((c) => c.metodo === "PUT");
    assert.equal(put.caminho, "/webhooks/wh_1");
    assert.ok(put.corpo.events.includes("PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED"));
    assert.ok(EVENTOS_ASAAS.includes("PAYMENT_OVERDUE"));
  });

  it("avisos: mensalidade traz a assinatura; autorização e atraso são reconhecidos", () => {
    const req = (body) => ({ headers: { "asaas-access-token": "tok" }, body });
    const env = { ASAAS_WEBHOOK_TOKEN: "tok" };
    const p = lerAvisoAsaas(req({ event: "PAYMENT_RECEIVED", payment: { id: "pay_1", value: 199, subscription: "sub_1", customer: "cus_1", paymentDate: "2026-12-10" } }), env);
    assert.deepEqual({ r: p.ref, s: p.assinatura_ref, c: p.cliente_ref, pago: p.pago }, { r: "pay_1", s: "sub_1", c: "cus_1", pago: true });
    assert.equal(lerAvisoAsaas(req({ event: "PAYMENT_OVERDUE", payment: { id: "p2" } }), env).atrasado, true);
    const a = lerAvisoAsaas(req({ event: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED", authorization: { id: "aut_1", status: "CANCELLED", cancellationReason: "REQUESTED_BY_PAYER_USER" } }), env);
    assert.deepEqual({ t: a.tipo, r: a.ref, m: a.motivo }, { t: "autorizacao", r: "aut_1", m: "REQUESTED_BY_PAYER_USER" });
    const i = lerAvisoAsaas(req({ event: "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED", paymentInstruction: { id: "ins_1", authorization: { id: "aut_1" } } }), env);
    assert.deepEqual({ t: i.tipo, r: i.ref }, { t: "autorizacao", r: "aut_1" });
    assert.equal(proximoMes("2026-12-15"), "2027-01-15");
  });
});

/* ---------- Fluxo completo (provedor de teste) ---------- */
describe("Clube — adesão, mensalidade, baixa e cancelamento", () => {
  it("assinar pede plano ativo e CPF", async () => {
    const admin = cenario({ cpf: null });
    const p = await salvarPlano(admin, ORG, PLANO_DADOS);
    assert.equal(p.ok, true);
    assert.equal((await assinar(admin, { orgId: ORG, planoId: p.plano.id, clientId: "cli_1" })).motivo, "sem_cpf");
    assert.match(mensagemClube("sem_cpf"), /CPF/);
    await salvarPlano(admin, ORG, { ...PLANO_DADOS, id: p.plano.id, ativo: false });
    assert.equal((await assinar(admin, { orgId: ORG, planoId: p.plano.id, clientId: "cli_1" })).motivo, "plano_inativo");
    delete process.env.PAGAMENTO_PROVEDOR;
    assert.equal((await assinar(admin, { orgId: ORG, planoId: p.plano.id, clientId: "cli_1" })).motivo, "pix_desligado");
  });

  it("ciclo inteiro: adesão → 1ª paga no Financeiro uma vez → ativa → sessão usada → atraso avisa → cancelamento", async () => {
    const admin = cenario();
    const { plano } = await salvarPlano(admin, ORG, PLANO_DADOS);

    const r = await assinar(admin, { orgId: ORG, planoId: plano.id, clientId: "cli_1", origem: "portal" });
    assert.equal(r.ok, true);
    const a = r.assinatura;
    assert.equal(a.status, "pendente");
    assert.ok(a.copia_e_cola && a.provedor_autorizacao_id && a.provedor_assinatura_id);
    assert.match(admin.db.notificacoes.at(-1).mensagem, /pelo portal/);
    assert.equal((await assinar(admin, { orgId: ORG, planoId: plano.id, clientId: "cli_1" })).ja_existia, true, "não duplica a adesão pendente");

    // 1ª mensalidade: o Asaas avisa o pagamento da assinatura.
    const aviso = { ref: "pay_1", valor_pago: 199, pago_em: "2026-12-10T15:00:00Z", assinatura_ref: a.provedor_assinatura_id };
    const m = await cobrancaDaMensalidade(admin, { provedor: "simulado", aviso });
    assert.equal(m.ok, true);
    assert.equal(m.cobranca.tipo, "clube");
    await darBaixaPix(admin, { provedor: "simulado", ref: "pay_1", valor_pago: 199, pago_em: aviso.pago_em });
    assert.equal((await darBaixaPix(admin, { provedor: "simulado", ref: "pay_1", valor_pago: 199 })).ja_pago, true);
    assert.equal(admin.db.financeiro.length, 1, "mensalidade entra uma vez só");
    assert.equal(admin.db.financeiro[0].webhook_event_id, "clube:simulado:pay_1");
    assert.match(admin.db.financeiro[0].descricao, /^Mensalidade do clube — Clube Pele Bonita/);
    assert.equal(admin.db.clube_assinaturas[0].status, "pendente", "Pix Automático espera o banco confirmar");

    await avisoAutorizacao(admin, { ref: a.provedor_autorizacao_id, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED" });
    assert.equal(admin.db.clube_assinaturas[0].status, "ativa");
    assert.match(admin.db.notificacoes.at(-1).titulo, /Nova assinante/);

    // Baixa: 1 limpeza no mês.
    const agora = new Date("2026-12-12T12:00:00-03:00");
    const b = await beneficioDaPaciente(admin, { orgId: ORG, clientId: "cli_1", procedureId: "proc_limpeza", valor: 200, agendaId: "ag_1", agora });
    assert.equal(b.credito.disponivel, 1);
    assert.equal(b.desconto_pct, 10);
    assert.equal((await registrarUso(admin, { orgId: ORG, clientId: "cli_1", agendaId: "ag_1", procedureId: "proc_limpeza", tipo: "credito", agora })).ok, true);
    assert.equal((await registrarUso(admin, { orgId: ORG, clientId: "cli_1", agendaId: "ag_1", procedureId: "proc_limpeza", tipo: "credito", agora })).ja_usado, true, "mesma baixa não gasta duas vezes");
    assert.equal((await registrarUso(admin, { orgId: ORG, clientId: "cli_1", agendaId: "ag_2", procedureId: "proc_limpeza", tipo: "credito", agora })).motivo, "sem_credito");
    assert.equal((await registrarUso(admin, { orgId: ORG, clientId: "cli_1", agendaId: "ag_2", procedureId: "proc_limpeza", tipo: "desconto", valorDesconto: 20, agora })).ok, true);
    const janeiro = await beneficioDaPaciente(admin, { orgId: ORG, clientId: "cli_1", procedureId: "proc_limpeza", agora: new Date("2027-01-05T12:00:00-03:00") });
    assert.equal(janeiro.credito.disponivel, 1, "crédito que expira volta no mês seguinte");

    // Atraso: avisa e não bloqueia.
    await avisoAtraso(admin, { ref: "pay_2", atrasado: true, assinatura_ref: a.provedor_assinatura_id });
    assert.equal(admin.db.clube_assinaturas[0].status, "atrasada");
    assert.match(admin.db.notificacoes.at(-1).mensagem, /Nada foi bloqueado/);
    const comAtraso = await beneficioDaPaciente(admin, { orgId: ORG, clientId: "cli_1", procedureId: "proc_limpeza", agora });
    assert.ok(comAtraso, "assinante em atraso continua com o benefício visível");
    assert.match(comAtraso.aviso, /atraso/);

    // Próxima mensalidade paga: volta a ativa.
    await cobrancaDaMensalidade(admin, { provedor: "simulado", aviso: { ref: "pay_3", valor_pago: 199, pago_em: "2027-01-12T12:00:00Z", assinatura_ref: a.provedor_assinatura_id } });
    await darBaixaPix(admin, { provedor: "simulado", ref: "pay_3", valor_pago: 199 });
    assert.equal(admin.db.clube_assinaturas[0].status, "ativa");
    assert.equal(admin.db.financeiro.length, 2);

    const pn = await painel(admin, ORG, { agora: new Date("2027-01-15T12:00:00-03:00") });
    assert.equal(pn.metricas.assinantes, 1);
    assert.equal(pn.metricas.mrr, 199);
    assert.equal(pn.assinaturas[0].paciente, "Ana Souza");

    // Paciente cancela pelo portal: a clínica é avisada.
    assert.equal((await cancelar(admin, { orgId: ORG, assinaturaId: a.id, por: "paciente", clientId: "outra" })).motivo, "assinatura_nao_encontrada", "só a própria");
    assert.equal((await cancelar(admin, { orgId: ORG, assinaturaId: a.id, por: "paciente", clientId: "cli_1" })).ok, true);
    assert.equal(admin.db.clube_assinaturas[0].status, "cancelada");
    assert.equal(admin.db.clube_assinaturas[0].cancelada_por, "paciente");
    assert.match(admin.db.notificacoes.at(-1).titulo, /cancelada pela paciente/);
    assert.equal(await beneficioDaPaciente(admin, { orgId: ORG, clientId: "cli_1", agora }), null);
    assert.equal((await assinar(admin, { orgId: ORG, planoId: plano.id, clientId: "cli_1" })).ok, true, "pode assinar de novo depois");
  });

  it("aviso de pagamento que não é do clube segue como 'fora do app'", async () => {
    const admin = cenario();
    assert.equal((await cobrancaDaMensalidade(admin, { provedor: "simulado", aviso: { ref: "x", valor_pago: 10, cliente_ref: "cus_z" } })).erro, "nao_e_clube");
  });

  it("banco cancela, recusa ou não renova: atualiza e avisa, sem reabrir assinatura encerrada", async () => {
    const admin = cenario();
    const { plano } = await salvarPlano(admin, ORG, PLANO_DADOS);
    const { assinatura: a } = await assinar(admin, { orgId: ORG, planoId: plano.id, clientId: "cli_1" });
    await avisoAutorizacao(admin, { ref: a.provedor_autorizacao_id, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED" });
    assert.equal(admin.db.clube_assinaturas[0].status, "recusada");
    await avisoAutorizacao(admin, { ref: a.provedor_autorizacao_id, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED" });
    assert.equal(admin.db.clube_assinaturas[0].status, "recusada", "encerrada não reabre sozinha");

    const r2 = await assinar(admin, { orgId: ORG, planoId: plano.id, clientId: "cli_1" });
    await avisoAutorizacao(admin, { ref: r2.assinatura.provedor_autorizacao_id, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED" });
    await avisoAutorizacao(admin, { ref: r2.assinatura.provedor_autorizacao_id, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED", motivo: "REQUESTED_BY_PAYER_USER" });
    const s = admin.db.clube_assinaturas.find((x) => x.id === r2.assinatura.id);
    assert.equal(s.status, "cancelada");
    assert.equal(s.cancelada_por, "paciente");
    assert.match(admin.db.notificacoes.at(-1).mensagem, /app do banco/);
  });

  it("rodada diária: ativa sem pagamento há mais de 35 dias vira atraso (uma vez)", async () => {
    const admin = cenario();
    admin.db.clube_assinaturas.push(
      { id: "a1", org_id: ORG, client_id: "cli_1", status: "ativa", valor_mensal: 199, ultimo_pagamento_em: "2026-10-01T12:00:00Z" },
      { id: "a2", org_id: ORG, client_id: "cli_1", status: "ativa", valor_mensal: 199, ultimo_pagamento_em: "2026-12-01T12:00:00Z" }
    );
    const agora = new Date("2026-12-10T12:00:00Z");
    assert.equal((await conferirMensalidadesAtrasadas(admin, { agora })).atrasadas, 1);
    assert.equal((await conferirMensalidadesAtrasadas(admin, { agora })).atrasadas, 0);
    assert.equal(admin.db.clube_assinaturas[1].status, "ativa");
  });

  it("lançamento da mensalidade tem identidade própria (não se confunde com Pix comum)", () => {
    const l = lancamentoDoPix({ org_id: ORG, tipo: "clube", provedor: "asaas", provedor_ref: "pay_1", valor: 199, descricao: "Clube 2026-12", metodo: "boleto" }, { pago_em: "2026-12-10" });
    assert.deepEqual({ id: l.webhook_event_id, forma: l.forma_pagamento, ag: l.agenda_id, d: l.data }, { id: "clube:asaas:pay_1", forma: "boleto", ag: null, d: "2026-12-10" });
  });
});

/* ---------- Peças no lugar ---------- */
describe("Clube — peças no lugar", () => {
  it("SQL colar e migration iguais, com tabelas, checagens e índices únicos", () => {
    const colar = src("supabase/supabase-clube-assinatura-colar.sql");
    const mig = src("supabase/migrations/20261212100000_clube_assinatura.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), colar);
    for (const t of ["clube_planos", "clube_assinaturas", "clube_usos"]) assert.match(colar, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${t}`));
    assert.match(colar, /uq_clube_usos_agenda/);
    assert.match(colar, /uq_cobrancas_app_clube_ref/);
    assert.match(colar, /'pendente', 'ativa', 'atrasada', 'cancelada', 'recusada'/);
  });

  it("rotas, aviso do Asaas, rodada diária, baixa, ficha, configurações e portal", () => {
    const server = src("server.js");
    assert.match(server, /"\/api\/clube"/);
    assert.match(server, /"\/api\/clube-portal"/);
    const w = src("routes/pagamento-webhook.js");
    assert.match(w, /aviso\.tipo === "autorizacao"/);
    assert.match(w, /cobrancaDaMensalidade/);
    assert.match(w, /avisoAtraso/);
    assert.match(src("lib/pix-baixa.js"), /mensalidadePaga/);
    assert.match(src("routes/lembretes-auto.js"), /conferirMensalidadesAtrasadas/);
    const r = src("routes/clube.js");
    assert.match(r, /if \(nomeProv !== "simulado"\) return res\.status\(403\)/, "simular só no teste");
    assert.match(r, /SO_FINANCEIRO = new Set\(\["salvar_plano", "cancelar"\]\)/);
    const p = src("routes/clube-portal.js");
    assert.match(p, /aceite !== true/, "portal exige aceite");
    assert.match(p, /por: "paciente", clientId: client_id/, "paciente só cancela a própria");
    const ag = src("js/views/agenda.views.js");
    assert.match(ag, /montarClubeBaixa\(document\.getElementById\("baixaClubeWrap"\), item\)/);
    assert.match(ag, /const clube = pacoteId \? null : clubeNaBaixa\(valor\)/);
    assert.match(ag, /registrarClubeNaBaixa\(valor\)/);
    assert.match(src("dashboard.html"), /id="empresaClube"/);
    assert.match(src("js/views/empresa.views.js"), /montarClube\(document\.getElementById\("empresaClube"\)\)/);
    assert.match(src("js/views/cliente-perfil.views.js"), /montarClubeFicha\(document\.getElementById\("clienteClubeBox"\), currentClient\)/);
    assert.match(src("js/Client/portal.js"), /clube: \{\n\s+view: \(\) => import\("\.\/clube\.client\.js"\)/);
    assert.match(src("js/Client/dashboard.client.js"), /botaoClubeNoPainel/);
    assert.match(src("package.json"), /scripts\/test-lote132-clube-assinatura\.js/);
  });
});
