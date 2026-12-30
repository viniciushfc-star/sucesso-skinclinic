/**
 * Lote 176 — pedidos de profissionais (etapa 2): conferência da foto com IA.
 * A IA é de mentira aqui; o que se prova é o que o app faz com a resposta.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { conferirFotoIA, verPedido } from "../lib/pedidos-profissionais.js";
import { lerCaixaNaFoto } from "../lib/pedidos-foto-ia.js";
import { limparLeituraFoto, compararFoto } from "../js/utils/pedido-foto-ia.js";
import { ACOES } from "../routes/pedidos-profissionais.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, OUTRA, PED, IT1, IT2, PA, PB, PC] = [1, 2, 41, 51, 52, 21, 22, 23].map(id);
const quem = { id: id(9), nome: "Ana" };

function banco({ status = "em_separacao", fotos = 1 } = {}) {
  const t = {
    pedidos_profissionais: [{ id: PED, org_id: ORG, compradora_id: id(11), status, versao: 1 }],
    pedido_profissional_itens: [
      { id: IT1, org_id: ORG, pedido_id: PED, produto_id: PA, produto_nome: "Toxina 100U", quantidade: 3 },
      { id: IT2, org_id: ORG, pedido_id: PED, produto_id: PB, produto_nome: "Ácido 1ml", quantidade: 2 },
    ],
    pedido_profissional_separacao: [{ id: id(61), org_id: ORG, pedido_id: PED, item_id: IT1, produto_id: PA, produto_nome: "Toxina 100U", quantidade: 3, lote: "AB-123" }],
    pedido_profissional_fotos: Array.from({ length: fotos }, (_, n) => ({ id: id(70 + n), org_id: ORG, pedido_id: PED, caminho: `${ORG}/${PED}/${n}.jpg` })),
    pedido_profissional_eventos: [],
    estoque_produtos: [[PA, "Toxina 100U"], [PB, "Ácido 1ml"], [PC, "Ácido 2ml"]].map(([i, nome]) => ({ id: i, org_id: ORG, nome, ativo: true, apelidos: [] })),
    estoque_entradas: [], estoque_consumo: [], compradoras_profissionais: [], contas_a_receber: [],
  };
  const baixadas = [];
  const from = (nome) => {
    const f = [];
    let novo = null, um = false, corte = null;
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (c, v) => (f.push((l) => l[c] === v), q),
      range: (a, b) => ((corte = [a, b + 1]), q),
      maybeSingle: () => ((um = true), q),
      insert: (d) => ((novo = d), q),
      then(ok, erro) {
        if (novo) t[nome].push({ id: t[nome].length + 1, created_at: "2026-12-29T12:00:00Z", ...novo });
        let r = t[nome].filter((l) => f.every((x) => x(l)));
        if (corte) r = r.slice(...corte);
        return Promise.resolve({ data: um ? r[0] ?? null : r, error: null }).then(ok, erro);
      },
    };
    return q;
  };
  const storage = { from: () => ({
    createSignedUrl: async () => ({ data: { signedUrl: "https://x" } }),
    download: async (c) => (baixadas.push(c), { data: new Blob(["foto"]), error: null }),
  }) };
  return { t, baixadas, from, storage };
}
const boa = (itens, extras = []) => ({ foto_boa: true, problema: null, itens, extras });
const visto = (item_id, n, extra) => ({ item_id, visto: n, certeza: "alta", lotes: [], ...extra });
const itens = [{ id: IT1, produto_nome: "Toxina 100U", quantidade: 3 }, { id: IT2, produto_nome: "Ácido 1ml", quantidade: 2 }];
const tipos = (l, r) => compararFoto(itens, l, r).map((p) => p.tipo);

describe("Lote 176 — o que a IA recebe", () => {
  it("vão os nomes e as fotos, nunca as quantidades do pedido", async () => {
    let pedido;
    await lerCaixaNaFoto(
      { orgId: ORG, userId: quem.id, itens: [{ id: IT1, nome: "Toxina\n100U", quantidade: 987 }], outros: [{ id: PC, nome: "Ácido 2ml" }], fotos: [Buffer.from("a"), Buffer.from("b")] },
      async (o) => ((pedido = o), { content: '{"itens":[]}' })
    );
    const [texto, ...fotos] = pedido.messages[0].content;
    assert.match(texto.text, /P1: Toxina 100U\n/);
    assert.match(texto.text, /E1: Ácido 2ml/);
    assert.doesNotMatch(texto.text, /987/);
    assert.equal(fotos.length, 2);
    assert.equal(pedido.orgId, ORG);
    assert.equal(pedido.skipCache, true);
  });
});

describe("Lote 176 — leitura e comparação", () => {
  it("resposta estranha não vira conferência; código inventado e número inválido caem fora", () => {
    for (const x of ["", "oi", "[]", "{}", null]) assert.equal(limparLeituraFoto(x, itens), null);
    const r = limparLeituraFoto('```json\n{"itens":[{"codigo":"P1","visto":-2,"certeza":"alta"},{"codigo":"P9","visto":4}],"extras":[{"codigo":"E9","visto":1}]}\n```', itens, []);
    assert.deepEqual(r.itens.map((i) => i.visto), [null, null]);
    assert.deepEqual(r.extras, []);
  });

  it("foto ruim diz o que fazer e não aponta produto", () => {
    const r = limparLeituraFoto('{"foto_boa":false,"problema":"","itens":[]}', itens);
    assert.match(r.problema, /outra foto/);
    assert.deepEqual(compararFoto(itens, [], r), []);
  });

  it("tudo certo, falta, sobra, não vi, não contei, dúvida e errado", () => {
    assert.deepEqual(tipos([], boa([visto(IT1, 3), visto(IT2, 2)])), []);
    assert.deepEqual(tipos([], boa([visto(IT1, 2), visto(IT2, 5)])), ["falta", "sobra"]);
    assert.deepEqual(tipos([], boa([visto(IT1, 0), visto(IT2, null)])), ["nao_vi", "nao_contei"]);
    assert.deepEqual(tipos([], boa([visto(IT1, 3, { certeza: "baixa" })])), ["duvida", "nao_contei"]);
    assert.deepEqual(tipos([], boa([visto(IT1, 3), visto(IT2, 2)], [{ produto_id: PC, nome: "Ácido 2ml", visto: 1 }])), ["errado"]);
  });

  it("compara com o que foi marcado, não com o pedido, e aceita o que já foi marcado como fora", () => {
    const linhas = [{ item_id: IT1, quantidade: "2", lote: "" }, { item_id: null, produto_id: PC, quantidade: "1", lote: "" }];
    assert.deepEqual(tipos(linhas, boa([visto(IT1, 2), visto(IT2, 2)], [{ produto_id: PC, nome: "Ácido 2ml", visto: 1 }])), []);
    assert.match(compararFoto(itens, linhas, boa([visto(IT1, 3), visto(IT2, 2)]))[0].texto, /marcado 2/);
  });

  it("lote: ignora traço e maiúscula, avisa quando é outro", () => {
    const linhas = [{ item_id: IT1, quantidade: 3, lote: "AB-123" }];
    assert.deepEqual(tipos(linhas, boa([visto(IT1, 3, { lotes: ["ab 123"] }), visto(IT2, 2)])), []);
    assert.deepEqual(tipos(linhas, boa([visto(IT1, 3, { lotes: ["ZZ999"] }), visto(IT2, 2)])), ["lote"]);
  });
});

describe("Lote 176 — servidor", () => {
  it("grava no histórico, só com as 4 fotos mais novas, e não gasta IA de novo com as mesmas fotos", async () => {
    const db = banco({ fotos: 6 });
    let usos = 0, recebido;
    const ia = async (x) => (usos++, (recebido = x), boa([visto(IT1, 2), visto(IT2, 2)]));
    await conferirFotoIA(db, ORG, quem, PED, ia);
    await conferirFotoIA(db, ORG, quem, PED, ia);
    assert.equal(usos, 1);
    assert.equal(db.baixadas.length, 4);
    assert.deepEqual(recebido.outros.map((p) => p.nome), ["Ácido 2ml"]);
    const [e] = db.t.pedido_profissional_eventos;
    assert.equal(e.tipo, "foto_ia");
    assert.equal(e.ator_nome, "Ana");
    assert.deepEqual(e.detalhes.pontos.map((p) => p.tipo), ["falta"]);
    assert.equal((await verPedido(db, ORG, PED)).leitura.atual, true);
    db.t.pedido_profissional_fotos.push({ id: id(99), org_id: ORG, pedido_id: PED, caminho: "x" });
    assert.equal((await verPedido(db, ORG, PED)).leitura.atual, false, "foto nova pede outra conferência");
    assert.equal(db.t.pedidos_profissionais[0].status, "em_separacao", "a IA não muda o pedido");
    assert.equal(db.t.pedido_profissional_separacao.length, 1);
  });

  it("outra clínica, sem foto ou pedido já enviado: nem chama a IA", async () => {
    const ia = () => assert.fail("chamou a IA");
    await assert.rejects(conferirFotoIA(banco(), OUTRA, quem, PED, ia), { codigo: "pedido_nao_encontrado" });
    await assert.rejects(conferirFotoIA(banco({ fotos: 0 }), ORG, quem, PED, ia), { codigo: "foto_obrigatoria" });
    await assert.rejects(conferirFotoIA(banco({ status: "enviado" }), ORG, quem, PED, ia), { codigo: "situacao_invalida" });
  });

  it("IA fora do ar ou limite do plano: mensagem clara e nada gravado", async () => {
    const db = banco();
    await assert.rejects(conferirFotoIA(db, ORG, quem, PED, async () => { throw new Error("x"); }), { codigo: "ia_fora", status: 502 });
    await assert.rejects(conferirFotoIA(db, ORG, quem, PED, async () => null), { codigo: "ia_fora" });
    await assert.rejects(conferirFotoIA(db, ORG, quem, PED, async () => { throw Object.assign(new Error("Acabou"), { limiteIA: true, status: 429 }); }), { codigo: "limite_ia", message: "Acabou" });
    assert.equal(db.t.pedido_profissional_eventos.length, 0);
  });

  it("quem separa pode usar; a tela avisa que a decisão é da pessoa", () => {
    assert.equal(ACOES.foto_ia[0], "pedidos:manage");
    const tela = ler("js/views/pedidos-profissionais.views.js");
    assert.match(tela, /Quem decide é você/);
    assert.match(tela, /foto_ia: "Conferiu a foto com IA"/);
  });
});
