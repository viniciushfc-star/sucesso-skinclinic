/**
 * Lote 157 — telas vazias que ficaram de fora do lote 150 (relatório de UX, item 24).
 * Busca/filtro sem resultado: "Nenhum resultado para "X"" + Limpar busca/filtro
 * (e Cadastrar "X" onde faz sentido), pelo semResultadoHtml de js/ui/estados.js.
 * Telas de configuração e do painel master sem texto seco: vazioHtml com o próximo passo.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { semResultadoHtml, vazioHtml } from "../js/ui/estados.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 157 vazios restantes", () => {
  it("semResultadoHtml: termo, limpar e cadastrar no mesmo padrão do vazio", () => {
    const h = semResultadoHtml({ termo: "Ana <b>", limpar: ["clientesSearch", "valeFiltro=todos"], cadastrar: { alvo: "btnNovoCliente", campo: "name" } });
    assert.match(h, /class="sc-vazio sc-sem-resultado"/);
    assert.match(h, /Nenhum resultado para &quot;Ana &lt;b&gt;&quot;/, "termo escapado");
    assert.match(h, /data-vazio-limpar="clientesSearch,valeFiltro=todos">Limpar busca</);
    assert.match(h, /data-vazio-acao="btnNovoCliente" data-vazio-campo="name" data-vazio-valor="Ana &lt;b&gt;">Cadastrar &quot;Ana &lt;b&gt;&quot;</);
    const f = semResultadoHtml({ limpar: ["x"], cadastrar: { alvo: "y" } });
    assert.match(f, /Nenhum resultado com esse filtro/);
    assert.match(f, />Limpar filtro</);
    assert.doesNotMatch(f, /data-vazio-acao/, "sem termo não oferece cadastrar");
    assert.doesNotMatch(semResultadoHtml({ termo: "x" }), /<button/);
    assert.match(vazioHtml({ titulo: "a" }), /sc-vazio/, "vazioHtml do lote 150 continua igual");
  });

  it("um ouvinte só: limpar zera campo/select e clica botão; cadastrar preenche o formulário", () => {
    const est = ler("js/ui/estados.js");
    assert.match(est, /\[data-vazio-limpar\]/);
    assert.match(est, /selectedIndex = 0/);
    assert.match(est, /el\.click\(\)/);
    assert.match(est, /dataset\.vazioCampo/);
    assert.match(ler("js/css/style.css"), /\.sc-vazio-acoes \{/);
  });

  const usos = [
    ["js/views/clientes.views.js", ["semResultadoHtml", 'alvo: "btnNovoCliente", campo: ehTelefone ? "phone" : "name"', '"clientesSearch", "clientesFilterState", "clientesFilterRelacao"'], ["Ninguém com essa busca"]],
    ["js/views/estoque.views.js", ["semResultadoHtml", "avisarSemResultado(", '"estoquePosseTodos"', 'campo: "estoqueCatNome"'], []],
    ["js/views/procedimento.views.js", ["semResultadoHtml", "totalSemFiltro", '"procFilterCategory", "procFilterStatus", "procFilterValor"'], ["Nenhum procedimento realizado no período (agenda com procedure_id"]],
    ["js/views/crm.views.js", ["semResultadoHtml", '"crmRadarTodos"'], ["Ninguém neste recorte. Bom sinal"]],
    ["js/views/vale-presente.views.js", ['"valeFiltro=todos"'], ["Troque o filtro acima para ver os outros vales."]],
    ["js/views/calendario-conteudo.views.js", ['limpar: ["calendarioConteudoFiltro"]'], []],
    ["js/views/logs.views.js", ["semResultadoHtml", '"logsFilterPeriod"', "vazioHtml("], ["Nenhum 5xx/webhook/job", "Nenhum registro de auditoria ainda.", '<p class="logs-empty">']],
    ["js/views/team.views.js", ['alvo: "btnInvite"', 'view: "estoque"'], ["Nenhum membro na equipe.", "Nenhum membro na organização.", "Nenhuma avaliação de produto ainda. As"]],
    ["js/views/empresa.views.js", ['alvo: "empresaBtnNovaSala"'], ["Use o botão \\\"+ Nova sala\\\""]],
    ["js/views/master.views.js", ["vazioHtml("], ["Nenhum convite pendente."]],
    ["js/views/notificacoes.views.js", ["vazioHtml("], ["<p>Nenhuma notificação</p>"]],
    ["js/views/robo-atendimento.views.js", ["vazioHtml("], ["Nenhuma conversa ainda.</li>", "Nada para revisar.\""]],
  ];
  for (const [arq, tem, antigos] of usos) {
    it(`${arq}: vazio/sem resultado com próximo passo`, () => {
      const src = ler(arq);
      assert.match(src, /from "\.\.\/ui\/estados\.js"/);
      for (const s of tem) assert.ok(src.includes(s), `${arq} deveria ter ${s}`);
      for (const s of antigos) assert.ok(!src.includes(s), `${arq} ainda tem o texto seco: ${s}`);
    });
  }

  it("ids que os botões acionam existem na tela", () => {
    const html = ler("dashboard.html");
    for (const id of ["clientesSearch", "clientesFilterState", "clientesFilterRelacao", "btnNovoCliente", "estoqueBusca", "estoquePosseTodos", "btnEstoqueCadastrarProduto", "procFilterCategory", "procFilterStatus", "procFilterValor", "crmRadarTodos", "calendarioConteudoFiltro", "logsFilterPeriod", "logsFilterType", "logsFilterAck", "btnInvite", "empresaBtnNovaSala"]) {
      assert.ok(html.includes(`id="${id}"`), `dashboard.html tem #${id}`);
    }
    assert.ok(ler("js/views/clientes.views.js").includes('<input id="name"'));
    assert.ok(ler("js/views/estoque.views.js").includes('id="estoqueCatNome"'));
    assert.ok(ler("js/views/vale-presente.views.js").includes('id="valeFiltro"'));
  });

  it("não mexe na tela Hoje nem no relatório de origem", () => {
    for (const arq of ["js/views/dashboard.views.js", "js/views/origem-valor.views.js"]) {
      assert.doesNotMatch(ler(arq), /semResultadoHtml/);
    }
  });

  it("textos novos em pt, es e en, sem emoji", () => {
    const mapa = new Map(textos.map((l) => [l[0], l]));
    for (const s of [
      'Nenhum resultado para "{termo}"', "Nenhum resultado com esse filtro", "Limpar busca", "Limpar filtro", 'Cadastrar "{termo}"',
      "Limpar busca e filtros", "Nenhum procedimento com esses filtros", "Limpar filtros", "Limpar busca e filtro", "Ver todos",
      "Ver todos os vales", "Ver todos os status", "Nenhum registro com esses filtros", "Ninguém na equipe ainda", "Cadastrar profissional",
      "Cadastrar primeira sala", "Nenhum convite esperando aprovação", "Nada para revisar", "Abrir estoque",
    ]) {
      const l = mapa.get(s);
      assert.ok(l, `falta tradução: ${s}`);
      assert.equal(l.length, 3);
      assert.ok(l[1] && l[2]);
      assert.doesNotMatch(l.join(" "), /\p{Extended_Pictographic}/u);
    }
  });
});
