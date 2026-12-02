/**
 * Só leitura: mede no banco real baixas de estoque repetidas e nomes de produto
 * escritos de jeitos diferentes. Mostra contagens e nomes de produto, nunca dados
 * de pacientes. Uso: node scripts/conferir-estoque-duplicados.mjs
 */
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".env", "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, "")])
);
const H = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` };
async function todos(tabela, campos) {
  const out = [];
  for (let de = 0; ; de += 1000) {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${tabela}?select=${campos}&order=created_at.asc`, { headers: { ...H, Range: `${de}-${de + 999}` } });
    if (!r.ok) throw new Error(`${tabela}: ${r.status} ${await r.text()}`);
    const lote = await r.json();
    out.push(...lote);
    if (lote.length < 1000) return out;
  }
}
const chave = (s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ");

const consumo = await todos("estoque_consumo", "id,org_id,produto_nome,quantidade,tipo,agenda_id,protocolo_aplicado_id,created_at");
const entradas = await todos("estoque_entradas", "org_id,produto_nome");
let produtos = [];
try { produtos = await todos("estoque_produtos", "id,org_id,nome,created_at"); } catch (e) { console.log("estoque_produtos:", e.message); }

console.log(`Baixas: ${consumo.length} · Entradas: ${entradas.length} · Produtos cadastrados: ${produtos.length}`);
console.log("Baixas por tipo:", Object.entries(consumo.reduce((a, c) => ((a[c.tipo] = (a[c.tipo] || 0) + 1), a), {})).map(([k, v]) => `${k}=${v}`).join(" "));

// 1) Repetidas no mesmo protocolo aplicado
const porProt = new Map();
for (const c of consumo.filter((c) => c.protocolo_aplicado_id && c.tipo === "estimado")) {
  const k = `${c.protocolo_aplicado_id}|${chave(c.produto_nome)}`;
  porProt.set(k, (porProt.get(k) || 0) + 1);
}
console.log("Repetidas no mesmo protocolo aplicado:", [...porProt.values()].filter((n) => n > 1).length);

// 2) Repetidas na mesma baixa de atendimento (sem protocolo)
const porAg = new Map();
for (const c of consumo.filter((c) => c.agenda_id && !c.protocolo_aplicado_id && c.tipo === "estimado")) {
  const k = `${c.agenda_id}|${chave(c.produto_nome)}`;
  porAg.set(k, (porAg.get(k) || 0) + 1);
}
console.log("Repetidas na mesma baixa de atendimento:", [...porAg.values()].filter((n) => n > 1).length);

// 3) Atendimento com baixa E protocolo aplicado do mesmo produto
const agComProt = new Set(consumo.filter((c) => c.agenda_id && c.protocolo_aplicado_id).map((c) => `${c.agenda_id}|${chave(c.produto_nome)}`));
const cruzadas = [...porAg.keys()].filter((k) => agComProt.has(k)).length;
console.log("Mesmo material baixado pela agenda e pelo protocolo:", cruzadas);

// 4) Nomes do mesmo produto escritos diferente (por clínica)
const grafias = new Map();
for (const r of [...consumo, ...entradas, ...produtos.map((p) => ({ org_id: p.org_id, produto_nome: p.nome }))]) {
  const k = `${r.org_id}|${chave(r.produto_nome)}`;
  if (!grafias.has(k)) grafias.set(k, new Set());
  grafias.get(k).add(String(r.produto_nome || ""));
}
const variantes = [...grafias.values()].filter((s) => s.size > 1);
console.log("Produtos com mais de uma grafia:", variantes.length);
for (const s of variantes.slice(0, 10)) console.log("   ", [...s].map((x) => JSON.stringify(x)).join("  ≈  "));

// 5) Baixas cujo nome não bate com nenhum produto cadastrado
const cadastrados = new Set(produtos.map((p) => `${p.org_id}|${chave(p.nome)}`));
const semCadastro = new Set(consumo.filter((c) => !cadastrados.has(`${c.org_id}|${chave(c.produto_nome)}`)).map((c) => c.produto_nome));
console.log("Nomes baixados sem produto cadastrado:", semCadastro.size, semCadastro.size ? "→ " + [...semCadastro].slice(0, 8).join(", ") : "");
// 6) Produto cadastrado repetido na mesma clínica
const repCad = new Map();
for (const p of produtos) { const k = `${p.org_id}|${chave(p.nome)}`; repCad.set(k, (repCad.get(k) || 0) + 1); }
console.log("Produto cadastrado repetido (mesma clínica):", [...repCad.values()].filter((n) => n > 1).length);
