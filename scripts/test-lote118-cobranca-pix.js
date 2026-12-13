/**
 * Lote 118 — cobrança por Pix em stand by: código Pix no padrão do Banco Central,
 * provedor de teste, baixa automática no financeiro uma vez só, e nada aparece
 * sem operadora configurada.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brCodePix, brCodeValido, lancamentoDoPix, provedor, provedorAtivo } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { textoPixParaPaciente } from "../js/utils/pix-texto.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

/** Banco de mentira só com o que a baixa usa. */
function bancoFalso({ cobranca, financeiroJaTem = false }) {
  const st = { cob: { ...cobranca }, lancamentos: financeiroJaTem ? [{ id: "fin-antigo", webhook_event_id: `pix:${cobranca.provedor}:${cobranca.provedor_ref}` }] : [] };
  const tabela = (nome) => {
    const filtros = {};
    const api = {
      select: () => api,
      eq: (k, v) => ((filtros[k] = v), api),
      maybeSingle: async () => {
        if (nome === "cobrancas_app") return { data: st.cob.provedor_ref === filtros.provedor_ref ? st.cob : null, error: null };
        return { data: st.lancamentos.find((l) => l.webhook_event_id === filtros.webhook_event_id) || null, error: null };
      },
      insert: (row) => ({
        select: () => ({
          single: async () => {
            if (st.lancamentos.some((l) => l.webhook_event_id === row.webhook_event_id)) return { data: null, error: { code: "23505", message: "duplicate" } };
            const novo = { id: `fin-${st.lancamentos.length + 1}`, ...row };
            st.lancamentos.push(novo);
            return { data: { id: novo.id }, error: null };
          },
        }),
      }),
      update: (row) => ({ eq: async () => (Object.assign(st.cob, row), { error: null }) }),
    };
    return api;
  };
  return { from: tabela, st };
}

describe("Lote 118 código Pix", () => {
  it("copia e cola igual ao exemplo oficial do Banco Central", () => {
    const c = brCodePix({ chave: "123e4567-e12b-12d1-a456-426655440000", nome: "Fulano de Tal", cidade: "BRASILIA", txid: "***" });
    assert.equal(c, "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D");
    assert.ok(brCodeValido(c));
    assert.ok(!brCodeValido(c.slice(0, -1) + "0"));
  });

  it("com valor e acentos: valor com 2 casas, nome sem acento, código válido", () => {
    const c = brCodePix({ chave: "x@y.com", nome: "Clínica Estética Bella", cidade: "São Paulo", valor: 150, txid: "abc 123" });
    assert.match(c, /5406150\.00/);
    assert.match(c, /Clinica Estetica Bella/);
    assert.ok(brCodeValido(c));
  });
});

describe("Lote 118 stand by e provedor de teste", () => {
  it("sem PAGAMENTO_PROVEDOR fica desligado; nome desconhecido também", () => {
    assert.equal(provedorAtivo({}), null);
    assert.equal(provedorAtivo({ PAGAMENTO_PROVEDOR: "qualquer" }), null);
    assert.equal(provedorAtivo({ PAGAMENTO_PROVEDOR: "simulado" }), "simulado");
  });

  it("provedor de teste gera Pix válido e só aceita aviso com o segredo", async () => {
    const p = provedor("simulado");
    const pix = await p.criarPix({ valor: 99.9, referencia: "ag1" });
    assert.match(pix.ref, /^sim_/);
    assert.ok(brCodeValido(pix.copia_e_cola));
    const env = { PAGAMENTO_WEBHOOK_SECRET: "segredo-123" };
    assert.equal(p.lerWebhook({ headers: {}, body: { ref: pix.ref, status: "pago" } }, env), null);
    assert.equal(p.lerWebhook({ headers: { "x-pagamento-secret": "errado" }, body: { ref: pix.ref, status: "pago" } }, env), null);
    assert.equal(p.lerWebhook({ headers: { "x-pagamento-secret": "segredo-123" }, body: { ref: pix.ref, status: "pago" } }, {}), null, "sem segredo no servidor, recusa");
    const ok = p.lerWebhook({ headers: { "x-pagamento-secret": "segredo-123" }, body: { ref: pix.ref, status: "pago", valor_pago: 99.9 } }, env);
    assert.equal(ok.pago, true);
    assert.equal(ok.ref, pix.ref);
  });
});

describe("Lote 118 baixa no financeiro", () => {
  const cobranca = { id: "c1", org_id: "o1", agenda_id: "a1", valor: 150, descricao: "Limpeza de pele", provedor: "simulado", provedor_ref: "sim_1", status: "aguardando_pagamento" };

  it("lançamento: entrada Pix com identidade única do aviso", () => {
    const l = lancamentoDoPix(cobranca, { valor_pago: 150, pago_em: "2026-12-02T15:00:00Z" });
    assert.deepEqual(
      { tipo: l.tipo, valor: l.valor, forma: l.forma_pagamento, data: l.data, agenda: l.agenda_id, id: l.webhook_event_id },
      { tipo: "entrada", valor: 150, forma: "pix", data: "2026-12-02", agenda: "a1", id: "pix:simulado:sim_1" }
    );
    assert.match(l.descricao, /Pix recebido — Limpeza de pele/);
  });

  it("dá baixa uma vez: segundo aviso igual não duplica", async () => {
    const db = bancoFalso({ cobranca });
    const r1 = await darBaixaPix(db, { provedor: "simulado", ref: "sim_1", valor_pago: 150 });
    assert.equal(r1.ok, true);
    assert.equal(db.st.cob.status, "pago");
    assert.equal(db.st.lancamentos.length, 1);
    const r2 = await darBaixaPix(db, { provedor: "simulado", ref: "sim_1", valor_pago: 150 });
    assert.equal(r2.ja_pago, true);
    assert.equal(db.st.lancamentos.length, 1);
  });

  it("se o lançamento já existe (corrida), reaproveita em vez de duplicar", async () => {
    const db = bancoFalso({ cobranca, financeiroJaTem: true });
    const r = await darBaixaPix(db, { provedor: "simulado", ref: "sim_1", valor_pago: 150 });
    assert.equal(r.ok, true);
    assert.equal(r.financeiro_id, "fin-antigo");
    assert.equal(db.st.lancamentos.length, 1);
  });

  it("aviso de cobrança desconhecida não lança nada", async () => {
    const db = bancoFalso({ cobranca });
    const r = await darBaixaPix(db, { provedor: "simulado", ref: "outro" });
    assert.deepEqual(r, { ok: false, erro: "cobranca_nao_encontrada" });
    assert.equal(db.st.lancamentos.length, 0);
  });
});

describe("Lote 118 banco, rotas e tela", () => {
  it("SQL: dados do Pix e um aviso = um lançamento (sem apagar nada)", () => {
    const sql = src("supabase/supabase-cobranca-pix-colar.sql");
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_financeiro_webhook_event/);
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_cobrancas_app_provedor_ref/);
    assert.ok(!/\bdelete\s+from\b/i.test(sql.replace(/--[^\n]*/g, "")));
  });

  it("rotas: Pix exige operadora; maquininha continua recusada; aviso sem login confere o segredo", () => {
    const r = src("routes/pagamento-app.js");
    assert.match(r, /if \(!nomeProv\) return res\.status\(403\)/);
    assert.match(r, /if \(nomeProv !== "simulado"\) return res\.status\(403\)/, "simular só no teste");
    assert.match(r, /\.eq\("id", agendaId\)\.eq\("org_id", auth\.orgId\)/, "agendamento da própria clínica");
    assert.match(r, /if \(recusaEnv\) return recusa\(res\);/, "cartão segue em stand by");
    const w = src("routes/pagamento-webhook.js");
    assert.match(w, /if \(!nomeProv\) return res\.status\(404\)/);
    assert.match(w, /if \(!aviso\) return res\.status\(401\)/);
    assert.match(src("server.js"), /\/api\/pagamento-webhook/);
  });

  it("agenda: Pix só com Pix ligado no servidor, dentro do Finalizar atendimento; mensagem pronta para a paciente", () => {
    const a = src("js/views/agenda.views.js");
    assert.match(a, /const pixAtivo = !!pix\?\.pix_ativo && recursoDisponivel\("pix"\)/);
    assert.doesNotMatch(a, /agendaPanelBtnPix/, "a agenda cobra pelo Finalizar atendimento, com os descontos");
    assert.match(src("js/core/feature-flags.js"), /PAGAMENTO_APP_ENABLED = false/, "maquininha segue desligada");
    const t = textoPixParaPaciente({ nome: "Ana Silva", clinica: "Clínica Bella", valor: 150, copiaECola: "000201..." });
    assert.match(t, /^Olá, Ana! Segue o Pix de R\$ 150,00 da Clínica Bella\./);
    assert.match(t, /000201\.\.\.$/);
  });
});
