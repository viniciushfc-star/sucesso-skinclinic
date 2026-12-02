/**
 * Lote 120 — contas a receber: parcelas, atrasos, inadimplência,
 * baixa única no Financeiro e aviso no Hoje.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  dividirEmParcelas,
  linkWhatsappCobranca,
  resumoReceber,
  situacaoParcela,
  somarMeses,
  textoCobranca,
} from "../js/utils/contas-receber.js";
import { buildAttentionInsights } from "../js/services/intelligence.service.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 120 parcelas", () => {
  it("soma meses sem pular para o mês seguinte", () => {
    assert.equal(somarMeses("2026-01-31", 1), "2026-02-28");
    assert.equal(somarMeses("2028-01-31", 1), "2028-02-29");
    assert.equal(somarMeses("2026-11-15", 3), "2027-02-15");
    assert.equal(somarMeses("lixo", 1), null);
  });

  it("divide 1000 em 3: centavos na 1ª e a soma bate", () => {
    const p = dividirEmParcelas({ total: 1000, parcelas: 3, primeiroVencimento: "2026-12-10" });
    assert.deepEqual(p.map((x) => x.valor), [333.34, 333.33, 333.33]);
    assert.equal(Math.round(p.reduce((s, x) => s + x.valor, 0) * 100), 100000);
    assert.deepEqual(p.map((x) => x.vencimento), ["2026-12-10", "2027-01-10", "2027-02-10"]);
    assert.deepEqual(p.map((x) => `${x.parcela_num}/${x.parcelas_total}`), ["1/3", "2/3", "3/3"]);
  });

  it("recusa entradas sem sentido", () => {
    assert.throws(() => dividirEmParcelas({ total: 0, parcelas: 2, primeiroVencimento: "2026-12-10" }), /valor total/);
    assert.throws(() => dividirEmParcelas({ total: 100, parcelas: 0, primeiroVencimento: "2026-12-10" }), /1 a 48/);
    assert.throws(() => dividirEmParcelas({ total: 100, parcelas: 49, primeiroVencimento: "2026-12-10" }), /1 a 48/);
    assert.throws(() => dividirEmParcelas({ total: 0.02, parcelas: 3, primeiroVencimento: "2026-12-10" }), /pequeno/);
    assert.throws(() => dividirEmParcelas({ total: 100, parcelas: 2, primeiroVencimento: "" }), /vencimento/);
  });
});

describe("Lote 120 atraso e inadimplência", () => {
  const hoje = "2026-12-02";
  it("situação: atrasada, hoje, a vencer, paga, cancelada", () => {
    assert.deepEqual(situacaoParcela({ status: "aberto", vencimento: "2026-11-22" }, hoje), { chave: "vencida", diasAtraso: 10, texto: "Vencida há 10 dias" });
    assert.equal(situacaoParcela({ status: "aberto", vencimento: "2026-12-01" }, hoje).texto, "Venceu ontem");
    assert.equal(situacaoParcela({ status: "aberto", vencimento: hoje }, hoje).chave, "vence_hoje");
    assert.equal(situacaoParcela({ status: "aberto", vencimento: "2026-12-03" }, hoje).texto, "Vence amanhã");
    assert.equal(situacaoParcela({ status: "pago", vencimento: "2026-11-01" }, hoje).chave, "paga");
    assert.equal(situacaoParcela({ status: "cancelado", vencimento: "2026-11-01" }, hoje).chave, "cancelada");
  });

  it("resumo: atrasado por paciente e % do que já venceu", () => {
    const r = resumoReceber(
      [
        { status: "aberto", valor: 100, vencimento: "2026-11-20", client_id: "a", cliente_nome: "Ana Souza" },
        { status: "aberto", valor: 50, vencimento: "2026-11-30", client_id: "a", cliente_nome: "Ana Souza" },
        { status: "aberto", valor: 200, vencimento: "2026-12-01", client_id: "b", cliente_nome: "Bia" },
        { status: "pago", valor: 150, valor_pago: 150, vencimento: "2026-11-25", pago_em: "2026-12-01", client_id: "c" },
        { status: "aberto", valor: 80, vencimento: hoje, client_id: "c" },
        { status: "aberto", valor: 300, vencimento: "2027-01-02", client_id: "c" },
        { status: "cancelado", valor: 999, vencimento: "2026-10-01", client_id: "d" },
      ],
      hoje
    );
    assert.equal(r.vencido, 350);
    assert.equal(r.venceHoje, 80);
    assert.equal(r.aVencer, 300);
    assert.equal(r.recebidoMes, 150);
    // 350 atrasado ÷ (350 + 150 pago + 80 de hoje) = 60,3%
    assert.equal(r.inadimplenciaPct, 60.3);
    assert.deepEqual(r.devedores.map((d) => [d.nome, d.valor, d.parcelas, d.maiorAtraso]), [
      ["Ana Souza", 150, 2, 12],
      ["Bia", 200, 1, 1],
    ]);
  });

  it("sem nada vencido a inadimplência é zero", () => {
    assert.equal(resumoReceber([], "2026-12-02").inadimplenciaPct, 0);
  });
});

describe("Lote 120 cobrança", () => {
  it("mensagem gentil com as parcelas e o total", () => {
    const t = textoCobranca({
      nome: "Ana Souza",
      clinica: "Clínica Bella",
      parcelas: [
        { parcela_num: 1, parcelas_total: 3, valor: 100, vencimento: "2026-11-20" },
        { parcela_num: 2, parcelas_total: 3, valor: 100, vencimento: "2026-11-30" },
      ],
    });
    assert.match(t, /^Oi, Ana! Aqui é da Clínica Bella\./);
    assert.match(t, /Parcela 1\/3: R\$ 100,00 \(venceu em 20\/11\/2026\)/);
    assert.match(t, /Total: R\$ 200,00\./);
    assert.match(t, /Se já pagou, é só me avisar/);
  });

  it("link do WhatsApp com DDI; sem telefone não tem link", () => {
    assert.equal(linkWhatsappCobranca("(11) 98888-7777", "oi"), "https://wa.me/5511988887777?text=oi");
    assert.equal(linkWhatsappCobranca("123", "oi"), "");
  });
});

describe("Lote 120 banco e telas", () => {
  const sql = src("supabase/supabase-contas-a-receber-colar.sql");
  it("baixa: só a primeira chamada lança no Financeiro, com chave única", () => {
    assert.match(sql, /WHERE id = p_id AND status = 'aberto'/);
    assert.match(sql, /'receber:' \|\| v\.id::text/);
    assert.match(sql, /SECURITY INVOKER/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.receber_dar_baixa\(uuid, numeric, text, date\) FROM PUBLIC, anon;/);
  });

  it("equipe vê e dá baixa; apagar só o dono", () => {
    assert.match(sql, /FOR SELECT TO authenticated\s+USING \(org_id IN \(SELECT public\.org_ids_of_uid\(\)\)\)/);
    assert.match(sql, /FOR DELETE TO authenticated\s+USING \(public\.is_master_for_org\(org_id\)\)/);
  });

  it("migration idêntica ao script colar", () => {
    const mig = src("supabase/migrations/20261202180000_contas_a_receber.sql");
    assert.ok(mig.endsWith(sql));
  });

  it("Financeiro tem a aba A receber (aba e menu lateral)", () => {
    const h = src("dashboard.html");
    assert.match(h, /class="financeiro-main-tab" data-tab="receber"/);
    assert.match(h, /data-financeiro-tab="receber"/);
    assert.match(h, /id="financeiroReceberPanel"/);
    assert.match(src("js/views/financeiro.views.js"), /import\("\.\/financeiro-receber\.views\.js"\)/);
  });

  it("Hoje avisa o atrasado e o botão abre a aba A receber", () => {
    const cards = buildAttentionInsights({ receberAtrasado: { parcelas: 2, valor: 350, pacientes: [{ nome: "Ana Souza" }, { nome: "Bia Lima" }] } });
    const c = cards.find((x) => x.theme === "receber_atrasado");
    assert.ok(c);
    assert.equal(c.title, "R$ 350,00 a receber em atraso");
    assert.match(c.causa, /2 parcelas venceram e não teve baixa: Ana, Bia\./);
    assert.equal(c.financeiroTab, "receber");
    assert.ok(!buildAttentionInsights({}).some((x) => x.theme === "receber_atrasado"));
    assert.match(src("js/views/dashboard.views.js"), /data-financeiro-tab="\$\{escapeHtml\(card\.financeiroTab\)\}"/);
  });
});
