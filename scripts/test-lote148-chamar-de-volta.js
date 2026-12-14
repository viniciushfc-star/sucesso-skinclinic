/**
 * Lote 148 — Relatório de UX, item 21.
 * "Relacionamento" (menu) e a aba "Retenção" (Hoje) viraram uma tela só: "Chamar de volta".
 * "O mês" mora num lugar só: Financeiro → Visão geral. Hoje tem só o atalho "Ver o mês".
 * Só lê código.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ITENS_MENU, PADRAO_POR_FUNCAO, normalizarEscolha } from "../js/utils/menu-funcao.js";
import textos from "../js/i18n/textos.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (f) => fs.readFileSync(path.join(root, f), "utf8");
const html = src("dashboard.html");
const spa = src("js/core/spa.js");

describe("Lote 148 — tela Chamar de volta", () => {
  it("menu tem um item só, Chamar de volta, e nenhum Relacionamento", () => {
    const menu = html.slice(html.indexOf('<ul class="sidebar-menu">'), html.indexOf('class="sidebar-footer"'));
    assert.match(menu, /data-view="chamar-de-volta"[^>]*>[\s\S]*?<span class="sidebar-label">Chamar de volta<\/span>/);
    assert.doesNotMatch(menu, /data-view="crm"/);
    assert.doesNotMatch(menu, /Relacionamento/);
  });

  it("a tela junta fila, inativos, lista de espera e o retorno das pacientes", () => {
    const tela = html.slice(html.indexOf('id="view-chamar-de-volta"'), html.indexOf('id="view-calendario-conteudo"'));
    assert.match(tela, /<h2>Chamar de volta<\/h2>/);
    for (const id of ["crmListaFila", "crmListaInativos", "crmListaRadar", "crmListaEspera", "crmFormEspera", "crmFunil", "chamarRetorno"]) {
      assert.ok(tela.includes(`id="${id}"`), id);
    }
    assert.ok(!html.includes('id="view-crm"'));
  });

  it("Hoje não tem mais as abas Mês e Retenção", () => {
    assert.doesNotMatch(html, /data-cockpit-tab=/);
    assert.ok(!html.includes('id="cockpitPaneMes"'));
    assert.ok(!html.includes('id="cockpitPaneRetencao"'));
    const v = src("js/views/dashboard.views.js");
    assert.doesNotMatch(v, /setCockpitTab|montarRetencao|getCockpitMesSnapshot/);
  });

  it("o retorno abre só para quem vê o financeiro e só calcula ao abrir", () => {
    const v = src("js/views/crm.views.js");
    assert.match(v, /import \{ montarRetencao \} from "\.\/retencao\.views\.js"/);
    assert.match(v, /checkPermission\("financeiro:view"\)/);
    assert.match(v, /addEventListener\("toggle"/);
    assert.match(v, /section === "retorno"/);
    const det = html.slice(html.indexOf('id="chamarRetornoDet"') - 60, html.indexOf('id="chamarRetorno"'));
    assert.match(det, /hidden/);
  });
});

describe("Lote 148 — rotas antigas", () => {
  it("crm, relacionamento e retencao redirecionam para chamar-de-volta", () => {
    for (const velha of ["crm", "relacionamento", "retencao"]) {
      assert.match(spa, new RegExp(`\\b${velha}: "chamar-de-volta"`), velha);
    }
    assert.match(spa, /logs: "auditoria"/);
    assert.match(spa, /if \(ROTAS_ANTIGAS\[route\]\)/);
    assert.match(spa, /history\.replaceState\(\{\}, "", "#" \+ nova\)/);
    assert.match(spa, /routes\[hash\] \|\| ROTAS_ANTIGAS\[hash\]/);
    assert.match(spa, /"chamar-de-volta": \{\n?\r?\n?\s*view: "crm\.views\.js",\s*\r?\n\s*permission: "clientes:manage"/);
  });

  it("título da tela no VIEW_TITLES e texto traduzido", () => {
    assert.match(spa, /"chamar-de-volta": "Chamar de volta"/);
    assert.doesNotMatch(spa, /crm: "Relacionamento"/);
    const linha = (pt) => textos.find((t) => t[0] === pt);
    for (const pt of ["Chamar de volta", "Ver o mês", "Este mês", "Chamar de volta: inativos, lista de espera e retorno"]) {
      const t = linha(pt);
      assert.ok(t, pt);
      assert.equal(t.length, 3);
      assert.ok(t[1] && t[2], pt);
    }
    assert.ok(!linha("Relacionamento"));
  });

  it("nenhum botão nem navegação do app aponta para a rota velha", () => {
    const arquivos = [
      "js/views/agenda.views.js",
      "js/views/marketing.views.js",
      "js/views/dashboard.views.js",
      "js/services/intelligence.service.js",
      "js/utils/reuniao-hoje.js",
    ];
    for (const f of arquivos) {
      const s = src(f);
      assert.doesNotMatch(s, /navigate\("crm"\)|data-view="crm"|view: "crm"/, f);
    }
  });

  it("menu por função: recepção vê Chamar de volta; escolha antiga com crm continua valendo", () => {
    assert.ok(ITENS_MENU.some((i) => i.chave === "chamar-de-volta" && i.rotulo === "Chamar de volta" && i.permissao === "clientes:manage"));
    assert.ok(!ITENS_MENU.some((i) => i.chave === "crm"));
    assert.ok(PADRAO_POR_FUNCAO.recepcao.includes("chamar-de-volta"));
    assert.deepEqual(normalizarEscolha({ recepcao: ["dashboard", "crm", "chamar-de-volta"] }), { recepcao: ["dashboard", "chamar-de-volta"] });
  });
});

describe("Lote 148 — o mês num lugar só", () => {
  it("o mês fica em Financeiro → Visão geral", () => {
    const fin = html.slice(html.indexOf('id="financeiroPanelVisaoGeral"'), html.indexOf('id="financeiroSimuladorFormasWrap"'));
    assert.match(fin, /id="financeiroMes"/);
    for (const id of ["cockpitMesKpis", "cockpitMesRanking", "cockpitMesHint", "cockpitMesLucroHora", "cockpitMesMetas"]) {
      assert.ok(fin.includes(`id="${id}"`), id);
      assert.equal(html.split(`id="${id}"`).length, 2, `${id} só uma vez`);
    }
    const f = src("js/views/financeiro.views.js");
    assert.match(f, /import \{ montarResumoMes \} from "\.\/mes-resumo\.js"/);
    assert.match(f, /montarResumoMes\(\)\.catch/);
    assert.match(src("js/views/mes-resumo.js"), /export async function montarResumoMes\(\)/);
  });

  it("Hoje só tem o atalho Ver o mês, para quem vê o financeiro", () => {
    const hoje = html.slice(html.indexOf('id="view-dashboard"'), html.indexOf('id="cockpitPaneHoje"'));
    assert.match(hoje, /id="btnHojeVerMes" data-view="financeiro" data-financeiro-tab="visao-geral">Ver o mês</);
    assert.match(hoje, /id="hojeVerMesWrap" hidden/);
    const v = src("js/views/dashboard.views.js");
    assert.match(v, /getElementById\("hojeVerMesWrap"\)[\s\S]{0,120}checkPermission\("financeiro:view"\)/);
  });
});
