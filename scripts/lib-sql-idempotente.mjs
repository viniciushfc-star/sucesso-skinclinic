/**
 * Confere se um SQL pode rodar de novo sem erro (sem banco, só leitura do texto).
 * Devolve a lista de trechos que quebrariam numa segunda execução.
 */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function problemasIdempotencia(sql) {
  const s = String(sql || "").replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const p = [];
  for (const m of s.matchAll(/create\s+table\s+(?!if\s+not\s+exists)([\w."]+)/gi)) p.push(`tabela sem IF NOT EXISTS: ${m[1]}`);
  for (const m of s.matchAll(/create\s+(?:unique\s+)?index\s+(?!if\s+not\s+exists)(?:concurrently\s+)?([\w"]+)/gi)) p.push(`índice sem IF NOT EXISTS: ${m[1]}`);
  for (const m of s.matchAll(/create\s+policy\s+("[^"]+"|\w+)/gi)) {
    const nome = m[1].replace(/"/g, "");
    const dropa = new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+"?${esc(nome)}"?`, "i").test(s);
    // Alguns scripts criam a política dentro de um bloco que confere pg_policies antes.
    if (!dropa && !/pg_policies/i.test(s)) p.push(`política sem DROP antes: ${nome}`);
  }
  for (const m of s.matchAll(/create\s+function\s+([\w."]+)/gi)) {
    if (!new RegExp(`drop\\s+function\\s+if\\s+exists\\s+${esc(m[1])}`, "i").test(s)) p.push(`função sem OR REPLACE nem DROP: ${m[1]}`);
  }
  for (const m of s.matchAll(/create\s+trigger\s+(\w+)/gi)) {
    if (!new RegExp(`drop\\s+trigger\\s+if\\s+exists\\s+${esc(m[1])}`, "i").test(s)) p.push(`gatilho sem DROP antes: ${m[1]}`);
  }
  return p;
}
