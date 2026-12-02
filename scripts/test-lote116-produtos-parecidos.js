/**
 * Lote 116 — estoque: produto cadastrado sozinho, mas perguntando se um nome
 * parecido é o mesmo produto; apelidos, "são diferentes", juntar produtos e
 * pendências de validade e lote.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  acharPorNomeOuApelido,
  entradasSemValidadeOuLote,
  palavrasProduto,
  paresParaConferir,
  produtosParecidos,
  similaridade,
} from "../js/utils/produto-parecido.js";
import { classificarNomeEntrada } from "../js/utils/produto-parecido.js";
import { buildAttentionInsights } from "../js/services/intelligence.service.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");
const SQL = src("supabase/supabase-estoque-produtos-parecidos-colar.sql");

const CAT = [
  { id: "1", nome: "Luva nitrilo caixa 100", apelidos: ["LUVA NITR CX100"], distintos: [] },
  { id: "2", nome: "Black Secret Clareador 60 ml", apelidos: [], distintos: [] },
  { id: "3", nome: "Máscara facial", apelidos: [], distintos: ["Mascara facial carvao"] },
  { id: "4", nome: "Luva látex P", apelidos: [], distintos: [] },
];

describe("Lote 116 comparação de nomes", () => {
  it("palavras: medidas juntas, sinônimos e tamanho", () => {
    assert.deepEqual(palavrasProduto("Luva de nitrilo cx c/100"), ["luva", "nitrilo", "caixa", "100"]);
    assert.deepEqual(palavrasProduto("Black Secret 60 ML"), ["black", "secret", "60ml"]);
    assert.deepEqual(palavrasProduto("Luva látex P"), ["luva", "latex", "tamp"]);
  });

  it("mesmo item escrito diferente é parecido; tamanho diferente não", () => {
    assert.ok(similaridade("LUVA NITR CX100", "Luva nitrilo caixa 100").score >= 0.6);
    assert.ok(similaridade("BLACK SECRET CLAREADOR CONCENTRADO 60ML", "Black Secret Clareador 60 ml").score >= 0.6);
    assert.ok(similaridade("Gaze", "Gazes").score >= 0.6);
    const tam = similaridade("Black Secret Clareador 60ml", "Black Secret Clareador 120ml");
    assert.ok(tam.score < 0.6);
    assert.equal(tam.motivo, "tamanho diferente");
    assert.ok(similaridade("Luva látex P", "Luva látex M").score < 0.6);
    assert.ok(similaridade("Agulha 30G", "Agulha 27G").score < 0.6);
    assert.ok(similaridade("Ácido hialurônico", "Seringa 3ml").score < 0.3);
  });

  it("marcas diferentes do mesmo item geram pergunta (o gestor decide)", () => {
    assert.ok(similaridade("Luva nitrilo Supermax", "Luva nitrilo Descarpack").score >= 0.6);
  });
});

describe("Lote 116 classificação na entrada", () => {
  it("exato, apelido, parecido e novo", () => {
    assert.equal(classificarNomeEntrada("luva nitrilo caixa 100", CAT).tipo, "exato");
    const ap = classificarNomeEntrada("luva nitr cx100", CAT);
    assert.equal(ap.tipo, "apelido");
    assert.equal(ap.produto.nome, "Luva nitrilo caixa 100");
    const par = classificarNomeEntrada("BLACK SECRET CLAREADOR CONCENTRADO 60ML", CAT);
    assert.equal(par.tipo, "parecido");
    assert.equal(par.candidatos[0].produto.id, "2");
    assert.equal(classificarNomeEntrada("Protetor solar FPS 50", CAT).tipo, "novo");
  });

  it("par marcado como diferente não pergunta de novo", () => {
    assert.equal(produtosParecidos("Mascara facial carvão", CAT).some((x) => x.produto.id === "3"), false);
    assert.equal(acharPorNomeOuApelido("MÁSCARA FACIAL", CAT).id, "3");
  });

  it("pares do cadastro para o gestor conferir (sem os já resolvidos)", () => {
    const cat = [
      { id: "a", nome: "Luva nitrilo caixa 100", distintos: [] },
      { id: "b", nome: "Luva de nitrilo c/100", distintos: [] },
      { id: "c", nome: "Gaze", distintos: ["Gazes"] },
      { id: "d", nome: "Gazes", distintos: [] },
    ];
    const pares = paresParaConferir(cat);
    assert.equal(pares.length, 1);
    assert.deepEqual([pares[0].a.id, pares[0].b.id], ["a", "b"]);
  });

  it("pendência de validade/lote: só entrada com quantidade, de produto que controla validade", () => {
    const entradas = [
      { id: 1, produto_nome: "Luva nitrilo caixa 100", quantidade: 2, data_validade: null, lote: "L1" },
      { id: 2, produto_nome: "Ácido", quantidade: 1, data_validade: "2027-01-01", lote: "" },
      { id: 3, produto_nome: "Ácido", quantidade: 1, data_validade: "2027-01-01", lote: "X" },
      { id: 4, produto_nome: "Toalha", quantidade: 5, data_validade: null, lote: null },
    ];
    const cat = [{ nome: "toalha", controla_validade: false }];
    assert.deepEqual(entradasSemValidadeOuLote(entradas, cat).map((e) => e.id), [1, 2]);
  });
});

describe("Lote 116 banco e telas", () => {
  it("SQL: apelidos, distintos, controla_validade, cadastro único e juntar", () => {
    for (const c of ["apelidos text[]", "distintos text[]", "controla_validade boolean"]) assert.ok(SQL.includes(c), c);
    assert.match(SQL, /CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_produtos_org_chave/);
    assert.match(SQL, /CREATE FUNCTION public\.estoque_juntar_produtos\(p_manter uuid, p_juntar uuid\)[\s\S]*SECURITY INVOKER/);
    assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.estoque_juntar_produtos\(uuid, uuid\) TO authenticated;/);
    // juntar soma a quantidade antes de tirar a linha repetida
    assert.match(SQL, /SET quantidade = quantidade \+ r\.qtd_j WHERE id = r\.id_m;\s*DELETE FROM public\.estoque_consumo WHERE id = r\.id_j;/);
    assert.ok(SQL.indexOf("RAISE EXCEPTION 'Há % produtos cadastrados em dobro") < SQL.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_produtos_org_chave"));
    assert.match(SQL, /INSERT INTO public\.estoque_produtos \(org_id, nome\)[\s\S]*ON CONFLICT DO NOTHING;/);
  });

  it("entrada: pergunta antes de salvar (nota/XML e manual) e usa o nome do cadastro para apelidos", () => {
    const v = src("js/views/estoque.views.js");
    assert.match(v, /if \(!\(await conferirNomesAntesDeSalvar\(conferido\)\)\) return/);
    assert.match(v, /if \(!\(await conferirNomesAntesDeSalvar\(\[itemManual\]\)\)\) return/);
    assert.match(v, /await renderPendencias\(\)/);
    assert.match(src("js/services/estoque-entradas.service.js"), /produto_nome: nomeProduto,/);
    const p = src("js/views/estoque-pendencias.js");
    assert.match(p, /“\$\{nome\}” parece com/);
    assert.match(p, /Não sei, o gestor confere depois/);
    assert.match(src("dashboard.html"), /id="estoquePendencias"/);
  });

  it("Hoje avisa as pendências do estoque", () => {
    const cards = buildAttentionInsights({ estoquePendencias: { parecidos: 1, semValidade: 3 } });
    const c = cards.find((x) => x.theme === "estoque_pendencias");
    assert.ok(c);
    assert.match(c.title, /4 pendências/);
    assert.match(c.causa, /3 entradas sem validade ou lote e 1 par/);
    assert.equal(c.view, "estoque");
    assert.ok(!buildAttentionInsights({}).some((x) => x.theme === "estoque_pendencias"));
  });
});
