/**
 * Lote 106 — defeitos que atrapalhavam o uso (bloco 1).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 106 bloco 1: uso", () => {
  it("link novo do portal não derruba os anteriores; limite de links ativos", () => {
    const rota = src("routes/create-portal-session.js");
    const insert = rota.indexOf('.from("client_sessions")\n    .insert(') >= 0 ? rota.indexOf(".insert(") : rota.indexOf(".insert(");
    const antesDoInsert = rota.slice(0, insert);
    assert.doesNotMatch(antesDoInsert, /update\(\{ expires_at/, "não expira links antes de criar o novo");
    assert.match(rota, /export const PORTAL_LINKS_ATIVOS = 5;/);
    assert.match(rota, /slice\(PORTAL_LINKS_ATIVOS\)/);
    assert.match(rota, /clientErr[\s\S]*status\(500\)/, "erro do banco não vira 'não encontrado'");
  });

  it("termo e relato do portal aceitam o token protegido", () => {
    const sql = src("supabase/supabase-fix-portal-token-colar.sql");
    for (const fn of ["client_sign_consent_only", "report_client_event"]) {
      const corpo = sql.slice(sql.indexOf(`FUNCTION public.${fn}(`));
      assert.match(corpo.slice(0, 2500), /get_client_session_by_token\(p_token\) AS s\s+LIMIT 1/, fn);
    }
    assert.doesNotMatch(sql, /WHERE token = p_token/);
  });

  it("checagem de permissão lembra a resposta e não vai ao servidor de autenticação", () => {
    const p = src("js/core/permissions.js");
    assert.match(p, /const PERM_TTL_MS = 60 \* 1000;/);
    assert.match(p, /export function invalidatePermissionCache/);
    assert.match(p, /auth\.getSession\(\)/);
    assert.doesNotMatch(p.slice(p.indexOf("export async function checkPermission")), /auth\.getUser\(\)/);
    assert.match(src("js/views/team-permissions.views.js"), /invalidatePermissionCache\(\)/);
  });

  it("abertura do app não passa por cima de um clique; menu responde desde o início", () => {
    const spa = src("js/core/spa.js");
    assert.match(spa, /const seqInicioApp = navSeq;/);
    assert.match(spa, /pessoaJaNavegou = navSeq !== seqInicioApp/);
    assert.match(spa, /if \(!pessoaJaNavegou\) await navigate\(target\);/);
    const init = spa.slice(spa.indexOf("async function init()"));
    assert.ok(init.indexOf("bindMenu();") < init.indexOf("await protectPage();"), "menu ligado antes de esperar a sessão");
    assert.match(spa, /if \(menuLigado\) return;/, "menu não liga duas vezes");
  });

  it("salvar ou liberar a rotina continua na aba Skincare", () => {
    const ficha = src("js/views/cliente-perfil.views.js");
    assert.equal((ficha.match(/tab-btn\[data-tab=\\"rotina-skincare\\"\]"\)\?\.click\(\)/g) || []).length, 2);
  });

  it("mensagens para a clínica sem npm start, .env ou terminal", () => {
    for (const f of ["js/services/clientes.service.js", "js/services/copiloto.service.js", "routes/copiloto.js", "js/views/empresa.views.js"]) {
      const s = src(f).replace(/console\.(warn|log|error)\([^)]*\)/g, "");
      assert.doesNotMatch(s, /npm start|No terminal|no arquivo \.env/, f);
    }
  });
});
