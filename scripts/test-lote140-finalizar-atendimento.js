/**
 * Lote 140 — "Finalizar atendimento" (relatório de usabilidade, item 15).
 * Um botão no painel do horário: (1) o que foi feito, (2) pagamento com o total já calculado.
 * O Pix da agenda cobra o valor certo e, quando cai, dá a mesma baixa da baixa manual.
 * Banco em memória e provedor de teste ("simulado"): nada sai para a internet.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  calcularTotalAtendimento,
  chaveLancamentoAtendimento,
  ehLancamentoDeAtendimento,
  passosVisiveis,
  rotuloBotaoFinal,
  situacaoDoAtendimento,
  textoDescontos,
  ROTULOS_LINHA,
} from "../js/utils/finalizar-atendimento.js";
import { proximaAcaoDoHorario } from "../js/utils/sala-espera.js";
import { normalizarPlano } from "../js/utils/clube-assinatura.js";
import { recursoDisponivel } from "../js/core/regiao.js";
import { calcularAtendimento, concluirAtendimento, gerarPixAtendimento, marcarAtendido, mensagemFinalizar } from "../lib/finalizar-atendimento.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* ---------- Banco em memória, com os índices únicos que contam ---------- */
const UNICOS = {
  financeiro: [["webhook_event_id"]],
  clube_usos: [["assinatura_id", "agenda_id"]],
  creditos_usos: [["credito_id", "agenda_id"]],
  vale_usos: [["vale_id", "agenda_id"]],
  package_consumptions: [["package_id", "agenda_id"]],
};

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
      delete() { op = "delete"; return q; },
      eq(c, v) { filtros.push((r) => r[c] === v); return q; },
      lt(c, v) { filtros.push((r) => r[c] != null && r[c] < v); return q; },
      gte(c, v) { filtros.push((r) => r[c] != null && r[c] >= v); return q; },
      is(c, v) { filtros.push((r) => (r[c] ?? null) === v); return q; },
      in(c, vs) { filtros.push((r) => vs.includes(r[c])); return q; },
      ilike() { return q; },
      order() { return q; },
      limit(n) { limite = n; return q; },
      async maybeSingle() { const r = await q.run(); return { data: r.data?.[0] || null, error: r.error }; },
      async single() { const r = await q.run(); return { data: r.data?.[0] || null, error: r.error }; },
      then(ok, err) { return q.run().then(ok, err); },
      async run() {
        const alvo = db[nome].filter((r) => filtros.every((f) => f(r)));
        if (op === "insert") {
          const linhas = (Array.isArray(dados) ? dados : [dados]).map((r) => ({ id: r.id || `${nome}_${++seq}`, created_at: r.created_at || new Date().toISOString(), ...r }));
          for (const l of linhas) {
            for (const cols of UNICOS[nome] || []) {
              if (cols.some((c) => l[c] == null)) continue;
              if (db[nome].some((x) => cols.every((c) => x[c] === l[c]))) {
                return { data: null, error: { message: "duplicate key value violates unique constraint", code: "23505" } };
              }
            }
          }
          db[nome].push(...linhas);
          return { data: linhas, error: null };
        }
        if (op === "update") {
          alvo.forEach((r) => Object.assign(r, dados));
          return { data: alvo, error: null };
        }
        if (op === "delete") {
          db[nome] = db[nome].filter((r) => !alvo.includes(r));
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
const AGORA = new Date("2026-12-10T15:00:00Z");
const VALE = "VP-2345-6789";

/**
 * Paciente com tudo: procedimento de R$ 200, sinal de R$ 30 pago, assinante do clube (10%),
 * crédito de indicação de R$ 20, vale de R$ 50 e um pacote de 3 sessões por R$ 300.
 */
function cenario({ sinal = 30, preco = 200 } = {}) {
  const plano = { id: "plano_1", org_id: ORG, ...normalizarPlano({ nome: "Clube Pele", valor_mensal: "199", beneficios: [], desconto_procedimentos_pct: 10, creditos_regra: "expira" }).plano };
  return bancoFalso({
    procedures: [{ id: "proc_1", org_id: ORG, name: "Limpeza de pele", valor_cobrado: preco }],
    clients: [{ id: "cli_1", org_id: ORG, name: "Ana Souza", cpf: "52998224725", email: null }],
    agenda: [{ id: "ag_1", org_id: ORG, cliente_id: "cli_1", procedure_id: "proc_1", procedimento: "Limpeza de pele", data: "2026-12-10", hora: "14:00:00", cancelled_at: null, sinal_status: sinal ? "pago" : null, sinal_valor: sinal || null, atendido_em: null, baixa_em: null }],
    clube_planos: [plano],
    clube_assinaturas: [{ id: "ass_1", org_id: ORG, plano_id: "plano_1", client_id: "cli_1", status: "ativa", created_at: "2026-11-01T00:00:00Z" }],
    clube_usos: [],
    creditos_paciente: [{ id: "cred_1", org_id: ORG, client_id: "cli_1", tipo: "valor", valor: 20, saldo: 20, status: "aberto", motivo: "indicou", created_at: "2026-11-02T00:00:00Z" }],
    creditos_usos: [],
    vales_presente: [{ id: "vale_1", org_id: ORG, codigo: VALE, tipo: "valor", valor: 50, saldo: 50, status: "ativo", validade: "2027-06-01", procedure_id: null }],
    vale_usos: [],
    client_packages: [{ id: "pac_1", org_id: ORG, client_id: "cli_1", nome_pacote: "3 limpezas", total_sessoes: 3, sessoes_utilizadas: 0, valor_pago: 300 }],
    package_consumptions: [],
    cobrancas_app: [],
    financeiro: [],
    notificacoes: [],
  });
}

const TUDO = { clube: "desconto", usar_credito: true, vale_codigo: VALE };
const entradas = (admin) => admin.db.financeiro.filter((f) => f.tipo === "entrada");
const contagem = (admin) => ({
  financeiro: entradas(admin).length,
  clube: admin.db.clube_usos.length,
  creditos: admin.db.creditos_usos.length,
  vale: admin.db.vale_usos.length,
  pacote: admin.db.package_consumptions.length,
  saldoVale: admin.db.vales_presente[0].saldo,
  saldoCredito: admin.db.creditos_paciente[0].saldo,
  sessoes: admin.db.client_packages[0].sessoes_utilizadas,
});

async function pagarPix(admin, cob, valor = cob.valor) {
  const linha = admin.db.cobrancas_app.find((c) => c.id === cob.id);
  return darBaixaPix(admin, { provedor: linha.provedor, ref: linha.provedor_ref, valor_pago: valor, pago_em: AGORA.toISOString() });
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

/* ---------- A conta ---------- */
describe("Finalizar atendimento — total com cada desconto", () => {
  const linha = (calc, chave) => calc.linhas.find((l) => l.chave === chave);

  it("sem desconto: o total é o procedimento + acréscimo", () => {
    const c = calcularTotalAtendimento({ valorProcedimento: 200, acrescimo: 25 });
    assert.equal(c.totalReceber, 225);
    assert.equal(c.valorLancar, 225);
    assert.deepEqual(c.linhas.map((l) => l.chave), ["procedimento", "acrescimo"]);
  });
  it("sinal pago: uma linha e só o restante", () => {
    const c = calcularTotalAtendimento({ valorProcedimento: 200, sinalPago: 30 });
    assert.equal(linha(c, "sinal").valor, -30);
    assert.equal(c.totalReceber, 170);
    // Sinal maior que a conta: nada a receber, nunca negativo.
    assert.equal(calcularTotalAtendimento({ valorProcedimento: 20, sinalPago: 30 }).totalReceber, 0);
  });
  it("clube: desconto do plano ou a sessão do mês zera", () => {
    const d = calcularTotalAtendimento({ valorProcedimento: 200, clube: { descontoPct: 10 } });
    assert.equal(linha(d, "clube").valor, -20);
    assert.equal(d.totalReceber, 180);
    const s = calcularTotalAtendimento({ valorProcedimento: 200, clube: { usarCredito: true } });
    assert.equal(s.totalReceber, 0);
    assert.equal(linha(s, "clube").credito, true);
  });
  it("crédito de indicação: em dinheiro e em %", () => {
    const v = calcularTotalAtendimento({ valorProcedimento: 200, creditos: [{ id: "c", tipo: "valor", saldo: 20, status: "aberto" }] });
    assert.equal(linha(v, "credito").valor, -20);
    assert.equal(v.totalReceber, 180);
    const p = calcularTotalAtendimento({ valorProcedimento: 200, creditos: [{ id: "p", tipo: "percentual", saldo: 15, status: "aberto" }] });
    assert.equal(p.totalReceber, 170);
  });
  it("vale: desconta até o que sobra", () => {
    const c = calcularTotalAtendimento({ valorProcedimento: 200, valeDesconto: 50, valeCodigo: VALE });
    assert.equal(linha(c, "vale").valor, -50);
    assert.equal(linha(c, "vale").codigo, VALE);
    assert.equal(c.totalReceber, 150);
    assert.equal(calcularTotalAtendimento({ valorProcedimento: 40, valeDesconto: 50 }).descontos.vale, 40, "vale maior que a conta não passa do valor");
  });
  it("pacote: a sessão já foi paga; cobra só o acréscimo (menos o sinal)", () => {
    const c = calcularTotalAtendimento({ valorProcedimento: 200, acrescimo: 40, sinalPago: 30, pacote: { id: "pac_1", valor_pago: 300, total_sessoes: 3 } });
    assert.equal(linha(c, "pacote").valor, -200);
    assert.equal(c.totalReceber, 10);
    assert.equal(c.valorLancar, 110, "o financeiro registra a sessão (100) + acréscimo − sinal, não o preço cheio");
    assert.equal(c.valorRecebido, 10);
    // Com pacote, clube, crédito e vale não entram.
    const tudo = calcularTotalAtendimento({ valorProcedimento: 200, pacote: { id: "pac_1", valor_pago: 300, total_sessoes: 3 }, clube: { descontoPct: 10 }, creditos: [{ id: "c", tipo: "valor", saldo: 20, status: "aberto" }], valeDesconto: 50 });
    assert.equal(tudo.descontos.clube + tudo.descontos.credito + tudo.descontos.vale, 0);
  });
  it("todos juntos, na ordem: clube → crédito → vale → sinal", () => {
    const c = calcularTotalAtendimento({
      valorProcedimento: 200,
      clube: { descontoPct: 10 },
      creditos: [{ id: "c", tipo: "valor", saldo: 20, status: "aberto" }],
      valeDesconto: 50,
      valeCodigo: VALE,
      sinalPago: 30,
    });
    assert.deepEqual(c.linhas.map((l) => [l.chave, l.valor]), [["procedimento", 200], ["clube", -20], ["credito", -20], ["vale", -50], ["sinal", -30]]);
    assert.equal(c.totalReceber, 80);
    assert.equal(c.depoisClube, 180);
    assert.equal(c.depoisCredito, 160);
    assert.match(textoDescontos(c), /clube R\$ 20,00; crédito de indicação R\$ 20,00; vale-presente R\$ 50,00; sinal de R\$ 30,00 já recebido/);
  });
  it("cada linha tem rótulo; o botão final diz se cobra Pix", () => {
    for (const k of ["procedimento", "acrescimo", "pacote", "clube", "credito", "vale", "sinal"]) assert.ok(ROTULOS_LINHA[k], k);
    assert.equal(rotuloBotaoFinal({ forma: "pix", pixAtivo: true, totalReceber: 80 }), "Finalizar e cobrar Pix");
    assert.equal(rotuloBotaoFinal({ forma: "pix", pixAtivo: false, totalReceber: 80 }), "Finalizar");
    assert.equal(rotuloBotaoFinal({ forma: "pix", pixAtivo: true, totalReceber: 0 }), "Finalizar");
    assert.equal(rotuloBotaoFinal({ forma: "dinheiro", pixAtivo: true, totalReceber: 80 }), "Finalizar");
  });
  it("o servidor faz a mesma conta com os dados dele", async () => {
    const admin = cenario();
    const r = await calcularAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO });
    assert.equal(r.ok, true);
    assert.equal(r.calc.totalReceber, 80);
    const semPreco = cenario({ preco: null });
    assert.equal((await calcularAtendimento(semPreco, { orgId: ORG, agendaId: "ag_1" })).motivo, "sem_valor");
    assert.equal((await calcularAtendimento(semPreco, { orgId: ORG, agendaId: "ag_1", escolhas: { valor_manual: 150 } })).calc.totalReceber, 120);
    const pacOutra = cenario();
    pacOutra.db.client_packages[0].client_id = "outra";
    assert.equal((await calcularAtendimento(pacOutra, { orgId: ORG, agendaId: "ag_1", escolhas: { pacote_id: "pac_1" } })).motivo, "pacote_invalido");
  });
});

/* ---------- Pix pela agenda ---------- */
describe("Finalizar atendimento — Pix pela agenda com descontos", () => {
  it("gera o Pix pelo total a receber e guarda a conta", async () => {
    const admin = cenario();
    const r = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, userId: "u_rec", agora: AGORA });
    assert.equal(r.ok, true);
    assert.equal(r.cobranca.valor, 80);
    const cob = admin.db.cobrancas_app[0];
    assert.equal(cob.tipo, "atendimento");
    assert.equal(cob.agenda_id, "ag_1");
    assert.equal(cob.detalhes.calculo.totalReceber, 80);
    assert.equal(cob.detalhes.escolhas.vale_codigo, VALE);
    assert.ok(admin.db.agenda[0].atendido_em, "gerar o Pix marca o horário como atendido");
    // Nada foi gasto ainda: só quando o Pix cair.
    assert.deepEqual(contagem(admin), { financeiro: 0, clube: 0, creditos: 0, vale: 0, pacote: 0, saldoVale: 50, saldoCredito: 20, sessoes: 0 });
  });

  it("quando o Pix cai, a baixa sai completa: financeiro, clube, crédito e vale", async () => {
    const admin = cenario();
    const { cobranca } = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA });
    const r = await pagarPix(admin, cobranca);
    assert.equal(r.ok, true);
    const [lanc] = entradas(admin);
    assert.equal(lanc.webhook_event_id, chaveLancamentoAtendimento("ag_1"));
    assert.ok(ehLancamentoDeAtendimento(lanc));
    assert.equal(lanc.valor, 80, "o sinal (30) não entra de novo");
    assert.equal(lanc.valor_recebido, 80);
    assert.equal(lanc.forma_pagamento, "pix");
    assert.equal(lanc.agenda_id, "ag_1");
    assert.match(lanc.descricao, /clube R\$ 20,00/);
    assert.deepEqual(contagem(admin), { financeiro: 1, clube: 1, creditos: 1, vale: 1, pacote: 0, saldoVale: 0, saldoCredito: 0, sessoes: 0 });
    assert.equal(admin.db.clube_usos[0].tipo, "desconto");
    assert.equal(admin.db.clube_usos[0].valor_desconto, 20);
    const cob = admin.db.cobrancas_app[0];
    assert.equal(cob.status, "pago");
    assert.equal(cob.financeiro_id, lanc.id);
    assert.ok(admin.db.agenda[0].baixa_em);
  });

  it("mesmo Pix de novo não gera outro; conta diferente troca o Pix antigo", async () => {
    const admin = cenario();
    const a = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA });
    const b = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA });
    assert.equal(b.reaproveitado, true);
    assert.equal(b.cobranca.id, a.cobranca.id);
    const c = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: { clube: "desconto" }, agora: AGORA });
    assert.equal(c.cobranca.valor, 150);
    assert.equal(admin.db.cobrancas_app.find((x) => x.id === a.cobranca.id).status, "cancelada");
  });

  it("descontos cobrem tudo: não gera Pix", async () => {
    const admin = cenario({ preco: 40, sinal: 0 });
    const r = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: { vale_codigo: VALE }, agora: AGORA });
    assert.equal(r.ok, false);
    assert.equal(r.motivo, "nada_a_cobrar");
    assert.match(mensagemFinalizar("nada_a_cobrar"), /Finalizar/);
  });
});

/* ---------- Nada conta duas vezes ---------- */
describe("Finalizar atendimento — aviso repetido e baixa manual", () => {
  it("webhook repetido: nada lança nem gasta de novo", async () => {
    const admin = cenario();
    const { cobranca } = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA });
    await pagarPix(admin, cobranca);
    const antes = contagem(admin);
    const r = await pagarPix(admin, cobranca);
    assert.equal(r.ok, true);
    assert.equal(r.ja_pago, true);
    assert.deepEqual(contagem(admin), antes);
  });

  it("dois avisos ao mesmo tempo: só um passa", async () => {
    const admin = cenario();
    const { cobranca } = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA });
    const rs = await Promise.all([pagarPix(admin, cobranca), pagarPix(admin, cobranca)]);
    assert.ok(rs.every((r) => r.ok));
    assert.deepEqual(contagem(admin), { financeiro: 1, clube: 1, creditos: 1, vale: 1, pacote: 0, saldoVale: 0, saldoCredito: 0, sessoes: 0 });
  });

  it("Pix pago e depois baixa manual: a manual diz que já foi feito", async () => {
    const admin = cenario();
    const { cobranca } = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA });
    await pagarPix(admin, cobranca);
    const antes = contagem(admin);
    const r = await concluirAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, forma: "dinheiro", agora: AGORA });
    assert.equal(r.ok, true);
    assert.equal(r.ja_feito, true);
    assert.deepEqual(contagem(admin), antes);
  });

  it("Pix gerado e baixa manual antes de pagar: o Pix deixa de valer; se pagar mesmo assim, entra sem descontos e avisa", async () => {
    const admin = cenario();
    const { cobranca } = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA });
    const m = await concluirAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, forma: "dinheiro", agora: AGORA });
    assert.equal(m.ok, true);
    assert.equal(m.ja_feito, undefined);
    assert.equal(admin.db.cobrancas_app[0].status, "cancelada");
    assert.equal(entradas(admin)[0].forma_pagamento, "dinheiro");
    assert.equal(entradas(admin)[0].valor, 80);
    const depoisManual = contagem(admin);
    assert.deepEqual(depoisManual, { financeiro: 1, clube: 1, creditos: 1, vale: 1, pacote: 0, saldoVale: 0, saldoCredito: 0, sessoes: 0 });

    const p = await pagarPix(admin, cobranca);
    assert.equal(p.ok, true);
    assert.equal(entradas(admin).length, 2, "o dinheiro que entrou aparece no financeiro");
    assert.match(entradas(admin)[1].webhook_event_id, /^pix:/);
    assert.equal(admin.db.clube_usos.length, 1, "o clube não é usado de novo");
    assert.equal(admin.db.vales_presente[0].saldo, 0);
    assert.equal(admin.db.creditos_usos.length, 1);
    assert.ok(admin.db.notificacoes.some((n) => n.titulo === "Pix pago depois da baixa"));
    // Aviso repetido desse Pix não duplica nem avisa de novo.
    await pagarPix(admin, cobranca);
    assert.equal(entradas(admin).length, 2);
    assert.equal(admin.db.notificacoes.filter((n) => n.titulo === "Pix pago depois da baixa").length, 1);
  });

  it("baixa manual duas vezes (outra aba): a segunda não faz nada", async () => {
    const admin = cenario();
    const a = await concluirAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, forma: "cartao_credito", agora: AGORA });
    const b = await concluirAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, forma: "cartao_credito", agora: AGORA });
    assert.equal(a.ok && !a.ja_feito, true);
    assert.equal(b.ja_feito, true);
    assert.deepEqual(contagem(admin), { financeiro: 1, clube: 1, creditos: 1, vale: 1, pacote: 0, saldoVale: 0, saldoCredito: 0, sessoes: 0 });
  });

  it("baixa antiga (sem a trava nova) também conta como feita", async () => {
    const admin = cenario();
    admin.db.financeiro.push({ id: "f_velho", org_id: ORG, tipo: "entrada", agenda_id: "ag_1", valor: 170, webhook_event_id: null });
    const r = await concluirAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, forma: "dinheiro", agora: AGORA });
    assert.equal(r.ja_feito, true);
    assert.equal((await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: TUDO, agora: AGORA })).motivo, "ja_feito");
    // O sinal no financeiro não é a baixa do atendimento.
    const s = cenario();
    s.db.financeiro.push({ id: "f_sinal", org_id: ORG, tipo: "entrada", agenda_id: "ag_1", valor: 30, webhook_event_id: "sinal:simulado:x" });
    assert.equal((await concluirAtendimento(s, { orgId: ORG, agendaId: "ag_1", forma: "dinheiro", agora: AGORA })).ja_feito, undefined);
  });

  it("sessão do pacote sai uma vez só, com o valor da sessão no financeiro", async () => {
    const admin = cenario();
    const esc = { pacote_id: "pac_1", acrescimo: 40, ...TUDO };
    const r = await concluirAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: esc, forma: "dinheiro", agora: AGORA });
    assert.equal(r.ok, true);
    const [lanc] = entradas(admin);
    assert.equal(lanc.valor, 110);
    assert.equal(lanc.valor_recebido, 10);
    assert.deepEqual(contagem(admin), { financeiro: 1, clube: 0, creditos: 0, vale: 0, pacote: 1, saldoVale: 50, saldoCredito: 20, sessoes: 1 });
    await concluirAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: esc, forma: "dinheiro", agora: AGORA });
    assert.equal(admin.db.client_packages[0].sessoes_utilizadas, 1);
    assert.equal(admin.db.package_consumptions.length, 1);
  });

  it("pacote pelo Pix: cobra o acréscimo e desconta a sessão quando cai", async () => {
    const admin = cenario({ sinal: 0 });
    const { cobranca } = await gerarPixAtendimento(admin, { orgId: ORG, agendaId: "ag_1", escolhas: { pacote_id: "pac_1", acrescimo: 40 }, agora: AGORA });
    assert.equal(cobranca.valor, 40);
    await pagarPix(admin, cobranca);
    await pagarPix(admin, cobranca);
    assert.equal(admin.db.client_packages[0].sessoes_utilizadas, 1);
    assert.equal(entradas(admin).length, 1);
    assert.equal(entradas(admin)[0].valor, 140);
  });
});

/* ---------- Só o passo 1 ---------- */
describe("Finalizar atendimento — só o passo 1 (cobrar depois)", () => {
  it("anotado sem baixa: 'atendido, aguardando pagamento' e o painel abre direto no pagamento", async () => {
    const admin = cenario();
    await marcarAtendido(admin, admin.db.agenda[0], AGORA);
    const ag = admin.db.agenda[0];
    assert.equal(ag.atendido_em, AGORA.toISOString());
    await marcarAtendido(admin, { ...ag }, new Date("2026-12-11T10:00:00Z"));
    assert.equal(admin.db.agenda[0].atendido_em, AGORA.toISOString(), "não sobrescreve");
    assert.equal(proximaAcaoDoHorario(ag).primary, "pagamento");
    assert.match(proximaAcaoDoHorario(ag).hint, /aguardando pagamento/);
    assert.equal(situacaoDoAtendimento(ag), "aguardando_pagamento");
    // Sem o SQL novo, o registro no prontuário já indica que foi anotado.
    assert.equal(proximaAcaoDoHorario({ started_at: "x", arrived_at: "x" }, { temRegistro: true }).primary, "pagamento");
    assert.equal(proximaAcaoDoHorario({ ...ag }, { temBaixa: true }).primary, null);
    assert.equal(situacaoDoAtendimento({ ...ag, baixa_em: "x" }), "pago");
    assert.equal(situacaoDoAtendimento({}), "aberto");
    // Ainda nada no financeiro.
    assert.equal(entradas(admin).length, 0);
  });

  it("tela: 'Salvar e receber depois' e o botão 'Receber pagamento' abre o passo 2", () => {
    const a = src("js/views/agenda.views.js");
    assert.match(a, /id="finSalvarDepois"/);
    assert.match(a, /salvarPassoFeito\(item, \{ podeFinanceiro, receberAgora: false \}\)/);
    assert.match(a, /await marcarAtendidoAgenda\(item\.id\)/);
    assert.match(a, /id="agendaPanelBtnFinalizar" data-passo="2">\$\{escapeHtml\(t\("Receber pagamento"\)\)\}/);
    assert.match(a, /openFinalizarAtendimento\(item, \{ passo: btnFinalizarEl\.dataset\.passo === "2" \? 2 : 1 \}\)/);
    // Um botão principal só: as janelas antigas saíram.
    assert.doesNotMatch(a, /agendaPanelBtnBaixa|agendaPanelBtnProtocolo|openDarBaixaModal/);
  });
});

/* ---------- Permissões ---------- */
describe("Finalizar atendimento — profissional sem financeiro", () => {
  it("vê só o passo 1", () => {
    assert.deepEqual(passosVisiveis({ podeFinanceiro: false }), [1]);
    assert.deepEqual(passosVisiveis({ podeFinanceiro: true }), [1, 2]);
    const a = src("js/views/agenda.views.js");
    assert.match(a, /const podeFinanceiro = await checkPermission\("financeiro:manage"\)/);
    assert.match(a, /if \(passo === 2 && podeFinanceiro\) return openPassoPagamento/);
    assert.match(a, /submitLabel: podeFinanceiro \? t\("Continuar para o pagamento"\) : t\("Salvar"\)/);
    assert.match(a, /\(podeFinanceiro \? `<button type="button" class="\$\{classe\}" id="agendaPanelBtnFinalizar" data-passo="2">/);
  });

  it("o servidor recusa conta, Pix e baixa sem permissão de financeiro; anotar é livre para a equipe", () => {
    const r = src("routes/finalizar-atendimento.js");
    assert.match(r, /const SO_FINANCEIRO = new Set\(\["calcular", "pix", "concluir"\]\)/);
    assert.match(r, /requireStaffAccess\(req, SO_FINANCEIRO\.has\(acao\) \? \{ permission: "financeiro:manage" \} : \{\}\)/);
    assert.match(src("server.js"), /\/api\/finalizar-atendimento/);
  });
});

/* ---------- Ligações ---------- */
describe("Finalizar atendimento — ligações", () => {
  it("webhook do Pix usa a baixa completa para o Pix do atendimento", () => {
    const p = src("lib/pix-baixa.js");
    assert.match(p, /cob\.tipo === TIPO_COBRANCA && cob\.agenda_id/);
    assert.match(p, /pixDoAtendimentoPago\(admin, cob,/);
    assert.match(p, /sinalPago\(admin, cob\)/, "o sinal continua igual");
  });

  it("Pix só no Brasil; 'Cobrar por Pix' avulso continua igual", () => {
    assert.equal(recursoDisponivel("pix", "BR"), true);
    assert.equal(recursoDisponivel("pix", "PT"), false);
    const a = src("js/views/agenda.views.js");
    assert.match(a, /const pixAtivo = !!pix\?\.pix_ativo && recursoDisponivel\("pix"\)/);
    assert.match(a, /FORMAS_PAGAMENTO\.filter\(\(\[v\]\) => v !== "pix" \|\| recursoDisponivel\("pix"\)\)/);
    assert.match(src("routes/pagamento-app.js"), /if \(acao === "pix"\) \{/);
    assert.match(src("js/views/cobranca-pix.js"), /export function abrirCobrancaPix/);
  });

  it("WhatsApp só no clique; nada sai do servidor", () => {
    assert.doesNotMatch(src("lib/finalizar-atendimento.js"), /whatsapp/i);
    assert.doesNotMatch(src("routes/finalizar-atendimento.js"), /whatsapp-send|sendWhatsapp/i);
    assert.match(src("js/views/agenda.views.js"), /\/\/ Só abre no clique: nada sai sozinho\.\n\s+wa\.href = `https:\/\/wa\.me\//);
  });

  it("passo 2: Descrição, valor recebido, data e simulação em 'Mais opções'", () => {
    const a = src("js/views/agenda.views.js");
    const pag = a.slice(a.indexOf("async function openPassoPagamento("), a.indexOf("() => enviarPassoPagamento()"));
    const mais = pag.slice(pag.indexOf('<details class="agenda-baixa-mais">'), pag.indexOf('<div class="fin-pix"'));
    for (const id of ["finDescricaoFin", "finValorRecebido", "finData", "baixaSimParcelas"]) assert.match(mais, new RegExp(`id="${id}"`), id);
    assert.ok(pag.indexOf('id="finConta"') < pag.indexOf('id="finForma"'), "total antes da forma de pagamento");
    const feito = a.slice(a.indexOf("async function openPassoFeito("), a.indexOf("() => salvarPassoFeito(item"));
    for (const id of ["finDescricao", "finProdutosList", "finProdutoLote", "finObservacao", "finFoto"]) assert.match(feito, new RegExp(`id="${id}"`), id);
    assert.match(a, /abrirCameraGuiada\(\{/);
  });

  it("lote do material vai até a baixa do estoque", () => {
    assert.match(src("js/services/protocolo-db.service.js"), /lote: p\.lote,/);
    assert.match(src("js/utils/estoque-previsto-real.js"), /\.\.\.\(lote \? \{ lote \} : \{\}\)/);
  });

  it("textos traduzidos; SQL colar e migration iguais", () => {
    const chaves = new Set(textos.map((r) => (Array.isArray(r) ? r[0] : r)));
    for (const t of ["Finalizar atendimento", "Receber pagamento", "Total a receber", "Finalizar e cobrar Pix", "Continuar para o pagamento", "Salvar e receber depois", "Reação ou efeito adverso", "Materiais e lotes usados", "Sessão do pacote (já paga)", "Atendido, aguardando pagamento."]) {
      assert.ok(chaves.has(t), t);
    }
    const colar = src("supabase/supabase-finalizar-atendimento-colar.sql");
    for (const c of ["atendido_em", "baixa_em", "detalhes"]) assert.match(colar, new RegExp(`ADD COLUMN IF NOT EXISTS ${c}`));
    const mig = src("supabase/migrations/20261218100000_finalizar_atendimento.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), colar);
  });
});
