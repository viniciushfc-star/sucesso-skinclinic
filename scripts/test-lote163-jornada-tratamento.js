/**
 * Lote 163 — jornada do tratamento na ficha: sessões, faltas, alertas e resumo da anamnese.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  situacaoPresenca,
  contarFaltas,
  resumoSessoesTratamento,
  resumoAnamneses,
  mudancasEntreFichas,
  alertasAbertos,
  linhaJornadaHorario,
  alertaDaIntercorrencia,
  normalizarParametrosSessao,
  textoParametrosSessao,
} from "../js/utils/jornada-tratamento.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");
const agora = new Date("2026-12-20T15:00:00");

describe("Lote 163 — faltas pela agenda", () => {
  it("não compareceu, desmarcou em cima da hora (<24 h) e com antecedência", () => {
    assert.equal(situacaoPresenca({ data: "2026-12-10", hora: "10:00", faltou_em: "2026-12-10T11:00:00Z" }, { agora }), "faltou");
    assert.equal(situacaoPresenca({ data: "2026-12-10", hora: "10:00", cancelled_at: "2026-12-10T08:00:00" }, { agora }), "desmarcou_em_cima");
    assert.equal(situacaoPresenca({ data: "2026-12-10", hora: "10:00", cancelled_at: "2026-12-07T08:00:00" }, { agora }), "desmarcou");
    assert.equal(situacaoPresenca({ data: "2026-12-10", hora: "10:00", arrived_at: "2026-12-10T10:02:00" }, { agora }), "compareceu");
    assert.equal(situacaoPresenca({ data: "2026-12-30", hora: "10:00" }, { agora }), "futuro");
    assert.equal(situacaoPresenca({ data: "2026-12-10", hora: "10:00" }, { agora }), "sem_registro");
    assert.equal(situacaoPresenca({ item_type: "event", data: "2026-12-10" }, { agora }), null);
  });
  it("conta como falta só o que o termo conta (sem aviso ou com menos de 24 h)", () => {
    const c = contarFaltas([
      { id: 1, data: "2026-12-01", hora: "10:00", faltou_em: "x" },
      { id: 2, data: "2026-12-05", hora: "10:00", cancelled_at: "2026-12-05T07:00:00" },
      { id: 3, data: "2026-12-08", hora: "10:00", cancelled_at: "2026-12-01T07:00:00" },
      { id: 4, data: "2026-12-09", hora: "10:00", baixa_em: "x" },
    ], { agora });
    assert.equal(c.total, 2);
    assert.equal(c.desmarcou, 1);
    assert.equal(c.compareceu, 1);
    assert.equal(c.itens[0].id, 3, "mais recentes primeiro");
  });
});

describe("Lote 163 — sessões por tratamento", () => {
  const pacotes = [{ id: "p1", procedure_id: "laser", nome_pacote: "Depilação a laser", total_sessoes: 10, sessoes_utilizadas: 3, valido_ate: "2027-12-01" }];
  const consumos = [
    { package_id: "p1", agenda_id: "a1", created_at: "2026-10-01T10:00:00Z" },
    { package_id: "p1", agenda_id: "a2", created_at: "2026-11-05T10:00:00Z" },
    { package_id: "p1", agenda_id: "a3", created_at: "2026-12-05T10:00:00Z" },
  ];
  const agenda = [
    { id: "a1", data: "2026-10-01", hora: "10:00", procedure_id: "laser", baixa_em: "x" },
    { id: "a2", data: "2026-11-05", hora: "10:00", procedure_id: "laser", baixa_em: "x" },
    { id: "a3", data: "2026-12-05", hora: "10:00", procedure_id: "laser", baixa_em: "x" },
    { id: "a4", data: "2026-11-20", hora: "10:00", procedure_id: "laser", faltou_em: "x" },
    { id: "a5", data: "2027-01-10", hora: "09:30", procedure_id: "laser" },
    { id: "b1", data: "2026-11-21", hora: "10:00", procedure_id: "limpeza", faltou_em: "x" },
  ];
  const aplicados = [{ agenda_id: "a3", parametros_sessao: { area: "Axilas", fluencia: "18 J/cm²" }, descricao: "Laser" }];
  const [t] = resumoSessoesTratamento({ pacotes, consumos, agenda, aplicados, agora });
  it("contratadas, feitas, faltam, próxima e faltas só deste tratamento", () => {
    assert.equal(t.total, 10);
    assert.equal(t.feitas, 3);
    assert.equal(t.faltam, 7);
    assert.equal(t.faltas.total, 1);
    assert.deepEqual(t.proximo, { data: "2027-01-10", hora: "09:30" });
    assert.equal(t.vencido, false);
  });
  it("cada sessão com data e parâmetros (área, fluência…)", () => {
    assert.equal(t.sessoes.length, 3);
    assert.equal(t.sessoes[2].data, "2026-12-05");
    assert.equal(textoParametrosSessao(t.sessoes[2].parametros), "Área(s) tratada(s): Axilas · Fluência / energia: 18 J/cm²");
  });
  it("linha do painel do horário", () => {
    assert.equal(linhaJornadaHorario([t], { procedure_id: "laser" }), "Depilação a laser: 3 de 10 feitas · esta seria a 4ª · 1 falta");
  });
  it("parâmetros vazios não gravam nada", () => {
    assert.equal(normalizarParametrosSessao({ area: "  ", ponteira: "" }), null);
    assert.deepEqual(normalizarParametrosSessao({ area: " Buço ", lixo: "x" }), { area: "Buço" });
  });
});

describe("Lote 163 — anamnese resumida e alertas", () => {
  const laser = { slug: "depilacao_laser", nome: "Depilação a laser" };
  const registros = [
    { id: "r2", funcao_id: "f1", anamnesis_funcoes: laser, created_at: "2026-12-01T10:00:00Z", ficha: { fototipo: "V", exposicao_solar_recente: "sim", alergias_cremes: "sim", alergias_cremes_complement: "lidocaína" } },
    { id: "r1", funcao_id: "f1", anamnesis_funcoes: laser, created_at: "2026-10-01T10:00:00Z", ficha: { fototipo: "IV", exposicao_solar_recente: "nao" } },
  ];
  const [f] = resumoAnamneses(registros);
  it("fototipo, alergias e contraindicações da ficha mais recente", () => {
    assert.equal(f.id, "r2");
    assert.equal(f.fototipo, "V");
    assert.deepEqual(f.alergias, ["Cremes/loções: lidocaína"]);
    assert.ok(f.alertas.some((a) => a.chave === "exposicao_solar_recente" && a.nivel === "alto"));
    assert.ok(f.alertas.some((a) => a.chave === "fototipo"));
  });
  it("mostra o que mudou entre uma ficha e outra", () => {
    const chaves = f.mudancas.map((m) => m.chave);
    assert.ok(chaves.includes("fototipo") && chaves.includes("exposicao_solar_recente") && chaves.includes("alergias_cremes"));
    assert.deepEqual(mudancasEntreFichas({}, { gestante: "sim" }), [], "pergunta em branco na nova não é mudança");
  });
  it("alertas abertos: graves primeiro; encerrados saem do destaque", () => {
    const l = alertasAbertos([
      { id: 1, gravidade: "atencao", criado_em: "2026-12-10" },
      { id: 2, gravidade: "alta", criado_em: "2026-11-10" },
      { id: 3, gravidade: "alta", criado_em: "2026-12-11", encerrado_em: "2026-12-12" },
    ]);
    assert.deepEqual(l.map((a) => a.id), [2, 1]);
  });
  it("intercorrência do Finalizar atendimento vira alerta grave", () => {
    assert.deepEqual(alertaDaIntercorrencia({ intercorrencia: "Queimadura leve na axila", procedimento: "Laser", data: "2026-12-05" }), {
      tipo: "intercorrencia", gravidade: "alta", texto: "Queimadura leve na axila (Laser em 05/12/2026)",
    });
    assert.equal(alertaDaIntercorrencia({ intercorrencia: " " }), null);
  });
});

describe("Lote 163 — banco: prontuário sem apagar nem reescrever", () => {
  const sql = ler("supabase/supabase-jornada-tratamento-colar.sql");
  it("tabela de alertas com RLS por clínica, sem DELETE, com quem anotou", () => {
    assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.paciente_alertas"));
    assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
    assert.ok(/criado_por uuid DEFAULT auth\.uid\(\)/.test(sql));
    assert.ok(!/FOR DELETE/i.test(sql), "ninguém apaga alerta");
    assert.ok(sql.includes("não pode ser reescrito"));
    assert.ok(sql.includes("já foi encerrado"));
  });
  it("contador não vê os alertas (trava RESTRICTIVE do lote 161)", () => {
    assert.ok(/"contador sem prontuario" ON public\.paciente_alertas AS RESTRICTIVE/.test(sql));
    assert.ok(sql.includes("NOT public.eh_contador_na_org(org_id)"));
  });
  it("falta na agenda e parâmetros da sessão", () => {
    assert.ok(sql.includes("ADD COLUMN IF NOT EXISTS faltou_em"));
    assert.ok(sql.includes("ADD COLUMN IF NOT EXISTS parametros_sessao jsonb"));
  });
  it("migration com o mesmo conteúdo", () => {
    const mig = readdirSync(join(ROOT, "supabase/migrations")).find((n) => n.endsWith("_jornada_tratamento.sql"));
    assert.ok(mig, "migration existe");
    const corpo = ler(`supabase/migrations/${mig}`).replace(/\r\n/g, "\n").split("\n").slice(3).join("\n");
    assert.equal(corpo, sql.replace(/\r\n/g, "\n"));
  });
});

describe("Lote 163 — telas", () => {
  it("ficha mostra alertas no topo e a jornada na aba Dados", () => {
    const v = ler("js/views/cliente-perfil.views.js");
    assert.ok(v.includes('id="clienteJornadaAlertas"') && v.includes('id="clienteJornadaBox"'));
    assert.ok(v.includes("montarJornadaFicha("));
  });
  it("painel do horário: alertas, sessão X de Y, não compareceu e anotar alerta", () => {
    const a = ler("js/views/agenda.views.js");
    assert.ok(a.includes("jornadaFaixaHtml") && a.includes("linhaJornadaHorario(jornada.tratamentos, item)"));
    assert.ok(a.includes('id="agendaPanelBtnFaltou"') && a.includes("marcarNaoCompareceu(item.id)"));
    assert.ok(a.includes('id="agendaPanelBtnAlerta"'));
    assert.ok(a.includes("parametros_sessao: coletarParametrosSessao()"));
    assert.ok(a.includes("alertaDaIntercorrencia("));
  });
  it("encerrar alerta pede o motivo; não há apagar", () => {
    const s = ler("js/services/jornada.service.js");
    assert.ok(s.includes("export async function encerrarAlerta(alertaId, motivo)"));
    assert.ok(!/\.delete\(/.test(s));
  });
});
