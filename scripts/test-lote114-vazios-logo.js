/**
 * Lote 114 — carregando e vazio no mesmo padrão, logo da clínica reduzido e sem
 * cache velho, e testes que não derrubam o login da clínica.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { carregandoHtml, iconeApp, vazioHtml } from "../js/ui/estados.js";
import { logoEhVetor, tamanhoLogo, urlLogoComVersao } from "../js/utils/logo-clinica.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 114 carregando e vazio", () => {
  it("vazio: ícone, título, texto e botão que aciona um botão da tela", () => {
    const h = vazioHtml({ icone: "pessoa", titulo: "Cadastre", texto: "Texto <b>", acao: { rotulo: "Novo paciente", alvo: "btnNovoCliente" } });
    assert.match(h, /class="sc-vazio"/);
    assert.match(h, /<svg class="sc-ico"/);
    assert.match(h, /data-vazio-acao="btnNovoCliente">Novo paciente</);
    assert.match(h, /Texto &lt;b&gt;/, "texto escapado");
    assert.ok(!/data-vazio-acao/.test(vazioHtml({ titulo: "Sem ação" })));
    assert.match(vazioHtml({ titulo: "x", compacto: true }), /sc-vazio--compacto/);
    assert.match(carregandoHtml("Buscando…"), /role="status"[\s\S]*Buscando…/);
    assert.equal(iconeApp("nao-existe"), "");
  });

  it("telas usam o componente", () => {
    // Lote 157: a busca sem resultado passou a usar semResultadoHtml (Limpar busca + Cadastrar "X").
    assert.match(src("js/views/clientes.views.js"), /semResultadoHtml\(\{/);
    assert.match(src("js/views/clientes.views.js"), /alvo: "btnNovoCliente"/);
    assert.match(src("js/views/agenda.views.js"), /alvo: "btnNovoAgendamento"/);
    assert.match(src("js/views/procedimento.views.js"), /alvo: "btnNovoProcedimento"/);
    assert.match(src("js/views/analise-pele.views.js"), /titulo: "Nenhuma análise esperando"/);
    assert.match(src("js/views/notificacoes.views.js"), /titulo: "Tudo em dia"/);
    assert.match(src("js/views/crm.views.js"), /carregandoHtml\(/);
    assert.match(src("js/views/team.views.js"), /alvo: "btnNovoAfazer"/);
    assert.match(src("dashboard.html"), /<div id="clientesEmpty" class="clientes-empty hidden"><\/div>/);
  });
});

describe("Lote 114 logo da clínica", () => {
  it("reduz para no máximo 512 px; SVG vai como está", () => {
    assert.deepEqual(tamanhoLogo(2048, 1024), { largura: 512, altura: 256 });
    assert.deepEqual(tamanhoLogo(300, 300), { largura: 300, altura: 300 });
    assert.equal(logoEhVetor("image/svg+xml"), true);
    assert.equal(logoEhVetor("image/png"), false);
  });

  it("URL com versão para não mostrar o logo antigo", () => {
    assert.equal(urlLogoComVersao("https://x.co/org/logo.png?v=1", 42), "https://x.co/org/logo.png?v=42");
    assert.equal(urlLogoComVersao(""), "");
    assert.match(src("js/services/organization-profile.service.js"), /return data\?\.publicUrl \? urlLogoComVersao\(data\.publicUrl\) : null;/);
  });

  it("tela: reduz antes de enviar, sem emoji no botão", () => {
    const v = src("js/views/empresa.views.js");
    assert.match(v, /logoFile = await prepararLogo\(original\);/);
    assert.match(v, /canvas\.toBlob\(ok, "image\/png"\)/);
    const html = src("dashboard.html");
    assert.ok(!html.includes('<span class="empresa-logo-import-icon">📷</span>'));
    assert.match(html, /Enviar imagem do logo/);
  });
});

describe("Lote 114 testes não derrubam o login", () => {
  it("nenhum script sai de todos os aparelhos (signOut sem scope local)", () => {
    const dir = join(ROOT, "scripts");
    const ruins = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".js"))) {
      const s = readFileSync(join(dir, f), "utf8");
      if (/auth\.signOut\(\s*\)/.test(s)) ruins.push(f);
    }
    assert.deepEqual(ruins, []);
  });
});
