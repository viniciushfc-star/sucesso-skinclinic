/**
 * Lote 129 — WhatsApp: assistente de conexão, erros da Meta em português,
 * envio de teste, envio pelo número da clínica e cadastro embutido da Meta.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { erroMetaPt } from "../lib/whatsapp-erros.js";
import { cadastroEmbutidoLigado, concluirCadastroEmbutido, configPublica } from "../lib/whatsapp-embedded.js";
import { cifrarToken, conferirNumero, enviarMensagem, mensagemTeste, telefoneMeta } from "../lib/whatsapp-clinica.js";
import { situacaoPublica } from "../routes/whatsapp-conexao.js";
import { credenciaisEnvio } from "../routes/whatsapp-send.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const META = { META_APP_ID: "111", META_APP_SECRET: "segredo", META_ES_CONFIG_ID: "222" };

function metaFalsa(rotas) {
  const chamadas = [];
  const fetchImpl = async (url, init = {}) => {
    const caminho = url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "");
    const chave = `${init.method || "GET"} ${caminho.split("?")[0]}`;
    chamadas.push({ chave, caminho, body: init.body ? JSON.parse(init.body) : null });
    const [status, json] = rotas[chave] || [404, { error: { code: 100, message: "x" } }];
    return { ok: status < 300, status, json: async () => json };
  };
  return { fetchImpl, chamadas };
}

describe("Erros da Meta em português", () => {
  it("códigos comuns viram instrução clara", () => {
    assert.match(erroMetaPt({ error: { code: 190 } }), /chave de acesso venceu/);
    assert.match(erroMetaPt({ error: { code: 131030 } }), /Número de teste/);
    assert.match(erroMetaPt({ error: { code: 131047 } }), /24 horas/);
    assert.match(erroMetaPt({ error: { code: 131042 } }), /forma de pagamento/);
    assert.match(erroMetaPt({ code: 132001 }), /modelo/);
  });
  it("código desconhecido mostra o detalhe sem quebrar", () => {
    assert.equal(erroMetaPt({ error: { code: 999999, message: "Weird" } }), "A Meta recusou: Weird");
    assert.match(erroMetaPt(null), /Tente de novo/);
  });
  it("conferir número usa a tradução", async () => {
    const { fetchImpl } = metaFalsa({ "GET 123": [400, { error: { code: 190 } }] });
    const r = await conferirNumero({ phoneNumberId: "123", token: "t", fetchImpl });
    assert.equal(r.ok, false);
    assert.match(r.erro, /venceu/);
  });
  it("envio com erro devolve texto e código", async () => {
    const { fetchImpl } = metaFalsa({ "POST 9/messages": [400, { error: { code: 131047 } }] });
    const r = await enviarMensagem({ phoneNumberId: "9", token: "t", corpo: {}, fetchImpl });
    assert.equal(r.sent, false);
    assert.equal(r.codigo, 131047);
    assert.match(r.detail, /24 horas/);
  });
});

describe("Envio de teste", () => {
  it("telefone vira 55+DDD+número; inválido é recusado", () => {
    assert.equal(telefoneMeta("(11) 98888-7777"), "5511988887777");
    assert.equal(telefoneMeta("5511988887777"), "5511988887777");
    assert.equal(telefoneMeta("123"), null);
  });
  it("usa o modelo hello_world (funciona sem aprovação e fora das 24h)", () => {
    const m = mensagemTeste("5511988887777");
    assert.equal(m.type, "template");
    assert.equal(m.template.name, "hello_world");
  });
  it("rota tem as ações teste e embutido, e inscreve o app ao salvar", () => {
    const r = src("routes/whatsapp-conexao.js");
    assert.match(r, /acao === "teste"/);
    assert.match(r, /acao === "embutido"/);
    assert.match(r, /marcarInscricao\(admin, orgId, wabaId, token\)/);
  });
});

describe("Cadastro embutido da Meta", () => {
  it("só liga com as três variáveis; a tela nunca recebe o segredo", () => {
    assert.equal(cadastroEmbutidoLigado({}), false);
    assert.deepEqual(configPublica({}), { ligado: false });
    const c = configPublica(META);
    assert.equal(c.ligado, true);
    assert.ok(!JSON.stringify(c).includes("segredo"));
    assert.equal(situacaoPublica(null, 0, META).cadastro_embutido.app_id, "111");
  });
  it("troca o código pela chave, inscreve o app e registra o número", async () => {
    const { fetchImpl, chamadas } = metaFalsa({
      "GET oauth/access_token": [200, { access_token: "EAAB-cliente" }],
      "POST 555/subscribed_apps": [200, { success: true }],
      "POST 444/register": [200, { success: true }],
    });
    const r = await concluirCadastroEmbutido({ code: "abc", phone_number_id: "444", waba_id: "555", env: META, fetchImpl });
    assert.equal(r.token, "EAAB-cliente");
    assert.equal(r.registrado, true);
    assert.match(r.pin, /^\d{6}$/);
    assert.match(chamadas[0].caminho, /client_secret=segredo/);
    assert.equal(chamadas[2].body.pin, r.pin);
  });
  it("registro pendente não derruba a conexão", async () => {
    const { fetchImpl } = metaFalsa({
      "GET oauth/access_token": [200, { access_token: "t" }],
      "POST 5/subscribed_apps": [200, {}],
      "POST 4/register": [400, { error: { code: 133005 } }],
    });
    const r = await concluirCadastroEmbutido({ code: "c", phone_number_id: "4", waba_id: "5", env: META, fetchImpl });
    assert.equal(r.registrado, false);
    assert.equal(r.pin, null);
  });
  it("janela fechada antes do fim: mensagem clara", async () => {
    await assert.rejects(concluirCadastroEmbutido({ code: "", phone_number_id: "4", waba_id: "5", env: META }), /fechou antes de terminar/);
    await assert.rejects(concluirCadastroEmbutido({ code: "c", phone_number_id: "4", waba_id: "5", env: {} }), /ainda não foi ligado/);
  });
});

describe("Envio manual pelo número da clínica", () => {
  const adminCom = (row) => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }),
  });
  const env = { WHATSAPP_TOKEN_KEY: "chave-de-teste-com-32-caracteres!!" };
  it("usa o número conectado da clínica quando existe", async () => {
    const c = await credenciaisEnvio(adminCom({ ativo: true, phone_number_id: "77", token_cifrado: cifrarToken("tok-clinica", env) }), "org", env);
    assert.deepEqual(c, { phoneId: "77", token: "tok-clinica", origem: "clinica" });
  });
  it("sem conexão (ou pausada) cai no número da plataforma; sem nada, null", async () => {
    const e2 = { ...env, WHATSAPP_TOKEN: "tp", WHATSAPP_PHONE_ID: "1" };
    assert.equal((await credenciaisEnvio(adminCom({ ativo: false, phone_number_id: "77", token_cifrado: "x" }), "org", e2)).origem, "plataforma");
    assert.equal(await credenciaisEnvio(adminCom(null), "org", env), null);
  });
});

describe("Tela, banco e guia", () => {
  it("assistente com 3 passos, botão do Facebook e teste", () => {
    const v = src("js/views/whatsapp-clinica-ficha.js");
    assert.match(v, /export const PASSOS_MANUAL/);
    assert.match(v, /Conectar com Facebook/);
    assert.match(v, /WA_EMBEDDED_SIGNUP/);
    assert.match(v, /id="waTeste"/);
  });
  it("SQL e migration das colunas novas", () => {
    const sql = src("supabase/supabase-whatsapp-assistente-colar.sql");
    for (const c of ["origem", "pin_cifrado", "inscrito_mensagens"]) assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${c}`));
    assert.ok(existsSync(join(ROOT, "supabase/migrations/20261210110000_whatsapp_assistente.sql")));
  });
  it("guia com a avaliação de BSP e as variáveis", () => {
    const d = src("docs/WHATSAPP-CONECTAR.md");
    for (const t of ["360dialog", "Tech Provider", "META_APP_ID", "META_ES_CONFIG_ID", "WHATSAPP_VERIFY_TOKEN"]) assert.ok(d.includes(t), t);
  });
});
