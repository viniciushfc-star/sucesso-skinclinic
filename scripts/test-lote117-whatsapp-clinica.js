/**
 * Lote 117 — lembrete automático pelo WhatsApp oficial de cada clínica:
 * chave cifrada, modelos aprovados, véspera e dia, limite do mês e silêncio.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MODELOS,
  cifrarToken,
  conferirNumero,
  criarModelos,
  decifrarToken,
  decisaoWhatsappClinica,
  definicoesModelos,
  enviarMensagem,
  mensagemLembrete,
  statusModelos,
  tipoLembrete,
} from "../lib/whatsapp-clinica.js";
import { situacaoPublica } from "../routes/whatsapp-conexao.js";
import { agoraBrasilia, decisaoWhatsappLembrete } from "../routes/lembretes-auto.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");
const ENV = { WHATSAPP_TOKEN_KEY: "chave-de-teste-com-mais-de-16" };

const fetchFalso = (respostas) => {
  const chamadas = [];
  const impl = async (url, opts = {}) => {
    chamadas.push({ url, opts, body: opts.body ? JSON.parse(opts.body) : null });
    const r = respostas.shift() || { ok: true, json: {} };
    return { ok: r.ok !== false, status: r.status || (r.ok === false ? 400 : 200), json: async () => r.json };
  };
  impl.chamadas = chamadas;
  return impl;
};

describe("Lote 117 chave cifrada", () => {
  it("cifra e decifra; outra chave do servidor não abre; sem chave não guarda", () => {
    const c = cifrarToken("EAAG-segredo", ENV);
    assert.ok(!c.includes("EAAG-segredo"));
    assert.equal(decifrarToken(c, ENV), "EAAG-segredo");
    assert.notEqual(cifrarToken("EAAG-segredo", ENV), c, "cada cifra é diferente");
    assert.throws(() => decifrarToken(c, { WHATSAPP_TOKEN_KEY: "outra-chave-qualquer-123" }));
    assert.throws(() => cifrarToken("x", {}), /WHATSAPP_TOKEN_KEY/);
  });

  it("situação para a tela nunca leva a chave", () => {
    const s = situacaoPublica({ ativo: true, token_cifrado: "v1:a:b:c", phone_number_id: "123", display_phone: "+55 11", modelos_status: { vespera: "APPROVED" }, limite_mensal: 300 }, 12);
    assert.ok(!JSON.stringify(s).includes("v1:a:b:c"));
    assert.ok(!("token_cifrado" in s) && !("phone_number_id" in s));
    assert.equal(s.usadas_no_mes, 12);
    assert.equal(situacaoPublica(null).conectado, false);
  });
});

describe("Lote 117 quando e se envia", () => {
  it("véspera para amanhã; dia só com 1 hora de antecedência; outros dias nada", () => {
    const base = { hojeIso: "2026-12-02", amanhaIso: "2026-12-03", agoraHHMM: "08:00" };
    assert.equal(tipoLembrete({ ...base, data: "2026-12-03", hora: "07:00" }), "vespera");
    assert.equal(tipoLembrete({ ...base, data: "2026-12-02", hora: "09:00" }), "dia");
    assert.equal(tipoLembrete({ ...base, data: "2026-12-02", hora: "08:30" }), null);
    assert.equal(tipoLembrete({ ...base, data: "2026-12-05", hora: "10:00" }), null);
  });

  it("horário de Brasília, não UTC", () => {
    assert.deepEqual(agoraBrasilia(new Date("2026-12-03T01:30:00Z")), { hojeIso: "2026-12-02", amanhaIso: "2026-12-03", hhmm: "22:30" });
  });

  it("só envia com número conectado, modelo aprovado, telefone, sem silêncio e dentro do limite", () => {
    const conexao = { ativo: true, phone_number_id: "1", token_cifrado: "v1:x", modelos_status: { vespera: "APPROVED", dia: "PENDING" }, limite_mensal: 300 };
    const ok = { conexao, tipo: "vespera", usadasNoMes: 10, emSilencio: false, telefone: "5511999990001" };
    assert.deepEqual(decisaoWhatsappClinica(ok), { enviar: true, reason: null });
    assert.equal(decisaoWhatsappClinica({ ...ok, tipo: "dia" }).reason, "modelo_nao_aprovado");
    assert.equal(decisaoWhatsappClinica({ ...ok, conexao: { ...conexao, ativo: false } }).reason, "sem_conexao");
    assert.equal(decisaoWhatsappClinica({ ...ok, conexao: null }).reason, "sem_conexao");
    assert.equal(decisaoWhatsappClinica({ ...ok, emSilencio: true }).reason, "silencio_humano");
    assert.equal(decisaoWhatsappClinica({ ...ok, telefone: "1199" }).reason, "sem_telefone");
    assert.equal(decisaoWhatsappClinica({ ...ok, usadasNoMes: 300 }).reason, "limite_mensal");
  });

  it("número único do servidor continua sem envio automático (regra antiga)", () => {
    assert.equal(decisaoWhatsappLembrete({ temTelefone: true, origem: "lote" }).reason, "humano_clica");
  });
});

describe("Lote 117 mensagens e Meta", () => {
  it("modelos: utilidade, pt_BR, botão Confirmar presença com o link do portal", () => {
    const [v, d] = definicoesModelos("https://app.exemplo.com/");
    assert.equal(v.name, MODELOS.vespera);
    assert.equal(d.name, MODELOS.dia);
    for (const m of [v, d]) {
      assert.equal(m.category, "UTILITY");
      assert.equal(m.language, "pt_BR");
      const b = m.components.find((c) => c.type === "BUTTONS").buttons[0];
      assert.equal(b.url, "https://app.exemplo.com/portal.html?confirmToken={{1}}");
      assert.equal(b.text, "Confirmar presença");
    }
    assert.match(v.components[0].text, /amanhã/);
    assert.match(d.components[0].text, /hoje/);
  });

  it("lembrete da véspera leva nome, clínica, data, hora e o código no botão", () => {
    const m = mensagemLembrete({ tipo: "vespera", para: "5511999990001", nome: "Ana", clinica: "Clínica Bella", data: "03/12", hora: "14:00", confirmToken: "abc" });
    assert.equal(m.type, "template");
    assert.equal(m.template.name, MODELOS.vespera);
    assert.deepEqual(m.template.components[0].parameters.map((p) => p.text), ["Ana", "Clínica Bella", "03/12", "14:00"]);
    assert.deepEqual(m.template.components[1], { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "abc" }] });
    const dia = mensagemLembrete({ tipo: "dia", para: "1", nome: "Ana", clinica: "C", hora: "14:00" });
    assert.equal(dia.template.components.length, 1, "sem código, sem botão");
    assert.equal(dia.template.components[0].parameters.length, 3);
  });

  it("chamadas à Meta: conferir número, criar modelos (já existe não é erro), status e envio", async () => {
    let f = fetchFalso([{ json: { display_phone_number: "+55 11 99999-0001", verified_name: "Clínica Bella" } }]);
    assert.deepEqual(await conferirNumero({ phoneNumberId: "123", token: "t", fetchImpl: f }), { ok: true, display_phone: "+55 11 99999-0001", verified_name: "Clínica Bella" });
    assert.match(f.chamadas[0].url, /\/123\?fields=display_phone_number/);
    assert.equal(f.chamadas[0].opts.headers.Authorization, "Bearer t");

    f = fetchFalso([{ ok: false, json: { error: { message: "Invalid OAuth access token" } } }]);
    assert.equal((await conferirNumero({ phoneNumberId: "1", token: "x", fetchImpl: f })).ok, false);

    f = fetchFalso([{ json: { status: "PENDING" } }, { ok: false, json: { error: { message: "Message template already exists" } } }]);
    assert.deepEqual(await criarModelos({ wabaId: "9", token: "t", baseUrl: "https://a.b", fetchImpl: f }), { [MODELOS.vespera]: "PENDING", [MODELOS.dia]: "EXISTE", [MODELOS.pesquisa]: "PENDING", [MODELOS.campanha]: "PENDING" });
    assert.match(f.chamadas[0].url, /\/9\/message_templates$/);

    f = fetchFalso([{ json: { data: [{ name: MODELOS.vespera, status: "APPROVED" }] } }]);
    assert.deepEqual((await statusModelos({ wabaId: "9", token: "t", fetchImpl: f })).status, { vespera: "APPROVED", dia: "AUSENTE", pesquisa: "AUSENTE", campanha: "AUSENTE" });

    f = fetchFalso([{ json: { messages: [{ id: "wamid.1" }] } }]);
    assert.deepEqual(await enviarMensagem({ phoneNumberId: "1", token: "t", corpo: { a: 1 }, fetchImpl: f }), { sent: true, channel: "whatsapp", id: "wamid.1" });
  });
});

describe("Lote 117 banco, rota e tela", () => {
  it("tabela da conexão só o servidor lê (RLS sem política, sem acesso do navegador)", () => {
    const sql = src("supabase/supabase-whatsapp-clinica-colar.sql");
    assert.match(sql, /ALTER TABLE public\.whatsapp_conexoes ENABLE ROW LEVEL SECURITY;/);
    assert.match(sql, /REVOKE ALL ON public\.whatsapp_conexoes FROM anon, authenticated;/);
    assert.ok(!/CREATE POLICY/i.test(sql));
    assert.match(sql, /ADD COLUMN IF NOT EXISTS reminder_dia_sent_at/);
  });

  it("rota exige gestor e guarda a chave cifrada; cron usa o número da clínica", () => {
    const r = src("routes/whatsapp-conexao.js");
    assert.match(r, /requireStaffAccess\(req, \{ permission: "team:permissions" \}\)/);
    assert.match(r, /token_cifrado: cifrado/);
    assert.match(src("server.js"), /\/api\/whatsapp-conexao/);
    const cron = src("routes/lembretes-auto.js");
    assert.match(cron, /decisaoWhatsappClinica\(\{ conexao, tipo: ag\.tipo/);
    assert.match(cron, /reminder_dia_sent_at/);
    assert.match(cron, /if \(email && !ag\.reminder_sent_at\)/, "e-mail uma vez por horário");
  });

  it("tela em Configurações › Empresa", () => {
    assert.match(src("dashboard.html"), /id="empresaWhatsappClinica"/);
    assert.match(src("js/views/empresa.views.js"), /montarWhatsappClinica\(document\.getElementById\("empresaWhatsappClinica"\)\)/);
    const f = src("js/views/whatsapp-clinica-ficha.js");
    assert.match(f, /type="password" id="waToken"/);
    assert.match(f, /Pedir aprovação dos modelos/);
  });
});
