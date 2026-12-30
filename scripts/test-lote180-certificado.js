/**
 * Lote 180 — profissional que compra: convite só com o celular, cadastro feito por ela e certificado.
 * Banco de mentira em memória; as funções do banco são provadas em scripts/prova-profissional-certificado.sql.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as login from "../lib/pedidos-login.js";
import * as pp from "../lib/pedidos-profissionais.js";
import * as cert from "../lib/pedidos-certificado.js";
import { ACOES } from "../routes/pedidos-profissionais.js";
import { separarHorario } from "../js/utils/horario-entrega.js";
import { hashPortalToken } from "../lib/portal-token.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hora = (h) => new Date(Date.now() + h * 3600000).toISOString();
const [A, B, EU] = [id(1), id(2), id(9)];
const LINK = "t".repeat(43);
const JPG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 1]).toString("base64")}`;
const PDF = `data:application/pdf;base64,${Buffer.from("%PDF-1.7 x").toString("base64")}`;

function banco(t) {
  const arquivos = [], chamadas = [], falhas = {};
  let seq = 500;
  const from = (nome) => {
    const linhas = (t[nome] ||= []);
    const f = [];
    let op = "select", dados, um = false, corte = null, colunas = "*";
    // Como no banco de verdade: só volta a coluna que foi pedida.
    const so = (l) => (colunas === "*" ? l : Object.fromEntries(colunas.split(",").map((c) => c.trim()).map((c) => [c, l[c]])));
    const q = {
      select: (c = "*") => ((colunas = c), q), order: () => q,
      insert: (d) => ((op = "insert"), (dados = d), q),
      update: (d) => ((op = "update"), (dados = d), q),
      delete: () => ((op = "delete"), q),
      eq: (c, v) => (f.push((l) => l[c] === v), q),
      is: (c, v) => (f.push((l) => (l[c] ?? null) === v), q),
      gt: (c, v) => (f.push((l) => l[c] > v), q),
      in: (c, v) => (f.push((l) => v.includes(l[c])), q),
      limit: (n) => ((corte = [0, n]), q),
      range: (a, b) => ((corte = [a, b + 1]), q),
      maybeSingle: () => ((um = true), q),
      single: () => ((um = true), q),
      then(ok, erro) {
        let r;
        if (op === "insert") linhas.push(...(r = [{ id: id(seq++), created_at: hora(0), status: "pendente", situacao: "enviado", ...dados }]));
        else r = linhas.filter((l) => f.every((x) => x(l)));
        if (op === "update") r.forEach((l) => Object.assign(l, dados));
        if (op === "delete") t[nome] = linhas.filter((l) => !r.includes(l));
        if (corte) r = r.slice(...corte);
        r = r.map(so);
        return Promise.resolve({ data: um ? r[0] ?? null : r, error: null }).then(ok, erro);
      },
    };
    return q;
  };
  return {
    t, arquivos, chamadas, falhas, from,
    rpc: async (nome, args) => (chamadas.push({ nome, args }), falhas.rpc ? { data: null, error: { message: falhas.rpc } } : { data: null, error: null }),
    storage: { from: () => ({
      upload: async (c, _b, o) => (arquivos.push([c, o.contentType]), { error: null }),
      remove: async ([c]) => (arquivos.splice(arquivos.findIndex((x) => x[0] === c), 1), { error: null }),
      createSignedUrl: async (c) => ({ data: { signedUrl: `https://x/${c}` } }),
    }) },
  };
}
let db;
beforeEach(() => {
  db = banco({
    organizations: [{ id: A, name: "Clínica A", vende_para_profissional: true }, { id: B, name: "Clínica B" }],
    estoque_produtos: [{ id: id(21), org_id: A, nome: "Toxina", ativo: true, liberado_profissional: true, preco_profissional: 10 }],
    compradoras_profissionais: [{ id: id(11), org_id: A, nome: "(11) 98888-7777", telefone: "(11) 98888-7777", email: null, status: "pendente", acessos_desde: hora(-5) }],
    compradora_links: [{ id: id(31), org_id: A, compradora_id: id(11), token_hash: hashPortalToken(LINK), expires_at: hora(24), revoked_at: null }],
    compradora_documentos: [],
  });
});
const corpo = (extra) => ({ token: LINK, nome: "Carla", telefone: "11999", documento: "529.982.247-25", rg: "12.3", data_nascimento: "1990-05-20", registro_profissional: "CRBM 1", cep: "01001-000", endereco: "Rua 1", complemento: "Apto 5", horario_entrega: "das 18h às 22h", bairro: "Sé", cidade: "São Paulo/SP", email: "Carla@Ex.com", senha: "senha-boa-1", declara: true, arquivo: PDF, nome_arquivo: "meu.pdf", ...extra });
const status = (n) => (e) => e instanceof pp.ErroPedido && e.status === n;

describe("Lote 180 — convite", () => {
  it("só com o celular cria o cadastro pendente e o link", async () => {
    const r = await pp.convidarCompradora(db, A, EU, { telefone: "+55 21 97777-6666" }, "https://app");
    assert.match(r.url, /^https:\/\/app\/pedidos\.html#t=/);
    assert.equal(r.loja_pronta, true);
    const c = db.t.compradoras_profissionais.at(-1);
    assert.deepEqual([c.nome, c.telefone, c.status, c.org_id], ["(21) 97777-6666", "(21) 97777-6666", "pendente", A]);
    assert.deepEqual(r.convidada, { nome: "", telefone: "(21) 97777-6666" });
  });
  it("convidar de novo quem não preencheu troca o link, sem repetir cadastro", async () => {
    await pp.convidarCompradora(db, A, EU, { telefone: "11988887777" }, "https://app");
    assert.equal(db.t.compradoras_profissionais.length, 1);
    assert.ok(db.t.compradora_links[0].revoked_at);
  });
  it("celular torto ou de quem já está cadastrada não passa e não derruba o acesso dela", async () => {
    for (const telefone of ["", "abc", "988887777", "011988887777"]) await assert.rejects(pp.convidarCompradora(db, A, EU, { telefone }, ""), status(400), telefone);
    db.t.compradoras_profissionais[0].status = "aprovada";
    await assert.rejects(pp.convidarCompradora(db, A, EU, { telefone: "5511988887777" }, ""), status(409));
    assert.equal(db.t.compradora_links[0].revoked_at, null);
  });
  it("avisa quando a loja ainda está vazia", async () => {
    db.t.estoque_produtos[0].liberado_profissional = false;
    assert.equal((await pp.convidarCompradora(db, A, EU, { telefone: "11955554444" }, "")).loja_pronta, false);
  });
});

describe("Lote 180 — ela mesma se cadastra", () => {
  it("o link diz que falta o cadastro; depois do certificado, só a senha", async () => {
    assert.deepEqual(await login.verLink(db, LINK), { clinica: "Clínica A", nome: "", email: "", cadastro: true, telefone: "(11) 98888-7777" });
    db.t.compradora_documentos.push({ org_id: A, compradora_id: id(11) });
    assert.equal((await login.verLink(db, LINK)).cadastro, false);
    await assert.rejects(login.autocadastro(db, corpo()), status(410));
  });
  it("grava tudo de uma vez, com o arquivo na pasta dela, e avisa a clínica", async () => {
    await login.autocadastro(db, corpo());
    const [{ nome, args }] = db.chamadas;
    assert.equal(nome, "pedprof_autocadastro");
    assert.ok(args.p_caminho.startsWith(`${A}/${id(11)}/`));
    assert.equal(args.p_email, "carla@ex.com");
    assert.deepEqual([args.p_dados.rg, args.p_dados.data_nascimento], ["12.3", "1990-05-20"]);
    assert.equal(args.p_dados.endereco, "Rua 1 · Apto 5 · Sé · São Paulo/SP · CEP 01001-000");
    assert.equal(JSON.stringify(args).includes("senha-boa-1"), false);
    assert.deepEqual(db.arquivos, [[args.p_caminho, "application/pdf"]]);
    assert.equal(db.t.notificacoes.length, 1);
  });
  it("faltou algo: diz o que é e não sobe arquivo", async () => {
    for (const x of [{ nome: " " }, { telefone: "" }, { documento: "" }, { documento: "111.111.111-11" }, { rg: "" }, { data_nascimento: "2999-01-01" }, { data_nascimento: "1990-02-31" }, { cep: "123" }, { horario_entrega: "das 18h às 23h" }, { horario_entrega: "das 20h às 9h" }, { horario_entrega: "" }, { bairro: "" }, { cidade: " " }, { registro_profissional: "" }, { endereco: "" }, { email: "x" }, { senha: "curta" }, { declara: "sim" }, { arquivo: "" }]) {
      await assert.rejects(login.autocadastro(db, corpo(x)), status(400), JSON.stringify(x));
    }
    assert.equal(db.arquivos.length + db.chamadas.length, 0);
  });
  it("se o banco recusar, o arquivo não fica sobrando", async () => {
    db.falhas.rpc = "pedprof:email_em_uso";
    await assert.rejects(login.autocadastro(db, corpo()), status(409));
    assert.equal(db.arquivos.length, 0);
  });
  it("arquivo: vale o conteúdo, não o nome", () => {
    assert.equal(cert.lerArquivo(JPG).ext, "jpg");
    assert.equal(cert.lerArquivo(PDF).ext, "pdf");
    const falso = `data:application/pdf;base64,${Buffer.from("<html><script>").toString("base64")}`;
    const grande = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3 * 1024 * 1024)]).toString("base64")}`;
    for (const x of [falso, grande, "", null]) assert.throws(() => cert.lerArquivo(x), status(400));
  });
});

describe("Lote 180 — horário de entrega", () => {
  const pedir = async (extra) => {
    await pp.criarPedido(db, { orgId: A, compradoraId: id(11), nome: "Carla" }, { chave: id(90), itens: [{ produto_id: id(21), quantidade: 1 }], ...extra }).catch((e) => { if (e instanceof pp.ErroPedido) throw e; });
    return db.chamadas.at(-1).args.p_observacao;
  };
  it("vai no pedido junto com o recado e volta separado para a equipe", async () => {
    const obs = await pedir({ horario: "das 18h às 22h", observacao: "Portão azul\nTocar 2x" });
    assert.deepEqual(separarHorario(obs), { horario: "das 18h às 22h", recado: "Portão azul\nTocar 2x" });
    assert.deepEqual(separarHorario(await pedir({ horario: "das 9h às 12h" })), { horario: "das 9h às 12h", recado: "" });
    assert.deepEqual(separarHorario("Entregar na portaria."), { horario: "", recado: "Entregar na portaria." });
  });
  it("depois das 22h não passa; sem complemento passa", async () => {
    await assert.rejects(pedir({ horario: "das 18h às 23h" }), status(400));
    await login.autocadastro(db, corpo({ complemento: "" }));
    assert.equal(db.chamadas.at(-1).args.p_dados.endereco, "Rua 1 · Sé · São Paulo/SP · CEP 01001-000");
  });
});

describe("Lote 180 — esperando aprovação", () => {
  it("entra, mas não recebe produto nem preço; aprovada recebe", async () => {
    const s = { orgId: A, compradoraId: id(11), nome: "Carla" };
    const v = await pp.vitrine(db, { ...s, aprovada: false });
    assert.deepEqual([v.produtos, v.aberta], [[], false]);
    assert.equal((await pp.vitrine(db, { ...s, aprovada: true })).produtos.length, 1);
  });
  it("na rota, pedir só depois da aprovação", () => {
    const r = ler("routes/pedidos-portal.js");
    assert.ok(r.indexOf('case "certificado"') < r.indexOf("if (!sessao.aprovada)"));
    for (const a of ["enviar", "recebi", "problema"]) assert.ok(r.indexOf(`case "${a}"`) > r.indexOf("if (!sessao.aprovada)"), a);
  });
});

describe("Lote 180 — a clínica confere", () => {
  const doc = () => db.t.compradora_documentos[0];
  beforeEach(() => db.t.compradora_documentos.push({ id: id(71), org_id: A, compradora_id: id(11), caminho: `${A}/x.pdf`, situacao: "enviado" }));
  it("abre só o da própria clínica", async () => {
    assert.match((await cert.abrirDocumento(db, A, id(71))).url, /x\.pdf$/);
    await assert.rejects(cert.abrirDocumento(db, B, id(71)), status(404));
    await assert.rejects(cert.avaliarDocumento(db, B, EU, id(71), true), status(404));
    assert.equal(doc().situacao, "enviado");
  });
  it("pedir outro exige dizer o que falta; aprovar a pessoa aceita o certificado", async () => {
    await assert.rejects(cert.avaliarDocumento(db, A, EU, id(71), false, "x"), status(400));
    await cert.avaliarDocumento(db, A, EU, id(71), false, "Está cortado");
    assert.deepEqual([doc().situacao, doc().motivo], ["recusado", "Está cortado"]);
    await pp.mudarCompradora(db, A, EU, id(11), "aprovada");
    assert.equal(doc().situacao, "recusado", "o recusado não vira aceito sozinho");
    doc().situacao = "enviado";
    await pp.mudarCompradora(db, A, EU, id(11), "aprovada");
    assert.equal(doc().situacao, "aceito");
  });
  it("só quem cuida do cadastro convida e vê certificados", () => {
    for (const a of ["compradora_convidar", "documento_abrir", "documento_avaliar"]) assert.equal(ACOES[a][0], "pedidos:cadastro", a);
  });
  it("o SQL colado é o mesmo da migração", () => {
    for (const [m, c] of [["20270103220000_profissional_certificado", "certificado"], ["20270103230000_profissional_dados", "dados"]]) {
      const corpoM = ler(`supabase/migrations/${m}.sql`).split("\n").slice(3).join("\n");
      assert.equal(corpoM.trim(), ler(`supabase/supabase-profissional-${c}-colar.sql`).trim());
    }
  });
});
