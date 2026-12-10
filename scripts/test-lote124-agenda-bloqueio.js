/**
 * Lote 124 — bloqueio manual de horário com a plataforma de origem
 * (Bluma, Poche, HLife…). Autônoma que atende em outros apps marca o horário
 * no SkinClinic; a sincronização do Google não apaga esses bloqueios.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ORIGENS_BLOQUEIO,
  isBloqueioManual,
  labelOcupado,
  labelOcupadoPessoal,
  minutosEntre,
  normalizarOrigemBloqueio,
} from "../js/utils/agenda-ocupacao.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("Bloqueio manual — regras", () => {
  it("oferece as plataformas da autônoma e 'Outro'", () => {
    assert.deepEqual(ORIGENS_BLOQUEIO, ["Bluma", "Poche", "HLife", "Outro"]);
  });

  it("bloco do Google (origem vazia ou google) não é manual", () => {
    assert.equal(isBloqueioManual({ origem: null }), false);
    assert.equal(isBloqueioManual({ origem: "google" }), false);
    assert.equal(isBloqueioManual({ origem: "Bluma" }), true);
  });

  it("texto na agenda mostra a plataforma, sem cliente", () => {
    assert.equal(labelOcupado({ origem: "Bluma" }), "Ocupado – Bluma");
    assert.equal(labelOcupado({ origem: "Outro" }), "Ocupado (outro compromisso)");
    assert.equal(labelOcupado({ origem: null }), labelOcupadoPessoal());
  });

  it("limpa a origem digitada e não deixa se passar pelo Google", () => {
    assert.equal(normalizarOrigemBloqueio("  Meu   app "), "Meu app");
    assert.equal(normalizarOrigemBloqueio(""), "Outro");
    assert.equal(normalizarOrigemBloqueio("Google"), "Outro");
    assert.equal(normalizarOrigemBloqueio("x".repeat(60)).length, 40);
  });

  it("calcula a duração entre Das e Até", () => {
    assert.equal(minutosEntre("09:00", "10:30"), 90);
    assert.equal(minutosEntre("10:00", "09:00"), 0);
    assert.equal(minutosEntre("", "09:00"), 0);
  });
});

describe("Bloqueio manual — ligações", () => {
  it("sincronização do Google só apaga e recria blocos do Google", () => {
    const s = src("routes/google-calendar/sync.js");
    assert.match(s, /origem\.is\.null,origem\.eq\.google/);
    assert.match(s, /row\.origem = "google"/);
  });

  it("apagar na agenda nunca remove bloco do Google", () => {
    const s = src("js/services/appointments.service.js");
    const fn = s.slice(s.indexOf("export async function deleteExternalBlock"));
    assert.match(fn.slice(0, 600), /\.neq\("origem", "google"\)/);
    assert.match(fn.slice(0, 600), /\.not\("origem", "is", null\)/);
  });

  it("agenda tem o botão Bloquear horário e mostra os blocos da autônoma sem filtro", () => {
    assert.match(src("dashboard.html"), /id="btnBloquearHorario"/);
    const v = src("js/views/agenda.views.js");
    assert.match(v, /openBloqueioModal/);
    assert.match(v, /function userIdDosBlocos/);
    assert.match(v, /data-ext-id/);
  });

  it("migration da coluna origem existe", () => {
    const m = src("supabase/migrations/20261209100000_agenda_bloqueio_origem.sql");
    assert.match(m, /ADD COLUMN IF NOT EXISTS origem text/);
  });
});
