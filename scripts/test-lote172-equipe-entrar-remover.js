/**
 * Lote 172 — equipe: aceitar convite, remover da clínica e trocar a dona.
 * As regras são provadas no banco em scripts/prova-equipe-entrar-remover.sql.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-equipe-entrar-remover-colar.sql");

describe("Lote 172 — entrar e sair da clínica", () => {
  it("regras de organization_users não leem tabelas direto (senão o banco acusa recursão)", () => {
    const regras = sql.match(/CREATE POLICY [^;]+;/g);
    assert.equal(regras.length, 2);
    for (const r of regras) assert.doesNotMatch(r, /SELECT/);
    assert.match(regras[0], /user_id = auth\.uid\(\) AND public\.pode_entrar_na_clinica\(org_id, role\)/);
  });

  it("funções fechadas para visitantes", () => {
    for (const f of ["pode_entrar_na_clinica(uuid, text)", "pode_remover_da_clinica(uuid, uuid, text)"]) {
      assert.ok(sql.includes(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon;`), f);
    }
  });

  it("app avisa quando o banco não removeu ninguém", () => {
    const org = ler("js/core/org.js");
    const fn = org.slice(org.indexOf("export async function removeUserFromOrg"), org.indexOf("CONVITE CLIENTE"));
    assert.match(fn, /\.select\("user_id"\)/);
    assert.match(fn, /if \(!data\?\.length\)/);
  });
});
