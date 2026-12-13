/**
 * Lote 141 — janela "Novo agendamento" na ordem da recepção (relatório de UX, item 16).
 * Paciente → Procedimento → Dia e hora → Profissional e sala → Mais opções; procedimento num campo só;
 * disponibilidade sozinha; janela abre na hora. Lê o código; não abre navegador.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ag = readFileSync(join(ROOT, "js/views/agenda.views.js"), "utf8");
const css = readFileSync(join(ROOT, "js/css/style.css"), "utf8");

const ini = ag.indexOf("function htmlFormAgendamento(");
const form = ag.slice(ini, ag.indexOf("async function ligarFormAgendamento(", ini));
const ligar = ag.slice(ag.indexOf("async function ligarFormAgendamento("), ag.indexOf("async function openCreateModal("));
const criar = ag.slice(ag.indexOf("async function openCreateModal("), ag.indexOf("function bindAgendaCadastroRapido("));

describe("Lote 141 — Novo agendamento na ordem da recepção", () => {
  it("ordem: paciente, procedimento, dia e hora, profissional e sala, mais opções", () => {
    const pos = ['id="cliente"', "Cadastrar paciente agora", 'id="procCatalog"', 'id="data"', 'id="hora"', 'id="profissional"', 'id="sala"', "<summary>Mais opções</summary>"]
      .map((s) => form.indexOf(s));
    pos.forEach((p, i) => assert.ok(p > -1, `falta item ${i}`));
    assert.deepEqual([...pos].sort((a, b) => a - b), pos);
    const mais = form.slice(form.indexOf("<summary>Mais opções</summary>"));
    for (const id of ['id="procDuration"', "agendaSoldByWrap", 'id="agendaPlano"', 'id="agendaIsRetorno"', "agendaModeloWrap", 'id="onlyExternalBlock"']) {
      assert.ok(mais.includes(id), `${id} fica em Mais opções`);
    }
  });

  it("procedimento é um campo só, com busca e 'Outro (escrever)'", () => {
    assert.doesNotMatch(ag, /Procedimento \(catálogo\)|Procedimento \(nome ou texto livre\)/);
    assert.match(ligar, /Outro \(escrever\)/);
    assert.match(ligar, /tornarSelectBuscavel\(procSel,/);
    assert.match(ag, /function lerProcedureIdDoForm\(\)[\s\S]*?v !== PROC_OUTRO/);
    assert.doesNotMatch(ag, /procCatalogEl\.value \? procCatalogEl\.value/, "'Outro' nunca vira procedure_id");
  });

  it("disponibilidade sozinha, sem botão, e sugere quem está livre", () => {
    assert.doesNotMatch(ag, /btnVerDisponiveis|Ver disponibilidade \(profissional \+ sala\)/);
    assert.match(ligar, /getAvailableProfessionals\(date, time, duration, procedureId\)/);
    assert.match(ligar, /profSugerido = true/);
    assert.match(ligar, /\[dataEl, horaEl\]\.forEach\(\(el\) => el\?\.addEventListener\("change"/);
  });

  it("abre na hora e carrega as listas dentro da janela; não salva carregando", () => {
    assert.ok(criar.indexOf("openModal(") < criar.indexOf("await ligarFormAgendamento("));
    assert.doesNotMatch(criar, /await listClientesForSelect|await getOrgMembers/);
    assert.match(ligar, /await Promise\.all\(\[/);
    assert.match(ag, /async function createAgenda\(\)\{\s*if \(agendaFormCarregando\(\)\)/);
    assert.match(ag, /async function updateAgenda\(id\)\{\s*if \(agendaFormCarregando\(\)\)/);
  });

  it("toque na grade continua trazendo dia, hora e profissional", () => {
    assert.match(ag, /openCreateModal\(\{\s*hora: cell\.dataset\.hour,\s*professionalId: cell\.dataset\.userId/);
    assert.match(criar, /professionalId: opts\.professionalId/);
    assert.match(criar, /hora: opts\.hora \|\| "09:00"/);
  });

  it("celular: rótulos ligados aos campos e toque de 44 px", () => {
    for (const id of ["cliente", "procCatalog", "proc", "data", "hora", "profissional", "sala", "procDuration"]) {
      assert.match(form, new RegExp(`<label for="${id}"`), `rótulo de ${id}`);
    }
    assert.match(css, /\.agenda-prof-disponivel-btn,[\s\S]*?min-height: 44px/);
  });
});
