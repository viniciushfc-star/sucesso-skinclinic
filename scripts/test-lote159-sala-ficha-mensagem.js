/**
 * Lote 159 — ajustes de uso: nome da paciente abre a ficha, mensagem de
 * agendamento sem "com Administrador (você)" e registro de quem mandou.
 * Lê o código; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");
const ag = ler("js/views/agenda.views.js");
const dash = ler("js/views/dashboard.views.js");
const mt = ler("js/services/message-templates.service.js");
const wa = ler("js/services/whatsapp.service.js");

describe("Lote 159 — nome da paciente abre a ficha", () => {
  it("painel do horário: nome é botão que abre cliente-perfil", () => {
    assert.ok(ag.includes('id="agendaPanelClientLink"'));
    assert.ok(/linkCliente\.onclick = abrirFicha/.test(ag));
  });
  it("sala de espera do início: nome é botão que abre a ficha", () => {
    assert.ok(dash.includes("dashboard-sala-espera-nome--link"));
    assert.ok(/clientePerfilId", btn\.dataset\.clienteId/.test(dash));
  });
});

describe("Lote 159 — mensagem de agendamento", () => {
  it("texto padrão termina no horário (sem profissional)", () => {
    const padrao = mt.slice(mt.indexOf("agendamento_confirmado: \""), mt.indexOf("lembrete_agendamento: \""));
    assert.ok(padrao.includes("às {hora}.*"));
    assert.ok(!padrao.includes("{profissional}"));
  });
  it("{profissional} usa o nome cadastrado, nunca o rótulo do select com (você)", () => {
    const fn = ag.slice(ag.indexOf("async function oferecerMensagemAgendamento("));
    assert.ok(fn.includes("display_name"));
    assert.ok(!ag.includes("profissionalInput.selectedOptions[0].textContent"));
  });
  it("registro do WhatsApp leva a clínica e o horário", () => {
    assert.ok(/org_id: getActiveOrg\(\)/.test(wa));
    assert.ok(wa.includes("export const refMensagemAgendamento = (agendaId) => `agenda:${agendaId}`"));
    assert.ok(/detalhe: agendaId \? refMensagemAgendamento\(agendaId\)/.test(ag));
  });
  it("painel avisa se ainda não mandou e mostra quem mandou", () => {
    assert.ok(ag.includes("mensagemAgendamentoDoHorario(item.id)"));
    assert.ok(ag.includes("ainda não foi enviada"));
    assert.ok(ag.includes('id="agendaPanelBtnMsgAgendamento"'));
  });
});
