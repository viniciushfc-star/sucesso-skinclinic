/**
 * Lote 170 — entrada de estoque por nota completa: lotes e validade, nota repetida,
 * reconhecimento por código, conversão de embalagem e PDF.
 * (A prova no banco de verdade é scripts/prova-estoque-nota-completa.sql.)
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  chaveConfere, chaveDoTexto, codigoBarrasOrNull, completarPelaChave,
  normalizeParsedNota, parseNfeXml, validadeOrNull,
} from "../js/utils/ocr-nota.js";
import {
  converterEmbalagem, descreverNotaAnterior, fatorLembrado, lerErroNota, parcelasDaNota,
  precisaPerguntarEmbalagem, quantidadeNoNome, reconhecerPorCodigo, sugestaoFator,
} from "../js/utils/nota-estoque.js";
import { ehPdfBase64, textoDoPdf } from "../routes/ocr.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/** Chave com o dígito final calculado à parte, pela regra da SEFAZ. */
function montarChave(corpo43) {
  let soma = 0;
  [...corpo43].reverse().forEach((c, i) => { soma += (c.charCodeAt(0) - 48) * (2 + (i % 8)); });
  const r = soma % 11;
  return corpo43 + (r < 2 ? 0 : 11 - r);
}
const CHAVE = montarChave("3526121122233300018155001000000123100000123");

const prod = (campos, rastros = "") => `<det nItem="1"><prod>${Object.entries(campos).map(([k, v]) => `<${k}>${v}</${k}>`).join("")}${rastros}</prod></det>`;
const rastro = (l, q, v) => `<rastro><nLote>${l}</nLote><qLote>${q}</qLote><dFab>2026-01-01</dFab><dVal>${v}</dVal></rastro>`;
const nfe = (dets, extra = "") => `<?xml version="1.0"?><nfeProc><NFe><infNFe versao="4.00" Id="NFe${CHAVE}">
  <ide><nNF>123</nNF><dhEmi>2026-12-10T10:00:00-03:00</dhEmi></ide>
  <emit><CNPJ>11222333000181</CNPJ><xNome>Lab X &amp; Cia</xNome></emit>${dets}
  <total><ICMSTot><vNF>1100.50</vNF></ICMSTot></total>${extra}</infNFe></NFe></nfeProc>`;

describe("Lote 170: XML da nota", () => {
  it("lê chave, número, CNPJ, código de barras, código do fornecedor, unidade, lote e validade", () => {
    const n = parseNfeXml(nfe(prod(
      { cProd: "L100", cEAN: "7891000315507", xProd: "Ácido &amp; Vitamina", uCom: "un", qCom: "2.0000", vUnCom: "50.00", vProd: "100.00" },
      rastro("A1", "2.000", "2028-01-31"))));
    assert.equal(n.chave_acesso, CHAVE);
    assert.equal(n.numero, "123");
    assert.equal(n.fornecedor, "Lab X & Cia");
    assert.equal(n.fornecedor_doc, "11222333000181");
    assert.equal(n.valor_total, 1100.5);
    assert.equal(n.itens.length, 1);
    const [i] = n.itens;
    assert.equal(i.produto_nome, "Ácido & Vitamina");
    assert.equal(i.codigo_barras, "7891000315507");
    assert.equal(i.codigo_fornecedor, "L100");
    assert.equal(i.unidade, "UN");
    assert.equal(i.lote, "A1");
    assert.equal(i.data_validade, "2028-01-31");
    assert.equal(i.quantidade, 2);
  });

  it("vários lotes: uma linha por lote e o total fecha nos centavos", () => {
    const { itens } = parseNfeXml(nfe(prod(
      { cProd: "T1", cEAN: "SEM GTIN", xProd: "Toxina", uCom: "UN", qCom: "3", vUnCom: "33.33", vProd: "100.00" },
      rastro("A", 1, "2027-05-31") + rastro("B", 1, "2027-06-30") + rastro("C", 1, "2027-07-31"))));
    assert.deepEqual(itens.map((i) => [i.lote, i.quantidade, i.data_validade]),
      [["A", 1, "2027-05-31"], ["B", 1, "2027-06-30"], ["C", 1, "2027-07-31"]]);
    assert.deepEqual(itens.map((i) => i.valor_total), [33.33, 33.33, 33.34]);
    assert.ok(itens.every((i) => i.codigo_barras === null && i.codigo_fornecedor === "T1" && !i.aviso));
  });

  it("lotes contados em unidades e item em caixas ficam na unidade do item", () => {
    const { itens } = parseNfeXml(nfe(prod(
      { xProd: "Luva", uCom: "CX", qCom: "3", uTrib: "UN", qTrib: "300", vUnCom: "35", vProd: "105" },
      rastro("A", 200, "2028-01-31") + rastro("B", 100, "2028-02-29"))));
    assert.deepEqual(itens.map((i) => i.quantidade), [2, 1]);
    assert.deepEqual(itens.map((i) => i.valor_total), [70, 35]);
    assert.ok(itens.every((i) => i.fator_sugerido === 100));
  });

  it("lotes que não somam o item: nada some e a tela avisa", () => {
    const { itens } = parseNfeXml(nfe(prod({ xProd: "Fio", uCom: "UN", qCom: "5", vProd: "50" }, rastro("A", 3, "2028-01-31"))));
    assert.deepEqual(itens.map((i) => [i.lote, i.quantidade]), [["A", 3], [null, 2]]);
    assert.ok(itens.every((i) => /lotes somam 3/.test(i.aviso)));
  });

  it("parcelas da nota viram contas; sem parcela usa o total", () => {
    const n = parseNfeXml(nfe(prod({ xProd: "Fio", qCom: "1", vProd: "10" }),
      "<cobr><dup><nDup>001</nDup><dVenc>2027-01-10</dVenc><vDup>550.25</vDup></dup><dup><dVenc>2027-02-10</dVenc><vDup>550.25</vDup></dup></cobr>"));
    assert.deepEqual(parcelasDaNota(n), [{ vencimento: "2027-01-10", valor: 550.25 }, { vencimento: "2027-02-10", valor: 550.25 }]);
    assert.deepEqual(parcelasDaNota({ valor_total: 80 }), [{ vencimento: null, valor: 80 }]);
    assert.deepEqual(parcelasDaNota({}, [{ valor_total: 10 }, { valor_unitario: 2, quantidade: 5 }]), [{ vencimento: null, valor: 20 }]);
    assert.deepEqual(parcelasDaNota({}, []), []);
  });
});

describe("Lote 170: foto e texto", () => {
  it("validade: aceita os formatos da embalagem e recusa data que não existe", () => {
    assert.equal(validadeOrNull("2028-02-29"), "2028-02-29");
    assert.equal(validadeOrNull("05/2027"), "2027-05-31");
    assert.equal(validadeOrNull("31/12/2027"), "2027-12-31");
    for (const ruim of ["2027-02-29", "31/02/2027", "13/2027", "abc", "", null]) assert.equal(validadeOrNull(ruim), null, String(ruim));
    assert.equal(normalizeParsedNota({ itens: [{ produto_nome: "X", quantidade: 1, validade: "05/2027" }] }).itens[0].data_validade, "2027-05-31");
  });

  it("código de barras: só com o dígito certo", () => {
    assert.equal(codigoBarrasOrNull("7891000315507"), "7891000315507");
    for (const ruim of ["SEM GTIN", "7891000315508", "0000000000000", "123", ""]) assert.equal(codigoBarrasOrNull(ruim), null, ruim);
  });

  it("chave no meio do texto da foto é achada; dígito errado não vale", () => {
    const comEspacos = CHAVE.replace(/(.{4})/g, "$1 ");
    assert.equal(chaveDoTexto(`DANFE 0055\nCHAVE DE ACESSO\n${comEspacos}\nProtocolo 135260001234567`), CHAVE);
    const errada = CHAVE.slice(0, 43) + ((Number(CHAVE[43]) + 1) % 10);
    assert.equal(chaveConfere(errada), false);
    const n = completarPelaChave({ numero: "9", fornecedor_doc: null, chave_acesso: "inventada" }, comEspacos);
    assert.deepEqual([n.chave_acesso, n.numero, n.fornecedor_doc], [CHAVE, "123", "11222333000181"]);
    // A IA não inventa chave: sem estar escrita na nota, fica vazia.
    assert.equal(completarPelaChave({ chave_acesso: CHAVE }, "sem chave").chave_acesso, null);
  });

  it("PDF vai pelo pedido próprio, junta as páginas e avisa quando sobra página", async () => {
    assert.ok(ehPdfBase64(Buffer.from("%PDF-1.7").toString("base64")));
    assert.ok(!ehPdfBase64(Buffer.from([0xff, 0xd8, 0xff]).toString("base64")));
    let pedido;
    const client = { batchAnnotateFiles: async (r) => {
      pedido = r.requests[0];
      return [{ responses: [{ totalPages: 7, responses: [{ fullTextAnnotation: { text: "a" } }, { fullTextAnnotation: { text: "b" } }] }] }];
    } };
    const r = await textoDoPdf(client, "JVBERi0=");
    assert.equal(pedido.inputConfig.mimeType, "application/pdf");
    assert.equal(r.text, "a\nb");
    assert.match(r.aviso, /2 primeiras páginas/);
    await assert.rejects(textoDoPdf({ batchAnnotateFiles: async () => [{ responses: [{ error: { message: "x" } }] }] }, ""), /x/);
  });

  it("a IA recebe validade e código no pedido e espaço para a nota inteira", () => {
    const rota = ler("routes/ocr.js");
    assert.match(rota, /data_validade/);
    assert.match(rota, /nunca a data de fabricação/);
    assert.match(rota, /max_tokens: 4000/);
  });
});

describe("Lote 170: reconhecer pelo código", () => {
  const catalogo = [{ id: "p1", nome: "Luva M" }, { id: "p2", nome: "Luva G" }];
  const codigos = [
    { tipo: "barras", codigo: "7891000315507", produto_id: "p1", fornecedor_chave: "", fornecedor_nome: "" },
    { tipo: "fornecedor", codigo: "L100", produto_id: "p2", fornecedor_chave: "11222333000181", fornecedor_nome: "lab x" },
  ];
  const achar = (item, fornecedor) => reconhecerPorCodigo(item, { codigos, catalogo, fornecedor });

  it("código de barras vale para qualquer fornecedor e vem primeiro", () => {
    const r = achar({ codigo_barras: "7891000315507", codigo_fornecedor: "L100" }, { doc: "11222333000181" });
    assert.equal(r.produto.id, "p1");
    assert.equal(r.por, "código de barras");
  });
  it("código do fornecedor só vale para o mesmo fornecedor (CNPJ ou nome)", () => {
    assert.equal(achar({ codigo_fornecedor: "L100" }, { doc: "11222333000181" }).produto.id, "p2");
    assert.equal(achar({ codigo_fornecedor: "L100" }, { nome: "LAB X" }).produto.id, "p2");
    assert.equal(achar({ codigo_fornecedor: "L100" }, { doc: "99999999000199", nome: "Outro" }), null);
    assert.equal(achar({ codigo_fornecedor: "L100" }, {}), null);
  });
  it("na tela, o código é tentado antes do nome parecido", () => {
    const v = ler("js/views/estoque.views.js");
    assert.ok(v.indexOf("await prepararItens(nota)") < v.indexOf("await conferirNomesAntesDeSalvar(conferido)"));
  });
});

describe("Lote 170: embalagem", () => {
  it("2 caixas de 100 a R$ 35 = 200 unidades a R$ 0,35 e o total não muda", () => {
    assert.deepEqual(converterEmbalagem({ quantidade: 2, valor_unitario: "35", valor_total: "70" }, 100),
      { quantidade: 200, valor_unitario: 0.35, valor_total: 70 });
    assert.deepEqual(converterEmbalagem({ quantidade: 2, valor_unitario: null, valor_total: null }, null),
      { quantidade: 2, valor_unitario: null, valor_total: null });
  });
  it("acha a quantidade no nome sem confundir com medida", () => {
    for (const [nome, n] of [["Luva M cx c/100", 100], ["Agulha 30G com 50 un", 50], ["Gaze pacote 10, estéril", 10], ["CX100", 100],
      ["Seringa com 3ml", null], ["Toxina 100U", null], ["Ácido 1,5 ml", null], ["Creme com 10% ureia", null]]) {
      assert.equal(quantidadeNoNome(nome), n, nome);
    }
  });
  it("pergunta para caixa e para nome com quantidade; não pergunta para unidade", () => {
    assert.ok(precisaPerguntarEmbalagem({ produto_nome: "Luva", unidade: "CX" }));
    assert.ok(precisaPerguntarEmbalagem({ produto_nome: "Luva c/100", unidade: "UN" }));
    assert.ok(!precisaPerguntarEmbalagem({ produto_nome: "Toxina 100U", unidade: "UN" }));
    assert.equal(sugestaoFator({ produto_nome: "Luva c/50", fator_sugerido: 100 }), 100);
  });
  it("lembra por produto e fornecedor e não chuta quando a caixa é outra", () => {
    const emb = [{ produto_id: "p1", fornecedor_chave: "11222333000181", fornecedor_nome: "lab x", codigo: "L100", unidade_nota: "CX", fator: "100" }];
    const f = (item, forn, id = "p1") => fatorLembrado(id, { unidade: "CX", ...item }, forn, emb);
    assert.equal(f({ codigo_fornecedor: "L100" }, { doc: "11222333000181" }), 100);
    assert.equal(f({}, { nome: "Lab X" }), 100);
    assert.equal(f({ codigo_fornecedor: "L50" }, { doc: "11222333000181" }), null);
    assert.equal(f({ unidade: "UN" }, { doc: "11222333000181" }), null);
    assert.equal(f({}, { nome: "Outro" }), null);
    assert.equal(f({}, { nome: "Lab X" }, "p2"), null);
  });
});

describe("Lote 170: gravação tudo ou nada e nota repetida", () => {
  const sql = ler("supabase/supabase-estoque-nota-completa-colar.sql");
  const fn = sql.slice(sql.indexOf("FUNCTION public.estoque_entrada_nota("));

  it("a tela grava a nota numa chamada só, nunca item a item", () => {
    const v = ler("js/views/estoque.views.js");
    const bloco = v.slice(v.indexOf("async function openModalSalvarItensOCR("), v.indexOf("async function openCadastroProduto("));
    assert.match(bloco, /await gravarNota\(envio\)/);
    assert.doesNotMatch(bloco, /createEntrada/);
    assert.match(ler("js/services/estoque-notas.service.js"), /rpc\("estoque_entrada_nota"/);
    assert.doesNotMatch(fn, /EXCEPTION WHEN/); // nenhum erro é engolido: tudo volta
  });
  it("mesma chave é barrada no banco, mesmo confirmando", () => {
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_notas_entrada_chave\s+ON public\.estoque_notas_entrada \(org_id, chave_acesso\)/);
    assert.ok(fn.indexOf("estoque_nota:repetida") < fn.indexOf("IF NOT coalesce(p_confirmar_parecida, false)"));
    assert.ok(fn.indexOf("pg_advisory_xact_lock") < fn.indexOf("estoque_nota:repetida"));
  });
  it("sem chave: fornecedor + número ou data + itens iguais pede confirmação", () => {
    assert.match(fn, /n\.itens_chave = v_itens_chave/);
    assert.match(fn, /n\.numero = v_numero OR n\.data_nota = v_data/);
    assert.match(ler("js/views/estoque.views.js"), /confirmarParecida: true/);
  });
  it("erros do banco viram aviso claro", () => {
    const e = lerErroNota({ message: "estoque_nota:repetida", details: '{"numero":"123","fornecedor":"Lab X","entrou_em":"2026-12-10T10:00:00Z"}' });
    assert.equal(e.tipo, "repetida");
    assert.equal(descreverNotaAnterior(e.anterior), "Lab X, nota 123, entrou em 2026-12-10");
    assert.equal(lerErroNota({ message: "estoque_nota:item_invalido", details: "Luva" }).item, "Luva");
    assert.equal(lerErroNota({ message: "outra coisa" }), null);
  });
  it("cada clínica só vê o seu, o contador fica de fora e visitante não executa", () => {
    for (const t of ["estoque_notas_entrada", "estoque_produto_codigos", "estoque_produto_embalagens"]) {
      assert.ok(sql.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`), t);
    }
    assert.match(sql, /AS RESTRICTIVE FOR ALL TO authenticated[\s\S]*eh_contador_na_org\(org_id\)/);
    assert.match(fn, /SECURITY INVOKER/);
    assert.match(fn, /REVOKE ALL ON FUNCTION public\.estoque_entrada_nota\(uuid, jsonb, jsonb, boolean\) FROM PUBLIC, anon/);
  });
  it("migration é igual ao script colar", () => {
    const m = ler("supabase/migrations/20270103100000_estoque_nota_completa.sql");
    assert.equal(m.split("\n").slice(3).join("\n"), sql);
  });
});
