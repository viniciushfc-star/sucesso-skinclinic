/**
 * Lote 109 — ficha da paciente com todas as abas à vista e tela Hoje mais enxuta
 * (agenda e atenção primeiro; análise do dia dobrada).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 109 abas da ficha", () => {
  it("as 7 abas ficam na mesma faixa, sem o menu Mais", () => {
    const v = src("js/views/cliente-perfil.views.js");
    const ini = v.indexOf('<div class="cliente-perfil-tabs"');
    const faixa = v.slice(ini, v.indexOf("</div>", ini));
    for (const t of ["dados", "historico", "protocolo", "evolucao", "rotina-skincare", "pacotes", "orcamentos"]) {
      assert.ok(faixa.includes(`data-tab="${t}"`), t);
    }
    assert.ok(!v.includes("perfil-tabs-mais"), "sem <details> Mais");
    assert.match(v, /btn\.scrollIntoView\?\.\(\{ block: "nearest", inline: "nearest" \}\)/);
  });
});

describe("Lote 109 tela Hoje", () => {
  const html = src("dashboard.html");
  const pane = html.slice(html.indexOf('id="cockpitPaneHoje"'), html.indexOf('id="dashboardMoreMetrics"'));
  const pos = (id) => pane.indexOf(`id="${id}"`);

  it("ordem: números, agenda, atenção, fechar o dia e por último a análise dobrada", () => {
    assert.ok(pos("cockpitKpis") < pos("dashboardAgendaHoje"));
    assert.ok(pos("dashboardAgendaHoje") < pos("cockpitAtencao"));
    assert.ok(pos("cockpitAtencao") < pos("cockpitFecharDia"));
    assert.ok(pos("cockpitFecharDia") < pos("cockpitAnalise"));
  });

  it("reunião, o que mudou e por que mudou ficam dentro da análise", () => {
    const det = pane.slice(pos("cockpitAnalise"), pane.indexOf("</details>"));
    for (const id of ["cockpitReuniao", "cockpitMudancaOntem", "cockpitExecutive"]) assert.ok(det.includes(`id="${id}"`), id);
    assert.match(det, /<summary>Análise do dia/);
  });

  it("dia calmo abre a análise sem salvar como preferência; escolha da pessoa fica guardada", () => {
    const v = src("js/views/dashboard.views.js");
    assert.match(v, /prepararAnaliseDoDia\(calmo\)/);
    assert.match(v, /det\.open = calmo \|\| preferencia === "1"/);
    assert.match(v, /if \(det\._calmo\) return/);
    assert.match(v, /try \{ localStorage\.setItem\(CHAVE_ANALISE_ABERTA/);
    assert.match(src("js/css/style.css"), /\.cockpit-dia-calmo \.cockpit-analise > summary \{ display: none; \}/);
  });

  it("HTML continua equilibrado", () => {
    assert.equal((html.match(/<div\b/g) || []).length, (html.match(/<\/div>/g) || []).length);
    assert.equal((html.match(/<details\b/g) || []).length, (html.match(/<\/details>/g) || []).length);
  });
});
