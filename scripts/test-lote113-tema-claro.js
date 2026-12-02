/**
 * Lote 113 — visual "claro e suave" (opção B): menu claro com ícones de linha,
 * botões em pílula e tema carregado depois do CSS principal.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

describe("Lote 113 tema claro", () => {
  const html = src("dashboard.html");
  const menu = html.slice(html.indexOf('<aside'), html.indexOf("</aside>"));

  it("menu lateral sem emoji: todo item tem ícone de linha", () => {
    assert.ok(!EMOJI.test(menu), "sobrou emoji no menu");
    const itens = (menu.match(/<span class="sidebar-icon">/g) || []).length;
    const svgs = (menu.match(/<span class="sidebar-icon"><svg class="sc-ico"/g) || []).length;
    assert.equal(svgs, itens);
    assert.ok(itens >= 30);
  });

  it("sino, menu do celular e assistente também com ícone de linha", () => {
    assert.match(html, /notif-bell-icon" aria-hidden="true"><svg class="sc-ico"/);
    assert.match(html, /title="Menu"><svg class="sc-ico"/);
    assert.match(html, /id="copilotFab"[^>]*><svg class="sc-ico"/);
  });

  it("tema carregado depois do style.css", () => {
    assert.ok(html.indexOf("tema-claro.css") > html.indexOf("js/css/style.css"));
  });

  it("menu claro, item ativo em teal clarinho, botões em pílula; modo escuro intacto", () => {
    const css = src("js/css/tema-claro.css");
    assert.match(css, /:not\(\.dark\) \.sidebar \{\s*background: var\(--sc-paper\) !important;/);
    assert.match(css, /\.sidebar-item\.active,[\s\S]*background: var\(--sc-teal-soft\) !important;/);
    assert.match(css, /\.btn-primary,\s*body:has\(\.app-wrapper\) \.btn-secondary \{\s*border-radius: 999px;/);
    assert.match(css, /:not\(\.dark\) \.btn-primary \{ background: var\(--sc-ameixa\)/);
    assert.ok(!/^body\.dark/m.test(css), "não mexe no modo escuro");
  });
});
