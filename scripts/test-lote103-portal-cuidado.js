/**
 * Lote 103 — portal com mais cuidado: topo da clínica, ações com ícone, rotina em checklist.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chaveDia, chaveSemana, progressoDoDia, rotinaParaChecklist } from "../js/utils/rotina-checklist.js";
import { iniciaisClinica, linkWhatsApp, logoSeguro } from "../js/utils/portal-clinica.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 103 portal com mais cuidado", () => {
  it("rotina em linha vira checklist (com acento e ponto final)", () => {
    const c = rotinaParaChecklist("Manhã: limpeza suave, hidratante, protetor FPS 50.\nNoite: limpeza, hidratante.\nOrientações: reaplicar o protetor.");
    assert.deepEqual(c.manha.map((i) => i.texto), ["limpeza suave", "hidratante", "protetor FPS 50"]);
    assert.deepEqual(c.noite.map((i) => i.texto), ["limpeza", "hidratante"]);
    assert.deepEqual(c.notas, ["reaplicar o protetor"]);
    assert.equal(c.manha[0].id, "manha-0");
  });

  it("rotina em lista (rascunho da IA) e número com vírgula ficam inteiros", () => {
    const c = rotinaParaChecklist("**Rotina manhã**\n- Vitamina C 10%, 3 gotas\n- Protetor\n\n**Rotina noite**\n1. Retinol 0,3%\n\nCuidados semanais\n- Esfoliação suave\n\nAlertas\n- Evitar sol");
    assert.deepEqual(c.manha.map((i) => i.texto), ["Vitamina C 10%, 3 gotas", "Protetor"]);
    assert.deepEqual(c.noite.map((i) => i.texto), ["Retinol 0,3%"]);
    assert.deepEqual(c.semanal.map((i) => i.texto), ["Esfoliação suave"]);
    assert.deepEqual(c.notas, ["Evitar sol"]);
    assert.deepEqual(rotinaParaChecklist("Manhã: Retinol 0,3%, protetor").manha.map((i) => i.texto), ["Retinol 0,3%", "protetor"]);
  });

  it("texto sem manhã/noite/semana continua como texto", () => {
    assert.equal(rotinaParaChecklist("Use protetor todos os dias."), null);
    assert.equal(rotinaParaChecklist(""), null);
  });

  it("progresso do dia e chaves de dia e semana", () => {
    const c = rotinaParaChecklist("Manhã: a1, a2\nNoite: b1\nSemanal: c1");
    assert.deepEqual(progressoDoDia(c, ["manha-0", "noite-0", "semanal-0"]), { feitos: 2, total: 3 });
    assert.equal(chaveDia(new Date(2026, 11, 1)), "2026-12-01");
    assert.equal(chaveSemana(new Date(2026, 11, 1)), "2026-W49");
    assert.equal(chaveSemana(new Date(2026, 11, 7)), "2026-W50", "segunda começa semana nova");
  });

  it("topo: WhatsApp, logo só https e iniciais", () => {
    assert.equal(linkWhatsApp("(11) 99999-0001"), "https://wa.me/5511999990001");
    assert.equal(linkWhatsApp("5511999990001"), "https://wa.me/5511999990001");
    assert.equal(linkWhatsApp("123"), "");
    assert.equal(logoSeguro("https://exemplo.com/logo.png"), "https://exemplo.com/logo.png");
    assert.equal(logoSeguro("javascript:alert(1)"), "");
    assert.equal(logoSeguro("http://exemplo.com/logo.png"), "");
    assert.equal(iniciaisClinica("Clínica Bianca Ramos"), "CB");
    assert.equal(iniciaisClinica("Estúdio da Pele"), "EP");
  });

  it("SQL do topo lê só campos públicos e valida o token", () => {
    const sql = src("supabase/supabase-portal-clinica-colar.sql");
    assert.match(sql, /get_portal_clinica_by_token/);
    assert.match(sql, /get_client_session_by_token\(p_token\) AS s\s+LIMIT 1/);
    const campos = sql.slice(sql.indexOf("jsonb_build_object("), sql.indexOf("END;"));
    assert.deepEqual([...campos.matchAll(/'(\w+)', v_org/g)].map((m) => m[1]), ["nome", "logo_url", "telefone", "cidade"]);
  });

  it("portal mostra topo e ações com ícone; reação/dúvida seguem no menu extra", () => {
    assert.match(src("portal.html"), /id="portalTopo"/);
    assert.match(src("js/Client/portal.js"), /renderTopoPortal\(\)/);
    const dash = src("js/Client/dashboard.client.js");
    assert.match(dash, /portal-acoes-grid/);
    const grade = dash.slice(dash.indexOf("portal-acoes-grid"), dash.indexOf("portal-acoes-principais"));
    for (const id of ["btnAgendaPortal", "btnAnalisePele", "btnAnamnesePortal"]) assert.match(grade, new RegExp(id));
    const mais = dash.slice(dash.indexOf("portal-mais"), dash.indexOf("relatoEventoForm"));
    assert.match(mais, /btnRelatarEvento/);
    assert.doesNotMatch(mais, /btnAgendaPortal/);
    const rotina = src("js/Client/skincare-rotina.client.js");
    assert.match(rotina, /rotinaParaChecklist/);
    assert.match(rotina, /localStorage/);
  });
});
