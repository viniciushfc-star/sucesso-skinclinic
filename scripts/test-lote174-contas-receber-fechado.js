/**
 * Lote 174 — contas a receber com a mesma regra do financeiro.
 * As regras são provadas no banco em scripts/prova-contas-receber-fechado.sql.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-contas-receber-fechado-colar.sql");

describe("Lote 174 — contas a receber fechadas", () => {
  it("as três regras usam pode_no_financeiro e as antigas saem", () => {
    const regras = sql.match(/CREATE POLICY [^;]+;/g);
    assert.equal(regras.length, 3);
    for (const r of regras) assert.match(r, /pode_no_financeiro\(org_id, (true|false)\)/);
    for (const p of ["leem", "criam", "atualizam"]) assert.ok(sql.includes(`DROP POLICY IF EXISTS "membros ${p} contas_a_receber"`), p);
  });

  it("app não diz que recebeu ou cancelou quando o banco não mudou nada", () => {
    const js = ler("js/services/contas-receber.service.js");
    assert.match(js, /if \(r\?\.status === "aberto"\) throw new Error\(SEM_PERMISSAO\)/);
    assert.match(js, /\.eq\("status", "aberto"\)\.select\("id"\)/);
    assert.match(js, /if \(error\?\.code === "42501"\) return false;/);
  });
});
