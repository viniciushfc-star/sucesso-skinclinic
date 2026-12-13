/**
 * Lote 137 — Vale-presente e campanhas de mensagem.
 * Banco em memória, Asaas (fetch falso), aviso do portal e WhatsApp simulados:
 * nada sai para a internet.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  codigoValeValido,
  descontoDoVale,
  gerarCodigoVale,
  lancamentoDaVenda,
  linkVale,
  normalizarCodigoVale,
  normalizarConfigVale,
  normalizarVale,
  painelDosVales,
  situacaoVale,
  textoWhatsVale,
} from "../js/utils/vale-presente.js";
import {
  cabemHoje,
  canalDaPaciente,
  custoEstimado,
  filtrarPublico,
  inicioDoDiaBrasilia,
  montarMensagem,
  normalizarCampanha,
  normalizarFiltro,
  pedeSair,
  resultadoCampanha,
  statusDaMeta,
  textoParaModelo,
} from "../js/utils/campanhas.js";
import { cancelarVale, conferirVale, iniciarCompraLink, painelVales, usarVale, valePago, venderNaRecepcao, verLojaPublica, verValePublico } from "../lib/vale-presente.js";
import {
  atualizarStatusMeta,
  confirmarCampanha,
  detalheCampanha,
  marcarOptout,
  optoutPorTelefone,
  painelCampanhas,
  preferenciaCampanhas,
  previaCampanha,
  processarFilaCampanhas,
} from "../lib/campanhas.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { lancamentoDoPix } from "../lib/pagamento-provedor.js";
import { BOTAO_SAIR, MODELOS, definicoesModelos, mensagemCampanha } from "../lib/whatsapp-clinica.js";
import { processarAvisoMeta } from "../lib/robo-atendimento.js";
import { lerAvisoAsaas } from "../lib/asaas.js";
import { cifrar } from "../lib/cifra.js";
import textos from "../js/i18n/textos.js";
import campanhasPortal from "../routes/campanhas-portal.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* ---------- Banco em memória (com índices únicos) ---------- */
const UNICOS = {
  vales_presente: [["org_id", "codigo"], ["token"]],
  vale_usos: [["vale_id", "agenda_id"]],
  financeiro: [["webhook_event_id"]],
  campanha_envios: [["campanha_id", "client_id"]],
  vale_config: [["org_id"]],
  campanhas_config: [["org_id"]],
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
      upsert(row) { op = "upsert"; dados = row; return q; },
      update(row) { op = "update"; dados = row; return q; },
      delete() { op = "delete"; return q; },
      eq(c, v) { filtros.push((r) => r[c] === v); return q; },
      lt(c, v) { filtros.push((r) => r[c] != null && r[c] < v); return q; },
      lte(c, v) { filtros.push((r) => r[c] != null && r[c] <= v); return q; },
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
        if (op === "insert" || op === "upsert") {
          const linhas = (Array.isArray(dados) ? dados : [dados]).map((r) => ({ id: r.id || `${nome}_${++seq}`, created_at: r.created_at || new Date().toISOString(), ...r }));
          for (const l of linhas) {
            for (const cols of UNICOS[nome] || []) {
              if (cols.some((c) => l[c] == null)) continue;
              const igual = db[nome].find((x) => cols.every((c) => x[c] === l[c]));
              if (igual) {
                if (op === "upsert") { Object.assign(igual, l, { id: igual.id }); return { data: [igual], error: null }; }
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

const ORG = "11111111-1111-4111-8111-111111111111";
const AGORA = new Date("2026-12-10T15:00:00Z");
const HOJE = "2026-12-10";
const ENV_ASAAS = { ASAAS_AMBIENTE: "sandbox", ASAAS_WEBHOOK_TOKEN: "segredo-do-aviso-123", SEGREDOS_KEY: "chave-de-teste-com-32-caracteres!!" };

function cenarioVale({ pais = "BR", config = { venda_link_ativa: true, validade_dias: 180, valor_minimo: 50, valor_maximo: 1000 } } = {}) {
  return bancoFalso({
    organizations: [{ id: ORG, name: "Clínica Bella", pais, logo_url: null }],
    vale_config: config ? [{ org_id: ORG, ...config }] : [],
    procedures: [{ id: "proc_limpeza", org_id: ORG, name: "Limpeza de pele", valor_cobrado: 180 }, { id: "proc_peeling", org_id: ORG, name: "Peeling", valor_cobrado: 300 }],
    vales_presente: [],
    vale_usos: [],
    financeiro: [],
    cobrancas_app: [],
    notificacoes: [],
    contas_pagamento: [],
  });
}

let envAntes = {};
const guardarEnv = (...ks) => ks.forEach((k) => (envAntes[k] = process.env[k]));
const voltarEnv = () => {
  for (const [k, v] of Object.entries(envAntes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  envAntes = {};
};

/* =========================================================
   Vale-presente — regras
========================================================= */

describe("Vale-presente: regras", () => {
  it("código fácil de digitar e aceito com espaço, minúscula ou sem traço", () => {
    let i = 0;
    const seq = [0.01, 0.2, 0.4, 0.6, 0.8, 0.95, 0.33, 0.5];
    const c = gerarCodigoVale(() => seq[i++ % seq.length]);
    assert.ok(codigoValeValido(c), c);
    assert.doesNotMatch(c.slice(3), /[01OIL]/);
    assert.equal(normalizarCodigoVale(` ${c.toLowerCase().replace(/-/g, " ")} `), c);
    assert.equal(normalizarCodigoVale(c.replace(/-/g, "").slice(2)), c);
    assert.equal(normalizarCodigoVale("VP-1234"), "");
    assert.equal(normalizarCodigoVale("VP-0OIL-ABCD"), "");
  });

  it("confere o vale: nome de quem recebe, valor, procedimento, validade", () => {
    assert.equal(normalizarVale({ valor: 100 }, { hoje: HOJE }).ok, false, "sem quem recebe");
    assert.equal(normalizarVale({ valor: 0, para_nome: "Bia" }, { hoje: HOJE }).ok, false);
    const ok = normalizarVale({ valor: "150,50", para_nome: "  Bia  Lima ", de_nome: "Ana", mensagem: "Feliz aniversário!" }, { hoje: HOJE });
    assert.equal(ok.ok, true);
    assert.equal(ok.vale.valor, 150.5);
    assert.equal(ok.vale.saldo, 150.5);
    assert.equal(ok.vale.para_nome, "Bia Lima");
    assert.equal(ok.vale.validade, "2027-06-08", "padrão: 180 dias");
    assert.equal(normalizarVale({ valor: 100, para_nome: "Bia", validade: "2026-12-12" }, { hoje: HOJE }).ok, false, "menos de 7 dias");
    const proc = normalizarVale({ tipo: "procedimento", para_nome: "Bia" }, { hoje: HOJE, procedimento: { id: "p1", name: "Limpeza", valor_cobrado: 180 } });
    assert.equal(proc.vale.valor, 180, "preço do cadastro");
    assert.equal(proc.vale.procedure_id, "p1");
    assert.equal(normalizarVale({ tipo: "procedimento", para_nome: "Bia" }, { hoje: HOJE }).ok, false, "sem procedimento");
  });

  it("pelo link: só R$, dentro do mínimo e máximo, validade da clínica", () => {
    const cfg = { valor_minimo: 50, valor_maximo: 500, validade_dias: 90 };
    assert.equal(normalizarVale({ valor: 20, para_nome: "Bia" }, { config: cfg, origem: "link", hoje: HOJE }).ok, false);
    assert.equal(normalizarVale({ valor: 600, para_nome: "Bia" }, { config: cfg, origem: "link", hoje: HOJE }).ok, false);
    const r = normalizarVale({ valor: 100, para_nome: "Bia", validade: "2030-01-01" }, { config: cfg, origem: "link", hoje: HOJE });
    assert.equal(r.vale.validade, "2027-03-10", "quem compra não escolhe a validade");
    assert.equal(normalizarConfigVale({ valor_minimo: 900, valor_maximo: 100 }).ok, false);
    assert.equal(normalizarConfigVale({ validade_dias: 5 }).config.validade_dias, 30);
  });

  it("desconto: R$ aos poucos (o saldo fica); procedimento uma vez, só o dele", () => {
    const v = { tipo: "valor", status: "ativo", valor: 200, saldo: 200, validade: "2027-06-01" };
    const d1 = descontoDoVale(v, { valorAtendimento: 150, hoje: HOJE });
    assert.deepEqual([d1.desconto, d1.saldoDepois, d1.statusDepois], [150, 50, "ativo"]);
    const d2 = descontoDoVale({ ...v, saldo: 50 }, { valorAtendimento: 150, hoje: HOJE });
    assert.deepEqual([d2.desconto, d2.saldoDepois, d2.statusDepois], [50, 0, "usado"]);
    const p = { tipo: "procedimento", status: "ativo", valor: 180, saldo: 180, procedure_id: "p1", validade: "2027-06-01" };
    assert.equal(descontoDoVale(p, { valorAtendimento: 200, procedureId: "p2", hoje: HOJE }).motivo, "outro_procedimento");
    const dp = descontoDoVale(p, { valorAtendimento: 200, procedureId: "p1", precoProcedimento: 200, hoje: HOJE });
    assert.equal(dp.desconto, 200, "preço subiu: a clínica honra o procedimento");
    assert.equal(dp.statusDepois, "usado");
    assert.equal(descontoDoVale({ ...v, validade: "2026-12-01" }, { valorAtendimento: 100, hoje: HOJE }).motivo, "vencido");
    assert.equal(descontoDoVale({ ...v, status: "aguardando_pagamento" }, { valorAtendimento: 100, hoje: HOJE }).motivo, "nao_pago");
  });

  it("painel: vendidos, usados, em aberto, vencendo e vencidos", () => {
    const r = painelDosVales(
      [
        { status: "ativo", valor: 100, saldo: 100, validade: "2027-06-01" },
        { status: "ativo", valor: 200, saldo: 80, validade: "2026-12-30" },
        { status: "usado", valor: 150, saldo: 0, validade: "2027-01-01" },
        { status: "ativo", valor: 50, saldo: 50, validade: "2026-11-01" },
        { status: "aguardando_pagamento", valor: 300, saldo: 300, validade: "2027-06-01" },
        { status: "cancelado", valor: 90, saldo: 90, validade: "2027-06-01" },
      ],
      HOJE,
    );
    assert.equal(r.vendidos, 4);
    assert.equal(r.valorVendido, 500);
    assert.equal(r.usados, 1);
    assert.equal(r.abertos, 2);
    assert.equal(r.saldoAberto, 180);
    assert.equal(r.vencendo, 1);
    assert.equal(r.saldoVencendo, 80);
    assert.equal(r.vencidos, 1);
    assert.equal(r.aguardando, 1);
    assert.equal(situacaoVale({ status: "ativo", saldo: 0, validade: "2027-01-01" }, HOJE), "usado");
  });

  it("Financeiro: venda com identidade própria (vale:…), como o sinal", () => {
    const l = lancamentoDaVenda({ id: "v1", org_id: ORG, codigo: "VP-AAAA-BBBB", valor: 150, para_nome: "Bia" }, { forma: "dinheiro", data: HOJE });
    assert.equal(l.webhook_event_id, "vale:venda:v1");
    assert.equal(l.tipo, "entrada");
    assert.equal(l.agenda_id, null, "não é receita de atendimento");
    const pix = lancamentoDoPix({ tipo: "vale", org_id: ORG, valor: 120, provedor: "asaas", provedor_ref: "pay_7", descricao: "Vale-presente VP-AAAA-BBBB — Clínica" });
    assert.equal(pix.webhook_event_id, "vale:asaas:pay_7");
    assert.match(pix.descricao, /Vale-presente vendido pelo link/);
    assert.match(textoWhatsVale({ para_nome: "Bia Lima", de_nome: "Ana", clinica: "Clínica Bella", link: linkVale("https://app.x/", "tok") }), /^Oi, Bia! Você ganhou um vale-presente de Ana na Clínica Bella\. Veja aqui: https:\/\/app\.x\/vale\.html\?v=tok$/);
  });
});

/* =========================================================
   Vale-presente — servidor
========================================================= */

describe("Vale-presente: venda na recepção e resgate na baixa", () => {
  it("vende na recepção: vale ativo, código único e UMA entrada no Financeiro", async () => {
    const admin = cenarioVale();
    const r = await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 200, para_nome: "Bia", de_nome: "Ana" }, forma: "dinheiro", baseUrl: "https://app.x", agora: AGORA });
    assert.equal(r.ok, true, r.erro);
    assert.equal(r.vale.status, "ativo");
    assert.ok(codigoValeValido(r.vale.codigo));
    assert.match(r.link, /^https:\/\/app\.x\/vale\.html\?v=/);
    assert.equal(admin.db.financeiro.length, 1);
    assert.equal(admin.db.financeiro[0].valor, 200);
    assert.equal(admin.db.financeiro[0].forma_pagamento, "dinheiro");
    assert.equal(admin.db.vales_presente[0].financeiro_id, admin.db.financeiro[0].id);
  });

  it("código repetido: tenta outro", async () => {
    const admin = cenarioVale();
    let n = 0;
    const rnd = () => (n++ < 8 ? 0 : 0.5); // 1º código = 2º código, depois muda
    await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 100, para_nome: "A" }, agora: AGORA, rnd: () => 0 });
    const r = await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 100, para_nome: "B" }, agora: AGORA, rnd });
    assert.equal(r.ok, true);
    assert.notEqual(admin.db.vales_presente[0].codigo, admin.db.vales_presente[1].codigo);
  });

  it("fora do Brasil: não vende (Asaas e Pix são do Brasil)", async () => {
    const r = await venderNaRecepcao(cenarioVale({ pais: "MX" }), { orgId: ORG, input: { valor: 100, para_nome: "B" }, agora: AGORA });
    assert.equal(r.motivo, "so_brasil");
  });

  it("uso parcial: desconta, o saldo fica; a mesma baixa não gasta duas vezes", async () => {
    const admin = cenarioVale();
    const { vale } = await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 200, para_nome: "Bia" }, agora: AGORA });
    const cod = vale.codigo.toLowerCase().replace(/-/g, " ");
    const prev = await conferirVale(admin, { orgId: ORG, codigo: cod, valorAtendimento: 150, agora: AGORA });
    assert.deepEqual([prev.ok, prev.desconto, prev.saldo_depois], [true, 150, 50]);
    assert.equal(admin.db.vale_usos.length, 0, "a prévia não gasta");
    const u1 = await usarVale(admin, { orgId: ORG, codigo: cod, valorAtendimento: 150, agendaId: "ag_1", clientId: "cli_bia", agora: AGORA });
    assert.deepEqual([u1.ok, u1.desconto, u1.saldo, u1.status], [true, 150, 50, "ativo"]);
    const repetida = await usarVale(admin, { orgId: ORG, codigo: cod, valorAtendimento: 150, agendaId: "ag_1", agora: AGORA });
    assert.equal(repetida.ja_usado, true);
    assert.equal(admin.db.vales_presente[0].saldo, 50);
    const u2 = await usarVale(admin, { orgId: ORG, codigo: cod, valorAtendimento: 300, agendaId: "ag_2", agora: AGORA });
    assert.deepEqual([u2.desconto, u2.saldo, u2.status], [50, 0, "usado"]);
    const u3 = await usarVale(admin, { orgId: ORG, codigo: cod, valorAtendimento: 100, agendaId: "ag_3", agora: AGORA });
    assert.equal(u3.motivo, "usado");
    assert.equal(admin.db.financeiro.length, 1, "o resgate não vira receita de novo");
  });

  it("vale de procedimento: só para ele, uma vez", async () => {
    const admin = cenarioVale();
    const { vale } = await venderNaRecepcao(admin, { orgId: ORG, input: { tipo: "procedimento", procedure_id: "proc_limpeza", para_nome: "Bia" }, agora: AGORA });
    assert.equal(vale.valor, 180);
    assert.equal(vale.procedimento_nome, "Limpeza de pele");
    assert.equal((await usarVale(admin, { orgId: ORG, codigo: vale.codigo, valorAtendimento: 300, procedureId: "proc_peeling", agendaId: "a1", agora: AGORA })).motivo, "outro_procedimento");
    const ok = await usarVale(admin, { orgId: ORG, codigo: vale.codigo, valorAtendimento: 180, procedureId: "proc_limpeza", agendaId: "a2", agora: AGORA });
    assert.deepEqual([ok.desconto, ok.status], [180, "usado"]);
  });

  it("código errado, de outra clínica ou vencido: explica", async () => {
    const admin = cenarioVale();
    assert.equal((await conferirVale(admin, { orgId: ORG, codigo: "xx", valorAtendimento: 10 })).motivo, "codigo_invalido");
    assert.equal((await conferirVale(admin, { orgId: ORG, codigo: "VP-2345-6789", valorAtendimento: 10 })).motivo, "nao_encontrado");
    const { vale } = await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 100, para_nome: "B" }, agora: AGORA });
    assert.equal((await conferirVale(admin, { orgId: "outra", codigo: vale.codigo, valorAtendimento: 10 })).motivo, "nao_encontrado");
    assert.equal((await conferirVale(admin, { orgId: ORG, codigo: vale.codigo, valorAtendimento: 10, agora: new Date("2028-01-01T12:00:00Z") })).motivo, "vencido");
  });

  it("cancelar: só sem uso", async () => {
    const admin = cenarioVale();
    const { vale } = await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 100, para_nome: "B" }, agora: AGORA });
    await usarVale(admin, { orgId: ORG, codigo: vale.codigo, valorAtendimento: 30, agendaId: "a1", agora: AGORA });
    assert.equal((await cancelarVale(admin, { orgId: ORG, valeId: vale.id })).motivo, "tem_uso");
    const { vale: v2 } = await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 100, para_nome: "C" }, agora: AGORA });
    assert.equal((await cancelarVale(admin, { orgId: ORG, valeId: v2.id })).ok, true);
    assert.equal(admin.db.vales_presente.find((v) => v.id === v2.id).status, "cancelado");
  });
});

describe("Vale-presente: compra pelo link com Pix do Asaas (simulado)", () => {
  let fetchAntes;
  const chamadas = [];
  before(() => {
    guardarEnv("PAGAMENTO_PROVEDOR", "ASAAS_AMBIENTE", "ASAAS_WEBHOOK_TOKEN", "SEGREDOS_KEY");
    Object.assign(process.env, { PAGAMENTO_PROVEDOR: "asaas", ...ENV_ASAAS });
    fetchAntes = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const caminho = String(url).replace(/^https:\/\/[^/]+\/v3/, "");
      chamadas.push(`${init.method || "GET"} ${caminho}`);
      const corpo = init.body ? JSON.parse(init.body) : null;
      const resp = (j) => ({ ok: true, status: 200, json: async () => j });
      if (caminho.startsWith("/customers") && init.method === "POST") return resp({ id: "cus_9", cpf: corpo.cpfCnpj });
      if (caminho === "/payments" && init.method === "POST") return resp({ id: "pay_vale_1", invoiceUrl: "https://sandbox.asaas.com/i/pay_vale_1" });
      if (caminho === "/payments/pay_vale_1/pixQrCode") return resp({ payload: "00020126PIXVALE", encodedImage: "iVBORw0", expirationDate: "2026-12-11 23:59:59" });
      return { ok: false, status: 404, json: async () => ({ errors: [{ description: "não simulado" }] }) };
    };
  });
  after(() => {
    globalThis.fetch = fetchAntes;
    voltarEnv();
  });

  const comConta = () => {
    const admin = cenarioVale();
    admin.db.contas_pagamento.push({ org_id: ORG, ativo: true, provedor: "asaas", api_key_cifrada: cifrar("$aact_hmlg_teste", ENV_ASAAS) });
    return admin;
  };

  it("loja pública: mostra a clínica e os limites; desligada não vende", async () => {
    const l = await verLojaPublica(comConta(), ORG);
    assert.deepEqual([l.ativa, l.clinica, l.valor_minimo, l.valor_maximo], [true, "Clínica Bella", 50, 1000]);
    const off = cenarioVale({ config: { venda_link_ativa: false } });
    assert.equal((await verLojaPublica(off, ORG)).ativa, false);
    assert.equal((await iniciarCompraLink(off, { orgId: ORG, input: { valor: 100, para_nome: "B", comprador: { nome: "Ana Souza", cpf: "52998224725" } } })).motivo, "link_desligado");
  });

  it("sem CPF de quem paga ou sem conta Asaas: explica e não cria nada", async () => {
    const semConta = cenarioVale();
    assert.equal((await iniciarCompraLink(semConta, { orgId: ORG, input: { valor: 100, para_nome: "B", comprador: { nome: "Ana Souza", cpf: "52998224725" } } })).motivo, "sem_conta");
    const admin = comConta();
    assert.equal((await iniciarCompraLink(admin, { orgId: ORG, input: { valor: 100, para_nome: "B", comprador: { nome: "Ana Souza" } } })).motivo, "sem_cpf");
    assert.equal(admin.db.vales_presente.length, 0);
  });

  it("Pix gerado → Pix pago → vale emitido sozinho, uma entrada no Financeiro", async () => {
    const admin = comConta();
    const r = await iniciarCompraLink(admin, { orgId: ORG, input: { valor: 250, para_nome: "Bia", de_nome: "Ana", mensagem: "Para você relaxar", comprador: { nome: "Ana Souza", cpf: "529.982.247-25", email: "ana@x.com" } }, agora: AGORA });
    assert.equal(r.ok, true, r.erro || r.motivo);
    assert.equal(r.cobranca.copia_e_cola, "00020126PIXVALE");
    assert.ok(chamadas.includes("POST /payments"));
    const cob = admin.db.cobrancas_app[0];
    assert.deepEqual([cob.tipo, cob.provedor, cob.provedor_ref, cob.vale_id], ["vale", "asaas", "pay_vale_1", admin.db.vales_presente[0].id]);
    // Antes de pagar: a página não mostra o código.
    const antes = await verValePublico(admin, r.token, { agora: AGORA });
    assert.deepEqual([antes.pago, antes.codigo, antes.para_nome], [false, null, "Bia"]);
    assert.equal(admin.db.financeiro.length, 0);
    // Aviso do Asaas (pagamento recebido).
    const aviso = lerAvisoAsaas({ headers: { "asaas-access-token": ENV_ASAAS.ASAAS_WEBHOOK_TOKEN }, body: { event: "PAYMENT_RECEIVED", payment: { id: "pay_vale_1", value: 250, paymentDate: "2026-12-10" } } }, ENV_ASAAS);
    assert.equal(aviso.pago, true);
    const b1 = await darBaixaPix(admin, { provedor: "asaas", ref: aviso.ref, valor_pago: aviso.valor_pago, pago_em: aviso.pago_em });
    assert.equal(b1.ok, true);
    const v = admin.db.vales_presente[0];
    assert.equal(v.status, "ativo");
    assert.equal(v.financeiro_id, b1.financeiro_id);
    assert.equal(admin.db.financeiro.length, 1);
    assert.equal(admin.db.financeiro[0].webhook_event_id, "vale:asaas:pay_vale_1");
    assert.ok(admin.db.notificacoes.some((n) => /vendido pelo link/.test(n.titulo)));
    // Aviso repetido: não lança de novo.
    const b2 = await darBaixaPix(admin, { provedor: "asaas", ref: "pay_vale_1", valor_pago: 250 });
    assert.equal(b2.ja_pago, true);
    assert.equal(admin.db.financeiro.length, 1);
    assert.equal(await valePago(admin, { ...cob, tipo: "vale" }), false, "já emitido: nada muda");
    const depois = await verValePublico(admin, r.token, { agora: AGORA });
    assert.equal(depois.pago, true);
    assert.equal(depois.codigo, v.codigo);
    // E já serve na baixa.
    assert.equal((await usarVale(admin, { orgId: ORG, codigo: v.codigo, valorAtendimento: 100, agendaId: "a1", agora: AGORA })).saldo, 150);
  });

  it("painel da clínica: números e link de cada vale", async () => {
    const admin = comConta();
    await venderNaRecepcao(admin, { orgId: ORG, input: { valor: 100, para_nome: "B" }, agora: AGORA });
    const p = await painelVales(admin, ORG, { baseUrl: "https://app.x", agora: AGORA });
    assert.equal(p.ok, true);
    assert.equal(p.resumo.vendidos, 1);
    assert.equal(p.no_brasil, true);
    assert.match(p.vales[0].link, /vale\.html\?v=/);
  });
});

/* =========================================================
   Campanhas — regras
========================================================= */

const agendaBase = [
  // Ana: última baixa em março (sumida), fez limpeza.
  { id: "a1", cliente_id: "ana", data: "2026-03-01", status: "released", procedure_id: "proc_limpeza", created_at: "2026-02-20T10:00:00Z" },
  // Bia: veio em novembro (não sumida), fez peeling.
  { id: "a2", cliente_id: "bia", data: "2026-11-20", status: "released", procedure_id: "proc_peeling", created_at: "2026-11-10T10:00:00Z" },
  // Carla: sumida, mas já tem horário marcado no futuro.
  { id: "a3", cliente_id: "carla", data: "2026-01-10", status: "released", procedure_id: "proc_limpeza", created_at: "2026-01-01T10:00:00Z" },
  { id: "a4", cliente_id: "carla", data: "2026-12-20", status: "scheduled", created_at: "2026-12-01T10:00:00Z" },
];
const clientesBase = [
  { id: "ana", name: "Ana Souza", phone: "11988887777", birth_date: "1990-12-05" },
  { id: "bia", name: "Bia Lima", phone: "11977776666", birth_date: "1988-07-15" },
  { id: "carla", name: "Carla Dias", phone: "", birth_date: "1992-12-20" },
  { id: "duda", name: "Duda Reis", phone: "11966665555", birth_date: "1995-12-01", campanhas_optout: true },
];

describe("Campanhas: regras", () => {
  it("filtros simples que se somam; quem pediu para sair fica de fora", () => {
    const base = { clientes: clientesBase, agenda: agendaBase, hoje: AGORA };
    const ids = (f, extra = {}) => filtrarPublico({ ...base, ...extra, filtro: f }).lista.map((c) => c.id).sort();
    assert.deepEqual(ids({}), ["ana", "bia", "carla"], "sem filtro: todas, menos quem saiu");
    assert.equal(filtrarPublico({ ...base, filtro: {} }).fora.optout, 1);
    assert.deepEqual(ids({ sumidas_dias: 90 }), ["ana"], "Carla tem horário marcado");
    assert.deepEqual(ids({ aniversario_mes: 12 }), ["ana", "carla"]);
    assert.deepEqual(ids({ procedure_id: "proc_limpeza" }), ["ana", "carla"]);
    assert.deepEqual(ids({ procedure_id: "proc_limpeza", aniversario_mes: 12, sumidas_dias: 90 }), ["ana"]);
    assert.deepEqual(ids({ clube: "assinantes" }, { assinantes: new Set(["bia"]) }), ["bia"]);
    assert.deepEqual(ids({ clube: "nao_assinantes" }, { assinantes: new Set(["bia"]) }), ["ana", "carla"]);
    assert.deepEqual(ids({ origem: "instagram" }, { origens: new Map([["carla", "instagram"], ["bia", "google"]]) }), ["carla"]);
    assert.deepEqual(normalizarFiltro({ sumidas_dias: "3", aniversario_mes: 13, origem: "tiktok", clube: "x" }), { sumidas_dias: 15 });
  });

  it("mensagem com o primeiro nome; para o modelo da Meta vira uma linha", () => {
    assert.equal(montarMensagem("Oi, {nome}! Saudade na {nome_clinica}.", { nome: "Ana Souza", clinica: "Bella" }), "Oi, Ana! Saudade na Bella.");
    assert.equal(montarMensagem("Oi {nome_cliente}", { nome: "Bia Lima" }), "Oi Bia");
    assert.equal(textoParaModelo("linha 1\n\nlinha 2\tfim     x"), "linha 1 linha 2 fim   x");
    assert.equal(normalizarCampanha({ nome: "", mensagem: "Olá olá olá" }).ok, false);
    assert.equal(normalizarCampanha({ nome: "X", mensagem: "curta" }).ok, false);
    assert.equal(normalizarCampanha({ nome: "X", mensagem: "Mensagem longa o bastante" }).campanha.usar_whatsapp, false, "WhatsApp só se marcar");
  });

  it("canal: portal (grátis) > WhatsApp oficial > no clique", () => {
    assert.equal(canalDaPaciente({ usarPortal: true, temPortal: true, usarWhatsapp: true, whatsappOk: true, telefoneOk: true }).canal, "portal");
    assert.equal(canalDaPaciente({ usarPortal: true, temPortal: false, usarWhatsapp: true, whatsappOk: true, telefoneOk: true }).canal, "whatsapp");
    assert.deepEqual(canalDaPaciente({ usarWhatsapp: true, whatsappOk: true, telefoneOk: true, emSilencio: true }), { canal: "clique", motivo: "silencio" });
    assert.deepEqual(canalDaPaciente({ usarWhatsapp: true, whatsappOk: false, telefoneOk: true }), { canal: "clique", motivo: "sem_whatsapp_oficial" });
    assert.equal(canalDaPaciente({ usarPortal: false, temPortal: true }).canal, "clique");
  });

  it("custo estimado, limite do dia e pedido para sair", () => {
    assert.equal(custoEstimado(37, 0.4), 14.8);
    assert.equal(cabemHoje(95, 100), 5);
    assert.equal(cabemHoje(120, 100), 0);
    assert.equal(inicioDoDiaBrasilia(new Date("2026-12-10T02:00:00Z")), "2026-12-09T03:00:00.000Z", "23h em Brasília ainda é dia 9");
    for (const s of ["SAIR", "sair.", "Não quero receber", "nao quero mais receber", BOTAO_SAIR, "Parar"]) assert.ok(pedeSair(s), s);
    for (const s of ["cancelar", "quero marcar", "sair amanhã cedo?"]) assert.ok(!pedeSair(s), s);
  });

  it("resultado: enviadas, entregues e quem marcou horário em até 14 dias", () => {
    const envios = [
      { client_id: "ana", canal: "whatsapp", status: "lida", enviada_em: "2026-12-01T12:00:00Z", entregue_em: "2026-12-01T12:01:00Z", lida_em: "2026-12-01T13:00:00Z" },
      { client_id: "bia", canal: "portal", status: "enviada", enviada_em: "2026-12-01T12:00:00Z" },
      { client_id: "carla", canal: "clique", status: "pendente" },
      { client_id: "duda", canal: "whatsapp", status: "falhou", enviada_em: "2026-12-01T12:00:00Z" },
    ];
    const agenda = [
      { cliente_id: "ana", created_at: "2026-12-05T10:00:00Z" },
      { cliente_id: "bia", created_at: "2026-12-20T10:00:00Z" }, // depois de 14 dias
      { cliente_id: "ana", created_at: "2026-12-06T10:00:00Z", cancelled_at: "x" },
    ];
    const r = resultadoCampanha(envios, agenda);
    assert.deepEqual([r.total, r.enviadas, r.entregues, r.lidas, r.pendentes, r.falharam, r.agendaram], [4, 2, 1, 1, 1, 1, 1]);
    assert.equal(r.taxaAgendamento, 50);
    assert.equal(statusDaMeta({ status: "delivered" }), "entregue");
    assert.equal(statusDaMeta({ status: "read" }), "lida");
  });
});

/* =========================================================
   Campanhas — servidor
========================================================= */

const CONEXAO_OK = { org_id: ORG, ativo: true, phone_number_id: "PN1", token_cifrado: "v1:x", modelos_status: { campanha: "APPROVED" } };

function cenarioCampanha({ pais = "BR", conexao = CONEXAO_OK, limite = 100 } = {}) {
  return bancoFalso({
    organizations: [{ id: ORG, name: "Clínica Bella", pais }],
    campanhas_config: [{ org_id: ORG, limite_diario: limite, custo_whatsapp: 0.4 }],
    clients: clientesBase.map((c) => ({ ...c, org_id: ORG, campanhas_optout: !!c.campanhas_optout })),
    agenda: agendaBase.map((a) => ({ ...a, org_id: ORG })),
    portal_push_inscricoes: [{ org_id: ORG, client_id: "bia", endpoint: "https://push/x" }],
    client_events: [],
    clube_assinaturas: [],
    whatsapp_conexoes: conexao ? [conexao] : [],
    campanhas: [],
    campanha_envios: [],
    notificacoes: [],
  });
}

function depsFalsos() {
  const push = [];
  const whats = [];
  let n = 0;
  return {
    push,
    whats,
    deps: {
      baseUrl: "https://app.x",
      mensagemCampanha,
      enviarPush: async (admin, { clientId, aviso }) => {
        push.push({ clientId, aviso });
        return { enviados: 1 };
      },
      enviarWhats: async ({ corpo }) => {
        whats.push(corpo);
        return { sent: true, id: `wamid.${++n}` };
      },
    },
  };
}

const ENTRADA = { nome: "Volta de dezembro", mensagem: "Oi, {nome}! Sentimos sua falta na {nome_clinica}.\nMarque seu horário.", filtro: {}, usar_portal: true, usar_whatsapp: true };

describe("Campanhas: prévia, confirmação e envio", () => {
  it("prévia: mostra a lista, o canal e o custo; não envia nada", async () => {
    const admin = cenarioCampanha();
    const p = await previaCampanha(admin, { orgId: ORG, input: ENTRADA, agora: AGORA });
    assert.equal(p.ok, true, p.erro);
    assert.equal(p.total, 3);
    const canal = Object.fromEntries(p.pessoas.map((x) => [x.client_id, x.canal]));
    assert.deepEqual(canal, { ana: "whatsapp", bia: "portal", carla: "clique" });
    assert.equal(p.fora.optout, 1);
    assert.equal(p.custo_estimado, 0.4);
    assert.equal(p.whatsapp.cabem_hoje, 100);
    assert.match(p.exemplo, /^Oi, Ana! Sentimos sua falta na Clínica Bella\./);
    assert.equal(admin.db.campanhas.length, 0);
    assert.equal(admin.db.campanha_envios.length, 0);
  });

  it("nada sai sem a lista confirmada; só quem foi marcado recebe", async () => {
    const admin = cenarioCampanha();
    const f = depsFalsos();
    assert.equal((await confirmarCampanha(admin, { orgId: ORG, input: ENTRADA, agora: AGORA, deps: f.deps })).motivo, "lista_vazia");
    const r = await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, client_ids: ["ana", "bia", "duda"] }, agora: AGORA, deps: f.deps });
    assert.equal(r.ok, true, r.erro);
    assert.equal(r.total, 2, "Carla desmarcada; Duda pediu para sair (mesmo marcada)");
    assert.equal(f.push.length, 1);
    assert.equal(f.push[0].clientId, "bia");
    assert.match(f.push[0].aviso.body, /^Oi, Bia!/);
    assert.equal(f.whats.length, 1);
    const corpo = f.whats[0];
    assert.equal(corpo.to, "5511988887777");
    assert.equal(corpo.template.name, MODELOS.campanha);
    assert.doesNotMatch(corpo.template.components[0].parameters[2].text, /\n/, "a Meta não aceita quebra de linha");
    const camp = admin.db.campanhas[0];
    assert.equal(camp.status, "concluida");
    assert.equal(camp.custo_estimado, 0.4);
    const ana = admin.db.campanha_envios.find((e) => e.client_id === "ana");
    assert.deepEqual([ana.status, ana.meta_id], ["enviada", "wamid.1"]);
  });

  it("ninguém recebe a mesma campanha duas vezes (rodar a fila de novo não reenvia)", async () => {
    const admin = cenarioCampanha();
    const f = depsFalsos();
    const r = await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, client_ids: ["ana", "bia"] }, agora: AGORA, deps: f.deps });
    await processarFilaCampanhas(admin, { agora: AGORA, deps: f.deps });
    assert.equal(f.whats.length + f.push.length, 2);
    const dup = await admin.from("campanha_envios").insert({ org_id: ORG, campanha_id: r.campanha_id, client_id: "ana", canal: "whatsapp", status: "pendente" });
    assert.match(dup.error.message, /duplicate/);
  });

  it("limite por dia: o que passa fica pendente e sai no dia seguinte pelo robô", async () => {
    const admin = cenarioCampanha({ limite: 1 });
    admin.db.clients.find((c) => c.id === "carla").phone = "11955554444";
    admin.db.portal_push_inscricoes = [];
    const f = depsFalsos();
    const r = await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, client_ids: ["ana", "bia", "carla"] }, agora: AGORA, deps: f.deps });
    assert.equal(r.envio.whatsapp, 1);
    assert.equal(r.envio.adiadas, 2);
    assert.equal(admin.db.campanhas[0].status, "enviando");
    // Mesmo dia: nada mais sai.
    await processarFilaCampanhas(admin, { agora: new Date("2026-12-10T20:00:00Z"), deps: f.deps });
    assert.equal(f.whats.length, 1);
    // Dia seguinte: sai mais uma.
    await processarFilaCampanhas(admin, { agora: new Date("2026-12-11T12:00:00Z"), deps: f.deps });
    assert.equal(f.whats.length, 2);
  });

  it("fora do Brasil: sem WhatsApp oficial (Meta +55), portal continua; o resto vai para o clique", async () => {
    const admin = cenarioCampanha({ pais: "PT" });
    const p = await previaCampanha(admin, { orgId: ORG, input: ENTRADA, agora: AGORA });
    assert.equal(p.whatsapp.ok, false);
    assert.equal(p.whatsapp.motivo, "so_brasil");
    assert.equal(p.contagem.whatsapp, 0);
    assert.equal(p.contagem.portal, 1);
  });

  it("modelo de campanha não aprovado ou silêncio do WhatsApp: vai para o clique", async () => {
    const semModelo = cenarioCampanha({ conexao: { ...CONEXAO_OK, modelos_status: { campanha: "PENDING" } } });
    const p = await previaCampanha(semModelo, { orgId: ORG, input: ENTRADA, agora: AGORA });
    assert.equal(p.pessoas.find((x) => x.client_id === "ana").motivo, "sem_whatsapp_oficial");
    const silencio = cenarioCampanha();
    silencio.db.client_events.push({ org_id: ORG, client_id: "ana", event_type: "whatsapp_silencio", description: "whatsapp_silencio:on", created_at: "2026-12-09T10:00:00Z" });
    const p2 = await previaCampanha(silencio, { orgId: ORG, input: ENTRADA, agora: AGORA });
    assert.deepEqual(p2.pessoas.find((x) => x.client_id === "ana"), { client_id: "ana", nome: "Ana Souza", telefone: "5511988887777", canal: "clique", motivo: "silencio" });
  });

  it("lista do clique: mensagem pronta, marca como enviada; sair (LGPD) tira das próximas", async () => {
    const admin = cenarioCampanha({ conexao: null });
    const f = depsFalsos();
    const r = await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, usar_portal: false, client_ids: ["ana", "bia"] }, agora: AGORA, deps: f.deps });
    assert.equal(f.whats.length + f.push.length, 0, "sem canal automático: nada sai sozinho");
    const d = await detalheCampanha(admin, { orgId: ORG, campanhaId: r.campanha_id });
    const ana = d.envios.find((e) => e.client_id === "ana");
    assert.equal(ana.canal, "clique");
    assert.match(ana.mensagem, /^Oi, Ana!/);
    await marcarOptout(admin, { orgId: ORG, clientId: "bia", sair: true, agora: AGORA });
    assert.equal(admin.db.campanha_envios.find((e) => e.client_id === "bia").status, "pulada");
    const p = await previaCampanha(admin, { orgId: ORG, input: ENTRADA, agora: AGORA });
    assert.ok(!p.pessoas.some((x) => x.client_id === "bia"));
  });

  it("aviso da Meta: entregue/lida atualiza o resultado; agendou em 14 dias conta", async () => {
    const admin = cenarioCampanha();
    const f = depsFalsos();
    await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, client_ids: ["ana"] }, agora: AGORA, deps: f.deps });
    const n = await atualizarStatusMeta(admin, [{ id: "wamid.1", status: "delivered", timestamp: "1765378800" }, { id: "wamid.999", status: "delivered" }]);
    assert.equal(n, 1);
    await atualizarStatusMeta(admin, [{ id: "wamid.1", status: "read", timestamp: "1765382400" }]);
    admin.db.agenda.push({ id: "novo", org_id: ORG, cliente_id: "ana", data: "2026-12-18", created_at: new Date(AGORA.getTime() + 3 * 86400000).toISOString() });
    const p = await painelCampanhas(admin, ORG);
    const res = p.campanhas[0].resultado;
    assert.deepEqual([res.enviadas, res.entregues, res.lidas, res.agendaram], [1, 1, 1, 1]);
  });
});

describe("Campanhas: a paciente sai ou volta pelo portal e pela ficha (LGPD)", () => {
  const resFalsa = () => {
    const r = { status: 0, corpo: null, headers: {} };
    r.status = (c) => ((r.code = c), r);
    r.json = (j) => ((r.corpo = j), r);
    r.setHeader = (k, v) => (r.headers[k] = v);
    return r;
  };
  const comSessao = () => {
    const admin = cenarioCampanha();
    admin.rpc = async (nome, { p_token }) => (nome === "get_client_session_by_token" && p_token === "tok-ana" ? { data: [{ client_id: "ana", org_id: ORG }], error: null } : { data: [], error: null });
    return admin;
  };

  it("portal: vê, desliga e liga de novo; sem sessão não entra", async () => {
    const admin = comSessao();
    let res = resFalsa();
    await campanhasPortal({ method: "POST", body: { token: "tok-ana", acao: "ver" } }, res, { admin });
    assert.deepEqual([res.code, res.corpo.receber], [200, true]);
    res = resFalsa();
    await campanhasPortal({ method: "POST", body: { token: "tok-ana", acao: "salvar", receber: false } }, res, { admin });
    assert.equal(res.corpo.receber, false);
    assert.equal(admin.db.clients.find((c) => c.id === "ana").campanhas_optout, true);
    const p = await previaCampanha(admin, { orgId: ORG, input: ENTRADA, agora: AGORA });
    assert.ok(!p.pessoas.some((x) => x.client_id === "ana"), "saiu do grupo");
    res = resFalsa();
    await campanhasPortal({ method: "POST", body: { token: "tok-ana", acao: "salvar", receber: true } }, res, { admin });
    assert.equal(res.corpo.receber, true);
    res = resFalsa();
    await campanhasPortal({ method: "POST", body: { token: "outro", acao: "salvar", receber: false } }, res, { admin });
    assert.equal(res.code, 401);
    assert.equal(admin.db.clients.find((c) => c.id === "ana").campanhas_optout, false);
  });

  it("ficha: mostra quando saiu; a equipe marca e desmarca; outra clínica não vê", async () => {
    const admin = cenarioCampanha();
    await marcarOptout(admin, { orgId: ORG, clientId: "bia", sair: true, agora: AGORA });
    const r = await preferenciaCampanhas(admin, { orgId: ORG, clientId: "bia" });
    assert.deepEqual([r.receber, r.saiu_em], [false, AGORA.toISOString()]);
    await marcarOptout(admin, { orgId: ORG, clientId: "bia", sair: false });
    assert.equal((await preferenciaCampanhas(admin, { orgId: ORG, clientId: "bia" })).receber, true);
    assert.equal((await preferenciaCampanhas(admin, { orgId: "outra", clientId: "bia" })).motivo, "nao_encontrada");
  });

  it("ligação: portal e ficha mostram a escolha; rota registrada", () => {
    assert.match(src("server.js"), /"post", "\/api\/campanhas-portal"/);
    assert.match(src("js/Client/dashboard.client.js"), /id="portalNovidades"/);
    assert.match(src("js/Client/dashboard.client.js"), /montarNovidades\(document\.getElementById\("portalNovidades"\)\)/);
    assert.match(src("js/views/cliente-perfil.views.js"), /montarCampanhasFicha\(document\.getElementById\("clienteCampanhasBox"\), currentClient\)/);
    assert.match(src("js/views/cliente-perfil.views.js"), /<div id="clienteCampanhasBox"/);
  });
});

describe("Campanhas: WhatsApp oficial (modelo e aviso da Meta)", () => {
  it("modelo de campanha: MARKETING, com botão para sair", () => {
    const m = definicoesModelos("https://app.x").find((x) => x.name === MODELOS.campanha);
    assert.equal(m.category, "MARKETING");
    assert.deepEqual(m.components[1].buttons, [{ type: "QUICK_REPLY", text: BOTAO_SAIR }]);
    assert.match(m.components[0].text, /\{\{1\}\}.*\{\{2\}\}.*\{\{3\}\}/);
  });

  it("botão \"Não quero receber\": sai das campanhas e recebe a confirmação; o robô não responde", async () => {
    const admin = cenarioCampanha();
    const enviados = [];
    const body = {
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "PN1" },
                contacts: [{ wa_id: "5511988887777", profile: { name: "Ana" } }],
                messages: [{ from: "5511988887777", id: "wamid.in1", type: "button", button: { text: BOTAO_SAIR, payload: BOTAO_SAIR } }],
                statuses: [],
              },
            },
          ],
        },
      ],
    };
    const feitos = await processarAvisoMeta(admin, body, { token: "t", enviar: async (c) => (enviados.push(c), { sent: true }) });
    assert.deepEqual(feitos, [{ feito: "optout", marcadas: 1 }]);
    assert.equal(admin.db.clients.find((c) => c.id === "ana").campanhas_optout, true);
    assert.equal(enviados.length, 1);
    assert.match(enviados[0].text.body, /não vai mais receber novidades/);
    assert.ok(admin.db.notificacoes.some((n) => /saiu das campanhas/.test(n.titulo)));
    assert.equal((await optoutPorTelefone(admin, { orgId: ORG, telefone: "123" })).ok, false);
  });

  it("aviso de entrega (statuses) chega pelo mesmo webhook", async () => {
    const admin = cenarioCampanha();
    admin.db.campanha_envios.push({ id: "e1", org_id: ORG, campanha_id: "c1", client_id: "ana", canal: "whatsapp", status: "enviada", meta_id: "wamid.77" });
    const body = { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PN1" }, statuses: [{ id: "wamid.77", status: "delivered", timestamp: "1765378800" }] } }] }] };
    const feitos = await processarAvisoMeta(admin, body, { token: "t" });
    assert.deepEqual(feitos, [{ feito: "status_campanha", n: 1 }]);
    assert.equal(admin.db.campanha_envios[0].status, "entregue");
  });
});

/* =========================================================
   Ligação no app e no banco
========================================================= */

describe("Ligação no app e no banco", () => {
  it("rotas registradas no servidor e robô diário continua a fila", () => {
    const s = src("server.js");
    for (const r of ['"get", "/api/vale-presente"', '"post", "/api/vale-presente"', '"post", "/api/vale-publico"', '"get", "/api/campanhas"', '"post", "/api/campanhas"']) assert.ok(s.includes(r), r);
    assert.match(src("routes/lembretes-auto.js"), /processarFilaCampanhas\(admin/);
    assert.match(src("lib/pix-baixa.js"), /cob\.tipo === "vale"/);
  });

  it("baixa da agenda: vale depois do crédito e antes do sinal", () => {
    const a = src("js/utils/finalizar-atendimento.js");
    assert.ok(a.indexOf("aplicarCreditosNaBaixa(depoisClube") < a.indexOf("descontos.vale ="));
    assert.ok(a.indexOf("descontos.vale =") < a.indexOf("restanteNaBaixa(depoisVale, sinal)"));
    assert.match(src("lib/finalizar-atendimento.js"), /usarVale\(admin, \{ orgId, codigo: esc\.vale_codigo/);
    assert.match(src("js/views/agenda.views.js"), /id="finValeCodigo"/);
  });

  it("menu: Campanhas e Vale-presente (este só no Brasil)", () => {
    const h = src("dashboard.html");
    assert.match(h, /<li data-so-brasil><button[^>]+data-view="vale-presente"/);
    assert.match(h, /data-view="campanhas"/);
    assert.match(h, /id="view-campanhas"/);
    assert.match(h, /id="view-vale-presente"/);
    const spa = src("js/core/spa.js");
    assert.match(spa, /campanhas: \{\n\s+view: "campanhas\.views\.js"/);
    assert.match(spa, /"vale-presente": \{\n\s+view: "vale-presente\.views\.js"/);
  });

  it("textos das telas novas têm espanhol e inglês", () => {
    const chaves = new Set(textos.map((l) => l[0]));
    for (const p of ["js/views/vale-presente.views.js", "js/views/campanhas.views.js", "js/public/vale.js", "js/Client/novidades.client.js"]) {
      for (const m of src(p).matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) {
        const k = JSON.parse(`"${m[1]}"`);
        assert.ok(chaves.has(k), `${p}: falta tradução de "${k}"`);
      }
    }
  });

  it("SQL colar e migration iguais, com tabelas, opt-out e índice contra repetição", () => {
    const colar = src("supabase/supabase-vale-presente-campanhas-colar.sql");
    const mig = src("supabase/migrations/20261216100000_vale_presente_campanhas.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), colar);
    for (const c of [
      "CREATE TABLE IF NOT EXISTS public.vales_presente",
      "CREATE TABLE IF NOT EXISTS public.vale_usos",
      "CREATE TABLE IF NOT EXISTS public.campanhas",
      "CREATE TABLE IF NOT EXISTS public.campanha_envios",
      "uq_campanha_envios_paciente ON public.campanha_envios (campanha_id, client_id)",
      "uq_vale_usos_agenda",
      "clients ADD COLUMN IF NOT EXISTS campanhas_optout",
      "cobrancas_app ADD COLUMN IF NOT EXISTS vale_id",
    ]) assert.ok(colar.includes(c), c);
  });

  it("lote 137 está no npm test", () => {
    assert.match(src("package.json"), /scripts\/test-lote137-vale-presente-campanhas\.js/);
  });
});
