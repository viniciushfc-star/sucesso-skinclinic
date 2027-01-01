/**
 * Wrapper node:test da suíte E2E do Golden Flow.
 * Sem credencial: todos os passos NÃO COMPROVADO (não falha o teste).
 * Com credencial: FALHOU em passo automático quebra o teste.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "dotenv/config";
import { pacienteDeTeste, runGoldenFlowE2E } from "./e2e-golden-flow.js";
import { credenciaisGoldenAuth } from "../js/utils/golden-flow-auth.js";

/** Banco de mentira: anota o que foi pedido. */
function banco(antiga, erro = null) {
  const feito = [];
  const q = new Proxy({}, {
    get: (_, op) => (...a) => {
      if (op === "insert" || op === "update") feito.push(op);
      if (op === "eq" && a[0] === "id") feito.push(a[1]);
      if (op === "maybeSingle") return Promise.resolve({ data: antiga, error: erro });
      if (op === "single") return Promise.resolve({ data: { id: "x" }, error: null });
      return q;
    },
  });
  return { feito, from: () => q };
}

describe("paciente de teste não se acumula", () => {
  it("reaproveita a arquivada; cria só se não houver; na dúvida, não cria", async () => {
    const tem = banco({ id: "velha" });
    await pacienteDeTeste(tem, "org", { name: "E2E-GF-1" });
    assert.deepEqual(tem.feito, ["update", "velha"]);
    const vazia = banco(null);
    await pacienteDeTeste(vazia, "org", { name: "E2E-GF-1" });
    assert.deepEqual(vazia.feito, ["insert"]);
    const caiu = banco(null, { message: "x" });
    assert.ok((await pacienteDeTeste(caiu, "org", { name: "E2E-GF-1" })).error);
    assert.deepEqual(caiu.feito, []);
  });
});

describe("E2E Golden Flow integrado", () => {
  it("grava e lê o ciclo com JWT da clínica (não é grep nem HTTP de página)", async () => {
    const rel = await runGoldenFlowE2E();
    const creds = credenciaisGoldenAuth();
    for (const p of rel.passos) {
      assert.ok(["COMPROVADO", "NÃO COMPROVADO", "FALHOU", "pendente"].includes(p.estado), p.id);
    }
    if (!creds.ok || rel.skippedCredenciais) {
      assert.ok(rel.passos.every((p) => p.estado === "NÃO COMPROVADO"));
      return;
    }
    const falhas = rel.passos.filter((p) => p.auto && p.estado === "FALHOU");
    assert.equal(falhas.length, 0, falhas.map((f) => `${f.id}: ${f.detalhe}`).join(" | "));
    assert.equal(rel.passos.find((p) => p.id === "ui-browser")?.estado, "NÃO COMPROVADO");
  });
});
