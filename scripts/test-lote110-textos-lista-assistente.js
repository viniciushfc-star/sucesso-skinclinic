/**
 * Lote 110 — textos sem jargão interno, lista de pacientes em cartões no celular
 * e botão do assistente que não cobre o conteúdo.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lerCssDoApp } from "./lib-css-app.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { proximaAcaoDoHorario } from "../js/utils/sala-espera.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 110 textos", () => {
  it("tela Hoje sem 'elo', 'lote da madrugada' nem 'Sem WhatsApp automático' repetido", () => {
    const view = src("js/views/dashboard.views.js");
    assert.ok(!view.includes("neste elo"));
    assert.ok(!view.includes("lote da madrugada"));
    assert.ok(!view.includes("Não criou lançamento"));
    const html = src("dashboard.html");
    const hoje = html.slice(html.indexOf('id="view-dashboard"'), html.indexOf('id="view-export"'));
    assert.ok(!hoje.includes("Sem WhatsApp automático"));
    assert.ok(!src("js/utils/reuniao-hoje.js").includes('lead: "Sem WhatsApp'));
    assert.equal(proximaAcaoDoHorario({ id: 1 }).hint, "Marque quando a pessoa chegar.");
  });

  it("'Fonte:' sai da leitura e vira dica (title) com 'Dados:'", () => {
    const view = src("js/views/dashboard.views.js");
    assert.match(view, /cockpit-row-fonte/, "dado continua no HTML");
    assert.match(view, /title="Dados: \$\{escapeHtml\(item\.fonte/);
    assert.match(view, /title="Dados: \$\{fonte\}"/);
    assert.match(lerCssDoApp(ROOT), /\.cockpit-row-fonte, \.cockpit-reuniao-fonte, \.cockpit-fechar-dia-fonte \{ display: none !important; \}/);
    // A mensagem do cartão vazio não pode usar a classe escondida.
    assert.match(view, /<strong>Nada a destacar<\/strong><span>Ainda sem dados suficientes hoje\.<\/span>/);
  });

  it("erro das salas sem falar de RLS para a clínica", () => {
    const e = src("js/views/empresa.views.js");
    assert.ok(!e.includes("políticas RLS"));
  });
});

describe("Lote 110 lista de pacientes no celular", () => {
  it("células com classe e cartão em telas até 720px", () => {
    const v = src("js/views/clientes.views.js");
    for (const c of ["clientes-td-nome", "clientes-td-relacao", "clientes-td-estado", "clientes-td-contato", "clientes-td-desde"]) {
      assert.ok(v.includes(`class="${c}"`), c);
    }
    const css = lerCssDoApp(ROOT);
    assert.match(css, /grid-template-areas: "nome nome" "rel estado" "contato contato" "acoes acoes";/);
    assert.match(css, /\.clientes-table thead \{ display: none; \}/);
  });
});

describe("Lote 110 botão do assistente", () => {
  it("menor no celular, some ao rolar para baixo e o fim da página tem folga", () => {
    const n = src("js/views/notificacoes.views.js");
    assert.match(n, /function recolherFabAoRolar\(fab\)/);
    assert.match(n, /if \(fab\) recolherFabAoRolar\(fab\)/);
    assert.match(n, /\{ capture: true, passive: true \}/);
    const css = lerCssDoApp(ROOT);
    assert.match(css, /\.copilot-fab\.copilot-fab--recolhido \{ transform: translateY\(90px\); opacity: 0; pointer-events: none; \}/);
    assert.match(css, /\.main-content \{ padding-bottom: 80px; \}/);
    // A regra geral "body:has(.app-wrapper) button { width: auto }" vencia a largura.
    assert.match(css, /body:has\(\.app-wrapper\) \.copilot-fab \{ width: 56px; height: 56px; padding: 0; \}/);
    assert.match(css, /body:has\(\.app-wrapper\) \.copilot-fab:not\(\.copilot-fab--hidden\) \{ display: inline-flex;/);
  });
});
