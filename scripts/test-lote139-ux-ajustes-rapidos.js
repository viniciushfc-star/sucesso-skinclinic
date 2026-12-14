/**
 * Lote 139 — ajustes rápidos de usabilidade (relatório de UX, seção 8.1, itens 1 a 14).
 * Só textos, rótulos, menu e pequenos ajustes de tela. Lê o código; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { userFacingError, AVISO_CONFIGURACAO, ehDetalheTecnico, avisoConfiguracao } from "../js/core/errors.js";
import { TUTORIAL_STEPS } from "../js/services/tutorial.service.js";
import { SETUP_STEP_IDS, SETUP_STEP_MINUTES } from "../js/utils/golden-flow.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (rel) => readFileSync(join(ROOT, rel), "utf8");
const jsDe = (pasta) => readdirSync(join(ROOT, pasta)).filter((f) => f.endsWith(".js")).map((f) => `${pasta}/${f}`);

const TECNICO = /supabase|\.sql\b|\bRLS\b/i;

/** Tira o argumento de avisoConfiguracao(...): esse texto vai só para o console. */
function semDetalheDeConsole(linha) {
  let s = linha;
  for (;;) {
    const i = s.indexOf("avisoConfiguracao(");
    if (i < 0) return s;
    let j = i + "avisoConfiguracao(".length;
    let nivel = 1;
    while (j < s.length && nivel > 0) {
      if (s[j] === "(") nivel++;
      else if (s[j] === ")") nivel--;
      j++;
    }
    s = s.slice(0, i) + "AVISO" + s.slice(j);
  }
}

/** Textos entre aspas de um arquivo JS que podem chegar à tela (sem comentários, console e imports). */
function textosDeTela(codigo) {
  const achados = [];
  const semBloco = codigo.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const bruta of semBloco.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha || linha.startsWith("//") || linha.startsWith("*") || /^import\b|^export \{|\bconsole\.(warn|error|log|info)\(|^\} from /.test(linha)) continue;
    const util = semDetalheDeConsole(linha.replace(/\s\/\/.*$/, ""));
    for (const m of util.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
      const txt = (m[1] ?? m[2] ?? m[3] ?? "").replace(/\$\{[^}]*\}/g, "");
      // Nomes de constantes e caminhos de import não são texto de tela.
      if (/^\.{1,2}\//.test(txt) || /^[\w.-]+\.js$/.test(txt)) continue;
      achados.push(txt);
    }
  }
  return achados;
}

/** Texto visível de um HTML: sem comentários, scripts, estilos, atributos e <code>. */
function textoVisivelHtml(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

describe("Lote 139 — item 1: nada de instrução de programador na tela", () => {
  it("dashboard.html e portal não mostram Supabase, .sql nem RLS", () => {
    for (const f of ["dashboard.html", "portal.html", "agendar.html"]) {
      let html;
      try { html = src(f); } catch (_) { continue; }
      const visivel = textoVisivelHtml(html);
      const linha = visivel.split(/\n/).find((l) => TECNICO.test(l));
      assert.equal(linha, undefined, `${f}: ${linha?.trim()}`);
    }
  });

  it("telas (views, portal, agenda pública) não têm Supabase, .sql nem RLS em texto", () => {
    const arquivos = [
      ...jsDe("js/views"),
      ...jsDe("js/Client"),
      ...jsDe("js/Client/ui"),
      ...jsDe("js/public"),
      "js/utils/espera-encaixe.js",
      "js/utils/skincare-mercado.js",
      "js/utils/vale-presente.js",
      "js/onboarding-standalone.js",
    ];
    const ruins = [];
    for (const f of arquivos) {
      for (const txt of textosDeTela(src(f))) {
        // "supabase" sozinho como nome de cliente/biblioteca não é frase de tela.
        if (TECNICO.test(txt) && /\s/.test(txt.trim())) ruins.push(`${f}: ${txt.slice(0, 90)}`);
      }
    }
    assert.deepEqual(ruins, []);
  });

  it("erro técnico vira frase simples e o detalhe vai para o console", () => {
    const avisos = [];
    const original = console.warn;
    console.warn = (...a) => avisos.push(a.join(" "));
    try {
      assert.equal(userFacingError(new Error("Cole supabase-x-colar.sql no Supabase.")), AVISO_CONFIGURACAO);
      assert.equal(userFacingError({ code: "PGRST205", message: "Could not find the table public.x in the schema cache" }), AVISO_CONFIGURACAO);
      assert.equal(avisoConfiguracao("Funil: falta y.sql"), "Algo não está configurado. Fale com o suporte.");
    } finally {
      console.warn = original;
    }
    assert.ok(avisos.some((a) => /x-colar\.sql/.test(a)), "detalhe técnico no console");
    assert.ok(avisos.some((a) => /y\.sql/.test(a)));
    // Mensagem comum continua igual; permissão não vira "fale com o suporte".
    assert.equal(userFacingError(new Error("Preencha o nome.")), "Preencha o nome.");
    assert.doesNotMatch(userFacingError({ code: "42501", message: "permission denied for table x" }), TECNICO);
    assert.equal(ehDetalheTecnico("RLS"), true);
    assert.equal(ehDetalheTecnico("Horário salvo."), false);
  });

  it("o toast do app e o do portal passam pelo filtro", () => {
    assert.match(src("js/ui/toast.js"), /userFacingError\(msg/);
    assert.match(src("js/Client/ui/toast.client.js"), /ehDetalheTecnico\(msg\)/);
  });
});

describe("Lote 139 — itens 2 e 3: Tutorial e textos de cobrança", () => {
  it("Tutorial usa os nomes de hoje e ensina Dar baixa e Pix", () => {
    const titulos = TUTORIAL_STEPS.map((s) => s.title);
    for (const t of ["Hoje", "Pacientes", "Agenda", "Dar baixa e cobrar por Pix", "Central de ajuda"]) assert.ok(titulos.includes(t), t);
    for (const velho of ["Dashboard", "Clientes", "Para clínicas"]) assert.ok(!titulos.includes(velho), velho);
    const corpo = TUTORIAL_STEPS.map((s) => s.body).join(" ");
    assert.match(corpo, /Importar pacientes/);
    assert.doesNotMatch(corpo, /Importar em lote/);
    // Item 15: a baixa virou "Finalizar atendimento", com o Pix ali mesmo.
    assert.match(corpo, /Finalizar atendimento/);
    assert.match(corpo, /Pix/);
  });

  it("nenhuma tela diz que o app ainda não cobra", () => {
    const tudo = [src("dashboard.html"), src("js/views/master.views.js"), src("js/views/pagamento.views.js"), src("js/utils/pagamento-app.js")].join("\n");
    assert.doesNotMatch(tudo, /Ainda não cobra/i);
    assert.doesNotMatch(tudo, /Cobrança pelo app só com/);
    assert.match(tudo, /O Pix já cobra pela Agenda/);
  });
});

describe("Lote 139 — itens 4 a 7: pacientes e menu", () => {
  const html = src("dashboard.html");

  it("lista de pacientes: dica de toque e um botão só de importar", () => {
    const cli = html.slice(html.indexOf('id="view-clientes"'), html.indexOf('id="clientesSearch"'));
    assert.match(html, /Toque na paciente para ver, agendar ou chamar no WhatsApp/);
    assert.doesNotMatch(html, /Passe o mouse/);
    assert.match(cli, /id="btnTragaLista"[^>]*>Importar pacientes</);
    assert.doesNotMatch(cli, /CSV rápido/);
    assert.equal((cli.match(/Importar|Traga sua lista|CSV/g) || []).filter((x) => x !== "CSV").length, 1);
  });

  it("ordem do menu: Hoje, Pacientes, Agenda, Financeiro, Chamar de volta, Vale-presente", () => {
    const menu = html.slice(html.indexOf('<ul class="sidebar-menu">'), html.indexOf('class="sidebar-footer"'));
    const ordem = [
      'data-view="dashboard"',
      'data-view="clientes"',
      'data-view="agenda"',
      'id="financeiroWrap"',
      'data-view="chamar-de-volta"',
      'data-view="vale-presente"',
      'id="gestaoWrap"',
      'id="inteligenciaWrap"',
      'data-view="master"',
    ].map((k) => menu.indexOf(k));
    assert.ok(ordem.every((i) => i >= 0), String(ordem));
    assert.deepEqual([...ordem].sort((a, b) => a - b), ordem);
    // Financeiro fora de Gestão; Vale fora de Marketing.
    const gestao = menu.slice(menu.indexOf('id="gestaoSubmenu"'), menu.indexOf('id="inteligenciaWrap"'));
    assert.doesNotMatch(gestao, /financeiroWrap/);
    const mkt = menu.slice(menu.indexOf('id="marketingSubmenu"'), menu.indexOf("</ul>", menu.indexOf('id="marketingSubmenu"')));
    assert.doesNotMatch(mkt, /vale-presente/);
    assert.match(menu, /<li data-so-brasil><button[^>]+data-view="vale-presente"/);
    assert.match(menu, /<span class="sidebar-label">Marketing e ideias<\/span>/);
    assert.doesNotMatch(menu, />Inteligência</);
  });

  it("Auditoria, Taxas e Análises saem do menu de quem tem Configurações, sem tirar de quem não tem", () => {
    for (const v of ["auditoria", "precificacao-taxas", "analise-pele"]) {
      assert.match(html, new RegExp(`<li data-menu-em-configuracoes><button[^>]+data-view="${v}"`), v);
      assert.match(html, new RegExp(`master-settings-card[^>]*data-view="${v}"|data-view="${v}"[^>]*master-settings-card`), `${v} em Configurações`);
    }
    const spa = src("js/core/spa.js");
    assert.match(spa, /ehDonaDaClinica\(\)/);
    assert.match(spa, /\[data-menu-em-configuracoes\]/);
    assert.match(src("js/core/permissions.js"), /export async function ehDonaDaClinica[\s\S]{0,160}role === "master" \|\| role === "admin"/);
  });

  it("guia de primeiro uso só manda à Anamnese quando ela está no menu", () => {
    const setup = src("js/services/setup-progress.service.js");
    assert.match(setup, /profile\?\.menu_anamnese_visible && \{ id: "anamnese"/);
  });
});

describe("Lote 139 — itens 8 a 12: rótulos da ficha, fotos, portal, guia e baixa", () => {
  it("ficha e agenda usam os nomes novos", () => {
    const ficha = src("js/views/cliente-perfil.views.js");
    // Tour no navegador: as abas ganharam nomes que batem com o conteúdo.
    assert.match(ficha, /data-tab="historico">Prontuário</);
    assert.match(ficha, /data-tab="evolucao">Antes e depois</);
    assert.doesNotMatch(ficha, />Registrar feito</);
    const agenda = src("js/views/agenda.views.js");
    // Item 15: um botão só no painel do horário.
    assert.match(agenda, /t\("Finalizar atendimento"\)/);
    assert.doesNotMatch(agenda, /Dar baixa \(registrar pagamento\)/);
    for (const f of jsDe("js/views")) assert.doesNotMatch(src(f), /Registrar o que foi aplicado/, f);
  });

  it("foto guiada é o botão principal e vem antes do envio de arquivo", () => {
    const ficha = src("js/views/cliente-perfil.views.js");
    const guiada = ficha.indexOf('class="btn-primary" id="btnFotoGuiada"');
    const form = ficha.indexOf('id="clienteEvolutionPhotosForm"');
    assert.ok(guiada > 0 && form > guiada);
  });

  it("portal: horário marcado, sem procedimentos e um botão de relatar", () => {
    const ag = src("js/Client/agenda.client.js");
    assert.match(ag, /Pronto! Seu horário está marcado para/);
    assert.doesNotMatch(ag, /Horário solicitado/);
    assert.match(ag, /A clínica ainda não abriu horários online\. Fale com ela pelo WhatsApp\./);
    assert.doesNotMatch(ag, /Nenhum procedimento cadastrado/);
    const dash = src("js/Client/dashboard.client.js");
    const mais = dash.slice(dash.indexOf("portal-mais"), dash.indexOf("relatoEventoForm"));
    assert.equal((mais.match(/<button/g) || []).length, 1);
    assert.match(mais, /Contar uma reação ou dúvida/);
  });

  it("guia de primeiro uso: frases do dia a dia e os passos de Pix, WhatsApp e link", () => {
    const setup = src("js/services/setup-progress.service.js");
    const dash = src("js/views/dashboard.views.js");
    for (const velho of [/ciclo ouro/i, /consome estoque/, /Custo material/]) {
      assert.doesNotMatch(setup, velho);
      assert.doesNotMatch(dash.slice(dash.indexOf("async function renderSetupProgress")), velho);
    }
    for (const id of ["pix", "whatsapp", "link_agenda"]) {
      assert.ok(SETUP_STEP_IDS.includes(id), id);
      assert.ok(SETUP_STEP_MINUTES[id] > 0, id);
      assert.match(setup, new RegExp(`id: "${id}"`));
    }
    assert.match(setup, /Ligar o Pix/);
    assert.match(setup, /Conectar o WhatsApp/);
    assert.match(setup, /Copiar o link de agendamento/);
    // Pix e WhatsApp só no Brasil.
    assert.match(setup, /recursoDisponivel\("pix"\)/);
    assert.match(setup, /recursoDisponivel\("whatsapp_cloud"\)/);
    assert.match(src("js/views/empresa.views.js"), /localStorage\.setItem\(CHAVE_LINK_AGENDA_COPIADO/);
  });

  it("baixa: simulador fechado e intercorrência em Mais opções", () => {
    const ag = src("js/views/agenda.views.js");
    // Pagamento (passo 2): simulação fechada dentro de "Mais opções".
    const pag = ag.slice(ag.indexOf("async function openPassoPagamento("), ag.indexOf("() => enviarPassoPagamento()"));
    const maisPag = pag.slice(pag.indexOf('<details class="agenda-baixa-mais">'));
    assert.match(maisPag, /^<details class="agenda-baixa-mais">\s*<summary>\$\{escapeHtml\(t\("Mais opções"\)\)\}<\/summary>[\s\S]*<details class="agenda-baixa-simulacao">\s*<summary>\$\{escapeHtml\(t\("Ver simulação de desconto e parcelas"\)\)\}<\/summary>/);
    // O que foi feito (passo 1): reação ou efeito adverso só em "Mais opções".
    const feito = ag.slice(ag.indexOf("async function openPassoFeito("), ag.indexOf("() => salvarPassoFeito(item"));
    const maisFeito = feito.indexOf('<details class="agenda-baixa-mais"');
    assert.ok(maisFeito > 0 && feito.indexOf("finIntercorrencia") > maisFeito);
  });
});

describe("Lote 139 — itens 13 e 14: janela geral e confirmações", () => {
  it("janela geral: Esc fecha, cursor no primeiro campo, rótulos ligados, marcada como janela", () => {
    const modal = src("js/ui/modal.js");
    assert.match(modal, /e\.key !== "Escape"/);
    assert.match(modal, /closeModal\(\)/);
    assert.match(modal, /ligarRotulos\(modalFields\)/);
    assert.match(modal, /focarPrimeiroCampo\(modalFields\)/);
    assert.match(modal, /label\.htmlFor = campo\.id/);
    assert.match(src("dashboard.html"), /<div id="modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="modalTitle">/);
    assert.match(src("js/views/cliente-perfil.views.js"), /ligarRotulos\(evolutionForm\)/);
  });

  it("nenhuma tela usa a caixinha do navegador (confirm)", () => {
    const ruins = [];
    for (const f of jsDe("js/views")) {
      const codigo = src(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      if (/(^|[^\w.])(window\.)?confirm\(/m.test(codigo)) ruins.push(f);
    }
    assert.deepEqual(ruins, []);
    assert.match(src("js/ui/modal.js"), /export function confirmar\(/);
  });
});

describe("Lote 139 — textos novos nos três idiomas", () => {
  it("português, espanhol e inglês", () => {
    const mapa = new Map(textos.map((r) => [r[0], r]));
    for (const pt of [
      AVISO_CONFIGURACAO,
      "Importar pacientes",
      "Toque na paciente para ver, agendar ou chamar no WhatsApp.",
      "Marketing e ideias",
      "Prontuário",
      "Antes e depois",
      "Anotar o que foi feito",
      "Dar baixa e cobrar por Pix",
      "Ver simulação de desconto e parcelas",
      "Mais opções",
      "Ligar o Pix para receber pelo app (~2 min)",
      "Conectar o WhatsApp da clínica (~2 min)",
      "Copiar o link de agendamento para o Instagram e o WhatsApp (~1 min)",
      "Pronto! Seu horário está marcado para {dia}, às {hora}.",
      "A clínica ainda não abriu horários online. Fale com ela pelo WhatsApp.",
      "Contar uma reação ou dúvida",
    ]) {
      const r = mapa.get(pt);
      assert.ok(r && r[1] && r[2], `sem tradução: ${pt}`);
    }
  });
});
