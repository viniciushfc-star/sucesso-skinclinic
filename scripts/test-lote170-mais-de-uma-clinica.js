/**
 * Lote 170 — quem está em mais de uma clínica: convite, troca sem vazar dados e login do portal.
 * O código do app roda de verdade, com navegador e banco de mentira.
 * As regras do banco são conferidas no SQL (a prova no banco é scripts/prova-mais-de-uma-clinica.sql).
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

// O cliente do Supabase vem de um endereço da internet: aqui entra o banco de mentira.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith("https://")) {
      return { url: "data:text/javascript,export const createClient = () => globalThis.__banco;", shortCircuit: true };
    }
    return next(spec, ctx);
  },
});

class Guarda {
  getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }
  setItem(k, v) { this[k] = String(v); }
  removeItem(k) { delete this[k]; }
}

const EU = "pessoa-1";
let tabelas, rpcs, chamadas, ouvintes, pagina;

function consulta(nome) {
  const filtros = [];
  let op = "select", dados, um = false, conta = false;
  const q = {
    select: (_c, o) => ((conta = !!o?.count), q),
    insert: (d) => ((op = "insert"), (dados = d), q),
    update: (d) => ((op = "update"), (dados = d), q),
    eq: (c, v) => (filtros.push((l) => l[c] === v), q),
    in: (c, v) => (filtros.push((l) => v.includes(l[c])), q),
    ilike: () => q,
    order: () => q,
    limit: () => q,
    maybeSingle: () => ((um = true), q),
    then(ok, erro) {
      const linhas = (tabelas[nome] ||= []);
      let r;
      if (op === "insert") {
        if (nome === "organization_users" && linhas.some((l) => l.org_id === dados.org_id && l.user_id === dados.user_id)) {
          return Promise.resolve({ data: null, error: { code: "23505", message: "duplicate" } }).then(ok, erro);
        }
        linhas.push(dados);
        r = [dados];
      } else {
        r = linhas.filter((l) => filtros.every((f) => f(l)));
        if (op === "update") r.forEach((l) => Object.assign(l, dados));
      }
      return Promise.resolve({ data: um ? r[0] || null : r, count: conta ? r.length : null, error: null }).then(ok, erro);
    },
  };
  return q;
}

globalThis.__banco = {
  auth: {
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" } }) },
    getUser: async () => ({ data: { user: { id: EU, email: "ana@ex.com" } } }),
    getSession: async () => ({ data: { session: { user: { id: EU, email: "ana@ex.com" } } } }),
    onAuthStateChange() {},
  },
  from: consulta,
  rpc: async (nome, args) => {
    chamadas.push([nome, args]);
    return rpcs[nome] ? rpcs[nome](args) : { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
  },
};
globalThis.localStorage = new Guarda();
globalThis.sessionStorage = new Guarda();
globalThis.window = {
  addEventListener: (tipo, fn) => (ouvintes[tipo] = fn),
  location: { pathname: "/dashboard.html", reload: () => pagina.push("reload"), replace: (u) => pagina.push(u) },
  history: { replaceState: (_a, _b, u) => pagina.push(u) },
};
ouvintes = {};
chamadas = [];

const org = await import("../js/core/org.js");
const { pickActiveOrg, bootstrapAfterLogin } = await import("../js/core/bootstrap.js");
const clinicas = await import("../js/core/clinicas.js");
const { getPendingInvites, getInviteByEmail } = await import("../js/services/invite.service.js");
const portal = await import("../js/Client/client-portal.service.js");
const escolha = await import("../js/Client/escolher-clinica.client.js");

beforeEach(() => {
  for (const g of [localStorage, sessionStorage]) Object.keys(g).forEach((k) => delete g[k]);
  chamadas = [];
  pagina = [];
  ouvintes = {};
  rpcs = {};
  tabelas = {
    organization_users: [{ org_id: "A", user_id: EU, role: "master" }, { org_id: "B", user_id: EU, role: "profissional" }],
    organizations: [{ id: "A", name: "Zeta" }, { id: "B", name: "Alfa", logo_url: "https://x.com/l.png" }, { id: "C", name: "Outra" }],
    clients: [{ id: 1, org_id: "A" }, { id: 2, org_id: "A" }, { id: 3, org_id: "C" }],
    organization_invites: [],
  };
});

describe("Lote 170: convite para quem já tem clínica", () => {
  const convite = { id: "i1", org_id: "C", email: "ana@ex.com", role: "profissional", status: "pending", organization_name: "Outra" };

  it("o convite vem do banco pelo login, com o nome da clínica", async () => {
    rpcs.listar_meus_convites = () => ({ data: [convite], error: null });
    const lista = await getPendingInvites("ana@ex.com");
    assert.equal(lista[0].organization_name, "Outra");
    assert.equal((await getInviteByEmail("ana@ex.com")).id, "i1");
  });

  it("sem o SQL novo ainda funciona pela consulta antiga", async () => {
    tabelas.organization_invites.push({ ...convite, organization_name: undefined });
    assert.equal((await getPendingInvites("ana@ex.com"))[0].organization_name, "Clínica");
  });

  it("aceitar soma a clínica nova, mantém a antiga e passa a ser a escolhida", async () => {
    tabelas.organization_invites.push({ ...convite });
    org.setActiveOrg("A");
    await org.acceptInviteAndSetActive(convite);
    assert.deepEqual(tabelas.organization_users.map((v) => v.org_id), ["A", "B", "C"]);
    assert.equal(org.getActiveOrg(), "C");
    assert.equal(tabelas.organization_invites[0].status, "accepted");
    await org.acceptInviteAndSetActive(convite); // repetir depois de uma falha no meio não trava
    assert.equal(tabelas.organization_users.length, 3);
  });

  it("a tela mostra aceitar ou deixar para depois, e o nome da clínica nunca vira HTML", async () => {
    const ui = ler("js/ui/clinicas.js");
    assert.match(ui, /btnConviteEntrar/);
    assert.match(ui, /btnConviteDepois/);
    assert.match(ui, /esc\(convite\.organization_name\)/);
    assert.match(ler("js/core/spa.js"), /iniciarClinicas\(\)/);
    assert.match(ler("dashboard.html"), /id="avisoConvite"[^>]*hidden/);
    assert.doesNotMatch(ler("js/views/accept-invite.views.js"), /\$\{invite\.organization_name\}/);
  });
});

describe("Lote 170: trocar de clínica", () => {
  it("lista só as clínicas da pessoa, com nome e função", async () => {
    const l = await clinicas.listarMinhasClinicas();
    assert.deepEqual(l.map((c) => [c.id, c.nome, c.papel]), [["B", "Alfa", "profissional"], ["A", "Zeta", "master"]]);
  });

  it("a troca limpa o que era da clínica anterior antes de recarregar", async () => {
    org.setActiveOrg("A");
    for (const k of ["clientePerfilId", "agendaPrefillClientId", "cobrancaClientId", "tela_nova_qualquer"]) sessionStorage.setItem(k, "paciente-da-A");
    sessionStorage.setItem("client_portal_token", "t");
    await clinicas.trocarDeClinica("B");
    assert.deepEqual(Object.keys(sessionStorage), ["client_portal_token"]);
    assert.equal(org.getActiveOrg(), "B");
    assert.deepEqual(pagina, ["#dashboard", "reload"]);
  });

  it("não troca para clínica de que a pessoa não faz parte", async () => {
    org.setActiveOrg("A");
    await assert.rejects(clinicas.trocarDeClinica("C"));
    assert.equal(org.getActiveOrg(), "A");
    assert.deepEqual(pagina, []);
  });

  it("a última escolha vale mesmo sem pacientes e depois de sair e entrar", async () => {
    await clinicas.trocarDeClinica("B");
    org.clearActiveOrg();
    assert.deepEqual(await bootstrapAfterLogin(), { next: "dashboard" });
    assert.equal(org.getActiveOrg(), "B");
  });

  it("sem escolha vale a clínica com mais pacientes; escolha de onde a pessoa saiu é ignorada", async () => {
    const vinculos = [{ org_id: "B" }, { org_id: "A" }];
    assert.equal(await pickActiveOrg(vinculos, EU), "A");
    org.lembrarEscolha(EU, "C");
    assert.equal(await pickActiveOrg(vinculos, EU), "A");
    org.lembrarEscolha("outra-pessoa", "B");
    assert.equal(await pickActiveOrg(vinculos, EU), "A");
  });

  it("trocar numa aba recarrega as outras, sem deixar a clínica anterior na tela", () => {
    org.setActiveOrg("A");
    clinicas.vigiarTrocaEmOutraAba();
    sessionStorage.setItem("clientePerfilId", "paciente-da-A");
    ouvintes.storage({ key: "active_org_id", newValue: "A" });
    ouvintes.storage({ key: "active_org_id", newValue: null });
    ouvintes.storage({ key: "theme", newValue: "B" });
    assert.deepEqual(pagina, []);
    ouvintes.storage({ key: "active_org_id", newValue: "B" });
    assert.equal(sessionStorage.getItem("clientePerfilId"), null);
    assert.deepEqual(pagina, ["#dashboard", "reload"]);
  });

  it("o botão nasce escondido e só aparece com duas clínicas ou mais", () => {
    assert.match(ler("dashboard.html"), /id="btnTrocarClinica"[^>]*hidden/);
    assert.match(ler("js/ui/clinicas.js"), /clinicas\.length < 2\) return;/);
  });
});

describe("Lote 170: portal com uma e com várias clínicas", () => {
  it("uma clínica: entra direto", async () => {
    rpcs.login_portal_clinicas = () => ({ data: { token: "t1", varias: false }, error: null });
    assert.deepEqual(await portal.loginClientPortal("ana@ex.com", "senha1234"), { token: "t1", varias: false });
  });

  it("várias: mostra a lista e entra na escolhida, conferindo a senha outra vez", async () => {
    rpcs.login_portal_clinicas = ({ p_org }) =>
      p_org ? { data: { token: "t-" + p_org, varias: true }, error: null } : { data: { clinicas: [{ id: "A", nome: "Zeta" }, { id: "B", nome: "<b>Alfa" }] }, error: null };
    const r = await portal.loginClientPortal("ana@ex.com", "senha1234");
    assert.equal(r.token, undefined);
    const html = escolha.htmlEscolhaClinica(r.clinicas);
    assert.match(html, /Zeta/);
    assert.match(html, /&lt;b&gt;Alfa/);
    assert.deepEqual(await portal.loginClientPortal("ana@ex.com", "senha1234", "B"), { token: "t-B", varias: true });
    assert.deepEqual(chamadas.at(-1)[1], { p_email: "ana@ex.com", p_password: "senha1234", p_org: "B" });
  });

  it("senha errada não diz nada sobre clínicas; bloqueio por tentativas aparece", async () => {
    rpcs.login_portal_clinicas = () => ({ data: { clinicas: [] }, error: null });
    await assert.rejects(portal.loginClientPortal("ana@ex.com", "errada123"), { message: "E-mail ou senha não conferem." });
    rpcs.login_portal_clinicas = () => ({ data: null, error: { message: "Muitas tentativas com este e-mail. Espere 15 minutos e tente de novo." } });
    await assert.rejects(portal.loginClientPortal("ana@ex.com", "errada123"), /Muitas tentativas/);
  });

  it("sem o SQL novo, o login de antes continua", async () => {
    rpcs.login_client_portal = () => ({ data: [{ token: "velho" }], error: null });
    assert.deepEqual(await portal.loginClientPortal("ana@ex.com", "senha1234"), { token: "velho", varias: false });
  });

  it("trocar no portal joga fora o token e os dados da clínica anterior", () => {
    sessionStorage.setItem("client_portal_token", "token-A");
    sessionStorage.setItem("portal_clinica_xyz", '{"nome":"Zeta"}');
    sessionStorage.setItem(escolha.CHAVE_VARIAS, "1");
    window.location.pathname = "/portal.html";
    escolha.assumirClinica("token-B");
    window.location.pathname = "/dashboard.html";
    assert.deepEqual({ ...sessionStorage }, { [escolha.CHAVE_VARIAS]: "1", client_portal_token: "token-B" });
    assert.deepEqual(pagina, ["/portal.html#dashboard", "reload"]);
  });
});

describe("Lote 170: regras no banco", () => {
  const sql = ler("supabase/supabase-mais-de-uma-clinica-colar.sql");
  const fn = (nome) => {
    const i = sql.indexOf(`FUNCTION public.${nome}(`);
    assert.ok(i > 0, nome);
    return sql.slice(i, sql.indexOf("\n$$;", i));
  };

  it("a lista de clínicas só sai depois da senha e só com as que conferiram", () => {
    const f = fn("login_portal_clinicas");
    assert.ok(f.indexOf("v_erros >= 5") < f.indexOf("extensions.crypt("), "limite antes da senha");
    assert.ok(f.indexOf("IF v_client IS NULL") < f.indexOf("'nome', o.name"), "falha sai antes da lista");
    assert.match(f, /WHERE c\.id = ANY \(v_clients\)/);
    assert.match(f, /IF cardinality\(v_clients\) = v_total THEN\s+DELETE FROM public\.portal_login_tentativas/);
  });

  it("trocar exige sessão válida e clínica conferida no login; token só em hash", () => {
    const f = fn("trocar_clinica_portal");
    assert.match(f, /get_client_session_by_token\(p_token\)/);
    assert.match(f, /g\.token_hash = v_hash AND g\.org_id = p_org AND g\.expires_at > now\(\)/);
    assert.match(f, /l\.updated_at <= g\.created_at/);
    assert.match(fn("portal_abrir_sessao"), /VALUES \(p_org, p_client, v_hash, v_hash, p_expira\)/);
  });

  it("tabela e função internas fechadas; convites só para quem está logado", () => {
    assert.match(sql, /ALTER TABLE public\.portal_login_clinicas ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /REVOKE ALL ON public\.portal_login_clinicas FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.portal_abrir_sessao\(uuid, uuid, timestamptz\) FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.listar_meus_convites\(\) FROM PUBLIC, anon/);
    assert.doesNotMatch(sql, /CREATE POLICY/);
  });
});
