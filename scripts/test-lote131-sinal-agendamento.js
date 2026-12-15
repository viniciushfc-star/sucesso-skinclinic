/**
 * Lote 131 — Sinal por Pix no agendamento.
 * Banco em memória e provedor de teste ("simulado"): nada sai para a internet.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SINAL_MINIMO,
  calcularSinal,
  ehEntradaDeSinal,
  prazoDoSinal,
  restanteNaBaixa,
  seloDoSinal,
  sinalVencido,
  textoSinalParaPaciente,
} from "../js/utils/sinal-agendamento.js";
import { conferirSinaisAtrasados, gerarSinal, mensagemSinal, sinalPago } from "../lib/sinal-pix.js";
import { lancamentoDoPix } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { executarAcao } from "../lib/robo-atendimento.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* ---------- Banco em memória (o suficiente para estas consultas) ---------- */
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
      ilike() { return q; },
      order() { return q; },
      limit(n) { limite = n; return q; },
      async maybeSingle() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      async single() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      then(ok, err) { return q.run().then(ok, err); },
      async run() {
        const alvo = db[nome].filter((r) => filtros.every((f) => f(r)));
        if (op === "insert") {
          const linhas = (Array.isArray(dados) ? dados : [dados]).map((r) => ({ id: r.id || `id_${++seq}`, ...r }));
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
const AGORA = new Date("2026-12-10T12:00:00-03:00");

function cenario({ sinalAtivo = true, pct = 30, fixo = null, preco = 200, cpf = "52998224725", sinalStatus = null } = {}) {
  return bancoFalso({
    agenda_config: [{ org_id: ORG, sinal_ativo: sinalAtivo, sinal_percentual: pct, sinal_prazo_horas: 24 }],
    procedures: [{ id: "proc_1", org_id: ORG, name: "Limpeza de pele", valor_cobrado: preco, sinal_valor_fixo: fixo }],
    clients: [{ id: "cli_1", org_id: ORG, name: "Ana Souza", cpf, email: null }],
    agenda: [{ id: "ag_1", org_id: ORG, cliente_id: "cli_1", procedure_id: "proc_1", procedimento: "Limpeza de pele", data: "2026-12-15", hora: "14:00:00", cancelled_at: null, confirmed_at: null, sinal_status: sinalStatus }],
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
describe("Sinal — cálculo", () => {
  it("% do procedimento, arredondado em centavos", () => {
    assert.equal(calcularSinal({ precoProcedimento: 200, percentual: 30 }), 60);
    assert.equal(calcularSinal({ precoProcedimento: 199.9, percentual: 33 }), 65.97);
  });
  it("valor fixo do procedimento vence a %, sem passar do preço", () => {
    assert.equal(calcularSinal({ precoProcedimento: 200, percentual: 30, valorFixo: 50 }), 50);
    assert.equal(calcularSinal({ precoProcedimento: 40, percentual: 30, valorFixo: 80 }), 40);
    assert.equal(calcularSinal({ precoProcedimento: null, valorFixo: 50 }), 50);
  });
  it("sem preço e sem fixo não calcula; abaixo do mínimo sobe para o mínimo", () => {
    assert.equal(calcularSinal({ precoProcedimento: null, percentual: 30 }), null);
    assert.equal(calcularSinal({ precoProcedimento: 10, percentual: 10 }), SINAL_MINIMO);
    assert.equal(calcularSinal({ precoProcedimento: 3, percentual: 50 }), null);
  });
  it("prazo: horas configuradas, nunca depois de 2 h antes do horário, nunca menos de 30 min", () => {
    assert.equal(prazoDoSinal({ agora: AGORA, prazoHoras: 24, data: "2026-12-20", hora: "10:00" }), "2026-12-11T15:00:00.000Z");
    assert.equal(prazoDoSinal({ agora: AGORA, prazoHoras: 24, data: "2026-12-10", hora: "18:00" }), "2026-12-10T19:00:00.000Z");
    assert.equal(prazoDoSinal({ agora: AGORA, prazoHoras: 24, data: "2026-12-10", hora: "13:00" }), "2026-12-10T15:30:00.000Z");
  });
  it("vencido só quando pendente, com prazo passado e não cancelado", () => {
    const ag = { sinal_status: "pendente", sinal_prazo: "2026-12-10T14:00:00.000Z", cancelled_at: null };
    assert.equal(sinalVencido(ag, AGORA), true);
    assert.equal(sinalVencido({ ...ag, sinal_status: "pago" }, AGORA), false);
    assert.equal(sinalVencido({ ...ag, cancelled_at: "x" }, AGORA), false);
    assert.equal(sinalVencido({ ...ag, sinal_prazo: "2026-12-11T14:00:00.000Z" }, AGORA), false);
  });
  it("selo da agenda em português", () => {
    assert.equal(seloDoSinal({}), null);
    assert.deepEqual(seloDoSinal({ sinal_status: "pago", sinal_valor: 60 }), { texto: "Sinal pago R$ 60,00", classe: "is-pago" });
    assert.equal(seloDoSinal({ sinal_status: "sem_cpf" }).texto, "Sinal: falta o CPF");
    assert.equal(seloDoSinal({ sinal_status: "pendente", sinal_valor: 60, sinal_prazo: "2026-12-10T14:00:00.000Z" }, AGORA).texto, "Sinal atrasado R$ 60,00");
  });
  it("baixa lança só o restante; entrada do sinal é reconhecida", () => {
    assert.equal(restanteNaBaixa(200, 60), 140);
    assert.equal(restanteNaBaixa(50, 60), 0);
    assert.equal(ehEntradaDeSinal({ webhook_event_id: "sinal:asaas:pay_1" }), true);
    assert.equal(ehEntradaDeSinal({ webhook_event_id: "pix:asaas:pay_1" }), false);
  });
  it("mensagem à paciente: valor, prazo, desconto no dia e o código", () => {
    const t = textoSinalParaPaciente({ nome: "Ana Souza", clinica: "Clínica Bela", valor: 60, copiaECola: "000201XYZ", data: "2026-12-15", hora: "14:00:00", prazo: "2026-12-11T15:00:00.000Z" });
    assert.match(t, /^Olá, Ana!/);
    assert.match(t, /15\/12 às 14:00/);
    assert.match(t, /R\$ 60,00/);
    assert.match(t, /descontado no dia/);
    assert.match(t, /000201XYZ$/);
  });
});

/* ---------- Servidor ---------- */
describe("Sinal — gerar o Pix", () => {
  it("portal com sinal ligado: cria a cobrança tipo sinal e marca a agenda como pendente", async () => {
    const b = cenario();
    const r = await gerarSinal(b, { orgId: ORG, agendaId: "ag_1", origem: "portal", agora: AGORA });
    assert.equal(r.ok, true);
    assert.equal(r.valor, 60);
    assert.ok(r.cobranca.copia_e_cola.startsWith("000201"));
    const cob = b.db.cobrancas_app[0];
    assert.equal(cob.tipo, "sinal");
    assert.equal(cob.agenda_id, "ag_1");
    const ag = b.db.agenda[0];
    assert.equal(ag.sinal_status, "pendente");
    assert.equal(ag.sinal_valor, 60);
    assert.equal(ag.sinal_cobranca_id, cob.id);
    assert.equal(ag.sinal_prazo, "2026-12-11T15:00:00.000Z");
  });
  it("não cobra duas vezes: devolve o mesmo Pix enquanto vale", async () => {
    const b = cenario();
    const r1 = await gerarSinal(b, { orgId: ORG, agendaId: "ag_1", origem: "portal", agora: AGORA });
    const r2 = await gerarSinal(b, { orgId: ORG, agendaId: "ag_1", origem: "robo", agora: AGORA });
    assert.equal(r2.cobranca.id, r1.cobranca.id);
    assert.equal(b.db.cobrancas_app.length, 1);
  });
  it("sinal desligado: portal e robô não cobram; a recepção pode", async () => {
    const b = cenario({ sinalAtivo: false });
    assert.equal((await gerarSinal(b, { orgId: ORG, agendaId: "ag_1", origem: "portal" })).motivo, "sinal_desligado");
    assert.equal((await gerarSinal(b, { orgId: ORG, agendaId: "ag_1", origem: "recepcao", agora: AGORA })).ok, true);
  });
  it("recepção pode ajustar o valor; valor fixo do procedimento vale no online", async () => {
    const b = cenario();
    assert.equal((await gerarSinal(b, { orgId: ORG, agendaId: "ag_1", origem: "recepcao", valor: 80, agora: AGORA })).valor, 80);
    const c = cenario({ fixo: 45 });
    assert.equal((await gerarSinal(c, { orgId: ORG, agendaId: "ag_1", origem: "portal", agora: AGORA })).valor, 45);
  });
  it("Pix desligado, horário pago, cancelado ou sem preço: explica e não cobra", async () => {
    delete process.env.PAGAMENTO_PROVEDOR;
    assert.equal((await gerarSinal(cenario(), { orgId: ORG, agendaId: "ag_1" })).motivo, "pix_desligado");
    process.env.PAGAMENTO_PROVEDOR = "simulado";
    assert.equal((await gerarSinal(cenario({ sinalStatus: "pago" }), { orgId: ORG, agendaId: "ag_1" })).ja_pago, true);
    const b = cenario();
    b.db.agenda[0].cancelled_at = "2026-12-09T10:00:00Z";
    assert.equal((await gerarSinal(b, { orgId: ORG, agendaId: "ag_1" })).motivo, "cancelado");
    assert.equal((await gerarSinal(cenario({ preco: null }), { orgId: ORG, agendaId: "ag_1", origem: "portal" })).motivo, "sem_valor");
    assert.equal((await gerarSinal(cenario(), { orgId: "outra_org", agendaId: "ag_1" })).motivo, "agenda_nao_encontrada");
    assert.match(mensagemSinal("sem_cpf"), /CPF/);
    assert.match(mensagemSinal("falta_sql"), /supabase-sinal-agendamento-colar\.sql/);
  });
});

describe("Sinal — pagamento e prazo", () => {
  it("lançamento do sinal tem identidade própria (não vira a baixa do atendimento)", () => {
    const l = lancamentoDoPix({ tipo: "sinal", org_id: ORG, agenda_id: "ag_1", valor: 60, provedor: "asaas", provedor_ref: "pay_9", descricao: "Sinal — Limpeza de pele" });
    assert.equal(l.webhook_event_id, "sinal:asaas:pay_9");
    assert.equal(l.descricao, "Sinal recebido por Pix — Limpeza de pele");
    assert.equal(lancamentoDoPix({ org_id: ORG, valor: 10, provedor: "asaas", provedor_ref: "pay_9" }).webhook_event_id, "pix:asaas:pay_9");
  });
  it("Pix do sinal pago: financeiro recebe, horário fica pago e confirmado, clínica é avisada", async () => {
    const b = cenario();
    const r = await gerarSinal(b, { orgId: ORG, agendaId: "ag_1", origem: "portal", agora: AGORA });
    const cob = b.db.cobrancas_app.find((c) => c.id === r.cobranca.id);
    const baixa = await darBaixaPix(b, { provedor: "simulado", ref: cob.provedor_ref, valor_pago: 60, pago_em: "2026-12-10T13:00:00Z" });
    assert.equal(baixa.ok, true);
    assert.equal(b.db.financeiro[0].webhook_event_id, `sinal:simulado:${cob.provedor_ref}`);
    assert.equal(b.db.agenda[0].sinal_status, "pago");
    assert.ok(b.db.agenda[0].confirmed_at);
    assert.equal(b.db.notificacoes[0].titulo, "Sinal pago");
  });
  it("cobrança comum não mexe no sinal", async () => {
    const b = cenario();
    assert.equal(await sinalPago(b, { agenda_id: "ag_1", tipo: null }), false);
    assert.equal(b.db.agenda[0].sinal_status, null);
  });
  it("prazo vencido: vira atrasado e avisa uma vez; nada é cancelado", async () => {
    const b = cenario({ sinalStatus: "pendente" });
    b.db.agenda[0].sinal_prazo = "2026-12-10T14:00:00.000Z";
    const r1 = await conferirSinaisAtrasados(b, { agora: AGORA });
    const r2 = await conferirSinaisAtrasados(b, { agora: AGORA });
    assert.equal(r1.atrasados, 1);
    assert.equal(r2.atrasados, 0);
    assert.equal(b.db.agenda[0].sinal_status, "atrasado");
    assert.equal(b.db.agenda[0].cancelled_at, null);
    assert.equal(b.db.notificacoes.length, 1);
    assert.match(b.db.notificacoes[0].mensagem, /continua marcado/);
  });
});

/** Próxima terça com pelo menos 7 dias de folga (a data fixa 2026-12-15 virou passado). */
function proximaTercaComFolga() {
  const d = new Date(Date.now() + 7 * 86400000);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

describe("Sinal — robô do WhatsApp", () => {
  it("agenda e manda o Pix numa mensagem à parte; a IA não escreve valor nem código", async () => {
    const b = cenario();
    b.rpc = async (nome) => {
      if (nome === "list_public_busy_hours") return { data: [], error: null };
      if (nome === "create_public_appointment") return { data: "ag_1", error: null };
      return { data: null, error: null };
    };
    const r = await executarAcao(b, {
      orgId: ORG,
      acao: { tipo: "agendar", procedimento: "Limpeza de pele", data: proximaTercaComFolga(), hora: "14:00", nome: "Ana Souza" },
      telefone: "5511999990000",
      procedimentos: [{ id: "proc_1", name: "Limpeza de pele", duration_minutes: 60, valor_cobrado: 200 }],
    });
    assert.equal(r.agendou, true);
    assert.match(r.texto, /Não escreva valores nem códigos/);
    assert.doesNotMatch(r.texto, /R\$/);
    assert.match(r.anexo, /R\$ 60,00/);
    assert.match(r.anexo, /000201/);
  });
});

describe("Sinal — peças no lugar", () => {
  it("SQL colar e migration iguais, com as colunas e a checagem do status", () => {
    const colar = src("supabase/supabase-sinal-agendamento-colar.sql");
    const mig = src("supabase/migrations/20261211100000_sinal_agendamento.sql");
    assert.ok(mig.endsWith(colar));
    for (const c of ["sinal_ativo", "sinal_percentual", "sinal_prazo_horas", "sinal_valor_fixo", "sinal_status", "sinal_cobranca_id", "sinal_prazo", "agenda_sinal_status_check"]) assert.match(colar, new RegExp(c));
  });
  it("rotas, cron, tela da agenda, configurações, procedimento e portal", () => {
    assert.match(src("server.js"), /\/api\/sinal-portal/);
    assert.match(src("routes/pagamento-app.js"), /acao === "sinal"/);
    assert.match(src("routes/lembretes-auto.js"), /conferirSinaisAtrasados/);
    assert.match(src("lib/pix-baixa.js"), /sinalPago\(admin, cob\)/);
    const agenda = src("js/views/agenda.views.js");
    assert.match(agenda, /agendaPanelBtnSinal/);
    assert.match(src("js/utils/finalizar-atendimento.js"), /restanteNaBaixa\(depoisVale, sinal\)/);
    assert.match(src("js/services/financeiro.service.js"), /ehEntradaDeSinal/);
    assert.match(src("js/views/pagamento-conta-ficha.js"), /Sinal no agendamento/);
    assert.match(src("js/views/procedimento.views.js"), /procSinalFixo/);
    assert.match(src("js/Client/agenda.client.js"), /mostrarSinal\(agendaId, "gerar"\)/);
  });
});
