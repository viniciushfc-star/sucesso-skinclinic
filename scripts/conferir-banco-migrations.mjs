/**
 * Confere, só lendo, quais objetos dos scripts "colar" sem migration existem no banco real.
 * Usa a descrição pública da API (OpenAPI do PostgREST): tabelas, colunas e funções.
 * Não executa função nem altera nada. Políticas, gatilhos e buckets não aparecem ali
 * e ficam como "não conferido".
 *
 * Uso: node scripts/conferir-banco-migrations.mjs
 */
import { readFileSync } from "node:fs";
import { coberturaColar } from "./lib-migrations-cobertura.mjs";

function lerEnv() {
  const env = {};
  for (const linha of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = linha.match(/^([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

const env = lerEnv();
const url = env.SUPABASE_URL;
const chave = env.SUPABASE_SERVICE_KEY;
if (!url || !chave) {
  console.error("Faltam SUPABASE_URL e SUPABASE_SERVICE_KEY no .env");
  process.exit(1);
}

const res = await fetch(`${url}/rest/v1/`, { headers: { apikey: chave, Authorization: `Bearer ${chave}`, Accept: "application/openapi+json" } });
if (!res.ok) {
  console.error("Não consegui ler a descrição da API:", res.status);
  process.exit(1);
}
const api = await res.json();
const tabelas = new Map(Object.entries(api.definitions || {}).map(([t, d]) => [t.toLowerCase(), new Set(Object.keys(d.properties || {}).map((c) => c.toLowerCase()))]));
const funcoes = new Set(Object.keys(api.paths || {}).filter((p) => p.startsWith("/rpc/")).map((p) => p.slice(5).toLowerCase()));

function noBanco(obj) {
  const [tipo, nome] = obj.split(/:(.*)/);
  if (tipo === "tabela") return tabelas.has(nome) ? "existe" : "NÃO EXISTE";
  if (tipo === "coluna") {
    const [t, c] = nome.split(".");
    if (!tabelas.has(t)) return "NÃO EXISTE (tabela)";
    return tabelas.get(t).has(c) ? "existe" : "NÃO EXISTE";
  }
  if (tipo === "funcao") return funcoes.has(nome) ? "existe" : "não visível (pode ser só interna)";
  return "não conferido";
}

const resultado = [];
for (const r of coberturaColar(".")) {
  if (!r.faltando.length) continue;
  const itens = r.faltando.map((o) => ({ obj: o, banco: noBanco(o) }));
  resultado.push({ arquivo: r.arquivo, itens });
  console.log(`\n${r.arquivo}`);
  for (const i of itens) console.log(`  ${i.banco.padEnd(34)} ${i.obj}`);
}
if (process.argv.includes("--json")) console.log(JSON.stringify(resultado));
