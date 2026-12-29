/**
 * Lote 169 — pedidos de profissionais (etapa 1).
 * Servidor testado com um banco de mentira em memória; regras do banco conferidas no SQL
 * (a prova no banco de verdade é scripts/prova-pedidos-profissionais.sql).
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as pp from "../lib/pedidos-profissionais.js";
import { ACOES } from "../routes/pedidos-profissionais.js";
import { hashPortalToken } from "../lib/portal-token.js";
import { compararSeparacao, limparLinhasSeparacao, totalCarrinho } from "../js/utils/pedido-profissional.js";
import { lotesComSaldo } from "../js/utils/estoque-lotes.js";
import { permissionAllowedByRoleForTest as pode } from "../lib/api-auth.js";
import { bucketForPath } from "../lib/http-rate-limit.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-pedidos-profissionais-colar.sql");
const fn = (nome) => {
  const i = sql.indexOf(`FUNCTION public.${nome}(`);
  assert.ok(i > 0, nome);
  return sql.slice(i, sql.indexOf("\n$$;", i));
};
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = id(1);
const ORG_B = id(2);
const quem = { id: id(9), nome: "Ana" };

/** Banco de mentira: só o que o módulo usa. Filtra e recorta colunas como o PostgREST. */
function bancoFalso(tabelas, respostasRpc = {}) {
  const chamadas = [];
  const enviados = [];
  const removidos = [];
  function consulta(nome) {
    const linhas = (tabelas[nome] ||= []);
    const filtros = [];
    let op = "select", dados, um = false, campos = "*", corte = null;
    const q = {
      select: (c = "*") => ((campos = c), q),
      insert: (d) => ((op = "insert"), (dados = d), q),
      update: (d) => ((op = "update"), (dados = d), q),
      eq: (c, v) => (filtros.push((l) => l[c] === v), q),
      neq: (c, v) => (filtros.push((l) => l[c] !== v), q),
      is: (c, v) => (filtros.push((l) => (l[c] ?? null) === v), q),
      gt: (c, v) => (filtros.push((l) => l[c] > v), q),
      in: (c, v) => (filtros.push((l) => v.includes(l[c])), q),
      order: () => q,
      limit: (n) => ((corte = [0, n]), q),
      range: (a, b) => ((corte = [a, b + 1]), q),
      maybeSingle: () => ((um = true), q),
      single: () => ((um = true), q),
      then(ok, erro) {
        let r;
        if (op === "insert") {
          r = [{ id: id(500 + linhas.length), ...dados }];
          linhas.push(...r);
        } else {
          r = linhas.filter((l) => filtros.every((f) => f(l)));
          if (op === "update") r.forEach((l) => Object.assign(l, dados));
        }
        if (corte) r = r.slice(...corte);
        if (campos !== "*" && !campos.includes("(")) {
          const cs = campos.split(",").map((c) => c.trim());
          r = r.map((l) => Object.fromEntries(cs.map((c) => [c, l[c]])));
        }
        return Promise.resolve({ data: um ? r[0] ?? null : r, error: null }).then(ok, erro);
      },
    };
    return q;
  }
  return {
    tabelas, chamadas, enviados, removidos,
    from: consulta,
    rpc: async (nome, args) => {
      chamadas.push({ nome, args });
      const r = respostasRpc[nome];
      return r instanceof Error ? { data: null, error: { message: r.message } } : { data: r ?? null, error: null };
    },
    storage: {
      from: (b) => ({
        createSignedUrl: async (c) => ({ data: { signedUrl: `https://assinado/${b}/${c}` } }),
        upload: async (c) => (enviados.push([b, c]), { error: null }),
        remove: async (cs) => (removidos.push(...cs), { error: null }),
      }),
    },
  };
}

const TOKEN = "t".repeat(43);
const futuro = new Date(Date.now() + 86400000).toISOString();
const passado = new Date(Date.now() - 86400000).toISOString();
let db;
const sessaoA = { orgId: ORG_A, compradoraId: id(11), nome: "Carla" };

function montar(rpc) {
  const produto = (n, org, extra) => ({ id: id(n), org_id: org, nome: `Produto ${n}`, unidade: "un", ativo: true, liberado_profissional: true, preco_profissional: 100, preco_cliente: 777.77, custo_pago: 33.33, imagem_url: `${org}/produtos/${n}.jpg`, apelidos: [], controla_validade: true, ...extra });
  const pedido = (n, org, comp, extra) => ({ id: id(n), org_id: org, compradora_id: comp, numero: n, status: "em_separacao", total: 200, valor_conferido: null, versao: 3, conferido_em: null, motivo_liberacao: "segredo interno", ...extra });
  const item = (n, org, ped, qtd = 2) => ({ id: id(n), org_id: org, pedido_id: id(ped), produto_id: id(21), produto_nome: "Produto 21", unidade: "un", preco_unitario: 100, quantidade: qtd });
  return bancoFalso(
    {
      organizations: [{ id: ORG_A, name: "Clínica A", vende_para_profissional: true }, { id: ORG_B, name: "Clínica B", vende_para_profissional: true }],
      compradoras_profissionais: [
        { id: id(11), org_id: ORG_A, nome: "Carla", status: "aprovada" },
        { id: id(12), org_id: ORG_A, nome: "Dora", status: "aprovada" },
        { id: id(13), org_id: ORG_B, nome: "Eva", status: "aprovada" },
      ],
      compradora_links: [{ id: id(31), org_id: ORG_A, compradora_id: id(11), token_hash: hashPortalToken(TOKEN), expires_at: futuro, revoked_at: null }],
      estoque_produtos: [produto(21, ORG_A), produto(22, ORG_A, { liberado_profissional: false }), produto(23, ORG_A, { ativo: false }), produto(24, ORG_A, { preco_profissional: null }), produto(25, ORG_B)],
      estoque_entradas: [{ org_id: ORG_A, produto_nome: "PRODUTO 21", quantidade: 10, lote: "L1", data_validade: "2099-01-01", data_entrada: "2026-01-01" }],
      estoque_consumo: [],
      pedidos_profissionais: [pedido(41, ORG_A, id(11)), pedido(42, ORG_A, id(12)), pedido(43, ORG_B, id(13))],
      pedido_profissional_itens: [item(51, ORG_A, 41), item(52, ORG_A, 42), item(53, ORG_B, 43)],
      pedido_profissional_separacao: [{ id: id(61), org_id: ORG_A, pedido_id: id(41), item_id: id(51), produto_id: id(21), produto_nome: "Produto 21", quantidade: 2, lote: "L1" }],
    },
    rpc
  );
}
beforeEach(() => (db = montar({ pedprof_criar: { id: id(90), numero: 7, total: 200 } })));
const rejeita = (p, codigo) => assert.rejects(p, (e) => e instanceof pp.ErroPedido && e.codigo === codigo);

describe("Lote 169 — link da compradora", () => {
  it("vale só o link certo, no prazo, não trocado, de compradora aprovada", async () => {
    assert.deepEqual(await pp.sessaoCompradora(db, TOKEN), sessaoA);
    for (const ruim of ["", null, "curto", "x".repeat(43), hashPortalToken(TOKEN), { a: 1 }]) assert.equal(await pp.sessaoCompradora(db, ruim), null);
    const [link] = db.tabelas.compradora_links;
    link.expires_at = passado;
    assert.equal(await pp.sessaoCompradora(db, TOKEN), null, "vencido");
    Object.assign(link, { expires_at: futuro, revoked_at: passado });
    assert.equal(await pp.sessaoCompradora(db, TOKEN), null, "trocado");
    link.revoked_at = null;
    for (const s of ["pendente", "bloqueada"]) {
      db.tabelas.compradoras_profissionais[0].status = s;
      assert.equal(await pp.sessaoCompradora(db, TOKEN), null, s);
    }
  });

  it("link novo derruba o anterior e grava só o hash; bloquear derruba na hora", async () => {
    const { url } = await pp.gerarLink(db, ORG_A, quem.id, id(11), "https://app");
    const novo = url.split("#t=")[1];
    assert.ok(novo.length >= 43);
    assert.ok(!JSON.stringify(db.tabelas.compradora_links).includes(novo), "código em claro não fica no banco");
    assert.equal(await pp.sessaoCompradora(db, TOKEN), null);
    assert.ok(await pp.sessaoCompradora(db, novo));
    await pp.mudarCompradora(db, ORG_A, quem.id, id(11), "bloqueada");
    assert.ok(db.tabelas.compradora_links.every((l) => l.revoked_at));
    await assert.rejects(pp.gerarLink(db, ORG_A, quem.id, id(11), "https://app"), /Aprove/);
  });

  it("uma clínica não mexe na compradora de outra", async () => {
    await assert.rejects(pp.gerarLink(db, ORG_A, quem.id, id(13), "https://app"), /não encontrada/);
    await assert.rejects(pp.mudarCompradora(db, ORG_A, quem.id, id(13), "bloqueada"), /não encontrada/);
    await assert.rejects(pp.salvarCompradora(db, ORG_A, quem.id, { id: id(13), nome: "X" }), /não encontrada/);
    assert.equal(db.tabelas.compradoras_profissionais[2].nome, "Eva");
  });
});

describe("Lote 169 — o que a compradora vê", () => {
  it("só produto liberado, ativo, com preço e da própria clínica", async () => {
    const v = await pp.vitrine(db, sessaoA);
    assert.deepEqual(v.produtos.map((p) => p.id), [id(21)]);
    assert.deepEqual(Object.keys(v.produtos[0]).sort(), ["foto", "id", "nome", "preco", "unidade"]);
    db.tabelas.organizations[0].vende_para_profissional = false;
    assert.deepEqual((await pp.vitrine(db, sessaoA)).produtos, [], "venda desligada");
  });

  it("nunca sai custo, preço ao cliente, nota interna nem pedido de outra", async () => {
    const v = await pp.vitrine(db, sessaoA);
    const tudo = JSON.stringify(v);
    for (const s of ["777.77", "33.33", "custo", "preco_cliente", "segredo interno", "Dora", "Eva", "L1", ORG_B]) assert.ok(!tudo.includes(s), s);
    assert.deepEqual(v.pedidos.map((p) => p.numero), [41]);
    assert.equal(v.pedidos[0].itens[0].separado, null, "antes da conferência não mostra a separação");
    db.tabelas.pedidos_profissionais[0].status = "enviado";
    assert.equal((await pp.pedidosDaCompradora(db, sessaoA))[0].itens[0].separado, 2);
  });

  it("foto de produto só da pasta da própria clínica", async () => {
    db.tabelas.estoque_produtos[0].imagem_url = `${ORG_A}/clientes/rosto.jpg`;
    assert.equal((await pp.vitrine(db, sessaoA)).produtos[0].foto, null);
  });

  it("confirmar e reclamar levam a compradora do link; o banco confere o dono", async () => {
    await pp.confirmarRecebimento(db, sessaoA, id(42));
    await pp.reclamar(db, sessaoA, id(42), "falta", "faltou um frasco");
    for (const c of db.chamadas) {
      assert.equal(c.args.p_compradora, sessaoA.compradoraId);
      assert.equal(c.args.p_org, ORG_A);
    }
    assert.match(fn("pedprof_entregar"), /p_compradora IS NOT NULL AND v\.compradora_id <> p_compradora THEN RAISE/);
    assert.match(fn("pedprof_reclamar"), /p_compradora IS NULL OR v\.compradora_id <> p_compradora THEN RAISE/);
    await assert.rejects(pp.reclamar(db, sessaoA, id(41), "constructor", "abcdef"), /Escolha/);
  });

  it("a rota pública tira clínica e compradora do link, não do corpo", () => {
    const rota = ler("routes/pedidos-portal.js");
    assert.doesNotMatch(rota, /b\.(org|compradora)|body\??\.(org|compradora)/);
    assert.equal(bucketForPath("/api/pedidos-portal"), "pedidos");
  });
});

describe("Lote 169 — preço vem do servidor", () => {
  const carrinho = (extra = {}) => ({ chave: id(70), total_visto: 200, itens: [{ produto_id: id(21), quantidade: 2, preco: 0.01, preco_unitario: 0.01, nome: "x" }], org_id: ORG_B, ...extra });
  it("preço, nome e clínica mandados pelo navegador são descartados", async () => {
    await pp.criarPedido(db, sessaoA, carrinho());
    const { nome, args } = db.chamadas[0];
    assert.equal(nome, "pedprof_criar");
    assert.deepEqual(args.p_itens, [{ produto_id: id(21), quantidade: 2 }]);
    assert.equal(args.p_org, ORG_A);
    assert.equal(db.tabelas.notificacoes.length, 1, "a equipe é avisada");
  });
  it("quantidade estranha não passa", async () => {
    for (const quantidade of [0, -1, 1.5, 1000, "abc", null]) await rejeita(pp.criarPedido(db, sessaoA, carrinho({ itens: [{ produto_id: id(21), quantidade }] })), "carrinho_invalido");
    await rejeita(pp.criarPedido(db, sessaoA, carrinho({ itens: [] })), "carrinho_invalido");
    await rejeita(pp.criarPedido(db, sessaoA, carrinho({ chave: "1" })), "carrinho_invalido");
    assert.equal(db.chamadas.length, 0);
  });
  it("banco: preço do cadastro, só liberado, e o mesmo envio não duplica", () => {
    const f = fn("pedprof_criar");
    assert.match(f, /sum\(round\(p\.preco_profissional, 2\) \* i\.qtd\)/);
    assert.match(f, /p\.org_id = p_org AND p\.ativo AND p\.liberado_profissional/);
    assert.match(f, /v_validos <> v_pedidos THEN RAISE/);
    assert.match(f, /p_total_visto IS DISTINCT FROM v_total THEN RAISE/);
    assert.match(f, /chave_envio = p_chave/);
    assert.doesNotMatch(f, /x->>'preco/);
    assert.match(sql, /UNIQUE \(compradora_id, chave_envio\)/);
  });
  it("total do carrinho sem erro de centavo", () => assert.equal(totalCarrinho([{ preco: 0.1, quantidade: 3 }, { preco: 19.99, quantidade: 3 }]), 60.27));
});

describe("Lote 169 — comparação da separação", () => {
  const itens = [{ id: "a", produto_nome: "Toxina", quantidade: 3 }];
  const lotes = [{ produto_nome: "toxina", lote: "L1", data_validade: "2027-01-10", saldo: 5 }, { produto_nome: "Toxina", lote: "L2", data_validade: "2026-01-10", saldo: 1 }];
  const tipos = (sep, op = {}) => compararSeparacao(itens, sep, { lotes, hoje: "2026-12-29", ...op }).map((d) => d.tipo);
  const l = (quantidade, lote = "L1", item_id = "a", produto_nome = "Toxina") => ({ item_id, produto_nome, quantidade, lote });
  it("tudo certo, falta, sobra e errado", () => {
    assert.deepEqual(tipos([l(3)]), []);
    assert.deepEqual(tipos([l(1), l(2)]), [], "soma as linhas");
    assert.deepEqual(tipos([]), ["falta"]);
    assert.deepEqual(tipos([l(2)]), ["falta"]);
    assert.deepEqual(tipos([l(4)]), ["sobra"]);
    assert.deepEqual(tipos([l(3), l(1, "L1", null)]), ["errado"]);
  });
  it("lote vazio, desconhecido, vencido ou sem saldo", () => {
    assert.deepEqual(tipos([l(3, "")]), ["sem_lote"]);
    assert.deepEqual(tipos([l(3, "")], { semValidade: ["TOXINA"] }), []);
    assert.deepEqual(tipos([l(3, "ZZ")]), ["lote_desconhecido"]);
    assert.deepEqual(tipos([l(3, "L2")]), ["lote_vencido", "saldo"]);
  });
  it("linhas da tela: soma repetida, tira zero e recusa inválida", () => {
    assert.deepEqual(limparLinhasSeparacao([{ item_id: "a", quantidade: "1", lote: " L1 " }, { item_id: "a", quantidade: 2, lote: "L1" }, { item_id: "a", quantidade: 0 }]), [{ item_id: "a", produto_id: null, quantidade: 3, lote: "L1" }]);
    for (const ruim of [null, [{ quantidade: 1 }], [{ item_id: "a", quantidade: -1 }], [{ item_id: "a", quantidade: 1.5 }]]) assert.equal(limparLinhasSeparacao(ruim), null);
  });
});

describe("Lote 169 — trava da conferência e baixa única", () => {
  it("tudo certo: libera sem motivo, com a versão que está gravada", async () => {
    await pp.conferirPedido(db, ORG_A, quem, id(41), { versao: 3 });
    const { nome, args } = db.chamadas[0];
    assert.equal(nome, "pedprof_conferir");
    assert.deepEqual(args.p_diferencas, []);
    assert.equal(args.p_versao, 3);
  });
  it("com diferença: só com motivo, e a lista é do servidor", async () => {
    db.tabelas.pedido_profissional_separacao[0].quantidade = 1;
    await rejeita(pp.conferirPedido(db, ORG_A, quem, id(41), { versao: 3, motivo: " ok " }), "motivo_obrigatorio");
    assert.equal(db.chamadas.length, 0);
    await pp.conferirPedido(db, ORG_A, quem, id(41), { versao: 3, motivo: "um frasco quebrou", diferencas: [] });
    assert.deepEqual(db.chamadas[0].args.p_diferencas.map((d) => d.tipo), ["falta"]);
  });
  it("separação mudou, pedido já conferido ou de outra clínica: não passa", async () => {
    await rejeita(pp.conferirPedido(db, ORG_A, quem, id(41), { versao: 2 }), "outra_pessoa_mudou");
    db.tabelas.pedidos_profissionais[0].conferido_em = passado;
    await rejeita(pp.conferirPedido(db, ORG_A, quem, id(41), { versao: 3 }), "ja_conferido");
    await rejeita(pp.conferirPedido(db, ORG_A, quem, id(43), { versao: 3 }), "pedido_nao_encontrado");
    await rejeita(pp.verPedido(db, ORG_A, id(43)), "pedido_nao_encontrado");
    assert.equal(db.chamadas.length, 0);
  });
  it("banco: linha travada, foto, motivo e estoque só na conferência", () => {
    const f = fn("pedprof_conferir");
    assert.match(fn("pedprof_travar"), /org_id = p_org FOR UPDATE/);
    for (const c of ["ja_conferido", "foto_obrigatoria", "motivo_obrigatorio", "nada_separado", "outra_pessoa_mudou"]) {
      assert.ok(f.includes(`pedprof:${c}`) && f.indexOf(`pedprof:${c}`) < f.indexOf("INSERT INTO public.estoque_consumo"), c);
    }
    assert.equal(sql.split("INSERT INTO public.estoque_consumo").length, 3, "só conferir (baixa) e cancelar (volta)");
    assert.match(sql, /UNIQUE INDEX IF NOT EXISTS uq_estoque_consumo_pedido_sep\s+ON public\.estoque_consumo \(pedido_separacao_id, \(quantidade > 0\)\)/);
    assert.match(sql, /UNIQUE INDEX IF NOT EXISTS uq_contas_receber_pedido_prof/);
  });
  it("cancelar depois da conferência devolve no mesmo lote e exige dizer se voltou", () => {
    assert.match(fn("pedprof_cancelar"), /-c\.quantidade, 'ajuste', c\.lote/);
    assert.ok(fn("pedprof_cancelar").includes("pedprof:diga_se_voltou"));
    const ent = [{ produto_nome: "P", quantidade: 10, lote: "L1" }, { produto_nome: "P", quantidade: 5, lote: "L2" }];
    const saldo = (c) => lotesComSaldo(ent, c).map((x) => x.saldo);
    const b = { produto_nome: "P", quantidade: 4, lote: "L2" };
    assert.deepEqual(saldo([b]), [10, 1]);
    assert.deepEqual(saldo([b, { ...b, quantidade: -4 }]), [10, 5]);
    assert.deepEqual(saldo([b, { ...b, quantidade: -4 }, b]), [10, 1], "devolveu e vendeu de novo");
  });
  it("cobrança não usa a ficha de paciente", () => {
    assert.match(fn("pedprof_conferir"), /INSERT INTO public\.contas_a_receber[\s\S]*?VALUES \(p_org, NULL,/);
    assert.match(ler("js/services/contas-receber.service.js"), /p\.devedor_nome/);
  });
});

describe("Lote 169 — fotos e auditoria", () => {
  const jpg = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(900)]).toString("base64");
  it("foto vai para o balde privado, na pasta da clínica; recusada não deixa sobra", async () => {
    await pp.guardarFoto(db, ORG_A, quem, id(41), jpg);
    assert.equal(db.enviados[0][0], "pedidos-fotos");
    assert.ok(db.enviados[0][1].startsWith(`${ORG_A}/${id(41)}/`));
    await rejeita(pp.guardarFoto(db, ORG_A, quem, id(43), jpg), "pedido_nao_encontrado");
    assert.equal(db.enviados.length, 1);
    for (const ruim of ["", "data:image/png;base64,AAAA", "data:image/jpeg;base64,PHN2Zz4="]) await rejeita(pp.guardarFoto(db, ORG_A, quem, id(41), ruim), "foto_invalida");
    const cheio = montar({ pedprof_foto: new Error("pedprof:muitas_fotos") });
    await rejeita(pp.guardarFoto(cheio, ORG_A, quem, id(41), jpg), "muitas_fotos");
    assert.deepEqual(cheio.removidos, [cheio.enviados[0][1]]);
    assert.match(sql, /'pedidos-fotos', 'pedidos-fotos', false/);
  });
  it("histórico e fotos: alterar, apagar ou esvaziar é recusado pelo banco", () => {
    for (const t of ["eventos", "fotos"]) {
      assert.match(sql, new RegExp(`BEFORE UPDATE OR DELETE ON public\\.pedido_profissional_${t}\\n  FOR EACH ROW EXECUTE FUNCTION public\\.pedprof_imutavel`));
      assert.match(sql, new RegExp(`BEFORE TRUNCATE ON public\\.pedido_profissional_${t}`));
    }
    assert.match(fn("pedprof_protege_pedido"), /TG_OP = 'DELETE' THEN RAISE/);
    assert.match(sql, /BEFORE UPDATE OR DELETE ON public\.pedido_profissional_itens/);
  });
  it("toda mudança de situação grava quem e o quê", () => {
    for (const f of ["iniciar", "separar", "foto", "conferir", "enviar", "entregar", "reclamar", "resolver_reclamacao", "cancelar"]) assert.ok(fn(`pedprof_${f}`).includes("public.pedprof_evento(v,"), f);
    assert.ok(fn("pedprof_criar").includes("INSERT INTO public.pedido_profissional_eventos"));
  });
});

describe("Lote 169 — quem pode", () => {
  it("contador e profissional ficam fora; recepção separa; cadastro só gestora e dona", () => {
    assert.ok(!pode("contador", "pedidos:manage") && !pode("profissional", "pedidos:manage") && !pode("staff", "pedidos:manage"));
    assert.ok(pode("recepcao", "pedidos:manage") && !pode("recepcao", "pedidos:cadastro"));
    for (const p of ["pedidos:manage", "pedidos:cadastro"]) assert.ok(pode("gestor", p) && pode("master", p));
  });
  it("toda ação da equipe tem permissão", () => {
    for (const [a, [perm]] of Object.entries(ACOES)) assert.ok(["pedidos:manage", "pedidos:cadastro"].includes(perm), a);
    for (const a of ["compradora_link", "compradora_situacao", "produto_liberar", "produto_preco", "ligar_venda"]) assert.equal(ACOES[a][0], "pedidos:cadastro", a);
  });
  it("banco: nenhuma política, nada para visitante nem para a equipe direto", () => {
    assert.doesNotMatch(sql, /CREATE POLICY|SECURITY DEFINER/);
    assert.match(sql, /REVOKE ALL ON public\.%I FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
    const tabelas = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1]);
    const lista = sql.slice(sql.indexOf("FOREACH t IN ARRAY"), sql.indexOf("ENABLE ROW LEVEL SECURITY"));
    assert.equal(tabelas.length, 7);
    for (const t of tabelas) assert.ok(lista.includes(`'${t}'`), t);
  });
  it("produto começa desligado e só libera com preço", async () => {
    assert.match(sql, /liberado_profissional boolean NOT NULL DEFAULT false/);
    await assert.rejects(pp.liberarProduto(db, ORG_A, id(24), true), /preço/);
    await assert.rejects(pp.liberarProduto(db, ORG_A, id(25), true), /não encontrado/);
    await pp.liberarProduto(db, ORG_A, id(22), true);
    assert.equal(db.tabelas.estoque_produtos[1].liberado_profissional, true);
  });
  it("rotas ligadas no servidor", () => {
    const s = ler("server.js");
    for (const r of ["pedidos-profissionais", "pedidos-portal"]) assert.ok(s.includes(`"/api/${r}", () => import("./routes/${r}.js")`), r);
  });
});
