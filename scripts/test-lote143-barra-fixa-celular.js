/**
 * Lote 143 — barra fixa embaixo no celular (relatório de UX, item 19).
 * Hoje, Agenda, Pacientes, Financeiro e "+" (novo horário, nova paciente, cobrar Pix).
 * Lê o código e testa as regras puras; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lerCssDoApp } from "./lib-css-app.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ITENS_BARRA, ACOES_RAPIDAS, BARRA_LARGURA_MAX, itensVisiveis, acoesVisiveis, itemAtivo } from "../js/utils/barra-celular.js";
import { ROLE_PERMISSIONS } from "../js/core/permissions.map.js";
import { recursoDisponivel } from "../js/core/regiao.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const html = ler("dashboard.html");
const spa = ler("js/core/spa.js");
const ui = ler("js/ui/barra-celular.js");
const css = lerCssDoApp(ROOT).replace(/\r\n/g, "\n");
const agenda = ler("js/views/agenda.views.js");
const clientes = ler("js/views/clientes.views.js");
const pkg = JSON.parse(ler("package.json"));

const nav = html.slice(html.indexOf('<nav class="barra-celular"'), html.indexOf("</nav>", html.indexOf('<nav class="barra-celular"')) + 6);
const botoes = [...nav.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
const attr = (tag, nome) => (tag.match(new RegExp(`${nome}="([^"]*)"`)) || [])[1];

/** Parte do CSS dentro do @media da barra (até o fim do bloco). */
const iniMedia = css.indexOf("@media (max-width: 800px){\n  body.tem-barra-celular .barra-celular");
const fimMedia = css.indexOf("/* Folha \"+\"", iniMedia);
const media = css.slice(iniMedia, fimMedia);
const foraDaMedia = css.slice(css.indexOf("BARRA FIXA EMBAIXO NO CELULAR"), iniMedia);

const podeDoPapel = (papel) => (p) => (ROLE_PERMISSIONS[papel] || []).includes(p);
const todas = () => true;

describe("Lote 143 — barra fixa embaixo no celular", () => {
  it("a barra existe no painel da clínica, com 5 itens na ordem", () => {
    assert.ok(nav.includes('id="barraCelular"'), "falta <nav id=barraCelular>");
    assert.equal(botoes.length, 5);
    assert.deepEqual(botoes.slice(0, 4).map((b) => attr(b, "data-barra-item")), ["hoje", "agenda", "pacientes", "financeiro"]);
    assert.ok(botoes[4].includes('id="barraCelularMais"'), "o 5º é o '+'");
    assert.deepEqual(ITENS_BARRA.map((i) => i.id), ["hoje", "agenda", "pacientes", "financeiro"]);
    assert.ok(nav.includes(" hidden>"), "começa escondida até ler as permissões");
    assert.doesNotMatch(ler("portal.html").slice(0, 1e6), /barraCelular/, "o portal da paciente não muda");
  });

  it("cada botão vai para a rota certa, e a rota existe no SPA", () => {
    const esperado = { hoje: "dashboard", agenda: "agenda", pacientes: "clientes", financeiro: "financeiro" };
    for (const b of botoes.slice(0, 4)) {
      const id = attr(b, "data-barra-item");
      assert.equal(attr(b, "data-barra-rota"), esperado[id], id);
      assert.equal(ITENS_BARRA.find((i) => i.id === id).rota, esperado[id]);
      assert.match(spa, new RegExp(`\\n  ${esperado[id]}: \\{\\n    view: "`), `rota ${esperado[id]} no SPA`);
    }
    // Não usa data-view: o SPA apagaria o botão fora do menu lateral.
    assert.doesNotMatch(nav, /data-view=/);
  });

  it("o botão da tela aberta fica aceso (Pacientes também na ficha)", () => {
    assert.equal(itemAtivo("dashboard"), "hoje");
    assert.equal(itemAtivo("agenda"), "agenda");
    assert.equal(itemAtivo("clientes"), "pacientes");
    assert.equal(itemAtivo("cliente-perfil"), "pacientes");
    assert.equal(itemAtivo("financeiro"), "financeiro");
    assert.equal(itemAtivo("estoque"), null);
    assert.match(spa, /function setActive\(view\) \{\n  marcarBarraAtiva\(view\);/);
    assert.match(ui, /setAttribute\("aria-current", "page"\)/);
    assert.match(ui, /removeAttribute\("aria-current"\)/);
  });

  it("sem permissão de financeiro, o Financeiro some (fica com 4 botões contando o '+')", () => {
    for (const papel of ["recepcao", "profissional"]) {
      const ids = itensVisiveis(podeDoPapel(papel)).map((i) => i.id);
      assert.deepEqual(ids, ["hoje", "agenda", "pacientes"], papel);
    }
    assert.deepEqual(itensVisiveis(todas).map((i) => i.id), ["hoje", "agenda", "pacientes", "financeiro"]);
    assert.equal(ITENS_BARRA.find((i) => i.id === "financeiro").permissao, "financeiro:view");
    // A tela usa as mesmas regras e as permissões de verdade.
    assert.match(ui, /checkPermission\(p\)/);
    assert.match(ui, /itensVisiveis\(pode[,)]/);
    assert.match(spa, /await atualizarBarraCelular\(\)/);
  });

  it("a folha '+' mostra só o que a pessoa pode fazer; Pix só no Brasil", () => {
    assert.deepEqual(ACOES_RAPIDAS.map((a) => a.id), ["novo-horario", "nova-paciente", "cobrar-pix"]);
    const br = (r) => recursoDisponivel(r, "BR");
    const pt = (r) => recursoDisponivel(r, "PT");
    assert.deepEqual(acoesVisiveis(todas, br).map((a) => a.id), ["novo-horario", "nova-paciente", "cobrar-pix"]);
    assert.deepEqual(acoesVisiveis(todas, pt).map((a) => a.id), ["novo-horario", "nova-paciente"], "fora do Brasil não tem Pix");
    assert.deepEqual(acoesVisiveis(podeDoPapel("recepcao"), br).map((a) => a.id), ["novo-horario", "nova-paciente"], "recepção não cobra Pix");
    assert.deepEqual(acoesVisiveis(podeDoPapel("funcionario"), br).map((a) => a.id), [], "só olhar: nada no '+'");
    assert.match(ui, /acoesVisiveis\(pode, recursoDisponivel[,)]/);
    assert.match(ui, /if \(!recursoDisponivel\("pix"\) \|\| !pode\("financeiro:manage"\)\) return;/, "confere de novo antes de abrir o Pix");
  });

  it("as ações abrem o que já existe", () => {
    assert.match(ui, /sessionStorage\.setItem\("agendaAbrirNovo", "1"\);\s*await navegar\?\.\("agenda"\)/);
    assert.match(agenda, /getItem\("agendaAbrirNovo"\) === "1"[\s\S]{0,200}openCreateModal\(\)/, "agenda abre a janela Novo agendamento");
    assert.match(ui, /sessionStorage\.setItem\("clientesAbrirNovo", "1"\);\s*await navegar\?\.\("clientes"\)/);
    assert.match(clientes, /getItem\("clientesAbrirNovo"\) === "1"[\s\S]{0,160}if \(canEdit\) openCreateModal\(\)/);
    assert.match(ui, /import\("\.\.\/views\/cobranca-pix\.js"\)/);
    assert.match(ui, /abrirCobrancaPix\(\{ teste: !!pix\.pix_teste \}\)/);
    assert.match(ui, /pix_ativo/, "Pix desligado: avisa em vez de abrir");
  });

  it("acessibilidade: rótulos, aria-current, botões de 44px", () => {
    assert.match(nav, /<nav class="barra-celular" id="barraCelular" aria-label="Atalhos"/);
    for (const b of botoes) assert.ok(attr(b, "aria-label"), `botão sem aria-label: ${b}`);
    for (const i of ITENS_BARRA) {
      const b = botoes.find((x) => attr(x, "data-barra-item") === i.id);
      assert.equal(attr(b, "aria-label"), i.aria);
    }
    assert.equal(attr(botoes[4], "aria-haspopup"), "dialog");
    assert.equal(attr(botoes[4], "aria-expanded"), "false");
    assert.match(nav, /<span class="barra-celular-rotulo">Novo<\/span>/, "o '+' tem nome curto");
    assert.equal((nav.match(/<svg [^>]*aria-hidden="true"/g) || []).length, 5, "ícones escondidos do leitor de tela");
    assert.match(media, /min-width:44px;/);
    assert.match(media, /min-height:48px;/);
    assert.match(css, /\.barra-folha-acao\{[\s\S]*?min-height:52px;/);
    assert.match(media, /:focus-visible\{\s*outline:2px solid/);
    assert.match(ui, /d\.showModal\(\)/, "folha é um <dialog> (Esc e foco)");
    assert.match(media, /body\.dark \.barra-celular \.barra-celular-item\.barra-celular-item--ativo/, "tema escuro com cor própria");
  });

  it("CSS: só em tela estreita; no computador nada muda", () => {
    assert.equal(BARRA_LARGURA_MAX, 800);
    assert.ok(iniMedia > 0, "falta o @media (max-width: 800px) da barra");
    assert.match(foraDaMedia, /\.barra-celular\{ display:none; \}/);
    assert.match(foraDaMedia, /\.barra-celular\[hidden\], \.barra-celular li\[hidden\]\{ display:none !important; \}/);
    assert.doesNotMatch(foraDaMedia, /display:block|position:fixed/);
    assert.match(media, /display:block;\s*position:fixed;\s*left:0;\s*right:0;\s*bottom:0;/);
    assert.match(media, /z-index:25;/, "abaixo do menu ☰ e das janelas");
    assert.match(html, /style\.css\?v=(barra-celular-1|menu-funcao-1|empresa-paginas-1|telas-1|serena-1|hoje-funcao-1|importar-1|importar-2)/);
  });

  it("encaixe: espaço embaixo, área segura do iPhone, some com teclado e janelas", () => {
    assert.match(media, /\.content-area\{[\s\S]{0,120}?padding-bottom:calc\(var\(--barra-celular-altura\) \+ env\(safe-area-inset-bottom\) \+ 1\.5rem\) !important;/);
    assert.match(media, /padding:0 max\(4px, env\(safe-area-inset-right\)\) env\(safe-area-inset-bottom\)/);
    assert.match(media, /\.copilot-fab\{\s*bottom:calc\(var\(--barra-celular-altura\)/, "assistente sobe");
    assert.match(media, /\.tutorial-wrap\{\s*bottom:calc/, "tutorial sobe");
    for (const r of [
      "body.teclado-aberto .barra-celular",
      "body:has(#modal:not(.hidden)) .barra-celular",
      "body:has(#confirmModal:not(.hidden)) .barra-celular",
      "body:has(dialog[open]) .barra-celular",
      "body:has(.agenda-panel:not(.agenda-panel--hidden)) .barra-celular",
    ]) assert.ok(media.includes(r), `falta esconder: ${r}`);
    assert.match(ui, /classList\.toggle\("teclado-aberto"/);
    assert.match(ui, /visualViewport/);
    assert.match(css, /\.barra-folha\{[\s\S]*?env\(safe-area-inset-bottom\)/);
  });

  it("textos pelo sistema de idiomas", () => {
    const chaves = new Set(textos.map((l) => l[0]));
    for (const k of ["Atalhos", "Hoje", "Agenda", "Pacientes", "Financeiro", "Novo", "Ações rápidas", "Novo horário", "Nova paciente", "Cobrar por Pix",
      "Hoje: o que precisa de atenção", "Novo: horário, paciente ou cobrança"]) {
      assert.ok(chaves.has(k), `falta tradução: ${k}`);
    }
    for (const a of ACOES_RAPIDAS) assert.ok(chaves.has(a.rotulo), a.rotulo);
    assert.match(ui, /t\(a\.rotulo\)/);
    assert.match(ui, /t\("Ações rápidas"\)/);
  });

  it("está no npm test", () => {
    assert.match(pkg.scripts.test, /scripts\/test-lote143-barra-fixa-celular\.js/);
  });
});
