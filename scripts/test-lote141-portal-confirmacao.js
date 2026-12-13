/**
 * Lote 141 — Portal: confirmar antes de marcar, remarcar ou cancelar (relatório de usabilidade, item 18).
 * Testes de código-fonte: sem navegador e sem banco.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import textos from "../js/i18n/textos.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(raiz, p), "utf8");

describe("Lote 141 — confirmação no portal", () => {
  const ag = src("js/Client/agenda.client.js");

  it("tocar no horário pede confirmação antes de gravar", () => {
    const pick = ag.slice(ag.indexOf("async function onPickSlot"));
    const conf = pick.indexOf("confirmarHorario(");
    assert.ok(conf > 0);
    assert.ok(conf < pick.indexOf("createPortalAppointment("));
    assert.ok(conf < pick.indexOf("reschedulePortalAppointment("));
    assert.match(ag, /"Escolher outro horário"/);
    assert.match(ag, /"Mudar de \{antes\} para \{depois\}\?"/);
    assert.match(ag, /sinalPortal\("previa"/);
  });

  it("sem confirm() nativo no portal", () => {
    assert.doesNotMatch(ag, /\bconfirm\(/);
    assert.doesNotMatch(src("js/Client/clube.client.js"), /\bconfirm\(/);
    assert.match(src("js/Client/clube.client.js"), /perguntar\(/);
  });

  it("servidor responde a prévia do sinal sem gravar", () => {
    const r = src("routes/sinal-portal.js");
    const bloco = r.slice(r.indexOf('acao === "previa"'), r.indexOf("const agendaId"));
    assert.match(bloco, /calcularSinal/);
    assert.doesNotMatch(bloco, /\.update\(|\.insert\(|gerarSinal/);
  });

  it("textos novos têm espanhol e inglês, sem chave repetida", () => {
    const chaves = textos.map(([pt]) => pt);
    assert.equal(new Set(chaves).size, chaves.length);
    for (const k of ["Confirmar horário?", "Escolher outro horário", "Mudar de {antes} para {depois}?", "Manter a assinatura"]) {
      const linha = textos.find(([pt]) => pt === k);
      assert.ok(linha && linha[1] && linha[2], k);
    }
  });
});
