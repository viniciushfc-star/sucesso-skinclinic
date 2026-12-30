/** Lote 177 — entrada segura: duas etapas, tela travada e quem abriu a ficha. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { situacaoParado, limparCodigo, LIMITE_DIVIDIDO, LIMITE_PESSOAL } from "../js/utils/entrada-segura.js";
import { horaDoLog } from "../js/utils/audit-resumo.js";
import { faltaSegundaEtapa } from "../lib/api-auth.js";
import { acaoSeguranca } from "../routes/seguranca-equipe.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const token = (c) => `x.${Buffer.from(JSON.stringify(c)).toString("base64url")}.y`;

describe("Lote 177 — duas etapas no servidor", () => {
  const com = { factors: [{ status: "verified" }] };
  it("com as duas etapas ligadas, só a senha não basta", () => {
    assert.equal(faltaSegundaEtapa(com, token({ aal: "aal1" })), true);
    assert.equal(faltaSegundaEtapa(com, token({})), true);
    assert.equal(faltaSegundaEtapa(com, "torto"), true);
    assert.equal(faltaSegundaEtapa(com, token({ aal: "aal2" })), false);
  });
  it("quem não ligou (ou parou no meio) entra como antes", () => {
    assert.equal(faltaSegundaEtapa({}, token({ aal: "aal1" })), false);
    assert.equal(faltaSegundaEtapa({ factors: [{ status: "unverified" }] }, token({ aal: "aal1" })), false);
  });
  it("código: só 6 números", () => {
    assert.equal(limparCodigo("123 456"), "123456");
    for (const x of ["12345", "1234567", "abc", null]) assert.equal(limparCodigo(x), null);
  });
});

describe("Lote 177 — perdeu o celular", () => {
  function banco(vinculos) {
    const feito = { apagados: [], auditoria: [] };
    const admin = {
      from: (t) => ({
        select: () => ({ eq: async (c, v) => ({ data: vinculos.filter((x) => x[c] === v), error: null }) }),
        insert: async (l) => (feito.auditoria.push(l), { error: feito.falhaAuditoria || null }),
      }),
      auth: { admin: {
        getUserById: async (id) => ({ data: { user: { id, email: `${id}@x`, factors: id === "ana" ? [{ id: "f1", status: "verified" }, { id: "f2", status: "unverified" }] : [] } }, error: null }),
        mfa: { deleteFactor: async (x) => (feito.apagados.push(x), { error: null }) },
      } },
    };
    return { admin, feito };
  }
  const equipe = [{ org_id: "A", user_id: "dona", role: "master" }, { org_id: "A", user_id: "ana", role: "staff" }, { org_id: "B", user_id: "bia", role: "staff" }];
  const dona = { eu: { id: "dona", email: "d@x" }, orgId: "A", papel: "master" };

  it("a administradora vê e desliga, e fica na auditoria", async () => {
    const { admin, feito } = banco(equipe);
    assert.deepEqual((await acaoSeguranca(admin, dona, { acao: "lista" })).pessoas, [{ user_id: "dona", ligada: false }, { user_id: "ana", ligada: true }]);
    await acaoSeguranca(admin, dona, { acao: "desligar", pessoa: "ana" });
    assert.deepEqual(feito.apagados, [{ id: "f1", userId: "ana" }]);
    assert.equal(feito.auditoria[0].action, "team.duas_etapas_desligadas");
  });
  it("ninguém mais desliga, nem de outra clínica, nem de quem trabalha em outra", async () => {
    const { admin, feito } = banco([...equipe, { org_id: "B", user_id: "ana", role: "staff" }]);
    for (const papel of ["gestor", "staff", "recepcao", undefined]) await assert.rejects(acaoSeguranca(admin, { ...dona, papel }, { acao: "desligar", pessoa: "ana" }), { status: 403 });
    await assert.rejects(acaoSeguranca(admin, dona, { acao: "desligar", pessoa: "bia" }), { status: 403 });
    await assert.rejects(acaoSeguranca(admin, dona, { acao: "desligar", pessoa: "ana" }), { status: 400 });
    await assert.rejects(acaoSeguranca(admin, dona, { acao: "desligar", pessoa: "dona" }), { status: 400 });
    assert.equal(feito.apagados.length, 0);
  });
  it("sem conseguir anotar, não desliga", async () => {
    const { admin, feito } = banco(equipe);
    feito.falhaAuditoria = new Error("x");
    await assert.rejects(acaoSeguranca(admin, dona, { acao: "desligar", pessoa: "ana" }));
    assert.equal(feito.apagados.length, 0);
  });
});

describe("Lote 177 — tela parada e auditoria", () => {
  it("avisa 1 minuto antes, trava no limite; aparelho só meu aguenta 7 dias", () => {
    const t = 1e12;
    assert.equal(situacaoParado(t, null), "ok");
    assert.equal(situacaoParado(t, t + 5000), "ok");
    assert.equal(situacaoParado(t, t - LIMITE_DIVIDIDO + 90_000), "ok");
    assert.equal(situacaoParado(t, t - LIMITE_DIVIDIDO + 30_000), "aviso");
    assert.equal(situacaoParado(t, t - LIMITE_DIVIDIDO), "travar");
    assert.equal(situacaoParado(t, t - LIMITE_DIVIDIDO, true), "ok");
    assert.equal(situacaoParado(t, t - LIMITE_PESSOAL, true), "travar");
  });
  it("hora da auditoria: o banco manda em UTC sem fuso", () => {
    assert.equal(horaDoLog("2026-12-29T12:00:00").toISOString(), "2026-12-29T12:00:00.000Z");
    assert.equal(horaDoLog("2026-12-29T12:00:00+00:00").toISOString(), "2026-12-29T12:00:00.000Z");
  });
  it("toda porta de entrada pede o código", () => {
    for (const f of ["js/core/bootstrap.js", "js/onboarding-standalone.js", "js/core/auth.js"]) assert.match(ler(f), /await exigirCodigo\(\)/, f);
    assert.match(ler("js/core/auth.js"), /await exigirCodigo\(\)\n  const \{ error \} = await supabase\.auth\.updateUser/);
  });
  it("o SQL colado é o mesmo da migração", () => {
    const m = ler("supabase/migrations/20270103200000_duas_etapas.sql").split("\n").slice(3).join("\n");
    assert.equal(m.trim(), ler("supabase/supabase-duas-etapas-colar.sql").trim());
  });
});
