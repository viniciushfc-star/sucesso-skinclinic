/**
 * Lote 171 — equipe e convites: ninguém entra sozinho, cada um lê o próprio convite,
 * só quem pode convidar convida. As regras são provadas no banco em scripts/prova-convites-seguros.sql.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_INVITE_ROLES, ROLE_PERMISSIONS } from "../js/core/permissions.map.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-convites-seguros-colar.sql");

const ABERTAS = [
  ["User can link himself to organization", "organization_users"],
  ["read_invite_by_email", "organization_invites"],
  ["org members can manage invites", "organization_invites"],
  ["user_can_accept_invite", "organization_invites"],
  ["user_can_create_first_org", "organizations"],
];

describe("Lote 171 — convites seguros", () => {
  it("tira as regras abertas e nenhum script do repositório as recria", () => {
    for (const [nome, tabela] of ABERTAS) {
      assert.ok(sql.includes(`DROP POLICY IF EXISTS "${nome}" ON public.${tabela};`), nome);
    }
    for (const pasta of ["supabase", "supabase/migrations"]) {
      for (const arq of readdirSync(join(ROOT, pasta)).filter((f) => f.endsWith(".sql"))) {
        const texto = ler(`${pasta}/${arq}`);
        for (const [nome] of ABERTAS) assert.ok(!texto.includes(`CREATE POLICY "${nome}"`), `${arq} recria ${nome}`);
      }
    }
  });

  it("funções que podem convidar são as mesmas do app", () => {
    const comConvite = Object.keys(ROLE_PERMISSIONS).filter((r) => ROLE_PERMISSIONS[r].includes("team:invite"));
    assert.deepEqual(comConvite, ["gestor"]);
    assert.match(sql, /coalesce\(p\.allowed, eu\.role = 'gestor'\)/);
    const lista = sql.match(/p_role IN \(([^)]+)\)/)[1].match(/\w+/g);
    assert.deepEqual(lista.sort(), ALLOWED_INVITE_ROLES.filter((r) => r !== "master").sort());
  });

  it("toda gravação de convite passa pela função do convite", () => {
    const regras = sql.match(/CREATE POLICY [^;]+;/g).filter((r) => /FOR (INSERT|UPDATE|DELETE|ALL)/.test(r));
    assert.equal(regras.length, 3);
    for (const r of regras) {
      const checagens = r.match(/(USING|WITH CHECK) \(.*\)/g);
      for (const c of checagens) assert.match(c, /pode_convidar\(org_id, role\)/);
    }
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.pode_convidar\(uuid, text\) FROM PUBLIC, anon;/);
  });

  it("quem aceita continua lendo o próprio convite (o UPDATE para accepted depende disso)", () => {
    const regra = sql.match(/CREATE POLICY "invitee can read own invites"[^;]+;/)[0];
    assert.match(regra, /auth\.jwt\(\) ->> 'email'/);
    assert.doesNotMatch(regra, /status/);
  });

  it("migration idêntica ao colar e prova que sempre desfaz", () => {
    const mig = ler("supabase/migrations/20270103110000_convites_seguros.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), sql);
    const prova = ler("scripts/prova-convites-seguros.sql");
    assert.match(prova, /RAISE EXCEPTION 'PROVA OK \(nada foi gravado\)';\nEND;\n\$prova\$;\s*$/);
    assert.doesNotMatch(prova, /^\s*COMMIT/im);
  });
});
