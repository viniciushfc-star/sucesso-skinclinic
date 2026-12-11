/**
 * Lote 132 — base de idiomas e moedas (vender fora do Brasil sem escolher país ainda).
 * pt-BR continua igual; es/en traduzem as telas principais; moeda, data e recursos
 * só do Brasil (Pix, NFS-e, WhatsApp da Meta, CPF, CFM) seguem o país da clínica.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  IDIOMAS,
  getIdioma,
  normalizarIdioma,
  normalizarRegiao,
  resolverIdioma,
  t,
  traduzirFrase,
} from "../js/i18n/index.js";
import textos from "../js/i18n/textos.js";
import es from "../js/i18n/es.js";
import en from "../js/i18n/en.js";
import ptBR from "../js/i18n/pt-BR.js";
import {
  data,
  dataHora,
  dinheiro,
  dinheiroSemMilhar,
  hora,
  localeIntl,
  nomesDiasSemana,
  nomesMeses,
  simboloMoeda,
  valorSemMilhar,
} from "../js/utils/formato.js";
import { RECURSOS_SO_BRASIL, aplicarRecursosDoPais, provedorPagamento, recursoDisponivel } from "../js/core/regiao.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

const BR = { idioma: "pt-BR", pais: "BR", moeda: "BRL", fuso: null };
const MX = { idioma: "es", pais: "MX", moeda: "MXN", fuso: null };
const US = { idioma: "en", pais: "US", moeda: "USD", fuso: null };
const ES = { idioma: "es", pais: "ES", moeda: "EUR", fuso: null };

describe("Idioma: qual vale", () => {
  it("padrão é pt-BR (no Node o navegador não conta)", () => {
    assert.equal(getIdioma(), "pt-BR");
    assert.equal(resolverIdioma({}), "pt-BR");
  });

  it("pessoa > clínica > último do aparelho > navegador", () => {
    assert.equal(resolverIdioma({ usuario: "en", clinica: "es", ultimo: "pt-BR", navegador: "es" }), "en");
    assert.equal(resolverIdioma({ clinica: "es", ultimo: "en", navegador: "en" }), "es");
    assert.equal(resolverIdioma({ ultimo: "en", navegador: "es" }), "en");
    assert.equal(resolverIdioma({ navegador: "es-AR" }), "es");
    assert.equal(resolverIdioma({ navegador: "fr-FR" }), "pt-BR", "idioma sem tradução cai no padrão");
  });

  it("normaliza variações", () => {
    assert.equal(normalizarIdioma("pt"), "pt-BR");
    assert.equal(normalizarIdioma("EN-gb"), "en");
    assert.equal(normalizarIdioma("es-MX"), "es");
    assert.equal(normalizarIdioma(""), null);
    assert.deepEqual(IDIOMAS, ["pt-BR", "es", "en"]);
  });

  it("região: vazio vira Brasil/R$; país sugere a moeda; lixo não entra", () => {
    assert.deepEqual(normalizarRegiao({}), BR);
    assert.deepEqual(normalizarRegiao({ idioma: "es", pais: "ar" }), { idioma: "es", pais: "AR", moeda: "ARS", fuso: null });
    assert.deepEqual(normalizarRegiao({ idioma: "en" }), US);
    assert.equal(normalizarRegiao({ pais: "Brasil!", moeda: "reais" }).pais, "BR");
    assert.equal(normalizarRegiao({ fuso: "America/Mexico_City" }).fuso, "America/Mexico_City");
    assert.equal(normalizarRegiao({ fuso: "qualquer" }).fuso, null);
  });
});

describe("Tradução", () => {
  it("pt-BR devolve o próprio texto (o app fica igual)", () => {
    assert.deepEqual(ptBR, {});
    assert.equal(t("Agenda"), "Agenda");
    assert.equal(t("Novo horário"), "Novo horário");
    assert.equal(traduzirFrase("Novo horário"), null, "em pt-BR a tela não é mexida");
  });

  it("es e en traduzem; o que falta continua em português", () => {
    assert.equal(t("Novo horário", null, "es"), "Nueva cita");
    assert.equal(t("Novo horário", null, "en"), "New appointment");
    assert.equal(t("Hoje", null, "en"), "Today");
    assert.equal(t("Texto que não existe", null, "en"), "Texto que não existe");
  });

  it("partes que mudam ({n}) e espaços em volta", () => {
    assert.equal(traduzirFrase("3 sala(s) cadastrada(s)", "en"), "3 room(s) set up");
    assert.equal(traduzirFrase("  Novo   horário \n", "es"), "Nueva cita");
    assert.equal(t("{n} sala(s) cadastrada(s)", { n: 2 }, "es"), "2 sala(s) registrada(s)");
  });

  it("dicionário sem linha repetida nem tradução vazia", () => {
    const chaves = textos.map((l) => l[0]);
    assert.deepEqual(chaves.filter((k, i) => chaves.indexOf(k) !== i), []);
    for (const l of textos) {
      assert.equal(l.length, 3, String(l[0]));
      assert.ok(l.every((v) => typeof v === "string" && v.trim()), String(l[0]));
      // {n} da chave precisa existir na tradução
      for (const v of (l[0].match(/\{\w+\}/g) || [])) assert.ok(l[1].includes(v) && l[2].includes(v), l[0]);
    }
    assert.equal(Object.keys(es).length, textos.length);
    assert.equal(Object.keys(en).length, textos.length);
  });

  it("telas principais têm tradução: menu, login, agenda, ficha e portal", () => {
    const exigidos = [
      "Hoje", "Pacientes", "Agenda", "Configurações", "Sair", // menu
      "Acesso ao sistema", "Criar conta", "Esqueci minha senha", // login
      "Novo horário", "Bloquear horário", "Dar baixa (registrar pagamento)", // agenda
      "Dados", "Histórico", "Evolução", "Orçamentos", "Agendar horário", // ficha
      "Entrar no portal", "Minha jornada", "Complete seu cadastro", // portal
      "Idioma, país e moeda", // Empresa
    ];
    for (const k of exigidos) {
      assert.ok(es[k] && en[k], `sem tradução: ${k}`);
    }
  });
});

describe("Dinheiro e data", () => {
  const d = new Date(2026, 11, 10, 14, 5, 0);

  it("pt-BR/BRL sai igual ao toLocaleString(\"pt-BR\") de antes", () => {
    assert.equal(dinheiro(1234.5, {}, BR), (1234.5).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
    assert.equal(data(d, undefined, BR), d.toLocaleDateString("pt-BR"));
    assert.equal(dataHora(d, undefined, BR), d.toLocaleString("pt-BR"));
    assert.equal(hora(d, { hour: "2-digit", minute: "2-digit" }, BR), d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
    assert.equal(localeIntl(BR), "pt-BR");
  });

  it("telas que mostravam \"R$ 1234,56\" continuam assim no Brasil", () => {
    assert.equal(dinheiroSemMilhar(1234.5, BR), "R$ 1234,50");
    assert.equal(valorSemMilhar(1234.5, BR), "1234,50");
    assert.equal(simboloMoeda(BR), "R$");
  });

  it("moeda e data do país da clínica", () => {
    assert.equal(dinheiro(1234.5, {}, US), "$1,234.50");
    assert.match(dinheiro(1234.5, {}, MX), /^\$\s?1,234\.50$/);
    assert.match(dinheiro(1234.5, {}, ES), /1234,50\s€/);
    assert.equal(dinheiroSemMilhar(1234.5, US), "$1,234.50");
    assert.equal(data(d, undefined, US), "12/10/2026");
    assert.equal(data(d, undefined, MX), "10/12/2026");
    assert.equal(simboloMoeda(ES), "€");
  });

  it("vazio ou inválido não quebra a tela", () => {
    assert.equal(data("", undefined, BR), "");
    assert.equal(dataHora("não é data", undefined, BR), "");
    assert.equal(dinheiro(null, {}, BR), (0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
  });

  it("fuso só entra quando a clínica escolheu um", () => {
    const utc = new Date(Date.UTC(2026, 0, 1, 3, 0));
    assert.equal(hora(utc, { hour: "2-digit", minute: "2-digit" }, { ...US, fuso: "America/New_York" }), "10:00 PM");
    assert.equal(hora(utc, { hour: "2-digit", minute: "2-digit", hour12: false }, { ...US, fuso: "UTC" }), "03:00");
  });

  it("dias e meses: os de sempre em pt-BR; do idioma nos outros", () => {
    assert.deepEqual(nomesDiasSemana(BR), ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]);
    assert.equal(nomesMeses(BR)[2], "Março");
    assert.equal(nomesDiasSemana(US)[1], "Mon");
    assert.equal(nomesMeses(MX)[0], "Enero");
  });
});

describe("Recursos só do Brasil", () => {
  it("Pix, NFS-e, WhatsApp da Meta, CPF e CFM só no Brasil", () => {
    for (const r of ["pix", "nfse", "whatsapp_cloud", "cpf", "cfm", "lgpd"]) {
      assert.ok(RECURSOS_SO_BRASIL.includes(r));
      assert.equal(recursoDisponivel(r, "BR"), true, r);
      assert.equal(recursoDisponivel(r, "MX"), false, r);
    }
    assert.equal(recursoDisponivel("agenda", "US"), true);
    assert.equal(recursoDisponivel("pix"), true, "sem clínica configurada vale Brasil");
  });

  it("meio de pagamento: Asaas no Brasil; ponto preparado (nenhum) fora", () => {
    assert.equal(provedorPagamento("BR").id, "asaas");
    assert.equal(provedorPagamento("US"), null);
  });

  it("esconde o que é marcado com data-so-brasil e solta o obrigatório", () => {
    const campo = { removeAttribute(a) { this[a] = false; }, required: true, dataset: {} };
    const el = {
      hidden: false,
      attrs: { "data-so-brasil": "cpf" },
      dataset: {},
      getAttribute(a) { return this.attrs[a]; },
      hasAttribute() { return false; },
      querySelectorAll: () => [campo],
    };
    aplicarRecursosDoPais({ querySelectorAll: () => [el] }, "US");
    assert.equal(el.hidden, true);
    assert.equal(campo.required, false);
    const noBrasil = { ...el, hidden: false, querySelectorAll: () => [] };
    aplicarRecursosDoPais({ querySelectorAll: () => [noBrasil] }, "BR");
    assert.equal(noBrasil.hidden, false, "no Brasil nada muda");
  });

  it("telas ligadas ao país", () => {
    const dash = src("dashboard.html");
    for (const r of ["cep", "cnpj", "nfse", "whatsapp_cloud", "pix"]) assert.ok(dash.includes(`data-so-brasil="${r}"`), r);
    assert.match(dash, /id="empresaRegiao"/);
    assert.match(src("index.html"), /class="field" data-so-brasil="cpf"/);
    assert.match(src("js/views/login.views.js"), /exigeCpf/);
    assert.match(src("js/core/auth.js"), /exigeCpf && !cpf/);
    assert.match(src("js/views/agenda.views.js"), /!recursoDisponivel\("pix"\)/);
    assert.ok(src("js/views/procedimento.views.js").includes('recursoDisponivel("pix") ? `<label>Sinal fixo'), "sinal fixo só no Brasil");
    assert.ok(src("js/views/agenda.views.js").includes('const seloSinal = isEvent || !recursoDisponivel("pix")'), "selo do sinal só no Brasil");
    assert.match(src("js/views/ocr.views.js"), /recursoDisponivel\("nfse"\)/);
    assert.match(src("js/views/empresa.views.js"), /recursoDisponivel\("whatsapp_cloud"\)/);
    assert.match(src("js/views/cliente-perfil.views.js"), /recursoDisponivel\("cpf"\)/);
    assert.match(src("js/Client/completar-cadastro.client.js"), /data-so-brasil="cpf"/);
  });
});

describe("Ligação no app e no banco", () => {
  it("app, portal e criar clínica ligam o idioma", () => {
    const spa = src("js/core/spa.js");
    assert.match(spa, /iniciarIdiomaNaPagina\(\)/);
    assert.match(spa, /sincronizarRegiao\(\)/);
    assert.match(spa, /t\(VIEW_TITLES\[name\]\)/);
    assert.match(src("js/Client/portal.js"), /setRegiaoClinica\(/);
    assert.match(src("js/onboarding-standalone.js"), /salvarRegiaoClinica\(getRegiao\(\)\)/);
  });

  // Ficam em pt-BR de propósito: o próprio formatador, o preço do SkinClinic (em reais)
  // e o texto do Pix do sinal (só existe no Brasil e também roda no servidor).
  const PODE_PT_BR = new Set(["js/utils/formato.js", "js/core/planos-skinclinic.js", "js/utils/sinal-agendamento.js"]);
  it("nenhum toLocaleString(\"pt-BR\") solto nas telas (só o que é do Brasil de propósito)", () => {
    const sobras = [];
    const andar = (dir) => {
      for (const n of readdirSync(join(ROOT, dir))) {
        const p = `${dir}/${n}`;
        if (statSync(join(ROOT, p)).isDirectory()) andar(p);
        else if (n.endsWith(".js") && !PODE_PT_BR.has(p)) {
          if (/toLocale(Date|Time)?String\(\s*["']pt-BR["']/.test(src(p))) sobras.push(p);
        }
      }
    };
    andar("js");
    assert.deepEqual(sobras, []);
  });

  it("migration nova grava idioma, país, moeda e fuso; portal recebe a região", () => {
    const m = src("supabase/migrations/20261210130000_idioma_moeda.sql");
    for (const c of ["idioma text NOT NULL DEFAULT 'pt-BR'", "pais text NOT NULL DEFAULT 'BR'", "moeda text NOT NULL DEFAULT 'BRL'", "fuso text", "profiles ADD COLUMN IF NOT EXISTS idioma"]) {
      assert.ok(m.includes(c), c);
    }
    assert.match(m, /CREATE OR REPLACE FUNCTION public\.get_portal_clinica_by_token/);
    assert.match(m, /'moeda', COALESCE\(v_org->>'moeda', 'BRL'\)/);
    assert.ok(src("supabase/supabase-idioma-moeda-colar.sql").length > 0);
    assert.match(src("supabase/migrations/README.md"), /20261210130000_idioma_moeda\.sql/);
  });

  it("lista do que falta traduzir existe", () => {
    assert.match(src("docs/IDIOMAS-E-MOEDAS.md"), /Falta traduzir/);
  });
});
