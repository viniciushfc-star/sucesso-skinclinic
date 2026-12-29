/**
 * Lote 144 — menu enxuto por função da equipe (relatório de UX, item 20).
 * Recepção, profissional, gestora e dona veem primeiro o que usam; o resto permitido fica no "Mais".
 * Lê o código e testa as regras puras; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ITENS_MENU,
  CHAVES_MENU,
  FUNCOES,
  PADRAO_POR_FUNCAO,
  PAPEL_DA_FUNCAO,
  funcaoDoPapel,
  normalizarEscolha,
  itensDaFuncao,
  montarMenu,
  itensPossiveisDaFuncao,
} from "../js/utils/menu-funcao.js";
import { itensVisiveis, acoesVisiveis } from "../js/utils/barra-celular.js";
import { ROLE_PERMISSIONS, ALLOWED_STORED_ROLES, normalizeRole } from "../js/core/permissions.map.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const html = ler("dashboard.html");
const spa = ler("js/core/spa.js");
const uiMenu = ler("js/ui/menu-funcao.js");
const uiBarra = ler("js/ui/barra-celular.js");
const editor = ler("js/ui/menu-funcao-editor.js");
const servico = ler("js/services/menu-funcao.service.js");
const team = ler("js/views/team.views.js");
const css = ler("js/css/style.css");
const colar = ler("supabase/supabase-menu-por-funcao-colar.sql");
const pkg = JSON.parse(ler("package.json"));

/** Permissões básicas do papel (master = tudo), como o checkPermission sem exceções por pessoa. */
const permissoesDo = (papel) => (papel === "master" ? ["*"] : ROLE_PERMISSIONS[normalizeRole(papel)] || []);
const podeDoPapel = (papel) => (p) => permissoesDo(papel).includes("*") || permissoesDo(papel).includes(p);
const permitidoDoPapel = (papel) => (chave) => podeDoPapel(papel)(ITENS_MENU.find((i) => i.chave === chave).permissao);
const menuDo = (papel, escolha = {}) => montarMenu(papel, escolha, permitidoDoPapel(papel));

describe("Lote 144 — menu enxuto por função", () => {
  it("cada papel gravado no banco cai numa função conhecida", () => {
    assert.equal(funcaoDoPapel("master"), "dona");
    assert.equal(funcaoDoPapel("admin"), "dona");
    assert.equal(funcaoDoPapel("gestor"), "gestora");
    assert.equal(funcaoDoPapel("recepcao"), "recepcao");
    assert.equal(funcaoDoPapel("receptionist"), "recepcao");
    assert.equal(funcaoDoPapel("profissional"), "profissional");
    assert.equal(funcaoDoPapel("contador"), "contador"); // lote 161: função própria (só financeiro)
    for (const p of ["staff", "funcionario", "viewer", "", null]) assert.equal(funcaoDoPapel(p), "limitado", String(p));
    for (const p of ALLOWED_STORED_ROLES) assert.ok(["dona", "gestora", "recepcao", "profissional", "contador", "limitado"].includes(funcaoDoPapel(p)), p);
  });

  it("recepção: Hoje, Pacientes, Agenda, Chamar de volta e Vale-presente", () => {
    const { principal, mais } = menuDo("recepcao");
    assert.deepEqual(principal, ["dashboard", "clientes", "agenda", "chamar-de-volta", "vale-presente"]);
    assert.deepEqual(mais, ["anamnese", "pedidos-profissionais", "export", "campanhas"]);
  });

  it("profissional: Hoje, Pacientes, Agenda, Anamnese e Protocolo", () => {
    const { principal, mais } = menuDo("profissional");
    assert.deepEqual(principal, ["dashboard", "clientes", "agenda", "anamnese", "protocolo"]);
    assert.deepEqual(mais, ["skincare", "analise-pele", "procedimento", "estoque", "export"]);
  });

  it("dona vê tudo, sem 'Mais'; gestora vê tudo o que pode; acesso limitado vê o básico", () => {
    const dona = menuDo("master");
    assert.deepEqual(dona.principal, [...CHAVES_MENU]);
    assert.deepEqual(dona.mais, []);
    const gestora = menuDo("gestor");
    assert.deepEqual(gestora.mais, []);
    assert.ok(gestora.principal.includes("financeiro") && gestora.principal.includes("auditoria"));
    const limitado = menuDo("staff");
    assert.deepEqual(limitado.principal, ["dashboard", "clientes", "agenda"]);
    assert.deepEqual(limitado.mais, ["anamnese"], "Anamnese: só no Mais, e só se a clínica ligou");
    assert.deepEqual(PADRAO_POR_FUNCAO.gestora, CHAVES_MENU);
  });

  it("'Mais' mostra só itens permitidos (nunca financeiro, equipe ou auditoria para a recepção)", () => {
    for (const papel of [...ALLOWED_STORED_ROLES, "admin", "contador"]) {
      const permitido = permitidoDoPapel(papel);
      const { principal, mais } = menuDo(papel);
      for (const c of [...principal, ...mais]) assert.ok(permitido(c), `${papel} não pode ${c}`);
      for (const c of CHAVES_MENU.filter(permitido)) assert.ok(principal.includes(c) || mais.includes(c), `${papel} perdeu ${c}`);
      assert.equal(new Set([...principal, ...mais]).size, principal.length + mais.length, "sem repetição");
    }
    const rec = menuDo("recepcao");
    for (const c of ["financeiro", "team", "auditoria", "market-radar", "precificacao-taxas", "copiloto", "protocolo"]) {
      assert.ok(!rec.principal.includes(c) && !rec.mais.includes(c), c);
    }
    // Mesmo com a dona marcando tudo, a permissão manda.
    const tudo = { recepcao: [...CHAVES_MENU] };
    const rec2 = menuDo("recepcao", tudo);
    assert.ok(!rec2.principal.includes("financeiro") && !rec2.mais.includes("financeiro"));
    // Nada permitido = nada no menu, qualquer escolha.
    for (const f of FUNCOES) {
      const vazio = montarMenu(PAPEL_DA_FUNCAO[f.id], { [f.id]: [...CHAVES_MENU] }, () => false);
      assert.deepEqual(vazio, { principal: [], mais: [] });
    }
  });

  it("escolha da dona aplicada, limpa e com padrão quando falta", () => {
    const escolha = { recepcao: ["dashboard", "agenda", "financeiro", "inventado"], profissional: ["agenda", "agenda"], dona: ["x"], lixo: 1 };
    assert.deepEqual(normalizarEscolha(escolha), { recepcao: ["dashboard", "agenda", "financeiro"], profissional: ["agenda"] });
    const rec = menuDo("recepcao", escolha);
    assert.deepEqual(rec.principal, ["dashboard", "agenda"]);
    assert.deepEqual(rec.mais, ["clientes", "chamar-de-volta", "vale-presente", "anamnese", "pedidos-profissionais", "export", "campanhas"]);
    assert.deepEqual(menuDo("profissional", escolha).principal, ["agenda"]);
    // A dona não se limita pela escolha.
    assert.deepEqual(itensDaFuncao("dona", { recepcao: [] }), [...CHAVES_MENU]);
    // Função sem escolha salva = padrão; lista vazia = tudo no "Mais".
    assert.deepEqual(menuDo("gestor", escolha).mais, []);
    assert.deepEqual(menuDo("recepcao", { recepcao: [] }).principal, []);
    for (const ruim of [null, undefined, [], "x", 3]) assert.deepEqual(normalizarEscolha(ruim), {});
  });

  it("nada de rota liberada sem permissão: o menu só reorganiza", () => {
    // Cada item tem a mesma permissão da rota do SPA.
    for (const item of ITENS_MENU) {
      const m = spa.match(new RegExp(`\\n  "?${item.chave}"?: \\{\\n    view: "[^"]+",\\n    permission: "([^"]+)"`));
      assert.ok(m, `rota ${item.chave} no SPA`);
      assert.equal(m[1], item.permissao, item.chave);
    }
    // A rota continua conferindo a permissão antes de abrir a tela.
    assert.match(spa, /allowed = await checkPermission\(config\.permission\);/);
    // Sem permissão: nunca abre a tela; "Hoje" negado só troca para outra rota que também confere (lote 161).
    assert.match(spa, /if \(!allowed\) \{\n    if \(gen !== navGen\) return;\n[\s\S]{0,700}?alert\("Acesso negado"\);\n    return;/);
    // O menu por função roda depois das permissões e não mexe nelas.
    const refresh = spa.slice(spa.indexOf("async function refreshSidebarMenus"), spa.indexOf("async function applyMenuPermissions"));
    assert.ok(refresh.indexOf("applyMenuPermissions()") < refresh.indexOf("aplicarMenuPorFuncao()"));
    assert.ok(refresh.indexOf("aplicarMenuPorFuncao()") < refresh.indexOf("atualizarBarraCelular()"));
    for (const src of [uiMenu, editor, servico, ler("js/utils/menu-funcao.js")]) {
      assert.doesNotMatch(src, /checkPermission|organization_user_permissions|saveUserPermissionOverride|ROLE_PERMISSIONS\s*\[[^\]]+\]\s*=|routes\[/);
      assert.doesNotMatch(src, /classList\.remove\("menu-item-hidden"\)/, "não reabre o que a permissão escondeu");
    }
    // Item escondido pela permissão (ou pelo país) não conta como permitido.
    assert.match(uiMenu, /li\.classList\.contains\("menu-item-hidden"\) \|\| li\.hidden/);
    assert.match(css, /\.sidebar-menu li\.menu-item-hidden\{\n display:none !important;/);
    assert.match(css, /\.sidebar:not\(\.menu-mais-aberto\) \.sidebar-menu li\.menu-item-mais:not\(:has\(\.sidebar-item\.active\)\)\{ display:none; \}/);
    // Configurações continua só da dona (admin-only, removido pelo applyPermissions).
    assert.match(html, /<li class="admin-only"><button type="button" class="sidebar-item" data-view="master"/);
    assert.ok(!CHAVES_MENU.includes("master"));
  });

  it("escolha guardada no banco: todos leem, só a dona grava", () => {
    assert.match(colar, /CREATE TABLE IF NOT EXISTS public\.organization_menu_funcao/);
    assert.match(colar, /ENABLE ROW LEVEL SECURITY/);
    assert.match(colar, /FOR SELECT TO authenticated\n  USING \(org_id IN \(SELECT org_id FROM public\.organization_users WHERE user_id = auth\.uid\(\)\)\)/);
    const grava = colar.slice(colar.indexOf('CREATE POLICY "Dona grava'));
    assert.match(grava, /USING \([^\n]*role IN \('master', 'admin'\)\)\)/);
    assert.match(grava, /WITH CHECK \([^\n]*role IN \('master', 'admin'\)\)\)/);
    assert.match(colar, /REVOKE ALL ON public\.organization_menu_funcao FROM anon/);
    const mig = readdirSync(join(ROOT, "supabase", "migrations")).find((n) => n.endsWith("_menu_por_funcao.sql"));
    assert.ok(mig, "migration do menu por função");
    assert.equal(ler(`supabase/migrations/${mig}`).split("\n").slice(3).join("\n"), colar);
    // Sem a tabela, o app segue com o padrão (não quebra o menu).
    assert.match(servico, /if \(error\) \{\n        memoria\.delete\(orgId\);\n        return \{\};/);
  });

  it("barra do celular segue o mesmo menu (botões e '+')", () => {
    const noMenuDe = (papel, escolha = {}) => (c) => itensDaFuncao(funcaoDoPapel(papel), escolha).includes(c);
    const barra = (papel, escolha) => itensVisiveis(podeDoPapel(papel), noMenuDe(papel, escolha)).map((i) => i.id);
    const mais = (papel, escolha) => acoesVisiveis(podeDoPapel(papel), () => true, noMenuDe(papel, escolha)).map((a) => a.id);
    assert.deepEqual(barra("recepcao"), ["hoje", "agenda", "pacientes"]);
    assert.deepEqual(mais("recepcao"), ["novo-horario", "nova-paciente"]);
    assert.deepEqual(barra("profissional"), ["hoje", "agenda", "pacientes"]);
    assert.deepEqual(barra("master"), ["hoje", "agenda", "pacientes", "financeiro"]);
    assert.deepEqual(mais("master"), ["novo-horario", "nova-paciente", "cobrar-pix"]);
    // A dona tira a Agenda da recepção: some o botão e o "Novo horário".
    const semAgenda = { recepcao: ["dashboard", "clientes"] };
    assert.deepEqual(barra("recepcao", semAgenda), ["hoje", "pacientes"]);
    assert.deepEqual(mais("recepcao", semAgenda), ["nova-paciente"]);
    // A dona tira o Financeiro da gestora: some o botão (o Pix já não era dela).
    assert.deepEqual(barra("gestor", { gestora: ["dashboard", "agenda", "clientes"] }), ["hoje", "agenda", "pacientes"]);
    // Sem a regra do menu, a barra antiga continua igual (lote 143).
    assert.deepEqual(itensVisiveis(podeDoPapel("gestor")).map((i) => i.id), ["hoje", "agenda", "pacientes", "financeiro"]);
    // A tela usa a mesma regra nos três lugares.
    assert.match(uiBarra, /import \{ estaNoMenuPrincipal \} from "\.\/menu-funcao\.js";/);
    assert.equal((uiBarra.match(/estaNoMenuPrincipal\)/g) || []).length, 3);
  });

  it("'Mais' no fim do menu, sem fechar a gaveta do celular", () => {
    assert.match(uiMenu, /wrap\.id = "menuMaisWrap"/);
    assert.match(uiMenu, /menu\.appendChild\(wrap\)/);
    assert.match(uiMenu, /class="sidebar-item sidebar-item-parent menu-mais-btn"/, "parent: a gaveta não fecha ao abrir o Mais");
    assert.match(uiMenu, /wrap\.classList\.toggle\("menu-item-hidden", mais\.length === 0\)/, "sem itens extras, sem botão");
    assert.match(uiMenu, /aria-expanded/);
    assert.doesNotMatch(uiMenu, /data-view=/, "o botão Mais não é uma rota");
  });

  it("Configurações › Equipe: aba Menu só para a dona", () => {
    assert.match(html, /data-gestao-tab="menu" id="teamAbaMenu"/);
    assert.match(html, /<div data-gestao-pane="menu" class="hidden">\n\s*<div id="teamMenuFuncaoWrap"/);
    assert.match(team, /ehDona = role === "master" \|\| role === "admin"/);
    assert.ok(team.indexOf("prepararAbaMenu(ehDona)") < team.indexOf('bindGestaoAbas(document.getElementById("teamAbas")'), "remove a aba antes de abrir a última usada");
    assert.match(team, /aba\?\.remove\(\)\n  painel\?\.remove\(\)/);
    assert.match(editor, /salvarEscolhaMenu\(lerEscolha\(form\)\)/);
    assert.match(editor, /salvarEscolhaMenu\(\{\}\)/, "voltar ao padrão");
    // Só oferece o que a função pode abrir.
    assert.deepEqual(itensPossiveisDaFuncao("recepcao", ROLE_PERMISSIONS.recepcao), ["dashboard", "clientes", "agenda", "chamar-de-volta", "vale-presente", "anamnese", "pedidos-profissionais", "export", "campanhas"]);
    assert.deepEqual(itensPossiveisDaFuncao("gestora", ROLE_PERMISSIONS.gestor), CHAVES_MENU.filter(permitidoDoPapel("gestor")));
    assert.equal(itensPossiveisDaFuncao("dona", []).length, CHAVES_MENU.length);
  });

  it("textos pelo sistema de idiomas", () => {
    const tem = new Map(textos.map((l) => [l[0], l]));
    const usados = new Set();
    for (const src of [uiMenu, editor]) for (const m of src.matchAll(/\bt\("([^"]+)"\)/g)) usados.add(m[1]);
    for (const i of ITENS_MENU) usados.add(i.rotulo);
    for (const f of FUNCOES) usados.add(f.rotulo);
    for (const txt of usados) {
      const linha = tem.get(txt);
      assert.ok(linha, `falta tradução: ${txt}`);
      assert.ok(linha[1] && linha[2], `tradução incompleta: ${txt}`);
    }
    assert.ok(usados.has("Mais") && usados.has("Menos"));
  });

  it("no npm test, depois do lote 143", () => {
    const t = pkg.scripts.test;
    assert.ok(t.includes("scripts/test-lote144-menu-por-funcao.js"));
    assert.ok(t.indexOf("test-lote143-barra-fixa-celular.js") < t.indexOf("test-lote144-menu-por-funcao.js"));
  });
});
