/**
 * Lote 173 — financeiro fechado por clínica e por função.
 * As regras são provadas no banco em scripts/prova-financeiro-fechado.sql.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-financeiro-fechado-colar.sql");

describe("Lote 173 — financeiro fechado", () => {
  it("toda regra passa por pode_no_financeiro e nenhuma olha o perfil da pessoa", () => {
    const regras = sql.match(/CREATE POLICY [^;]+;/g);
    assert.equal(regras.length, 4);
    for (const r of regras) {
      assert.match(r, /pode_no_financeiro\(org_id, (true|false)\)/);
      assert.doesNotMatch(r, /profiles|user_id/);
    }
  });

  it("as sete regras antigas saem", () => {
    for (const p of ["fin_insert_admin", "fin_select_staff", "financeiro_delete", "financeiro_insert", "financeiro_select", "financeiro_update", "org financeiro"]) {
      assert.ok(sql.includes(`DROP POLICY IF EXISTS "${p}" ON public.financeiro;`), p);
    }
  });

  it("aviso de pagamento não devolve valores e é fechado para visitantes", () => {
    assert.match(sql, /RETURNS TABLE \(agenda_id uuid, sinal boolean\)/);
    assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.atendimentos_com_baixa(uuid[]) FROM PUBLIC, anon;"));
    assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.pode_no_financeiro(uuid, boolean) FROM PUBLIC, anon;"));
  });

  it("app usa o aviso sem valor e não mostra R$ 0,00 nem recebidos do dia a quem não vê o financeiro", () => {
    assert.match(ler("js/services/financeiro.service.js"), /rpc\("atendimentos_com_baixa"/);
    assert.match(ler("js/views/agenda.views.js"), /primeiraBaixa\?\.semValor \? ""/);
    assert.match(ler("js/views/dashboard.views.js"), /concluidosWrap\.hidden = !veRecebidos/);
  });
});
