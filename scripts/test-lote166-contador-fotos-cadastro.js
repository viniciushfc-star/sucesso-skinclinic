/**
 * Lote 166 — contador sem fotos, cadastro e histórico; Financeiro só com o mínimo.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-contador-fotos-cadastro-colar.sql");

describe("Lote 166 — contador", () => {
  it("tabelas e os três baldes de fotos ficam trancados", () => {
    assert.ok(sql.includes("ARRAY['clients', 'client_events', 'client_sessions']"));
    assert.equal(sql.split("'client-photos', 'anamnese-fotos', 'analise-pele-fotos'").length, 3);
    assert.ok(/ON storage\.objects\s+AS RESTRICTIVE FOR ALL/.test(sql));
  });
  it("função do Financeiro não devolve queixa, observações nem endereço", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION public.clientes_basicos_contador"), sql.indexOf("REVOKE ALL ON FUNCTION public.clientes_basicos_contador"));
    assert.ok(fn.includes("public.eh_contador_na_org(p_org_id)"));
    for (const c of ["notes", "endereco", "birth_date"]) assert.ok(!fn.includes(c), c);
  });
  it("contador não gera link do portal", () => {
    assert.ok(/OR public\.eh_contador_na_org\(p_org_id\) THEN\s+RAISE EXCEPTION/.test(sql));
  });
  it("listas do Financeiro usam a função própria", () => {
    const s = ler("js/services/clientes.service.js");
    assert.equal(s.split("await listClientesBasicosContador()").length, 3);
    assert.equal(ler("js/services/contas-receber.service.js").split("comPaciente(data)").length, 3);
  });
});

describe("Lote 167 — portal", () => {
  it("regra que criava sessão sem login foi apagada", () => {
    assert.ok(ler("supabase/supabase-portal-sessao-sem-login-colar.sql").includes('DROP POLICY IF EXISTS "client_session_insert_internal" ON public.client_sessions;'));
  });
});
