/** Lote 182 — trazer listas sem precisar arrumar a planilha: cabeçalho, tipo e abas achados sozinhos. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TIPOS_IMPORTACAO, adivinharTipo, descobrirTipo, camposDestino, htmlMapaColunas, parsePlanilhaTexto, sugerirMapa, sugerirPeloConteudo } from "../js/utils/import-mapa.js";
import { pareceXlsx } from "../js/utils/xlsx-lite.js";
import { textoTrazer } from "../js/utils/import-ritmo.js";
import { htmlContas, htmlPerguntaTipo, htmlProximoPasso } from "../js/utils/import-tela.js";

const ler = (p) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", p), "utf8");

describe("lote182 importar fácil", () => {
  it("pula o título do relatório e acha a linha com os nomes das colunas", () => {
    const p = parsePlanilhaTexto("Clínica Bela\nRelatório de 01/01/2026, geral\n\nPaciente;Celular\nAna Lima;11988887777");
    assert.deepEqual(p.headers, ["Paciente", "Celular"]);
    assert.equal(p.rows.length, 1);
    assert.equal(p.puladas, 2);
  });
  it("lista sem nomes de colunas não perde a primeira pessoa", () => {
    const p = parsePlanilhaTexto("Ana Lima\t11988887777\tana@x.com\t123.456.789-09\nBia Reis\t(11) 97777-6666\t\t");
    assert.equal(p.semCabecalho, true);
    assert.equal(p.rows.length, 2);
    const m = sugerirPeloConteudo(p.headers, p.rows, "clientes");
    assert.equal(descobrirTipo(p), "clientes");
    assert.equal(descobrirTipo(parsePlanilhaTexto("01/02/2027;14:30;Ana Lima;11988887777")), "agenda");
    assert.deepEqual([m.nome, m.telefone, m.email, m.cpf], ["Coluna 1", "Coluna 2", "Coluna 3", "Coluna 4"]);
  });
  it("cabeçalho desconhecido continua sendo cabeçalho", () => {
    assert.deepEqual(parsePlanilhaTexto("Foo;Bar\nx;y").headers, ["Foo", "Bar"]);
  });
  it("descobre o tipo da lista e pergunta quando há dúvida", () => {
    assert.equal(adivinharTipo(["Nome", "Telefone"]), "clientes");
    assert.equal(adivinharTipo(["Data", "Hora", "Paciente", "Telefone"]), "agenda");
    assert.equal(adivinharTipo(["Produto", "Qtd"]), "estoque");
    assert.equal(adivinharTipo(["Data", "Valor", "Descrição"]), "financeiro");
    assert.equal(adivinharTipo(["Nome", "Preço"]), "");
    assert.match(htmlPerguntaTipo(3), /data-lista-tipo="estoque"/);
  });
  it("a planilha pronta volta com todas as colunas no lugar certo", () => {
    for (const t of TIPOS_IMPORTACAO) {
      const nomes = camposDestino(t).map((c) => c.label);
      assert.equal(adivinharTipo(nomes), t);
      const m = sugerirMapa(nomes, t);
      for (const c of camposDestino(t)) assert.equal(m[c.id], c.label);
    }
  });
  it("CSV no Windows com Excel instalado não é lido como .xlsx", () => {
    assert.equal(pareceXlsx({ name: "lista.csv", type: "application/vnd.ms-excel" }), false);
    assert.equal(pareceXlsx({ name: "lista.xlsx", type: "" }), true);
  });
  it("mostra exemplo de cada coluna, contas claras e a próxima lista", () => {
    assert.match(htmlMapaColunas("clientes", ["Col"], {}, { Col: "<b>Ana" }), /Col \(ex\.: &lt;b/);
    assert.match(htmlContas("clientes", { okEstimado: 1, ignorados: 2, problemas: 0 }), /pronta para entrar[\s\S]*já existem/);
    assert.equal(textoTrazer("clientes", 120), "Trazer 120 clientes");
    assert.equal(textoTrazer("estoque", 1), "Trazer 1 linha");
    assert.match(htmlProximoPasso({ procedimentos: 1, clientes: 0, estoque: 0, agenda: 0, financeiro: 0 }, []), /data-roteiro-trazer="clientes"/);
    assert.equal(htmlProximoPasso({ procedimentos: 1, clientes: 1, estoque: 1, agenda: 1, financeiro: 1 }, []), "");
  });
  it("a tela tem três passos e não fala em mapa nem em mapear", () => {
    const html = ler("dashboard.html");
    const tela = html.slice(html.indexOf('id="view-export"'), html.indexOf('id="importHistorico"'));
    assert.equal((tela.match(/data-passo=/g) || []).length, 3);
    assert.doesNotMatch(tela, /mapeia|mapa|prévia/i);
  });
});
