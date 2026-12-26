/**
 * Lote 164 — jornada: assinatura da paciente por sessão, falta descontada do pacote
 * e avisos de próxima sessão e de pacote perto de vencer.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resumoSessoesTratamento,
  avisosTratamento,
  linhaJornadaHorario,
  INTERVALO_SESSOES_DIAS,
  DIAS_AVISO_VALIDADE,
} from "../js/utils/jornada-tratamento.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");
const agora = new Date("2026-12-20T15:00:00");

const pacote = { id: "p1", procedure_id: "laser", nome_pacote: "Laser axilas", total_sessoes: 10, sessoes_utilizadas: 3, valido_ate: "2027-06-01" };
const agenda = [
  { id: "a1", data: "2026-10-01", hora: "10:00", procedure_id: "laser", arrived_at: "x" },
  { id: "a2", data: "2026-10-20", hora: "10:00", procedure_id: "laser", faltou_em: "x" },
  { id: "a3", data: "2026-11-01", hora: "10:00", procedure_id: "laser", arrived_at: "x" },
  { id: "a4", data: "2026-11-10", hora: "10:00", procedure_id: "laser", cancelled_at: "2026-11-10T08:00:00" },
];
const consumos = [
  { id: "c1", package_id: "p1", agenda_id: "a1", created_at: "2026-10-01T11:00:00Z" },
  { id: "c2", package_id: "p1", agenda_id: "a2", created_at: "2026-10-21T11:00:00Z" },
  { id: "c3", package_id: "p1", agenda_id: "a3", created_at: "2026-11-01T11:00:00Z" },
];
const assinaturas = [{ id: "s1", consumo_id: "c1", agenda_id: "a1", nome_assinante: "Ana Souza", assinado_em: "2026-10-01T11:05:00Z" }];

describe("Lote 164 — assinatura e falta descontada", () => {
  const [t] = resumoSessoesTratamento({ pacotes: [pacote], consumos, agenda, assinaturas, agora });
  it("liga a assinatura à sessão e conta as que faltam assinar", () => {
    assert.equal(t.sessoes[0].assinatura?.nome_assinante, "Ana Souza");
    assert.equal(t.sessoes[0].consumo_id, "c1");
    assert.equal(t.semAssinatura, 1); // a3; a2 foi falta, não pede assinatura
  });
  it("sessão ligada a horário de falta aparece como falta descontada", () => {
    assert.equal(t.sessoes[1].porFalta, true);
    assert.equal(t.descontadasPorFalta, 1);
    assert.equal(t.ultimaSessao, "2026-11-01");
  });
  it("faltas do tratamento: a já descontada não oferece desconto de novo", () => {
    const f2 = t.faltas.itens.find((i) => i.id === "a2");
    const f4 = t.faltas.itens.find((i) => i.id === "a4");
    assert.equal(f2.descontada, true);
    assert.equal(f2.descontavel, false);
    assert.equal(f4.descontavel, true);
  });
});

describe("Lote 164 — avisos do tratamento", () => {
  const base = { total: 10, feitas: 3, faltam: 7, vencido: false, proximo: null, ultimaSessao: "2026-11-01", validoAte: "2027-06-01" };
  it("intervalo do termo: 30 a 45 dias", () => {
    assert.deepEqual(INTERVALO_SESSOES_DIAS, { min: 30, max: 45 });
    assert.equal(DIAS_AVISO_VALIDADE, 30);
  });
  it("hora de marcar (30–45 dias) e passou do intervalo (>45)", () => {
    const a = avisosTratamento({ ...base, ultimaSessao: "2026-11-15" }, { agora });
    assert.equal(a[0]?.tipo, "proxima");
    assert.equal(a[0]?.nivel, "atencao");
    const b = avisosTratamento({ ...base, ultimaSessao: "2026-10-01" }, { agora });
    assert.equal(b[0]?.nivel, "alta");
    assert.match(b[0].texto, /Passou do intervalo/);
    assert.equal(avisosTratamento({ ...base, ultimaSessao: "2026-12-10" }, { agora }).length, 0);
  });
  it("com próxima marcada ou pacote concluído não avisa", () => {
    assert.equal(avisosTratamento({ ...base, ultimaSessao: "2026-10-01", proximo: { data: "2026-12-28" } }, { agora }).length, 0);
    assert.equal(avisosTratamento({ ...base, faltam: 0, ultimaSessao: "2026-10-01" }, { agora }).length, 0);
  });
  it("pacote perto de vencer avisa com antecedência", () => {
    const a = avisosTratamento({ ...base, ultimaSessao: "2026-12-10", validoAte: "2026-12-25" }, { agora });
    assert.equal(a[0]?.tipo, "validade");
    assert.equal(a[0]?.nivel, "alta");
    assert.match(a[0].texto, /vence em 5 dias e faltam 7 sessões/);
    assert.equal(avisosTratamento({ ...base, ultimaSessao: "2026-12-10", validoAte: "2027-03-01" }, { agora }).length, 0);
  });
  it("painel do horário mostra o vencimento próximo", () => {
    const linha = linhaJornadaHorario([{ id: "p1", procedure_id: "laser", nome: "Laser", ...base, validoAte: "2026-12-25" }], { procedure_id: "laser" }, { agora });
    assert.match(linha, /pacote vence em 5 dias/);
  });
});

describe("Lote 164 — banco e telas", () => {
  const sql = ler("supabase/supabase-jornada-sessoes-colar.sql");
  it("assinatura de sessão: RLS, sem UPDATE/DELETE, uma por sessão, contador fora", () => {
    assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
    assert.ok(!/FOR (UPDATE|DELETE)/.test(sql));
    assert.ok(sql.includes("uq_sessao_assinaturas_consumo"));
    assert.ok(/AS RESTRICTIVE[\s\S]*eh_contador_na_org/.test(sql));
    assert.ok(sql.includes("Assinatura de sessão não pode ser alterada."));
  });
  it("migration idêntica ao script colar", () => {
    const mig = ler("supabase/migrations/20261231110000_jornada_sessoes.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), sql);
  });
  it("serviço: assinar e descontar falta com motivo, sem apagar", () => {
    const s = ler("js/services/jornada.service.js");
    assert.ok(s.includes("export async function assinarSessao("));
    assert.ok(s.includes("export async function descontarFaltaDoPacote("));
    assert.ok(s.includes('action: "pacote.desconto_falta"'));
    assert.ok(!/\.delete\(/.test(s));
  });
  it("ficha: colher assinatura, ver assinatura, descontar falta e avisos", () => {
    const v = ler("js/views/jornada-ficha.js");
    assert.ok(v.includes("jornada-btn-assinar") && v.includes("criarQuadroAssinatura("));
    assert.ok(v.includes("jornada-btn-ver-assin") && v.includes("jornada-btn-descontar"));
    assert.ok(v.includes("avisosTratamento(t)"));
    assert.ok(ler("js/css/telas/cliente-perfil.css").includes(".jornada-assin-quadro"));
  });
});
