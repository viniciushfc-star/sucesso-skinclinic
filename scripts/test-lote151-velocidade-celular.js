/**
 * Lote 151 — desempenho no celular (relatório de UX, item 25).
 * 1) "Novo agendamento" abre na hora: a janela aparece antes de esperar as listas,
 *    as listas chegam em paralelo e só o "Salvar" fica travado até lá.
 * 2) style.css ficou com o comum; o que é só de uma tela está em js/css/telas/<tela>.css,
 *    carregado pelo spa.js quando a tela abre (e listado no service worker).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TELAS_COM_CSS, VERSAO_CSS_TELAS } from "../js/core/css-telas.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");
const agenda = ler("js/views/agenda.views.js");

function corpoDe(src, assinatura) {
  const i = src.indexOf(assinatura);
  assert.ok(i >= 0, `não achei ${assinatura}`);
  const fim = src.indexOf("\n}\n", i);
  return src.slice(i, fim > i ? fim : undefined).replace(/\r/g, "");
}

describe("Lote 151 velocidade no celular", () => {
  it("Novo agendamento: openModal antes de esperar as listas", () => {
    const corpo = corpoDe(agenda.replace(/\r/g, ""), "async function openCreateModal(");
    const abre = corpo.indexOf('openModal(\n   "Novo agendamento"');
    const espera = corpo.indexOf("await ligarFormAgendamento(");
    assert.ok(abre > 0, "abre a janela");
    assert.ok(espera > abre, "a janela abre antes de carregar as listas");
    assert.doesNotMatch(corpo.slice(0, abre), /await /, "nada é esperado antes de abrir a janela");
  });

  it("listas em paralelo, com 'carregando' nos campos", () => {
    const ligar = corpoDe(agenda.replace(/\r/g, ""), "async function ligarFormAgendamento(");
    assert.match(ligar, /await Promise\.all\(\[\s*listClientesForSelect\(\)/);
    for (const f of ["getOrgMembers()", "listSalas()", "listProcedures(true)"]) assert.ok(ligar.includes(f), f);
    const html = corpoDe(agenda.replace(/\r/g, ""), "function htmlFormAgendamento(");
    assert.match(html, /data-carregando="1"/);
    assert.match(html, /Carregando pacientes…/);
    assert.match(html, /Carregando procedimentos…/);
  });

  it("só o Salvar espera as listas (e a próxima janela não herda o travamento)", () => {
    const ligar = corpoDe(agenda.replace(/\r/g, ""), "async function ligarFormAgendamento(");
    const trava = ligar.indexOf("salvarBtn.disabled = true");
    const lista = ligar.indexOf("await Promise.all(");
    const solta = ligar.indexOf("salvarBtn.disabled = false");
    assert.ok(trava > 0 && trava < lista, "trava antes de buscar");
    assert.ok(solta > lista, "solta depois que as listas chegam");
    assert.ok(ligar.indexOf('form.dataset.carregando = ""') < solta);
    assert.match(agenda, /function agendaFormCarregando\(/, "salvar ainda confere as listas");
    const modal = ler("js/ui/modal.js");
    assert.match(modal, /submitBtn\.disabled = false/);
    assert.match(ler("js/css/style.css"), /#modalForm button\[type="submit"\]:disabled\{/, "Salvar travado aparece apagado");
  });

  it("um arquivo de CSS por tela, na lista do loader e do service worker", () => {
    const arquivos = readdirSync(join(ROOT, "js/css/telas")).filter((f) => f.endsWith(".css")).map((f) => f.replace(/\.css$/, "")).sort();
    assert.deepEqual([...TELAS_COM_CSS].sort(), arquivos);
    for (const t of ["agenda", "financeiro", "estoque", "cliente-perfil", "clientes"]) assert.ok(arquivos.includes(t), t);
    const sw = ler("sw.js");
    for (const t of arquivos) assert.ok(sw.includes(`/js/css/telas/${t}.css`), `sw.js lista ${t}.css`);
    assert.match(VERSAO_CSS_TELAS, /^[\w-]+$/);
    const loader = ler("js/core/css-telas.js");
    assert.match(loader, /\?v=\$\{VERSAO_CSS_TELAS\}/, "mantém o ?v= como o resto do projeto");
    assert.match(loader, /tema-claro\.css/, "entra antes do tema-claro (mesma ordem de antes)");
  });

  it("spa.js carrega o CSS da tela ao abrir e espera junto com o módulo", () => {
    const spa = ler("js/core/spa.js").replace(/\r/g, "");
    assert.match(spa, /import \{ carregarCssDaTela, esperarCssDaTela \} from "\.\/css-telas\.js"/);
    const show = corpoDe(spa, "function showView(");
    assert.match(show, /carregarCssDaTela\(tela\)/);
    const carregar = corpoDe(spa, "async function carregarView(");
    assert.match(carregar, /Promise\.all\(\[\s*importViewFile\(config\.view\),\s*esperarCssDaTela\(/);
  });

  it("principal menor; tela inicial, menu, barra do celular e janelas continuam nele", () => {
    // Tamanho publicado (quebra de linha LF); no Windows a cópia local tem um byte a mais por linha.
    const tam = Buffer.byteLength(readFileSync(join(ROOT, "js/css/style.css"), "utf8").replace(/\r\n/g, "\n"));
    assert.ok(tam < 240000, `style.css com ${tam} bytes`);
    const css = ler("js/css/style.css");
    for (const sel of [".sidebar", ".modal", ".barra-celular", ".cockpit", ".sc-carregando", ".sc-vazio"]) {
      assert.ok(css.includes(sel), `${sel} segue no principal`);
    }
    const agendaCss = ler("js/css/telas/agenda.css");
    assert.match(agendaCss, /\.agenda-/);
    assert.doesNotMatch(agendaCss, /\.sidebar|\.barra-celular|\.cockpit/);
  });

  it("CSS por tela tem chaves equilibradas", () => {
    for (const t of TELAS_COM_CSS) {
      const s = ler(`js/css/telas/${t}.css`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(["'])(?:\\.|(?!\1).)*\1/g, "");
      const abre = (s.match(/\{/g) || []).length;
      const fecha = (s.match(/\}/g) || []).length;
      assert.equal(abre, fecha, t);
    }
  });
});
