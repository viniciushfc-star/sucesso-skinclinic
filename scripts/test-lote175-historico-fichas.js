/**
 * Lote 175 — histórico das fichas travado e gravado pelo banco.
 * As regras são provadas no banco em scripts/prova-historico-fichas.sql.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const trava = ler("supabase/supabase-historico-fichas-trava-colar.sql");
const gravar = ler("supabase/supabase-historico-fichas-gravar-colar.sql");

describe("Lote 175 — histórico das fichas", () => {
  it("a equipe só lê e apagar a ficha não apaga o histórico", () => {
    const regras = trava.match(/CREATE POLICY [^;]+;/g);
    assert.equal(regras.length, 1);
    assert.match(regras[0], /FOR SELECT/);
    assert.match(trava, /REVOKE ALL ON public\.anamnesis_audit_log FROM anon, authenticated;\nGRANT SELECT ON/);
    assert.match(trava, /DROP CONSTRAINT IF EXISTS anamnesis_audit_log_registro_id_fkey/);
  });

  it("o banco anota criar, alterar e apagar, e ninguém chama a função direto", () => {
    assert.match(gravar, /AFTER INSERT OR UPDATE OR DELETE ON public\.anamnesis_registros/);
    assert.match(gravar, /REVOKE ALL ON FUNCTION public\.anotar_historico_ficha\(\) FROM PUBLIC, anon, authenticated;/);
  });
});
