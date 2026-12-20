/**
 * Lote 161 — função Contador (só financeiro, sem prontuário) e permissões por pessoa.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ROLE_PERMISSIONS, ALLOWED_INVITE_ROLES, ALLOWED_STORED_ROLES, normalizeRole, inviteRoleLabel } from "../js/core/permissions.map.js";
import { funcaoDoPapel, itensDaFuncao } from "../js/utils/menu-funcao.js";
import { permissoesEfetivas, mudancasDePermissao, podeEditarPermissoesDe, permissoesPorGrupo } from "../js/utils/permissoes-pessoa.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 161 — Contador", () => {
  it("vê o financeiro e relatórios, nunca pacientes nem agenda", () => {
    const c = ROLE_PERMISSIONS.contador;
    assert.ok(c.includes("financeiro:view") && c.includes("relatorios:view"));
    for (const p of ["clientes:view", "agenda:view", "dashboard:view", "financeiro:manage"]) assert.ok(!c.includes(p), p);
  });
  it("pode ser convidado e gravado; rótulo e menu próprios", () => {
    assert.ok(ALLOWED_INVITE_ROLES.includes("contador") && ALLOWED_STORED_ROLES.includes("contador"));
    assert.equal(normalizeRole("accountant"), "contador");
    assert.equal(inviteRoleLabel("contador"), "Contador");
    assert.equal(funcaoDoPapel("contador"), "contador");
    assert.deepEqual(itensDaFuncao("contador", {}), ["financeiro"]);
  });
  it("banco fecha o prontuário para o contador e aceita o papel", () => {
    const sql = ler("supabase/supabase-contador-permissoes-colar.sql");
    assert.ok(/'profissional', 'contador'\)\)/.test(sql));
    assert.ok(sql.includes("AS RESTRICTIVE FOR ALL TO authenticated"));
    for (const t of ["anamnesis_registros", "client_evolution_photos", "protocolos_aplicados", "consulta_transcricoes"]) assert.ok(sql.includes(`'${t}'`), t);
  });
  it("quem não tem Hoje cai no Financeiro em vez de 'Acesso negado'", () => {
    assert.ok(/route === "dashboard"\) \{\s*for \(const alt of \["financeiro"/.test(ler("js/core/spa.js")));
  });
});

describe("Lote 161 — permissões por pessoa", () => {
  const prof = ROLE_PERMISSIONS.profissional;
  it("profissional que virou líder ganha 'Ver equipe' só ela", () => {
    const marcadas = [...prof, "team:view"];
    const { gravar, apagar } = mudancasDePermissao("profissional", marcadas, []);
    assert.deepEqual(gravar, [{ permission: "team:view", allowed: true }]);
    assert.deepEqual(apagar, []);
    assert.ok(permissoesEfetivas("profissional", gravar).has("team:view"));
  });
  it("tirar uma permissão da função grava 'não'; voltar ao padrão apaga a exceção", () => {
    const sem = prof.filter((p) => p !== "estoque:view");
    assert.deepEqual(mudancasDePermissao("profissional", sem, []).gravar, [{ permission: "estoque:view", allowed: false }]);
    const volta = mudancasDePermissao("profissional", prof, [{ permission: "estoque:view", allowed: false }, { permission: "team:view", allowed: true }]);
    assert.deepEqual(volta.gravar, []);
    assert.deepEqual(volta.apagar.sort(), ["estoque:view", "team:view"]);
  });
  it("não edita administrador nem a si mesma", () => {
    assert.equal(podeEditarPermissoesDe("master", "u2", "u1"), false);
    assert.equal(podeEditarPermissoesDe("profissional", "u1", "u1"), false);
    assert.equal(podeEditarPermissoesDe("profissional", "u2", "u1"), true);
  });
  it("tela em grupos e ligada à Equipe só para a dona", () => {
    assert.ok(permissoesPorGrupo().length >= 5);
    const team = ler("js/views/team.views.js");
    assert.ok(team.includes("podeEditarPermissoes = ehDona"));
    assert.ok(team.includes("btnPermissoesPessoa"));
    assert.ok(team.includes('<option value="contador">'));
  });
});

describe("Lote 162 — banco: só a administradora grava permissões", () => {
  const sql = ler("supabase/supabase-permissoes-so-dona-colar.sql");
  it("tira as regras antigas que deixavam gestor gravar", () => {
    assert.ok(sql.includes('DROP POLICY IF EXISTS "master or gestor write organization_user_permissions"'));
    assert.ok(sql.includes('DROP POLICY IF EXISTS "Admins can manage org permissions"'));
  });
  it("nunca para si mesma, nunca para administradora, só na mesma clínica", () => {
    assert.ok(sql.includes("p_user_id IS DISTINCT FROM auth.uid()"));
    assert.ok(sql.includes("eu.role IN ('master', 'admin')"));
    assert.ok(sql.includes("alvo.role NOT IN ('master', 'admin')"));
    for (const op of ["FOR INSERT", "FOR UPDATE", "FOR DELETE"]) assert.ok(sql.includes(op), op);
    assert.ok(!/FOR ALL/.test(sql));
  });
});
