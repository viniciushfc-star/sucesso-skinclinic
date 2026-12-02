/**
 * Banco reproduzível: todo script "colar" tem migration com o mesmo conteúdo.
 * Barra três situações: script colar novo sem migration; script colar alterado
 * depois (a migration ficou para trás); migration nova que não pode rodar de novo.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { coberturaColar, objetosCriados } from "./lib-migrations-cobertura.mjs";
import { problemasIdempotencia } from "./lib-sql-idempotente.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIG = join(ROOT, "supabase", "migrations");

/** Fora das migrations de propósito (motivo registrado no README das migrations). */
const EXCECOES = {
  "supabase-fase0-banco-compat-colar.sql": "só diagnóstico: lê o banco",
  "supabase-fase0-banco-limpeza-colar.sql": "limpeza única de tabelas antigas",
  "supabase-fase0-banco-limpeza-legado-colar.sql": "limpeza única de tabelas antigas",
};

const migracoes = readdirSync(MIG).filter((n) => n.endsWith(".sql")).sort();
const ler = (p) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

describe("Migrations cobrem os scripts colar", () => {
  it("todo objeto criado por um script colar existe em alguma migration", () => {
    const faltas = coberturaColar(ROOT)
      .filter((r) => r.faltando.length && !EXCECOES[r.arquivo])
      .map((r) => `${r.arquivo}: ${r.faltando.join(", ")}`);
    assert.deepEqual(faltas, [], "Crie a migration correspondente (mesmo conteúdo) em supabase/migrations/");
  });

  it("migration gerada de um colar continua idêntica a ele", () => {
    const divergentes = [];
    for (const n of migracoes) {
      const m = ler(join(MIG, n));
      const origem = m.match(/^-- Migration gerada a partir de (supabase\/[\w.-]+\.sql)/);
      if (!origem) continue;
      const corpoMig = m.split("\n").slice(3).join("\n"); // 3 linhas de cabeçalho
      if (corpoMig !== ler(join(ROOT, origem[1]))) divergentes.push(`${n} ≠ ${origem[1]}`);
    }
    assert.deepEqual(divergentes, [], "Alterou o colar? Crie uma migration nova com a mudança.");
  });

  it("migrations a partir de 02/12/2026 podem rodar de novo sem erro", () => {
    const ruins = [];
    for (const n of migracoes.filter((x) => x >= "20261202")) {
      const p = problemasIdempotencia(ler(join(MIG, n)));
      if (p.length) ruins.push(`${n}: ${p.join(" | ")}`);
    }
    assert.deepEqual(ruins, []);
  });

  it("exceções existem e o README explica o motivo", () => {
    const readme = ler(join(MIG, "README.md"));
    for (const arq of Object.keys(EXCECOES)) {
      assert.ok(readme.includes(arq), `README sem a exceção ${arq}`);
      assert.ok(readdirSync(join(ROOT, "supabase")).includes(arq), `exceção sumiu: ${arq}`);
    }
  });

  it("leitor de objetos reconhece tabela, coluna, função, política e gatilho", () => {
    const o = objetosCriados(`
      CREATE TABLE IF NOT EXISTS public.x (id uuid);
      ALTER TABLE public.x ADD COLUMN IF NOT EXISTS nome text, ADD COLUMN idade int;
      CREATE OR REPLACE FUNCTION public.f(a text) RETURNS void AS $$ $$ LANGUAGE sql;
      CREATE POLICY "org x" ON public.x FOR ALL USING (true);
      CREATE TRIGGER trg_x BEFORE INSERT ON public.x FOR EACH ROW EXECUTE FUNCTION f();
      -- CREATE TABLE comentada (ignorada)
    `);
    for (const k of ["tabela:x", "coluna:x.nome", "coluna:x.idade", "funcao:f", "politica:org x", "gatilho:trg_x"]) assert.ok(o.has(k), k);
    assert.ok(![...o].some((k) => k.includes("comentada")));
  });
});
