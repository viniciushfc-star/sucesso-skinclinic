/**
 * Lote 170 — login próprio da profissional que compra: link só no primeiro acesso.
 * Banco de mentira em memória; a função do banco é provada em scripts/prova-pedidos-login.sql.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as login from "../lib/pedidos-login.js";
import * as pp from "../lib/pedidos-profissionais.js";
import { hashPortalToken } from "../lib/portal-token.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-pedidos-login-colar.sql");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hora = (h) => new Date(Date.now() + h * 3600000).toISOString();
const LINK = "t".repeat(43);
const EMAIL = "carla@exemplo.com";
const SENHA = "senha-boa-1";

function banco(tabelas) {
  const chamadas = [];
  const from = (nome) => {
    const linhas = (tabelas[nome] ||= []);
    const filtros = [];
    let op = "select", dados, um = false, corte = null;
    const q = {
      select: () => q,
      insert: (d) => ((op = "insert"), (dados = d), q),
      update: (d) => ((op = "update"), (dados = d), q),
      delete: () => ((op = "delete"), q),
      eq: (c, v) => (filtros.push((l) => l[c] === v), q),
      is: (c, v) => (filtros.push((l) => (l[c] ?? null) === v), q),
      gt: (c, v) => (filtros.push((l) => l[c] > v), q),
      in: (c, v) => (filtros.push((l) => v.includes(l[c])), q),
      order: () => q,
      limit: (n) => ((corte = [0, n]), q),
      range: (a, b) => ((corte = [a, b + 1]), q),
      maybeSingle: () => ((um = true), q),
      then(ok, erro) {
        let r;
        if (op === "insert") linhas.push(...(r = [{ id: id(500 + linhas.length), created_at: hora(0), last_used_at: hora(0), ...dados }]));
        else r = linhas.filter((l) => filtros.every((f) => f(l)));
        if (op === "update") r.forEach((l) => Object.assign(l, dados));
        if (op === "delete") tabelas[nome] = linhas.filter((l) => !r.includes(l));
        if (corte) r = r.slice(...corte);
        return Promise.resolve({ data: um ? r[0] ?? null : r, error: null }).then(ok, erro);
      },
    };
    return q;
  };
  return { t: tabelas, chamadas, from, rpc: async (nome, args) => (chamadas.push({ nome, args }), { data: null, error: null }) };
}

let hash, db;
before(async () => (hash = await login.hashSenha(SENHA)));
beforeEach(() => {
  const comp = (n, org, nome, extra) => ({ id: id(n), org_id: id(org), nome, email: null, status: "aprovada", acessos_desde: hora(-48), ...extra });
  db = banco({
    organizations: [{ id: id(1), name: "Clínica A" }, { id: id(2), name: "Clínica B" }],
    compradoras_profissionais: [comp(11, 1, "Carla"), comp(12, 1, "Dora"), comp(13, 2, "Carla na B")],
    compradora_links: [{ id: id(31), org_id: id(1), compradora_id: id(11), token_hash: hashPortalToken(LINK), expires_at: hora(24), revoked_at: null }],
    compradora_logins: [{ compradora_id: id(11), org_id: id(1), email_norm: EMAIL, senha_hash: hash }],
  });
});
const cod = (codigo) => (e) => e instanceof pp.ErroPedido && e.codigo === codigo;
const segundaClinica = () => db.t.compradora_logins.push({ compradora_id: id(13), org_id: id(2), email_norm: EMAIL, senha_hash: hash });

describe("Lote 170 — primeiro acesso", () => {
  it("abrir o link mostra a clínica e não gasta; usado, vencido ou de bloqueada não abre", async () => {
    assert.deepEqual(await login.verLink(db, LINK), { clinica: "Clínica A", nome: "Carla", email: "", cadastro: false });
    assert.equal(db.t.compradora_links[0].revoked_at, null);
    for (const muda of [{ revoked_at: hora(-1) }, { revoked_at: null, expires_at: hora(-1) }]) {
      Object.assign(db.t.compradora_links[0], muda);
      await assert.rejects(login.verLink(db, LINK), cod("link_invalido"));
    }
    db.t.compradora_links[0].expires_at = hora(1);
    db.t.compradoras_profissionais[0].status = "bloqueada";
    await assert.rejects(login.verLink(db, LINK), cod("link_invalido"));
    for (const ruim of ["", null, "curto", { a: 1 }]) await assert.rejects(login.verLink(db, ruim), cod("link_invalido"));
  });
  it("o link sozinho não dá acesso aos pedidos", async () => assert.equal(await login.sessaoCompradora(db, LINK), null));
  it("criar senha manda só hashes para o banco", async () => {
    const codigo = await login.criarSenha(db, { token: LINK, email: "  CARLA@Exemplo.com ", senha: SENHA });
    const { nome, args } = db.chamadas[0];
    assert.equal(nome, "pedprof_primeiro_acesso");
    assert.equal(args.p_email, EMAIL);
    assert.equal(args.p_sessao_hash, hashPortalToken(codigo));
    for (const s of [LINK, SENHA, codigo]) assert.ok(!JSON.stringify(args).includes(s));
    await assert.rejects(login.criarSenha(db, { token: LINK, email: "x", senha: SENHA }), /e-mail/);
    await assert.rejects(login.criarSenha(db, { token: LINK, email: EMAIL, senha: "curta" }), /8 a 72/);
    assert.equal(db.chamadas.length, 1);
  });
  it("banco: link é gasto uma vez, e tudo acontece junto", () => {
    assert.match(sql, /UPDATE public\.compradora_links SET revoked_at = now\(\)[\s\S]*?revoked_at IS NULL AND expires_at > now\(\)\s+RETURNING/);
    for (const c of ["link_invalido", "nao_autorizada", "email_em_uso"]) assert.ok(sql.includes(`pedprof:${c}`), c);
    assert.doesNotMatch(sql, /CREATE POLICY|SECURITY DEFINER/);
    assert.match(sql, /REVOKE ALL ON public\.compradora_logins, public\.compradora_sessoes FROM PUBLIC, anon, authenticated/);
    assert.ok(ler("supabase/migrations/20270102110000_pedidos_login.sql").endsWith(sql));
  });
});

describe("Lote 170 — entrar", () => {
  it("e-mail e senha certos conectam; no banco fica só o hash", async () => {
    const { codigo } = await login.entrar(db, { email: EMAIL.toUpperCase(), senha: SENHA });
    assert.ok(!JSON.stringify(db.t.compradora_sessoes).includes(codigo));
    const s = await login.sessaoCompradora(db, codigo);
    assert.deepEqual([s.orgId, s.compradoraId, s.nome], [id(1), id(11), "Carla"]);
    assert.equal(db.t.portal_login_tentativas.length, 0, "acertou: zera as tentativas");
  });
  it("mesma resposta para senha errada e e-mail desconhecido; trava depois de 5", async () => {
    await assert.rejects(login.entrar(db, { email: "ninguem@exemplo.com", senha: SENHA }), cod("senha_errada"));
    for (let i = 0; i < 5; i++) await assert.rejects(login.entrar(db, { email: EMAIL, senha: "senha-errada" }), cod("senha_errada"));
    await assert.rejects(login.entrar(db, { email: EMAIL, senha: SENHA }), (e) => e.status === 429);
    assert.ok(db.t.portal_login_tentativas.every((l) => l.email_norm.startsWith("prof:")), "não trava o portal da paciente");
  });
  it("bloqueada não entra", async () => {
    db.t.compradoras_profissionais[0].status = "bloqueada";
    await assert.rejects(login.entrar(db, { email: EMAIL, senha: SENHA }), cod("nao_autorizada"));
    assert.equal(db.t.compradora_sessoes?.length ?? 0, 0);
  });
});

describe("Lote 170 — mais de uma clínica", () => {
  it("mesma senha: escolhe e depois troca; nunca abre cadastro que não é dela", async () => {
    segundaClinica();
    const r = await login.entrar(db, { email: EMAIL, senha: SENHA });
    assert.deepEqual(r.escolher, [{ id: id(11), clinica: "Clínica A" }, { id: id(13), clinica: "Clínica B" }]);
    assert.equal(r.codigo, undefined);
    assert.ok((await login.entrar(db, { email: EMAIL, senha: SENHA, conta: id(12) })).escolher, "conta de outra pessoa não conecta");
    const { codigo } = await login.entrar(db, { email: EMAIL, senha: SENHA, conta: id(13) });
    let s = await login.sessaoCompradora(db, codigo);
    assert.equal(s.orgId, id(2));
    await login.trocarClinica(db, s, id(11));
    s = await login.sessaoCompradora(db, codigo);
    assert.deepEqual([s.orgId, s.compradoraId], [id(1), id(11)]);
    await assert.rejects(login.trocarClinica(db, s, id(12)), /Entre de novo/);
  });
  it("senha diferente na outra clínica: ela não aparece", async () => {
    segundaClinica();
    db.t.compradora_logins[1].senha_hash = await login.hashSenha("outra-senha-9");
    const { codigo } = await login.entrar(db, { email: EMAIL, senha: SENHA });
    assert.deepEqual((await login.sessaoCompradora(db, codigo)).contas.map((c) => c.id), [id(11)]);
  });
  it("uma clínica derrubar o acesso não abre nem fecha a outra", async () => {
    segundaClinica();
    const { codigo } = await login.entrar(db, { email: EMAIL, senha: SENHA, conta: id(13) });
    db.t.compradoras_profissionais[0].acessos_desde = hora(1);
    assert.deepEqual((await login.sessaoCompradora(db, codigo)).contas.map((c) => c.id), [id(13)]);
  });
});

describe("Lote 170 — continuar conectada e desconectar", () => {
  it("o prazo recomeça com o uso; parado além do prazo, sai", async () => {
    const { codigo } = await login.entrar(db, { email: EMAIL, senha: SENHA });
    const [s] = db.t.compradora_sessoes;
    Object.assign(s, { last_used_at: hora(-24), expires_at: hora(2) });
    assert.ok(await login.sessaoCompradora(db, codigo));
    assert.ok(s.expires_at > hora(24 * (login.SESSAO_DIAS - 1)));
    s.expires_at = hora(-1);
    assert.equal(await login.sessaoCompradora(db, codigo), null);
  });
  it("link novo derruba senha, aparelhos e link antigo; bloquear derruba na hora", async () => {
    const { codigo } = await login.entrar(db, { email: EMAIL, senha: SENHA });
    db.t.compradora_sessoes[0].created_at = hora(-1);
    const { url, entrada } = await pp.gerarLink(db, id(1), id(9), id(11), "https://app");
    const novo = url.split("#t=")[1];
    assert.equal(entrada, "https://app/pedidos.html");
    assert.ok(!JSON.stringify(db.t.compradora_links).includes(novo));
    assert.equal(await login.sessaoCompradora(db, codigo), null);
    await assert.rejects(login.entrar(db, { email: EMAIL, senha: SENHA }), cod("senha_errada"));
    await assert.rejects(login.verLink(db, LINK), cod("link_invalido"));
    assert.ok(await login.verLink(db, novo));
    await pp.mudarCompradora(db, id(1), id(9), id(11), "bloqueada");
    assert.ok(db.t.compradora_links.every((l) => l.revoked_at));
    assert.ok(Date.parse(db.t.compradoras_profissionais[0].acessos_desde) > Date.now() - 5000);
    await assert.rejects(pp.gerarLink(db, id(1), id(9), id(11), "https://app"), /Desbloqueie/);
  });
  it("sair desconecta só este aparelho", async () => {
    const a = (await login.entrar(db, { email: EMAIL, senha: SENHA })).codigo;
    const b = (await login.entrar(db, { email: EMAIL, senha: SENHA })).codigo;
    await login.sair(db, a);
    assert.equal(await login.sessaoCompradora(db, a), null);
    assert.ok(await login.sessaoCompradora(db, b));
  });
  it("a equipe vê o acesso, nunca a senha", async () => {
    const [c, d] = await pp.listarCompradoras(db, id(1));
    assert.equal(c.acesso.email, EMAIL);
    assert.equal(d.acesso, null);
    assert.ok(!JSON.stringify([c, d]).includes("scrypt"));
  });
});

describe("Lote 170 — cookie e página", () => {
  it("cookie que o JavaScript não lê e outro site não usa", () => {
    let c;
    login.porCookie({ setHeader: (_, v) => (c = v) }, "abc");
    for (const p of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/api/pedidos-portal"]) assert.ok(c.includes(p), p);
    assert.equal(login.lerCookie({ headers: { cookie: "x=1; sc_pedidos=abc; y=2" } }), "abc");
    assert.equal(login.lerCookie({ headers: { cookie: "xsc_pedidos=abc" } }), "");
    assert.equal(login.lerCookie({}), "");
    const rota = ler("routes/pedidos-portal.js");
    assert.match(rota, /sessaoCompradora\(admin, codigo\)/);
    assert.doesNotMatch(ler("js/public/pedidos.js"), /localStorage|sessionStorage/);
  });
  it("instala no celular abrindo direto nos pedidos", () => {
    const m = JSON.parse(ler("manifest-pedidos.json"));
    assert.equal(m.start_url, "/pedidos.html");
    assert.match(ler("pedidos.html"), /manifest-pedidos\.json[\s\S]*data-pwa-install/);
  });
});
