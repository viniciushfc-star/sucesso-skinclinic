/**
 * Lote 158 — mensagem de "agendamento concluído" no WhatsApp depois de criar o horário.
 * Lê o código; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ag = readFileSync(join(ROOT, "js/views/agenda.views.js"), "utf8");
const mt = readFileSync(join(ROOT, "js/services/message-templates.service.js"), "utf8");
const criar = ag.slice(ag.indexOf("async function createAgenda("), ag.indexOf("async function updateAgenda("));

describe("Lote 158 — agendamento concluído no WhatsApp", () => {
  it("modelo novo editável, com procedimento, profissional e endereço", () => {
    assert.ok(mt.includes('id: "agendamento_confirmado"'));
    for (const k of ["{procedimento}", "{profissional}", "{endereco_clinica}"]) assert.ok(mt.includes(k), k);
    assert.ok(/if \(tipo === "agendamento_confirmado"\) body = DEFAULT_TEXTS\.agendamento_confirmado/.test(mt));
  });

  it("depois de criar com paciente, oferece (não envia sozinho)", () => {
    assert.ok(/if \(clienteId\) \{\s*oferecerMensagemAgendamento\(/.test(criar));
    const fn = ag.slice(ag.indexOf("async function oferecerMensagemAgendamento("));
    // Padrão é perguntar; só o botão do painel (clique explícito) manda direto.
    assert.ok(/perguntar = true/.test(fn.slice(0, 300)));
    assert.ok(/if \(!perguntar\) return enviar\(\)\s*openConfirmModal\(/.test(fn));
    assert.ok(!/perguntar: false/.test(criar));
    assert.ok(fn.includes('buildMessage("agendamento_confirmado"'));
  });

  it("limparVazios tira ' com .' quando não há profissional", () => {
    const src = mt.slice(mt.indexOf("export function limparVazios("));
    const corpo = src.slice(0, src.indexOf("\n}") + 2).replace("export ", "");
    const limparVazios = new Function(corpo + "; return limparVazios;")();
    assert.equal(limparVazios("às 10:00,* com .\n\n\n\nAbraços"), "às 10:00,*.\n\nAbraços");
    assert.equal(limparVazios("com Bianca."), "com Bianca.");
  });
});

describe("Lote 158 — duração e orientação por procedimento", () => {
  const pega = (nome) => {
    const src = mt.slice(mt.indexOf(`export function ${nome}(`));
    return new Function(src.slice(0, src.indexOf("\n}") + 2).replace("export ", "") + `; return ${nome};`)();
  };
  it("duração em texto de conversa", () => {
    const d = pega("duracaoTexto");
    assert.equal(d(120), "2 horas");
    assert.equal(d(60), "1 hora");
    assert.equal(d(90), "1h30");
    assert.equal(d(45), "45 minutos");
  });
  it("orientação só aparece se o procedimento tiver preparo", () => {
    const o = pega("orientacaoTexto");
    assert.equal(o(""), "");
    assert.ok(o("Vir de biquíni").startsWith("*Orientação:*\n"));
    assert.ok(mt.includes("{orientacao}") && mt.includes("{duracao}"));
    assert.ok(ag.includes("getPreparoProcedimento(procedureId)"));
  });
});

describe("Lote 158 — ícone do app (gota Serena) em PNG", () => {
  it("manifestos usam PNG 192/512 e maskable; páginas têm ícone do iPhone", () => {
    for (const m of ["manifest.json", "manifest-portal.json"]) {
      const j = JSON.parse(readFileSync(join(ROOT, m), "utf8"));
      const tam = j.icons.map((i) => `${i.sizes}:${i.purpose}`);
      assert.ok(tam.includes("192x192:any") && tam.includes("512x512:any") && tam.includes("512x512:maskable"), m);
      for (const i of j.icons) assert.equal(readFileSync(join(ROOT, i.src)).readUInt32BE(16), Number(i.sizes.split("x")[0]));
    }
    for (const p of ["index.html", "dashboard.html", "portal.html"]) {
      assert.ok(readFileSync(join(ROOT, p), "utf8").includes('rel="apple-touch-icon" href="./assets/icones/apple-touch-icon.png"'), p);
    }
  });
});
