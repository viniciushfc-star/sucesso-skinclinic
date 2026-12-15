/**
 * Lote 154 — de onde vêm as pacientes e qual canal traz mais valor.
 * Origem na ficha (clients.origem), preenchida pelo funil, pelo link, pelo portal/robô,
 * pela indicação e pela recepção; relatório por origem em Chamar de volta
 * (pacientes novas, faturamento, valor médio, retorno e canal campeão).
 * Contas puras em js/utils/origem-valor.js; soma no banco (relatorio_origem_pacientes).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NAO_INFORMADO,
  ORIGENS_PACIENTE,
  labelOrigemPaciente,
  origemDeComoConheceu,
  origemDasObservacoes,
  origemDoLead,
  origemDoCampo,
  opcoesOrigemHtml,
  periodoDoRelatorio,
  gastoNoPeriodo,
  normalizarGastoMensal,
  resumirOrigemValor,
  origemCampea,
  mapaGastoMensal,
} from "../js/utils/origem-valor.js";
import { LEAD_ORIGENS } from "../js/utils/crm-origem.js";
import { COMO_CONHECEU } from "../js/utils/cadastro-publico.js";
import { NOMES_ICONES } from "../js/ui/icones.js";
import textos from "../js/i18n/textos.js";
import { marcarOrigemRobo } from "../lib/robo-atendimento.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const IDS = LEAD_ORIGENS.map((o) => o.id);

describe("lote154: origem da paciente", () => {
  it("as opções da ficha são as mesmas do funil", () => {
    assert.deepEqual(ORIGENS_PACIENTE.map((o) => o.id), IDS);
    assert.equal(labelOrigemPaciente("instagram"), "Instagram");
    assert.equal(labelOrigemPaciente(null), "Não informado");
    assert.equal(labelOrigemPaciente(NAO_INFORMADO), "Não informado");
    assert.equal(labelOrigemPaciente("xyz"), "Não informado");
  });

  it("todo 'Como conheceu' do link vira uma origem válida", () => {
    for (const o of COMO_CONHECEU) {
      assert.ok(IDS.includes(origemDeComoConheceu(o.id)), o.id);
      assert.ok(IDS.includes(origemDeComoConheceu(o.label)), o.label);
    }
    assert.equal(origemDeComoConheceu("instagram"), "instagram");
    assert.equal(origemDeComoConheceu("Indicação de alguém"), "indicacao");
    assert.equal(origemDeComoConheceu("passou_em_frente"), "outro");
    assert.equal(origemDeComoConheceu(""), "");
  });

  it("lê o 'Como conheceu' das observações (formato novo e antigo)", () => {
    assert.equal(origemDasObservacoes("Cadastro feito pela paciente no link.\nComo conheceu: google\nQueixa principal: manchas"), "google");
    assert.equal(origemDasObservacoes("Cadastro feito pela paciente no link. Como conheceu: indicacao."), "indicacao");
    assert.equal(origemDasObservacoes("Sem nada"), "");
    assert.equal(origemDasObservacoes(null), "");
  });

  it("lead que vira paciente leva origem e campanha", () => {
    assert.deepEqual(origemDoLead({ origem: "instagram", campanha: " Black Friday " }), { origem: "instagram", origem_campanha: "Black Friday" });
    assert.deepEqual(origemDoLead({ origem: "", campanha: "" }), {});
    assert.deepEqual(origemDoLead({ origem: "tiktok" }), {});
    assert.equal(origemDoCampo("google"), "google");
    assert.equal(origemDoCampo(""), null);
    assert.equal(origemDoCampo("<script>"), null);
  });

  it("campo da ficha: 'Não informado' primeiro e a origem marcada", () => {
    const h = opcoesOrigemHtml("google");
    assert.match(h, /^<option value="">Não informado/);
    assert.match(h, /value="google" selected/);
    assert.match(opcoesOrigemHtml(""), /value="" selected>Não informado/);
  });
});

describe("lote154: contas do relatório", () => {
  const LINHAS = [
    { origem: "instagram", pacientes: 10, voltaram: 4, pagantes: 8, faturado: 5000 },
    { origem: "indicacao", pacientes: 5, voltaram: 4, pagantes: 5, faturado: 6000 },
    { origem: "nao_informado", pacientes: 5, voltaram: 1, pagantes: 2, faturado: 800 },
    { origem: null, pacientes: 2, voltaram: 0, pagantes: 0, faturado: 0 },
    { origem: "google", pacientes: 0, voltaram: 0, pagantes: 0, faturado: 0 },
  ];

  it("período: últimos N dias até o fim de hoje (horário local)", () => {
    const p = periodoDoRelatorio(30, new Date(2026, 11, 14, 15, 0));
    assert.equal(new Date(p.desde).getTime(), new Date(2026, 10, 15).getTime());
    assert.equal(new Date(p.ate).getTime(), new Date(2026, 11, 15).getTime());
    assert.equal(periodoDoRelatorio("x").dias, 90);
  });

  it("gasto por mês: conta do período e valor digitado", () => {
    assert.equal(gastoNoPeriodo(300, 90), 900);
    assert.equal(gastoNoPeriodo(0, 90), 0);
    assert.equal(gastoNoPeriodo("abc", 90), 0);
    assert.equal(normalizarGastoMensal("1.500,50"), 1500.5);
    assert.equal(normalizarGastoMensal("300"), 300);
    assert.equal(normalizarGastoMensal(""), 0);
    assert.throws(() => normalizarGastoMensal("-5"), /inválido/);
    assert.deepEqual(mapaGastoMensal([{ origem: "instagram", valor_mes: "300" }, { origem: "x", valor_mes: 5 }, { origem: "google", valor_mes: 0 }]), { instagram: 300 });
  });

  it("com dinheiro: faturado, valor médio, retorno e cada R$ 1 investido", () => {
    const r = resumirOrigemValor(LINHAS, { gastoMensal: { instagram: 500 }, dias: 90, verDinheiro: true });
    assert.deepEqual(r.linhas.map((l) => l.origem), ["instagram", "indicacao", "nao_informado"]);
    const ig = r.linhas[0];
    assert.equal(ig.faturado, 5000);
    assert.equal(ig.ticket, 500);
    assert.equal(ig.pctVoltaram, 40);
    assert.equal(ig.investido, 1500);
    assert.equal(ig.retornoPorReal, 3.33);
    assert.equal(r.linhas[1].retornoPorReal, null);
    const ni = r.linhas[2];
    assert.equal(ni.label, "Não informado");
    assert.equal(ni.pacientes, 7, "vazio e nao_informado somam juntos");
    assert.equal(r.total.pacientes, 22);
    assert.equal(r.total.faturado, 11800);
    assert.equal(r.total.naoInformado, 7);
    assert.equal(r.total.pctNaoInformado, 32);
    assert.deepEqual(r.campea, { origem: "indicacao", label: "Indicação", criterio: "faturado" });
  });

  it("sem permissão de financeiro: nenhum valor em dinheiro sai das contas", () => {
    const r = resumirOrigemValor(LINHAS, { gastoMensal: { instagram: 500 }, verDinheiro: false });
    for (const l of r.linhas) {
      for (const k of ["faturado", "ticket", "investido", "retornoPorReal"]) assert.ok(!(k in l), k);
    }
    assert.ok(!("faturado" in r.total));
    assert.equal(r.campea.origem, "instagram", "sem dinheiro, vale quem trouxe mais pacientes");
    assert.equal(r.campea.criterio, "pacientes");
  });

  it("campeã: ignora 'Não informado', sem faturamento cai para pacientes, vazio → null", () => {
    assert.equal(origemCampea([{ origem: "nao_informado", label: "Não informado", pacientes: 50, voltaram: 0 }]), null);
    const zero = resumirOrigemValor([{ origem: "google", pacientes: 3, voltaram: 0, faturado: 0 }, { origem: "instagram", pacientes: 1, voltaram: 0, faturado: 0 }], { verDinheiro: true });
    assert.equal(zero.campea.origem, "google");
    assert.equal(zero.campea.criterio, "pacientes");
    assert.equal(resumirOrigemValor([], { verDinheiro: true }).campea, null);
  });
});

describe("lote154: cada caminho preenche a origem", () => {
  it("funil: converter lead leva origem e campanha para a ficha", () => {
    const s = ler("js/services/funil-vendas.service.js");
    assert.match(s, /createClient\(\{ \.\.\.pacienteDoLead\(lead\), \.\.\.origemDoLead\(lead\) \}\)/);
    assert.match(s, /\.is\("origem", null\)/);
    const c = ler("js/services/clientes.service.js");
    assert.match(c, /if \(origem\) row\.origem = origem;/);
    assert.match(c, /row\.origem_campanha/);
  });

  it("recepção: campo 'Como conheceu a clínica?' no cadastro novo e na edição", () => {
    const novo = ler("js/views/clientes.views.js");
    assert.match(novo, /id="origemCliente"/);
    assert.match(novo, /origem: origemDoCampo\(/);
    const edit = ler("js/views/cliente-perfil.views.js");
    assert.match(edit, /id="editOrigem"/);
    assert.match(edit, /updates\.origem = origemNova/);
    assert.match(edit, /Veio por:/);
  });

  it("robô: paciente nova que marcou pelo WhatsApp fica com origem whatsapp", async () => {
    const chamadas = [];
    const q = (tabela) => {
      const b = {
        _t: tabela,
        select() { return b; },
        update(p) { chamadas.push({ tabela, update: p }); return b; },
        eq(k, v) { chamadas.push({ tabela, eq: [k, v] }); return b; },
        gte(k) { chamadas.push({ tabela, gte: k }); return b; },
        or(f) { chamadas.push({ tabela, or: f }); return Promise.resolve({ error: null }); },
        maybeSingle() { return Promise.resolve({ data: { cliente_id: "c1" } }); },
      };
      return b;
    };
    const ok = await marcarOrigemRobo({ from: q }, "org1", "ag1");
    assert.equal(ok, true);
    assert.ok(chamadas.some((c) => c.update?.origem === "whatsapp"));
    assert.ok(chamadas.some((c) => c.tabela === "clients" && c.gte === "created_at"));
    assert.ok(chamadas.some((c) => c.or === "origem.is.null,origem.eq.portal"));
    assert.match(ler("lib/robo-atendimento.js"), /if \(agendaId\) await marcarOrigemRobo\(admin, orgId, agendaId\);/);
    // Sem agendamento achado (ou banco sem a coluna): não quebra.
    assert.equal(await marcarOrigemRobo({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }) }, "o", "a"), false);
    assert.equal(await marcarOrigemRobo({ from: () => { throw new Error("x"); } }, "o", "a"), false);
  });
});

describe("lote154: SQL", () => {
  const sql = ler("supabase/supabase-origem-pacientes-colar.sql");
  const mig = ler("supabase/migrations/20261223100000_origem_pacientes.sql");

  it("migration = script colar, com o cabeçalho de 3 linhas", () => {
    const linhas = mig.split("\n");
    assert.match(linhas[0], /^-- Migration gerada a partir de supabase\/supabase-origem-pacientes-colar\.sql/);
    assert.match(linhas[1], /idempotente/);
    assert.match(linhas[2], /^-- (Ainda não aplicado no banco\.|Aplicado no banco em \d{4}-\d{2}-\d{2})/);
    assert.equal(linhas.slice(3).join("\n"), sql);
    assert.match(ler("supabase/migrations/README.md"), /20261223100000_origem_pacientes\.sql/);
  });

  it("colunas, gatilhos e preenchimento das antigas (idempotente)", () => {
    for (const col of ["origem", "origem_campanha", "indicado_por"]) {
      assert.match(sql, new RegExp(`ALTER TABLE public\\.clients ADD COLUMN IF NOT EXISTS ${col}\\b`));
    }
    for (const id of IDS) assert.match(sql, new RegExp(`'${id}'`));
    assert.match(sql, /DROP TRIGGER IF EXISTS trg_clients_origem_ao_criar/);
    assert.match(sql, /DROP TRIGGER IF EXISTS trg_agenda_origem_paciente_nova/);
    assert.match(sql, /trg_indicacao_origem_paciente/);
    assert.match(sql, /indicado_por = coalesce\(indicado_por, NEW\.indicador_client_id\)/);
    assert.match(sql, /Como conheceu: \(\[\^\\n\.\]\+\)/);
    assert.match(sql, /FROM public\.leads l/);
    assert.match(sql, /event_type = 'lead_origem'/);
    assert.ok(!/DROP TABLE|DELETE FROM|TRUNCATE/i.test(sql), "não apaga dados");
  });

  it("gasto por canal com RLS e relatório somado no banco sem passar por cima do RLS", () => {
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.origem_gasto_mensal/);
    assert.match(sql, /ALTER TABLE public\.origem_gasto_mensal ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /REVOKE ALL ON public\.origem_gasto_mensal FROM anon/);
    const rpc = sql.slice(sql.indexOf("FUNCTION public.relatorio_origem_pacientes"));
    assert.match(rpc, /SECURITY INVOKER/);
    assert.match(rpc, /f\.tipo = 'entrada'/);
    assert.match(rpc, /coalesce\(at\.n, 0\) >= 2/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.relatorio_origem_pacientes\(uuid, timestamptz, timestamptz\) FROM public, anon/);
  });

  it("o app não quebra antes do SQL", () => {
    const s = ler("js/services/origem-valor.service.js");
    assert.match(s, /semSql: true/);
    assert.match(s, /PGRST202/);
    assert.match(ler("js/views/origem-valor.views.js"), /rel\.semSql/);
  });
});

describe("lote154: tela", () => {
  const view = ler("js/views/origem-valor.views.js");

  it("fica em Chamar de volta e só monta ao abrir", () => {
    const html = ler("dashboard.html");
    const sec = html.slice(html.indexOf('id="view-chamar-de-volta"'));
    assert.match(sec.slice(0, sec.indexOf("</section>")), /id="origemValorDet"[\s\S]*De onde vêm as pacientes/);
    assert.match(ler("js/views/crm.views.js"), /ligarOrigemValor\(\);/);
    assert.match(view, /det\.addEventListener\("toggle"/);
  });

  it("dinheiro só para quem vê o financeiro", () => {
    assert.match(view, /checkPermission\("financeiro:view"\)/);
    assert.match(view, /verDinheiro \? listGastoMensal\(\)/);
    assert.match(view, /\$\{verDinheiro \? htmlGasto\(gasto\) : ""\}/);
  });

  it("ícones existem, sem emoji, textos traduzidos", () => {
    for (const m of view.matchAll(/icone\("([a-z-]+)"/g)) assert.ok(NOMES_ICONES.includes(m[1]), m[1]);
    assert.ok(!/\p{Extended_Pictographic}/u.test(view), "sem emoji");
    const chaves = new Set(textos.map((l) => l[0]));
    for (const t of ["De onde vêm as pacientes", "Como conheceu a clínica?", "Não informado", "Pacientes novas", "Faturaram", "Valor médio", "Voltaram", "Cada R$ 1 virou", "Guardar gastos", "Últimos 3 meses"]) {
      assert.ok(chaves.has(t), t);
    }
    for (const l of textos) assert.equal(l.length, 3);
  });

  it("package.json roda o lote154 depois do lote153", () => {
    const test = JSON.parse(ler("package.json")).scripts.test;
    const a = test.indexOf("test-lote153-hoje-por-funcao.js");
    const b = test.indexOf("test-lote154-origem-valor.js");
    assert.ok(a > 0 && b > a);
  });
});
