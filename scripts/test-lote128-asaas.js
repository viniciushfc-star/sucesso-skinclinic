/**
 * Lote 128 — Pix e nota fiscal pelo Asaas (conta de cada clínica).
 * A API do Asaas é simulada: nenhum teste sai para a internet.
 */
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  asaasBase,
  corpoNotaAsaas,
  corpoSubconta,
  criarPixAsaas,
  criarSubconta,
  definicaoWebhook,
  emitirNotaAsaas,
  erroAsaas,
  lerAvisoAsaas,
  notaDoAsaas,
} from "../lib/asaas.js";
import { cifrar, decifrar } from "../lib/cifra.js";
import { provedor, provedorAtivo } from "../lib/pagamento-provedor.js";
import { nfseProvedor, nfseProvedorAtivo } from "../lib/nfse-provedor.js";
import { estadoLigacao } from "../routes/pagamento-conta.js";
import { resumoRecebimentos } from "../js/utils/recebimentos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const ENV = { ASAAS_AMBIENTE: "sandbox", ASAAS_WEBHOOK_TOKEN: "segredo-do-aviso-123", SEGREDOS_KEY: "chave-de-teste-com-32-caracteres!!" };

/** Asaas de mentira: responde por "MÉTODO caminho" e guarda as chamadas. */
function asaasFalso(rotas) {
  const chamadas = [];
  const fetchFn = async (url, init) => {
    const caminho = url.replace(/^https:\/\/[^/]+\/v3/, "");
    const chave = `${init.method} ${caminho.split("?")[0]}`;
    chamadas.push({ chave, caminho, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const r = rotas[chave];
    if (!r) return { ok: false, status: 404, json: async () => ({}) };
    const [status, json] = typeof r === "function" ? r(caminho) : r;
    return { ok: status < 300, status, json: async () => json };
  };
  return { fetchFn, chamadas };
}

describe("Asaas — ambiente e erros", () => {
  it("sandbox por padrão; produção só com ASAAS_AMBIENTE=producao", () => {
    assert.equal(asaasBase({}), "https://api-sandbox.asaas.com/v3");
    assert.equal(asaasBase({ ASAAS_AMBIENTE: "producao" }), "https://api.asaas.com/v3");
  });
  it("erro em português: usa a descrição do Asaas ou explica o código", () => {
    assert.equal(erroAsaas(400, { errors: [{ description: "O CPF informado é inválido." }] }), "O CPF informado é inválido.");
    assert.match(erroAsaas(401, {}), /chave do Asaas foi recusada/);
    assert.match(erroAsaas(503, {}), /fora do ar/);
  });
});

describe("Asaas — Pix", () => {
  it("cria cliente (se não existe), cobrança Pix e devolve copia e cola + QR", async () => {
    const { fetchFn, chamadas } = asaasFalso({
      "GET /customers": [200, { data: [] }],
      "POST /customers": [200, { id: "cus_1" }],
      "POST /payments": [200, { id: "pay_1", invoiceUrl: "https://asaas/i/pay_1" }],
      "GET /payments/pay_1/pixQrCode": [200, { payload: "00020126...", encodedImage: "iVBOR", expirationDate: "2026-12-11 23:59:59" }],
    });
    const r = await criarPixAsaas("$aact_hmlg_x", { valor: 150, descricao: "Limpeza", referencia: "ag-1", cliente: { id: "cli-1", nome: "Ana", cpf: "529.982.247-25" } }, { env: ENV, fetchFn });
    assert.equal(r.ref, "pay_1");
    assert.equal(r.copia_e_cola, "00020126...");
    assert.equal(r.qr_base64, "iVBOR");
    const cob = chamadas.find((c) => c.chave === "POST /payments").body;
    assert.equal(cob.billingType, "PIX");
    assert.equal(cob.customer, "cus_1");
    assert.equal(cob.value, 150);
    assert.equal(chamadas.find((c) => c.chave === "POST /customers").body.cpfCnpj, "52998224725");
    assert.equal(chamadas[0].headers.access_token, "$aact_hmlg_x");
  });
  it("reaproveita o cliente já criado (referência = id da paciente)", async () => {
    const { fetchFn, chamadas } = asaasFalso({
      "GET /customers": [200, { data: [{ id: "cus_9" }] }],
      "POST /payments": [200, { id: "pay_2" }],
      "GET /payments/pay_2/pixQrCode": [200, { payload: "x" }],
    });
    await criarPixAsaas("k".repeat(30), { valor: 10, cliente: { id: "cli-9", nome: "B", cpf: "52998224725" } }, { env: ENV, fetchFn });
    assert.ok(!chamadas.some((c) => c.chave === "POST /customers"));
    assert.match(chamadas[0].caminho, /externalReference=cli-9/);
  });
  it("sem CPF da paciente: explica em vez de chamar o Asaas", async () => {
    const { fetchFn, chamadas } = asaasFalso({});
    await assert.rejects(criarPixAsaas("k".repeat(30), { valor: 10, cliente: { id: "c", nome: "Sem CPF" } }, { env: ENV, fetchFn }), /cadastre o CPF/);
    assert.equal(chamadas.length, 0);
  });
});

describe("Asaas — aviso de pagamento (webhook)", () => {
  const req = (headers, body) => ({ headers, body });
  it("recusa sem o segredo certo", () => {
    assert.equal(lerAvisoAsaas(req({}, { event: "PAYMENT_RECEIVED", payment: { id: "p" } }), ENV), null);
    assert.equal(lerAvisoAsaas(req({ "asaas-access-token": "errado" }, {}), ENV), null);
    assert.equal(lerAvisoAsaas(req({ "asaas-access-token": "x" }, {}), {}), null);
  });
  it("Pix recebido vira baixa; outros eventos não", () => {
    const h = { "asaas-access-token": ENV.ASAAS_WEBHOOK_TOKEN };
    const a = lerAvisoAsaas(req(h, { event: "PAYMENT_RECEIVED", payment: { id: "pay_1", value: 150, clientPaymentDate: "2026-12-10" } }), ENV);
    assert.deepEqual(a, { tipo: "pagamento", evento: "PAYMENT_RECEIVED", ref: "pay_1", pago: true, valor_pago: 150, pago_em: "2026-12-10" });
    assert.equal(lerAvisoAsaas(req(h, { event: "PAYMENT_CREATED", payment: { id: "p" } }), ENV).pago, false);
    const n = lerAvisoAsaas(req(h, { event: "INVOICE_AUTHORIZED", invoice: { id: "inv_1", status: "AUTHORIZED", number: "77", pdfUrl: "u" } }), ENV);
    assert.equal(n.tipo, "nota");
    assert.equal(n.nota.status, "autorizada");
    assert.equal(n.nota.numero, "77");
  });
  it("provedor asaas no Pix e na nota; webhook do provedor usa o aviso do Asaas", () => {
    assert.equal(provedorAtivo({ PAGAMENTO_PROVEDOR: "asaas" }), "asaas");
    assert.equal(nfseProvedorAtivo({ NFSE_PROVEDOR: "Asaas" }), "asaas");
    assert.ok(provedor("asaas").precisaConta);
    assert.ok(nfseProvedor("asaas").precisaConta);
    assert.equal(provedor("asaas").lerWebhook({ headers: {}, body: {} }, ENV), null);
  });
  it("rota do aviso: cobrança feita fora do app responde 200 (fila do Asaas não trava) e nota é atualizada", () => {
    const w = src("routes/pagamento-webhook.js");
    assert.match(w, /cobranca_nao_encontrada"\) return res\.status\(200\)/);
    assert.match(w, /aviso\.tipo === "nota"/);
    assert.match(w, /atualizarNotaPorAviso/);
  });
});

describe("Asaas — nota fiscal", () => {
  const nota = {
    tomador: { nome: "Ana", cpf: "52998224725", email: null },
    servico: { codigo: "06.02", descricao: "Limpeza de pele", valor: 200, aliquota_iss: 2 },
    data_competencia: "2026-12-10",
  };
  it("monta o pedido com código do serviço e ISS", () => {
    const c = corpoNotaAsaas(nota, { customer: "cus_1", referencia: "nf-1" });
    assert.equal(c.municipalServiceCode, "06.02");
    assert.equal(c.taxes.iss, 2);
    assert.equal(c.value, 200);
    assert.equal(c.effectiveDate, "2026-12-10");
  });
  it("emite e pede autorização na hora", async () => {
    const { fetchFn, chamadas } = asaasFalso({
      "GET /customers": [200, { data: [{ id: "cus_1" }] }],
      "POST /invoices": [200, { id: "inv_1", status: "SCHEDULED" }],
      "POST /invoices/inv_1/authorize": [200, { id: "inv_1", status: "SYNCHRONIZED" }],
    });
    const r = await emitirNotaAsaas("k".repeat(30), nota, { referencia: "nf-1", tomadorId: "cli-1" }, { env: ENV, fetchFn });
    assert.equal(r.ref, "inv_1");
    assert.equal(r.status, "processando");
    assert.ok(chamadas.some((c) => c.chave === "POST /invoices/inv_1/authorize"));
  });
  it("sem CPF: erro claro, sem chamar o Asaas", async () => {
    const r = await emitirNotaAsaas("k".repeat(30), { ...nota, tomador: { nome: "Ana" } }, {}, { env: ENV, fetchFn: async () => assert.fail("chamou") });
    assert.equal(r.status, "erro");
    assert.match(r.erro, /CPF/);
  });
  it("status do Asaas viram os do app", () => {
    assert.equal(notaDoAsaas({ status: "AUTHORIZED" }).status, "autorizada");
    assert.equal(notaDoAsaas({ status: "CANCELED" }).status, "cancelada");
    assert.equal(notaDoAsaas({ status: "ERROR", statusDescription: "Código de serviço inválido" }).erro, "Código de serviço inválido");
  });
});

describe("Asaas — conta da clínica", () => {
  it("chave cifrada ida e volta; sem SEGREDOS_KEY recusa", () => {
    const c = cifrar("$aact_prod_abc", ENV);
    assert.ok(!c.includes("aact"));
    assert.equal(decifrar(c, ENV), "$aact_prod_abc");
    assert.throws(() => cifrar("x", {}), /SEGREDOS_KEY/);
  });
  it("subconta: lista o que falta e monta o pedido com o aviso de pagamento", () => {
    assert.throws(() => corpoSubconta({}, { env: ENV }), /Preencha: nome da clínica, e-mail, CNPJ/);
    const c = corpoSubconta(
      { nome: "Clínica Bella", email: "a@b.com", cpf_cnpj: "11.222.333/0001-81", tipo_empresa: "LIMITED", celular: "(11) 98888-7777", cep: "01001-000", endereco: "Rua A", numero: "10", bairro: "Centro", faturamento_mensal: 30000 },
      { baseUrl: "https://app.test/", env: ENV }
    );
    assert.equal(c.cpfCnpj, "11222333000181");
    assert.equal(c.companyType, "LIMITED");
    assert.equal(c.webhooks[0].url, "https://app.test/api/pagamento-webhook");
    assert.equal(c.webhooks[0].authToken, ENV.ASAAS_WEBHOOK_TOKEN);
    assert.ok(c.webhooks[0].events.includes("PAYMENT_RECEIVED"));
  });
  it("criar subconta sem ASAAS_API_KEY: explica", async () => {
    await assert.rejects(criarSubconta({}, { env: ENV }), /ASAAS_API_KEY/);
  });
  it("aviso cadastrado aponta para o app com o segredo", () => {
    const d = definicaoWebhook("https://x.app", ENV);
    assert.equal(d.url, "https://x.app/api/pagamento-webhook");
    assert.equal(d.sendType, "SEQUENTIALLY");
  });
  it("estado da ligação e frase da tela", () => {
    const e = estadoLigacao({ PAGAMENTO_PROVEDOR: "asaas", NFSE_PROVEDOR: "asaas", ASAAS_API_KEY: "k", ASAAS_WEBHOOK_TOKEN: "t" });
    assert.deepEqual(e, { pix_ligado: true, nfse_ligado: true, provedor: "asaas", teste: true, pode_criar: true, aviso_pronto: true });
    assert.match(resumoRecebimentos({}), /ainda não foram ligados/);
    assert.match(resumoRecebimentos({ ...e, conta: { conectada: false } }), /Falta conectar/);
    assert.match(resumoRecebimentos({ ...e, conta: { conectada: true, nome_conta: "Bella" } }), /Pix e nota fiscal pela conta Asaas “Bella” \(ambiente de teste\)/);
  });
  it("rotas, tela, SQL e checklist no lugar", () => {
    assert.match(src("server.js"), /\/api\/pagamento-conta/);
    assert.match(src("dashboard.html"), /id="empresaPagamentoConta"/);
    assert.match(src("js/views/empresa.views.js"), /montarPagamentoConta/);
    const sql = src("supabase/supabase-asaas-colar.sql");
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.contas_pagamento/);
    assert.match(sql, /REVOKE ALL ON public\.contas_pagamento FROM anon, authenticated/);
    assert.ok(existsSync(join(ROOT, "supabase/migrations/20261210100000_asaas_contas.sql")));
    const doc = src("docs/LIGAR-PIX-E-NOTA-ASAAS.md");
    for (const v of ["PAGAMENTO_PROVEDOR", "NFSE_PROVEDOR", "ASAAS_AMBIENTE", "ASAAS_API_KEY", "ASAAS_WEBHOOK_TOKEN", "SEGREDOS_KEY"]) assert.ok(doc.includes(v), v);
    // A chave nunca volta para a tela.
    assert.doesNotMatch(src("lib/conta-pagamento.js").split("export function situacaoConta")[1], /api_key/);
  });
});
