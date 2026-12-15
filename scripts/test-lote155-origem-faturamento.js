/**
 * Lote 155 — "De onde vêm as pacientes": faturamento completo de cada paciente.
 * Antes só contavam entradas do financeiro ligadas a um agendamento; agora contam
 * pacotes, mensalidades do clube, vale-presente usado e entradas com o nome dela
 * (Pix/cobrança avulsa, parcela recebida), sem contar o mesmo dinheiro duas vezes.
 * A soma é no banco (relatorio_origem_pacientes, nova migration 20261224100000).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FATURARAM_AJUDA } from "../js/utils/origem-valor.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const COLAR = "supabase/supabase-origem-faturamento-colar.sql";
const MIG = "supabase/migrations/20261224100000_origem_faturamento_completo.sql";

describe("lote155: SQL do faturamento completo", () => {
  const sql = ler(COLAR);
  const mig = ler(MIG);
  const rpc = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.relatorio_origem_pacientes"));

  it("migration nova = script colar, cabeçalho de 3 linhas, ainda não aplicada, no README", () => {
    const linhas = mig.split("\n");
    assert.match(linhas[0], /^-- Migration gerada a partir de supabase\/supabase-origem-faturamento-colar\.sql/);
    assert.match(linhas[1], /idempotente/);
    assert.match(linhas[2], /^-- (Ainda não aplicado no banco\.|Aplicado no banco em \d{4}-\d{2}-\d{2})/);
    assert.equal(linhas.slice(3).join("\n"), sql);
    assert.match(ler("supabase/migrations/README.md"), /20261224100000_origem_faturamento_completo\.sql .*supabase-origem-faturamento-colar\.sql/);
  });

  it("a migration já aplicada continua igual (não foi editada)", () => {
    const antiga = ler("supabase/migrations/20261223100000_origem_pacientes.sql");
    assert.match(antiga, /JOIN public\.agenda a ON a\.id = f\.agenda_id\n {6}JOIN novas n ON n\.id = a\.cliente_id/);
    assert.ok(!/client_packages|vale_usos/.test(antiga));
  });

  it("mesma assinatura, mesmo retorno, SECURITY INVOKER e sem acesso anônimo", () => {
    assert.match(rpc, /relatorio_origem_pacientes\(p_org_id uuid, p_desde timestamptz, p_ate timestamptz\)/);
    assert.match(rpc, /RETURNS TABLE \(origem text, pacientes integer, voltaram integer, pagantes integer, faturado numeric\)/);
    assert.match(rpc, /SECURITY INVOKER/);
    assert.ok(!/SECURITY DEFINER/.test(sql));
    assert.match(rpc, /SET search_path = public/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.relatorio_origem_pacientes\(uuid, timestamptz, timestamptz\) FROM public, anon/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.relatorio_origem_pacientes\(uuid, timestamptz, timestamptz\) TO authenticated/);
    assert.ok(!/DROP TABLE|DROP FUNCTION|DELETE FROM|TRUNCATE|UPDATE public\./i.test(sql), "não apaga nem muda dados");
  });

  it("conta todas as fontes de dinheiro da paciente, sempre presas à clínica", () => {
    assert.match(rpc, /JOIN public\.agenda a ON a\.id = f\.agenda_id/, "atendimentos");
    assert.match(rpc, /FROM public\.cobrancas_app ca/, "Pix/cobranças com o nome dela");
    assert.match(rpc, /LEFT JOIN public\.clube_assinaturas cs ON cs\.id = ca\.assinatura_id/, "mensalidade do clube");
    assert.match(rpc, /WHEN ca\.tipo = 'clube' THEN 'clube'/);
    assert.match(rpc, /FROM public\.contas_a_receber r/, "parcelas recebidas");
    assert.match(rpc, /to_jsonb\(f\)->>'cliente_id', to_jsonb\(f\)->>'client_id'/, "lançamento à mão com paciente, se houver coluna");
    assert.match(rpc, /FROM public\.client_packages p/, "pacotes");
    assert.match(rpc, /FROM public\.vale_usos u/, "vale-presente usado");
    for (const t of ["ca", "r", "p", "u"]) assert.match(rpc, new RegExp(`WHERE ${t}\\.org_id = p_org_id`));
    assert.match(rpc, /f\.tipo = 'entrada'/);
  });

  it("não conta o mesmo dinheiro duas vezes", () => {
    // Cada entrada do financeiro vai para uma paciente só, na ordem atendimento > cobrança > parcela > coluna.
    assert.match(rpc, /SELECT DISTINCT ON \(x\.fin_id\)/);
    assert.match(rpc, /ORDER BY x\.fin_id, x\.prioridade/);
    // A venda do vale (sem paciente) fica fora; o uso conta para quem usou.
    assert.match(rpc, /coalesce\(ca\.tipo, ''\) <> 'vale'/);
    // Pacote e entradas avulsas com o nome dela costumam ser o mesmo dinheiro: vale o maior.
    assert.match(rpc, /greatest\(coalesce\(d\.avulsas, 0\), coalesce\(pk\.total, 0\)\)/);
    // A coluna própria só pega lançamento sem atendimento.
    assert.match(rpc, /AND f\.agenda_id IS NULL/);
  });
});

describe("lote155: a regra do banco, de ponta a ponta (simulada)", () => {
  // Mesma conta da função: fixo (atendimento + clube) + maior(avulsas, pacotes) + vales usados.
  const somar = ({ fin = [], ligacoes = [], pacotes = [], vales = [] }, pacienteId) => {
    const prio = { atendimento: 1, cobranca: 2, parcela: 3, coluna: 4 };
    const dono = new Map();
    for (const l of [...ligacoes].sort((a, b) => prio[a.via] - prio[b.via])) {
      if (l.client_id && !dono.has(l.fin_id)) dono.set(l.fin_id, l);
    }
    let fixo = 0;
    let avulsas = 0;
    for (const f of fin) {
      const l = dono.get(f.id);
      if (!l || l.client_id !== pacienteId || f.tipo !== "entrada") continue;
      if (l.via === "atendimento" || l.clube) fixo += f.valor;
      else avulsas += f.valor;
    }
    const pk = pacotes.filter((p) => p.client_id === pacienteId).reduce((s, p) => s + (p.valor_pago || 0), 0);
    const vl = vales.filter((v) => v.client_id === pacienteId).reduce((s, v) => s + v.valor, 0);
    return fixo + Math.max(avulsas, pk) + vl;
  };

  it("pacote de R$ 1.200 pago em 3 parcelas conta R$ 1.200, não R$ 2.400", () => {
    const fin = [1, 2, 3].map((i) => ({ id: `p${i}`, tipo: "entrada", valor: 400 }));
    const ligacoes = fin.map((f) => ({ fin_id: f.id, client_id: "ana", via: "parcela" }));
    assert.equal(somar({ fin, ligacoes, pacotes: [{ client_id: "ana", valor_pago: 1200 }] }, "ana"), 1200);
  });

  it("sinal por Pix ligado ao horário e à cobrança conta uma vez", () => {
    const fin = [{ id: "s", tipo: "entrada", valor: 100 }, { id: "b", tipo: "entrada", valor: 300 }];
    const ligacoes = [
      { fin_id: "s", client_id: "ana", via: "atendimento" },
      { fin_id: "s", client_id: "ana", via: "cobranca" },
      { fin_id: "b", client_id: "ana", via: "atendimento" },
    ];
    assert.equal(somar({ fin, ligacoes }, "ana"), 400);
  });

  it("clube, vale usado e pacote somam com os atendimentos", () => {
    const fin = [
      { id: "a", tipo: "entrada", valor: 200 },
      { id: "c1", tipo: "entrada", valor: 99 },
      { id: "c2", tipo: "entrada", valor: 99 },
    ];
    const ligacoes = [
      { fin_id: "a", client_id: "bia", via: "atendimento" },
      { fin_id: "c1", client_id: "bia", via: "cobranca", clube: true },
      { fin_id: "c2", client_id: "bia", via: "cobranca", clube: true },
    ];
    const total = somar({ fin, ligacoes, pacotes: [{ client_id: "bia", valor_pago: 500 }], vales: [{ client_id: "bia", valor: 150 }] }, "bia");
    assert.equal(total, 200 + 99 + 99 + 500 + 150);
  });
});

describe("lote155: nota do relatório", () => {
  it("explica o que conta e está traduzida", () => {
    assert.match(FATURARAM_AJUDA, /pacotes, clube, vale-presente usado e entradas com o nome dela/);
    assert.match(FATURARAM_AJUDA, /uma vez só/);
    const v = ler("js/views/origem-valor.views.js");
    assert.match(v, /FATURARAM_AJUDA/);
    assert.ok(!/ligadas aos atendimentos delas/.test(v));
    const linha = textos.find((t) => t[0] === FATURARAM_AJUDA);
    assert.ok(linha && linha[1] && linha[2], "tem espanhol e inglês");
  });
});
