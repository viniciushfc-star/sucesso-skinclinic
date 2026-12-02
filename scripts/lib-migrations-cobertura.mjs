/**
 * Cobertura dos scripts SQL "colar" pelas migrations (sem banco, só leitura de arquivos).
 * Um script está coberto quando todo objeto que ele cria (tabela, função, coluna,
 * política, gatilho, bucket) também aparece em alguma migration.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const norm = (s) => String(s || "").toLowerCase().replace(/"/g, "").replace(/^public\./, "");

/** Objetos criados por um SQL (nomes normalizados). */
export function objetosCriados(sql) {
  const texto = String(sql || "")
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Set();
  const add = (tipo, nome) => nome && out.add(`${tipo}:${norm(nome)}`);
  for (const m of texto.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)/gi)) add("tabela", m[1]);
  for (const m of texto.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w."]+)\s*\(/gi)) add("funcao", m[1]);
  for (const m of texto.matchAll(/create\s+(?:or\s+replace\s+)?view\s+([\w."]+)/gi)) add("view", m[1]);
  for (const m of texto.matchAll(/create\s+(?:or\s+replace\s+)?trigger\s+([\w"]+)/gi)) add("gatilho", m[1]);
  for (const m of texto.matchAll(/create\s+policy\s+("[^"]+"|[\w]+)/gi)) add("politica", m[1]);
  for (const m of texto.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w."]+)([\s\S]*?);/gi)) {
    for (const c of m[2].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?([\w"]+)/gi)) add("coluna", `${norm(m[1])}.${norm(c[1])}`);
  }
  for (const m of texto.matchAll(/insert\s+into\s+storage\.buckets[\s\S]*?values\s*\(\s*'([^']+)'/gi)) add("bucket", m[1]);
  return out;
}

export function lerSqls(dir) {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .map((n) => ({ nome: n, sql: readFileSync(join(dir, n), "utf8") }));
}

/** Para cada script colar: objetos que nenhuma migration cria. */
export function coberturaColar(raiz) {
  const migrations = lerSqls(join(raiz, "supabase", "migrations"));
  const emMigration = new Set();
  for (const m of migrations) for (const o of objetosCriados(m.sql)) emMigration.add(o);
  return lerSqls(join(raiz, "supabase"))
    .filter((f) => /colar\.sql$/.test(f.nome))
    .map((f) => {
      const objs = [...objetosCriados(f.sql)];
      return { arquivo: f.nome, total: objs.length, faltando: objs.filter((o) => !emMigration.has(o)) };
    });
}
