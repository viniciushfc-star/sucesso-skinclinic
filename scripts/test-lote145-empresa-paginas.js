/**
 * Lote 145 — "Dados da empresa" dividido em páginas curtas (relatório de UX, item 17).
 * Cada cartão de Configurações abre uma página com os blocos dela; salvar numa página não mexe nas outras.
 * Lê o código e testa as regras puras; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lerCssDoApp } from "./lib-css-app.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SECOES_EMPRESA,
  ROTAS_EMPRESA,
  SECAO_PADRAO,
  secaoDaRota,
  rotaDaSecao,
  secaoTemSalvar,
  payloadDaSecao,
} from "../js/utils/empresa-secoes.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(raiz, p), "utf8");
const html = src("dashboard.html");
const tela = html.slice(html.indexOf('id="view-empresa"'), html.indexOf('id="view-team"'));
const master = html.slice(html.indexOf('id="view-master"'));

describe("Lote 145 — páginas curtas de Dados da empresa", () => {
  it("cada página tem rota, título, frase e pelo menos um bloco na tela", () => {
    for (const [secao, s] of Object.entries(SECOES_EMPRESA)) {
      assert.match(s.rota, /^empresa-/);
      assert.ok(s.titulo && s.frase, secao);
      assert.ok(tela.includes(`data-secao="${secao}"`), `sem bloco para ${secao}`);
      assert.equal(secaoDaRota(s.rota), secao);
      assert.equal(rotaDaSecao(secao), s.rota);
    }
    for (const m of tela.matchAll(/data-secao="([^"]+)"/g)) assert.ok(SECOES_EMPRESA[m[1]], `seção desconhecida ${m[1]}`);
    assert.equal(secaoDaRota("empresa"), SECAO_PADRAO);
    assert.equal(secaoDaRota("qualquer"), SECAO_PADRAO);
  });

  it("todo campo e botão antigo continua na tela", () => {
    for (const id of [
      "empresaForm", "empresaNome", "empresaCidade", "empresaEstado", "empresaLogoFile", "empresaLogoUrl", "empresaTelefone",
      "empresaCep", "empresaEndereco", "empresaComplemento", "empresaCnpj", "empresaNotaFiscalEmitirUrl",
      "empresaMenuAnamnese", "empresaBrindeAniversario", "empresaGoogleReviewUrl", "empresaFidelidadeVisitas",
      "empresaLinkAgenda", "empresaLinkCadastro", "empresaAssinatura", "empresaRegiao", "empresaWhatsappClinica",
      "empresaPagamentoConta", "empresaClube", "empresaAvaliacoes", "empresaSalasLista", "empresaBtnSalvar",
    ]) assert.ok(tela.includes(`id="${id}"`), id);
  });

  it("salvar grava só os campos da página", () => {
    const tudo = {
      name: "Clínica", cidade: "Recife", cnpj: "1", nota_fiscal_emitir_url: "https://nf",
      google_review_url: "https://g", fidelidade_visitas: 8, menu_anamnese_visible: true,
    };
    assert.deepEqual(payloadDaSecao("pagamentos", tudo), { nota_fiscal_emitir_url: "https://nf" });
    assert.deepEqual(payloadDaSecao("fidelizar", tudo), { fidelidade_visitas: 8 });
    const clinica = payloadDaSecao("clinica", tudo);
    assert.equal(clinica.name, "Clínica");
    assert.ok(!("nota_fiscal_emitir_url" in clinica) && !("fidelidade_visitas" in clinica));
    assert.deepEqual(payloadDaSecao("whatsapp", tudo), {});
    // Link do Google é gravado pelo bloco Avaliações e indicações; não por duas telas ao mesmo tempo.
    for (const s of Object.keys(SECOES_EMPRESA)) assert.ok(!("google_review_url" in payloadDaSecao(s, tudo)), s);
    assert.equal(secaoTemSalvar("whatsapp"), false);
    assert.equal(secaoTemSalvar("clinica"), true);
    const view = src("js/views/empresa.views.js");
    assert.match(view, /updateOrganizationProfile\(payloadDaSecao\(secao, valores\)\)/);
    assert.match(view, /ouvintes\?\.abort\(\)/);
  });

  it("rotas no SPA com a mesma permissão de antes e a mesma tela", () => {
    const spa = src("js/core/spa.js");
    assert.match(spa, /\[s\.rota, \{ view: "empresa\.views\.js", permission: "team:view", tela: "empresa" \}\]/);
    assert.match(spa, /routes\[name\]\?\.tela \|\| name/);
    assert.ok(ROTAS_EMPRESA.empresa);
  });

  it("um cartão por página em Configurações, com Voltar na tela", () => {
    for (const s of Object.values(SECOES_EMPRESA)) assert.ok(master.includes(`data-view="${s.rota}"`), s.rota);
    assert.ok(!html.includes('data-view="empresa"'), "ainda há link para a página antiga");
    assert.match(tela, /class="btn-secondary empresa-voltar" data-view="master"/);
    assert.match(tela, /data-view="robo-atendimento"/);
    assert.match(tela, /data-view="vale-presente"/);
  });

  it("guia de primeiro uso e tutorial caem na página certa", () => {
    const setup = src("js/services/setup-progress.service.js");
    assert.match(setup, /id: "link_agenda"[^\n]*view: "empresa-agendamento"/);
    assert.match(setup, /id: "pix"[^\n]*view: "empresa-pagamentos"/);
    assert.match(setup, /id: "whatsapp"[^\n]*view: "empresa-whatsapp"/);
    assert.match(setup, /id: "empresa"[^\n]*view: "empresa-clinica"/);
    assert.match(src("js/services/tutorial.service.js"), /view: "empresa-clinica"/);
    assert.match(src("js/views/robo-atendimento.views.js"), /data-view="empresa-whatsapp"/);
  });

  it("celular: botões de 44 px e links com rótulo", () => {
    const css = lerCssDoApp(raiz);
    assert.match(css, /\.empresa-secao-oculta\{ display:none !important; \}/);
    assert.match(css, /#view-empresa button[^{]*\{ min-height:44px; \}/);
    assert.match(tela, /<label for="empresaLinkAgenda"/);
    assert.match(tela, /<label for="empresaLinkCadastro"/);
  });
});
