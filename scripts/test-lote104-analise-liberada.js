/**
 * Lote 104 — análise de pele só quando a clínica libera (controle de custo da IA).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPortalJornada, cartaoProximoPortal } from "../js/utils/portal-jornada.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");
const base = { today: "2026-12-02", cadastroCompleto: true, anamneses: [{ id: 1 }], sessoes: [] };

describe("Lote 104 análise liberada pela clínica", () => {
  it("servidor gasta a liberação antes de chamar a IA e devolve se não salvar", () => {
    const rota = src("routes/analise-pele.js");
    const consumir = rota.indexOf('rpc("consumir_liberacao_analise"');
    const ia = rota.indexOf("await askAI(");
    assert.ok(consumir > 0 && ia > 0 && consumir < ia, "liberação vem antes da IA");
    assert.match(rota, /ANALISE_NAO_LIBERADA[\s\S]*status\(403\)/);
    assert.match(rota, /devolver_liberacao_analise/);
    assert.match(rota, /catch \(err\) \{\s*console\.error\("\[ANALISE-PELE\]", err\);\s*await devolver\(\);/);
  });

  it("SQL: só o servidor gasta e devolve; o portal só consulta", () => {
    const sql = src("supabase/supabase-analise-liberacao-colar.sql");
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.analise_pele_liberacoes/);
    assert.match(sql, /FOR UPDATE SKIP LOCKED/, "duas abas não gastam a mesma liberação");
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.consumir_liberacao_analise\(text\) TO service_role;/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.consumir_liberacao_analise\(text\) FROM anon, authenticated;/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_analise_liberada_by_token\(text\) TO anon/);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  });

  it("jornada: liberada vira próximo passo; sem liberação, avisa que a clínica libera", () => {
    const comLib = buildPortalJornada({ ...base, analises: [], analisesLiberadas: 1 });
    assert.equal(comLib.find((s) => s.id === "pele").estado, "pendente");
    assert.equal(cartaoProximoPortal({ ...base, analises: [], analisesLiberadas: 1 }).hash, "analise-pele");

    const semLib = buildPortalJornada({ ...base, analises: [], analisesLiberadas: 0 });
    assert.match(semLib.find((s) => s.id === "pele").detalhe, /clínica libera/);
    assert.equal(cartaoProximoPortal({ ...base, analises: [], analisesLiberadas: 0 }).hash, "agenda");

    // Sem a informação (SQL antigo), comportamento de antes.
    assert.equal(buildPortalJornada({ ...base, analises: [] }).find((s) => s.id === "pele").estado, "disponivel");
  });

  it("portal só mostra a análise com liberação ou com análise para ler", () => {
    const dash = src("js/Client/dashboard.client.js");
    assert.match(dash, /mostrarAnalise = analisesLiberadas > 0 \|\| \(analises \|\| \[\]\)\.length > 0/);
    const tela = src("js/Client/analise-pele.client.js");
    assert.match(tela, /getAnaliseLiberadaByToken/);
    assert.match(tela, /renderNaoLiberada/);
    assert.match(tela, /liberadas \? `<button type="button" id="btnNovaAnalise"/);
  });

  it("ficha tem o bloco de liberar análise", () => {
    assert.match(src("js/views/cliente-perfil.views.js"), /montarLiberacaoAnaliseFicha/);
    const svc = src("js/services/analise-pele.service.js");
    assert.match(svc, /export async function liberarAnalise/);
    assert.match(svc, /export async function cancelarLiberacao/);
  });
});
