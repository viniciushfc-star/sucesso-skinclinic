/**
 * Lote 150 — telas vazias com o próximo passo (relatório de UX, item 24).
 * Toda lista principal vazia usa o padrão de js/ui/estados.js (vazioHtml):
 * título curto, uma frase do que é e um botão que faz o mesmo que o botão
 * principal da tela (aciona o #id que já existe, põe o cursor no campo ou abre a tela via data-view).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { vazioHtml } from "../js/ui/estados.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 150 telas vazias", () => {
  it("vazioHtml: botão por #alvo ou por data-view, nada de segundo padrão", () => {
    const porAlvo = vazioHtml({ titulo: "Nada", texto: "Frase", acao: { rotulo: "Criar", alvo: "btnX" } });
    assert.match(porAlvo, /class="sc-vazio"/);
    assert.match(porAlvo, /data-vazio-acao="btnX"/);
    const porTela = vazioHtml({ titulo: "Nada", acao: { rotulo: "Abrir", view: "clientes" } });
    assert.match(porTela, /data-view="clientes"/);
    assert.doesNotMatch(porTela, /data-vazio-acao/);
    assert.doesNotMatch(vazioHtml({ titulo: "Nada" }), /<button/);
    const est = ler("js/ui/estados.js");
    assert.match(est, /INPUT\|TEXTAREA\|SELECT/, "alvo que é campo recebe o cursor");
    for (const ic of ["presente", "megafone", "caixa", "documento"]) assert.match(est, new RegExp(`${ic}:`));
  });

  const casos = [
    ["js/views/campanhas.views.js", ["cpNome"], ["Nenhuma campanha ainda.\"))}</p>"]],
    ["js/views/vale-presente.views.js", ["valeNovo"], ["Nenhum vale aqui."]],
    ["js/views/clube.views.js", ["clubeNome", "view: \"clientes\"", "view: \"empresa-fidelizar\""], ["Nenhum plano ainda. Crie o primeiro abaixo.", "Ninguém assina ainda. A adesão", "Crie em Configurações › Fidelizar"]],
    ["js/views/estoque.views.js", ["btnEstoqueCadastrarProduto", "btnEstoqueEntradaManual", "btnEstoqueIrEntrada"], ["Nenhum lote com saldo. Entradas"]],
    ["js/views/cliente-perfil.views.js", ["btnNovoOrcamento", "btnVenderPacote", "btnGerarRotinaIA", "protocoloSelect"], ["Nenhum orçamento. Clique", "Nenhum pacote. Clique", "Nenhuma rotina cadastrada.", "<li>Nenhum registro ainda.</li>"]],
    ["js/views/financeiro.views.js", ["btnNovaContaAPagar", "btnNovaMeta", "btnNovaParticipacao", "btnVincularConta"], ["Nenhuma conta a pagar. Clique", "Nenhuma meta. Clique", "Nenhuma participação nos lucros. Clique", "Nenhuma conta ou cartão vinculado. Clique"]],
    ["js/views/calendario-conteudo.views.js", ["calendarioConteudoBtnNovo"], ["Nenhum conteúdo. Crie um rascunho"]],
    ["js/views/crm.views.js", ["crmEsperaNome"], ["Lista vazia. Quando lotar"]],
    ["js/views/estudo-caso.views.js", ["estudoCasoTipoPele"], ["Nenhum caso registrado para este protocolo"]],
  ];

  for (const [arq, alvos, antigos] of casos) {
    it(`${arq}: tela vazia padrão com próximo passo`, () => {
      const src = ler(arq);
      assert.match(src, /import \{[^}]*vazioHtml[^}]*\} from "\.\.\/ui\/estados\.js"/);
      assert.match(src, /import \{ t \} from "\.\.\/i18n\/index\.js"/);
      for (const a of alvos) assert.ok(src.includes(a.startsWith("view:") ? a : `alvo: "${a}"`), `${arq} aponta para ${a}`);
      for (const v of antigos) assert.ok(!src.includes(v), `${arq} ainda tem o texto solto: ${v}`);
    });
  }

  it("os botões das telas vazias existem na tela", () => {
    const html = ler("dashboard.html");
    for (const id of ["btnEstoqueCadastrarProduto", "btnEstoqueEntradaManual", "btnEstoqueIrEntrada", "btnNovaContaAPagar", "btnNovaMeta", "btnNovaParticipacao", "btnVincularConta", "calendarioConteudoBtnNovo", "crmEsperaNome", "estudoCasoTipoPele", "data-view=\"empresa-fidelizar\""]) {
      assert.ok(html.includes(id.includes("=") ? id : `id="${id}"`), `dashboard.html tem ${id}`);
    }
    assert.ok(ler("js/views/campanhas.views.js").includes('id="cpNome"'));
    assert.ok(ler("js/views/vale-presente.views.js").includes('id="valeNovo"'));
    assert.ok(ler("js/views/clube.views.js").includes('id="clubeNome"'));
    const perfil = ler("js/views/cliente-perfil.views.js");
    for (const id of ["btnNovoOrcamento", "btnVenderPacote", "btnGerarRotinaIA", "protocoloSelect"]) assert.ok(perfil.includes(`id="${id}"`));
  });

  it("estoque: vazios do HTML preenchidos pelo padrão, sem texto solto", () => {
    const html = ler("dashboard.html");
    assert.match(html, /<div id="estoqueResumoEmpty" class="hidden"><\/div>/);
    assert.match(html, /<div id="estoqueCatalogoEmpty" class="hidden"><\/div>/);
    assert.match(html, /<div id="estoqueEmpty" class="hidden"><\/div>/);
    assert.ok(!html.includes("Nenhum produto cadastrado. Use Cadastrar produto."));
    assert.match(ler("js/views/estoque.views.js"), /function preencherVazios\(\)/);
  });

  it("textos novos em pt, es e en", () => {
    const mapa = new Map(textos.map((l) => [l[0], l]));
    for (const s of [
      "Criar primeira campanha", "Vender o primeiro vale", "Criar primeiro plano", "Abrir pacientes", "Criar plano do clube",
      "Cadastrar primeiro produto", "Registrar primeira entrada", "Registrar o que chegou", "Criar primeiro orçamento",
      "Vender primeiro pacote", "Gerar primeira rotina", "Registrar primeira sessão", "Lançar primeira conta", "Criar primeira meta",
      "Registrar participação", "Vincular cartão ou conta", "Criar primeiro conteúdo", "Colocar alguém na espera", "Registrar primeiro caso",
    ]) {
      const l = mapa.get(s);
      assert.ok(l, `falta tradução: ${s}`);
      assert.equal(l.length, 3);
      assert.ok(l[1] && l[2]);
    }
  });

  it("erros continuam passando por mensagemDeErro", () => {
    assert.match(ler("js/views/clube.views.js"), /mensagemDeErro\(err\)/);
    assert.match(ler("js/views/campanhas.views.js"), /mensagemDeErro/);
  });
});
