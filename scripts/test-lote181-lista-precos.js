/**
 * Lote 181 — cadastrar produtos pela lista de preços (PDF ou foto), com três preços.
 * A leitura pela IA é simulada: aqui se prova o que o aplicativo faz com a resposta dela.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { conferirLista, juntarParte, lerPreco, limparLista, resumoLista } from "../js/utils/lista-precos.js";
import { preparar } from "../js/utils/import-linhas.js";
import { lerParteDaLista, montarPedidoLista } from "../lib/lista-precos-ia.js";
import { lerContinuacao } from "../routes/lista-precos.js";
import { lerArquivo } from "../lib/pedidos-certificado.js";
import { bucketForPath } from "../lib/http-rate-limit.js";

const ler = (p) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", p), "utf8").replace(/\r\n/g, "\n");
const COLS = [{ nome: "Custo", papel: "custo" }, { nome: "Prof.", papel: "profissional" }, { nome: "Final", papel: "cliente" }];
const linha = (nome, precos = ["10,00", "20,00", "30,00"], extra = {}) => ({ nome, unidade: "un", precos, edit: {}, incluir: true, resposta: "", ...extra });
const PDF = `data:application/pdf;base64,${Buffer.from("%PDF-1.7 x").toString("base64")}`;

describe("lote181 leitura", () => {
  it("limpa a resposta da IA e guarda os três preços como estão na lista", () => {
    const r = limparLista(JSON.stringify({ colunas: COLS, tem_mais: true, itens: [["  Toxina  100U ", "fr", "1.250,00", "", null], ["", "un", "1"], "lixo"] }));
    assert.deepEqual(r.itens, [{ nome: "Toxina 100U", unidade: "fr", precos: ["1.250,00", "", ""] }]);
    assert.equal(r.temMais, true);
  });
  it("papel inventado ou repetido vira 'a pessoa escolhe'", () => {
    const r = limparLista(JSON.stringify({ colunas: [{ nome: "A", papel: "custo" }, { nome: "B", papel: "custo" }, { papel: "x" }], itens: [] }));
    assert.deepEqual(r.colunas, [{ nome: "A", papel: "custo" }, { nome: "B", papel: null }, { nome: "Preço 3", papel: null }]);
  });
  it("resposta cortada: aproveita as linhas inteiras e pede o resto", () => {
    const cheio = JSON.stringify({ colunas: COLS, tem_mais: false, itens: [["Gel [azul]", "un", "1", "2", "3"], ["Luva", "cx", "4", "5", "6"]] });
    const r = limparLista(cheio.slice(0, -8));
    assert.deepEqual(r.itens.map((i) => i.nome), ["Gel [azul]"]);
    assert.equal(r.temMais, true);
    assert.equal(limparLista("desculpe"), null);
  });
  it("junta as partes sem repetir linha", () => {
    const l = { colunas: [], itens: [] };
    const parte = (...nomes) => ({ colunas: COLS, itens: nomes.map((n) => ({ nome: n, unidade: "", precos: ["1", "2", "3"] })) });
    assert.equal(juntarParte(l, parte("A", "B")), 2);
    assert.equal(juntarParte(l, parte("b", "C")), 1);
    assert.equal(juntarParte(l, parte("C")), 0);
    assert.equal(l.itens.length, 3);
  });
  it("manda o PDF para a IA, continua de onde parou e não aceita outro tipo de arquivo", async () => {
    let pedido;
    const fake = async (o) => ((pedido = o), { content: JSON.stringify({ colunas: COLS, itens: [["A", "", "1", "2", "3"]] }) });
    const continuacao = lerContinuacao({ lidos: 40, ultimos: ["Luva · cx"], colunas: COLS });
    const r = await lerParteDaLista({ orgId: "o", userId: "u", arquivo: lerArquivo(PDF), continuacao }, fake);
    assert.equal(r.itens.length, 1);
    const [arq, texto] = pedido.messages[0].content;
    assert.equal(arq.type, "file");
    assert.equal(arq.file.file_data, PDF);
    assert.match(texto.text, /Já foram lidos 40 produtos/);
    assert.match(texto.text, /Luva · cx/);
    assert.doesNotMatch(montarPedidoLista(), /continuação/);
    assert.throws(() => lerArquivo("data:application/pdf;base64,AAAA"));
    assert.equal(bucketForPath("/api/lista-precos"), "ai");
  });
});

describe("lote181 conferência", () => {
  it("lê preço em português; zero é sem preço e texto não vira número", () => {
    assert.equal(lerPreco("R$ 1.250,50"), 1250.5);
    assert.equal(lerPreco("1.250"), 1250);
    assert.equal(lerPreco("0,00"), null);
    assert.equal(lerPreco(""), null);
    assert.ok(Number.isNaN(lerPreco("sob consulta")));
    assert.ok(Number.isNaN(lerPreco("-5")));
  });
  const produtos = [
    { id: "1", nome: "Luva Nitrílica M", ativo: true, custo_pago: 10, preco_profissional: null, preco_cliente: 30, apelidos: [], distintos: [] },
    { id: "2", nome: "Gel antigo", ativo: false },
  ];
  it("produto que já existe só muda o preço que veio diferente; branco não apaga", () => {
    const [c] = conferirLista([linha("luva nitrilica m", ["12,00", "20,00", ""])], COLS, produtos);
    assert.equal(c.situacao, "atualizar");
    assert.deepEqual(c.mudancas, { custo_pago: { de: 10, para: 12 }, preco_profissional: { de: null, para: 20 } });
    assert.equal(conferirLista([linha("Luva Nitrílica M", ["10", "", "30"])], COLS, produtos)[0].situacao, "igual");
  });
  it("parecido espera a resposta da pessoa", () => {
    const l = linha("Luva Nitrílica Tam M");
    const sit = (resposta) => conferirLista([{ ...l, resposta }], COLS, produtos)[0].situacao;
    assert.equal(sit(""), "perguntar");
    assert.equal(sit("outro"), "novo");
    assert.equal(sit("1"), "atualizar");
  });
  it("desativado, repetido, sem nome e preço ilegível travam; desmarcado fica de fora", () => {
    const r = conferirLista([linha("Gel antigo"), linha("Ácido"), linha("acido"), linha(" "), linha("Fio", ["x", "", ""]), linha("Ácido", undefined, { incluir: false })], COLS, produtos);
    assert.deepEqual(r.map((c) => c.situacao), ["desativado", "novo", "repetido", "sem_nome", "preco_ruim", "fora"]);
    assert.deepEqual(resumoLista(r), { novos: 1, atualizar: 0, iguais: 0, fora: 1, pendentes: 4 });
  });
  it("avisa quando os preços parecem trocados", () => {
    const [c] = conferirLista([linha("Fio PDO", ["30", "20", "10"])], COLS, []);
    assert.equal(c.situacao, "novo");
    assert.equal(c.avisos.length, 3);
  });
  it("trocar a coluna troca o preço, e o que a pessoa digitou vale mais", () => {
    const trocadas = [{ papel: "cliente" }, { papel: "profissional" }, { papel: "custo" }];
    const [c] = conferirLista([linha("Fio PDO", ["30", "20", "10"], { edit: { cliente: "35,90" } })], trocadas, []);
    assert.deepEqual(c.precos, { custo: 10, profissional: 20, cliente: 35.9 });
  });
  it("os novos entram pela importação com os três preços e sem mexer no saldo", () => {
    const p = preparar("estoque", [{ produto: "Fio PDO", unidade: "cx", custo: "1250", preco_profissional: "20.5", preco_cliente: "35.9" }], { produtos }, {}, { pontoDecimal: true });
    assert.deepEqual(p.erros, []);
    const [cad, ent] = p.lotes;
    assert.deepEqual(cad.linhas[0].dados, { nome: "Fio PDO", custo_pago: 1250, preco_profissional: 20.5, preco_cliente: 35.9, unidade: "cx", quantidade_minima: null });
    assert.equal(ent.linhas.length, 0);
  });
});

describe("lote181 ligação", () => {
  it("rota, botão e atalho existem", () => {
    assert.match(ler("server.js"), /\/api\/lista-precos/);
    assert.match(ler("dashboard.html"), /btnEstoqueListaPrecos/);
    assert.match(ler("js/views/estoque.views.js"), /abrirListaDePrecos/);
    assert.match(ler("js/views/pedidos-profissionais.views.js"), /data-pp="lista-precos"/);
  });
  it("a rota não grava nem guarda o arquivo", () => {
    assert.doesNotMatch(ler("routes/lista-precos.js") + ler("lib/lista-precos-ia.js"), /\.insert\(|\.upload\(|getAdminClient/);
  });
});
