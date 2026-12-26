/**
 * Lote 165 — parâmetros da sessão também no "Anotar o que foi feito" da ficha.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resumoSessoesTratamento } from "../js/utils/jornada-tratamento.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const perfil = readFileSync(join(ROOT, "js/views/cliente-perfil.views.js"), "utf8");

describe("Lote 165 — parâmetros na ficha", () => {
  it("formulário da ficha tem os mesmos campos e grava parametros_sessao", () => {
    assert.ok(perfil.includes("CAMPOS_PARAMETROS_SESSAO.map((c) => `<label for=\"protocoloParam_"));
    assert.ok(/normalizarParametrosSessao\(paramsDigitados\)/.test(perfil));
    const salvar = perfil.slice(perfil.indexOf('getElementById("btnRegistrarProtocolo")?.addEventListener'));
    assert.ok(/produtos_usados,\s*parametros_sessao,\s*\}\);/.test(salvar));
  });

  it("anotado na ficha sem horário ligado aparece na sessão do mesmo dia", () => {
    const [p] = resumoSessoesTratamento({
      pacotes: [{ id: "p1", total_sessoes: 10, sessoes_utilizadas: 1 }],
      consumos: [{ id: "c1", package_id: "p1", agenda_id: "a1", created_at: "2026-12-20T15:00:00Z" }],
      agenda: [{ id: "a1", data: "2026-12-20", hora: "15:00" }],
      aplicados: [{ agenda_id: null, aplicado_em: "2026-12-20T12:00:00.000Z", descricao: "Laser axilas", parametros_sessao: { fluencia: "18 J/cm²" } }],
      agora: new Date("2026-12-26T12:00:00Z"),
    });
    assert.deepEqual(p.sessoes[0].parametros, { fluencia: "18 J/cm²" });
  });

  it("registro ligado ao horário continua tendo prioridade", () => {
    const [p] = resumoSessoesTratamento({
      pacotes: [{ id: "p1", total_sessoes: 10, sessoes_utilizadas: 1 }],
      consumos: [{ id: "c1", package_id: "p1", agenda_id: "a1", created_at: "2026-12-20T15:00:00Z" }],
      agenda: [{ id: "a1", data: "2026-12-20", hora: "15:00" }],
      aplicados: [
        { agenda_id: null, aplicado_em: "2026-12-20T12:00:00.000Z", parametros_sessao: { fluencia: "solto" } },
        { agenda_id: "a1", aplicado_em: "2026-12-20T15:30:00.000Z", parametros_sessao: { fluencia: "do horário" } },
      ],
      agora: new Date("2026-12-26T12:00:00Z"),
    });
    assert.equal(p.sessoes[0].parametros.fluencia, "do horário");
  });
});
