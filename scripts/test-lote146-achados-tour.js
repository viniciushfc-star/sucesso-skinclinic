/**
 * Lote 146 — achados do tour no navegador (13/12/2026).
 * Abertura mais rápida (permissões e perfil da clínica numa busca só, tela Hoje em paralelo),
 * Configurações em dois grupos, nomes da Agenda sem quebra no meio e procedimentos sem perder dados
 * quando falta coluna no banco. Lê o código; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(raiz, p), "utf8");

describe("Lote 146 — achados do tour", () => {
  it("permissões: uma busca traz todas as exceções da pessoa e fica guardada", () => {
    const p = src("js/core/permissions.js");
    assert.match(p, /function excecoesDaPessoa\(orgId, userId\)/);
    assert.match(p, /select\("permission, allowed"\)/);
    assert.doesNotMatch(p, /\.eq\("permission", permission\)/, "não consulta uma permissão por vez");
    assert.match(p, /excecoesCache\.clear\(\)/, "trocar de clínica ou de papel limpa a memória");
  });

  it("perfil da clínica: tenta tudo numa consulta, pedaços só em paralelo, e guarda por pouco tempo", () => {
    const s = src("js/services/organization-profile.service.js");
    assert.match(s, /const tudo = \["id, name", \.\.\.PEDACOS, PROFILE_CANAL\]/);
    assert.match(s, /Promise\.all\(PEDACOS\.map\(trySelect\)\)/);
    assert.doesNotMatch(s, /const d2 = await trySelect/, "sem a fila de 10 consultas");
    assert.match(s, /updateOrganizationProfile\(payload\) \{\s*perfilCache\.clear\(\)/, "salvar limpa a memória");
    assert.match(s, /\{ \.\.\.v \}/, "devolve cópia, não o objeto guardado");
  });

  it("abertura: a primeira tela não espera o menu inteiro", () => {
    const spa = src("js/core/spa.js");
    assert.match(spa, /const menusIniciais = refreshSidebarMenus\(\)/);
    assert.doesNotMatch(spa, /await Promise\.all\(\[refreshSidebarMenus\(\), sincronizarRegiao\(\)\]\)/);
    assert.match(spa, /await menusIniciais;\s*\n?\s*await refreshSidebarMenus\(\)/);
  });

  it("tela Hoje: as seções carregam juntas", () => {
    const d = src("js/views/dashboard.views.js");
    assert.match(d, /const secoes = Promise\.all\(\[/);
    for (const f of ["renderCockpit", "renderSetupProgress", "renderRankings", "renderAgendaHoje"]) {
      assert.match(d, new RegExp(f), f);
    }
    assert.match(d, /await secoes/);
  });

  it("Configurações: dia a dia primeiro, o resto em «Mais configurações»", () => {
    const html = src("dashboard.html");
    const sec = html.slice(html.indexOf('id="view-master"'), html.indexOf('id="view-pagamento"'));
    const ini = sec.indexOf('<details class="master-mais">');
    const fim = sec.indexOf("</details>");
    assert.ok(ini > 0 && fim > ini);
    const antes = sec.slice(0, ini);
    const dentro = sec.slice(ini, fim);
    for (const v of ["empresa-clinica", "empresa-agendamento", "empresa-pagamentos", "empresa-whatsapp", "empresa-fidelizar"]) {
      assert.match(antes, new RegExp(`data-view="${v}"`), `${v} no dia a dia`);
    }
    assert.match(antes, /id="masterCardEquipe"/);
    for (const v of ["backup", "auditoria", "robo-atendimento", "modelos-mensagem", "pagamento", "empresa-assinatura"]) {
      assert.match(dentro, new RegExp(`data-view="${v}"`), `${v} em Mais configurações`);
    }
    assert.equal((sec.match(/<div\b/g) || []).length, (sec.match(/<\/div>/g) || []).length, "divs fechadas");
  });

  it("Agenda no celular: nome da coluna não quebra no meio da palavra", () => {
    const css = src("js/css/style.css");
    assert.match(css, /\.agenda-week-colh \{[^}]*overflow-wrap: normal;[^}]*hyphens: auto;/);
    assert.match(src("js/views/agenda.views.js"), /class="agenda-week-colh" title=/);
  });

  it("procedimentos: falta de coluna tira só ela e fica lembrada; há SQL para criar", () => {
    const s = src("js/services/procedimentos.service.js");
    assert.match(s, /const colunasAusentes = new Set\(\)/);
    assert.match(s, /colunasAusentes\.add\(col\)/);
    const m = src("supabase/migrations/20261221100000_aluguel_equipamento.sql");
    for (const c of ["aluguel_equipamento_dia", "aluguel_horas_dia", "aluguel_equipamento_nome"]) {
      assert.match(m, new RegExp(`add column if not exists ${c}`));
    }
  });
});

describe("Lote 146 — coluna ausente no banco", () => {
  it("reconhece o erro do Postgres sem aspas e o WhatsApp mantém o filtro da clínica", async () => {
    const { columnFromPostgrestError } = await import("../js/utils/supabase-unknown-col.js");
    assert.equal(columnFromPostgrestError("column whatsapp_logs.destino does not exist"), "destino");
    assert.equal(columnFromPostgrestError("column procedures.aluguel_equipamento_dia does not exist"), "aluguel_equipamento_dia");
    const w = src("js/services/whatsapp.service.js");
    const fn = w.slice(w.indexOf("export async function listWhatsappLogs"), w.indexOf("\n}\n", w.indexOf("export async function listWhatsappLogs")));
    assert.match(fn, /\.eq\("org_id", orgId\)/);
    assert.equal((fn.match(/from\("whatsapp_logs"\)/g) || []).length, 1, "uma consulta só, sempre com org_id");
  });
});

describe("Lote 146 — configuração da agenda sem linha no banco", () => {
  it("clínica sem configuração salva não gera erro 406", () => {
    const s = src("js/services/agenda-config.service.js");
    assert.match(s, /from\("agenda_config"\)\.select\("\*"\)\.maybeSingle\(\)/);
  });
});

describe("Lote 146 — enviar o portal pelo WhatsApp", () => {
  it("janela do link do portal abre o WhatsApp da paciente com a mensagem pronta", async () => {
    const m = await import("../js/utils/portal-link-cadastro.js");
    const h = m.htmlPortalLinkPronto({ url: "https://app/portal.html?t=1", nome: "Ana Souza", telefone: "(11) 99833-2939", clinica: "Clínica X" });
    assert.match(h, /id="btnWhatsappLinkPortal" href="https:\/\/wa\.me\/5511998332939\?text=/);
    const msg = m.mensagemPortalWhatsapp({ url: "U", nome: "Ana Souza", clinica: "Clínica X" });
    assert.match(msg, /^Oi, Ana! Este é o seu portal da Clínica X: U/);
    assert.match(msg, /Adicionar à tela inicial/);
    assert.match(m.htmlPortalLinkPronto({ url: "u", nome: "x" }), /Sem WhatsApp na ficha/);
    for (const v of ["js/views/cliente-perfil.views.js", "js/views/clientes.views.js", "js/views/contratos-ficha.js"]) {
      assert.match(src(v), /telefone: client\.phone \}/, v);
    }
  });
});
