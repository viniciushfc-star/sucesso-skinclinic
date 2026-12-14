/**
 * Lote 133 — painel de retenção (cockpit → Retenção): retorno marcado,
 * tempo de resposta ao lead, volta da paciente, sumidas, clube e agendamento online.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  periodoRetencao,
  somaDias,
  diasEntre,
  mediana,
  pct,
  teveBaixa,
  retornoMarcado,
  itensDoFunil,
  itensDoRobo,
  tempoRespostaLeads,
  voltaPacientes,
  pacientesSumidas,
  pacientesAtivas,
  assinantesClube,
  agendamentoOnline,
  normalizarDias,
  textoSemRetorno,
  textoSumida,
  RETORNO_DIAS_PADRAO,
} from "../js/utils/retencao-painel.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

const HOJE = new Date(2026, 11, 10, 15, 0, 0); // 10/12/2026, hora local
const P_MES = periodoRetencao("mes", HOJE);

let seq = 0;
function ag(cliente, data, extra = {}) {
  seq += 1;
  return { id: `a${seq}`, cliente_id: cliente, data, status: "released", clients: { name: `Paciente ${cliente}`, phone: "11999990000" }, ...extra };
}
const marcado = (cliente, data, criado) => ag(cliente, data, { status: "scheduled", created_at: `${criado}T13:00:00.000Z` });

describe("Períodos", () => {
  it("mês atual vai do dia 1 até hoje e compara com o mês anterior inteiro", () => {
    assert.deepEqual(
      { i: P_MES.inicio, f: P_MES.fim, ai: P_MES.anteriorInicio, af: P_MES.anteriorFim },
      { i: "2026-12-01", f: "2026-12-10", ai: "2026-11-01", af: "2026-11-30" }
    );
  });
  it("30 e 90 dias contam hoje e comparam com o mesmo tamanho antes", () => {
    const p30 = periodoRetencao("30", HOJE);
    assert.equal(p30.inicio, "2026-11-11");
    assert.equal(diasEntre(p30.inicio, p30.fim) + 1, 30);
    assert.equal(diasEntre(p30.anteriorInicio, p30.anteriorFim) + 1, 30);
    assert.equal(somaDias(p30.anteriorFim, 1), p30.inicio);
    const p90 = periodoRetencao("90", HOJE);
    assert.equal(diasEntre(p90.inicio, p90.fim) + 1, 90);
  });
  it("período desconhecido vira mês atual; janeiro olha dezembro do ano anterior", () => {
    assert.equal(periodoRetencao("xyz", HOJE).id, "mes");
    const jan = periodoRetencao("mes", new Date(2027, 0, 5, 12));
    assert.equal(jan.anteriorInicio, "2026-12-01");
    assert.equal(jan.anteriorFim, "2026-12-31");
  });
  it("dias configuráveis ficam entre 1 e 730", () => {
    assert.equal(normalizarDias("abc", 60), 60);
    assert.equal(normalizarDias(0, 60), 1);
    assert.equal(normalizarDias(5000, 60), 730);
    assert.equal(normalizarDias("45", 60), 45);
  });
  it("mediana e porcentagem", () => {
    assert.equal(mediana([5, 1, 3]), 3);
    assert.equal(mediana([1, 2, 3, 10]), 2.5);
    assert.equal(mediana([]), null);
    assert.equal(pct(1, 3), 33.3);
    assert.equal(pct(1, 0), null);
  });
});

describe("1. Saem com retorno marcado", () => {
  it("conta só baixas do período; retorno tem que estar marcado até o dia do atendimento", () => {
    const agenda = [
      ag("A", "2026-12-02"),
      marcado("A", "2026-12-30", "2026-12-02"), // marcou na hora → conta
      ag("B", "2026-12-03"),
      marcado("B", "2027-01-10", "2026-12-08"), // marcou depois
      ag("C", "2026-12-04"), // sem retorno
      ag("D", "2026-12-05"),
      marcado("D", "2027-06-01", "2026-12-05"), // fora da janela de 60 dias
      ag("E", "2026-11-20"), // fora do período
      ag("F", "2026-12-06", { cancelled_at: "2026-12-06T10:00:00Z" }), // cancelado não conta
      ag("G", "2026-12-06", { item_type: "event" }), // evento não conta
      ag("H", "2026-12-07", { status: "scheduled" }), // sem baixa não conta
    ];
    const r = retornoMarcado({ agenda, periodo: P_MES, dias: 60 });
    assert.equal(r.total, 4);
    assert.equal(r.comRetorno, 1);
    assert.equal(r.marcouDepois, 1);
    assert.equal(r.semRetorno, 2);
    assert.equal(r.pct, 25);
    assert.deepEqual(r.lista.map((x) => x.clientId), ["C", "D"]);
    assert.match(r.formula, /até 60 dias/);
    assert.ok(r.fonte.length > 10);
  });
  it("horário sem data de criação conta pela existência; janela usa o padrão", () => {
    const agenda = [ag("A", "2026-12-02"), ag("A", "2026-12-20", { status: "scheduled" })];
    const r = retornoMarcado({ agenda, periodo: P_MES });
    assert.equal(r.dias, RETORNO_DIAS_PADRAO);
    assert.equal(r.comRetorno, 1);
  });
  it("lista mostra uma linha por paciente (a visita mais recente)", () => {
    const agenda = [ag("A", "2026-12-01"), ag("A", "2026-12-03")];
    const r = retornoMarcado({ agenda, periodo: P_MES, dias: 1 });
    assert.equal(r.lista.length, 1);
    assert.equal(r.lista[0].data, "2026-12-03");
  });
  it("sem atendimento → porcentagem vazia, não zero inventado", () => {
    assert.equal(retornoMarcado({ agenda: [], periodo: P_MES }).pct, null);
  });
  it("baixa vale por status released ou baixa_em", () => {
    assert.equal(teveBaixa({ cliente_id: "x", data: "2026-12-01", baixa_em: "2026-12-01T12:00:00Z", status: "scheduled" }), true);
    assert.equal(teveBaixa({ cliente_id: "x", data: "2026-12-01", status: "confirmed" }), false);
  });
});

describe("2. Tempo de resposta ao lead", () => {
  const leads = [
    { id: "l1", created_at: "2026-12-02T12:00:00.000Z" },
    { id: "l2", created_at: "2026-12-02T12:00:00.000Z" },
    { id: "l3", created_at: "2026-12-02T12:00:00.000Z" },
  ];
  const contatos = [
    { lead_id: "l1", created_at: "2026-12-02T12:30:00.000Z" },
    { lead_id: "l1", created_at: "2026-12-02T12:10:00.000Z" }, // o primeiro é este
    { lead_id: "l2", created_at: "2026-12-02T14:00:00.000Z" },
  ];
  it("funil: primeiro contato registrado; lead sem contato fica sem resposta", () => {
    const itens = itensDoFunil(leads, contatos);
    assert.equal(itens.find((i) => i.chegada && i.resposta === "2026-12-02T12:10:00.000Z") != null, true);
    const r = tempoRespostaLeads({ funil: itens, robo: [] });
    assert.equal(r.total, 3);
    assert.equal(r.respondidos, 2);
    assert.equal(r.medianaMin, 65); // (10 + 120) / 2
    assert.equal(r.ate15, 1);
    assert.equal(r.pctAte15, 33.3); // sem resposta conta como fora do prazo
    assert.match(r.formula, /15 min/);
    assert.match(r.fonte, /CorralData\/AmSpa/);
  });
  it("robô: da 1ª mensagem da paciente à 1ª resposta (robô ou equipe)", () => {
    const conversas = [
      { id: "c1", created_at: "2026-12-03T10:00:00.000Z" },
      { id: "c2", created_at: "2026-12-03T10:00:00.000Z" },
      { id: "c3", created_at: "2026-12-03T10:00:00.000Z" },
    ];
    const mensagens = [
      { conversa_id: "c1", direcao: "entrada", autor: "paciente", created_at: "2026-12-03T10:00:05.000Z" },
      { conversa_id: "c1", direcao: "saida", autor: "robo", created_at: "2026-12-03T10:00:35.000Z" },
      { conversa_id: "c2", direcao: "entrada", autor: "paciente", created_at: "2026-12-03T10:01:00.000Z" },
      { conversa_id: "c2", direcao: "saida", autor: "atendente", created_at: "2026-12-03T10:41:00.000Z" },
      { conversa_id: "c3", direcao: "entrada", autor: "paciente", created_at: "2026-12-03T10:02:00.000Z" },
    ];
    const itens = itensDoRobo(conversas, mensagens);
    const r = tempoRespostaLeads({ funil: [], robo: itens });
    const robo = r.origens.find((o) => o.id === "robo");
    assert.equal(robo.total, 3);
    assert.equal(robo.respondidos, 2);
    assert.equal(robo.pelaEquipe, 1);
    assert.equal(robo.ate15, 1);
    assert.equal(robo.medianaMin, 20.3); // (0,5 + 40) / 2 = 20,25
  });
  it("origem sem dado aparece como sem dado, nunca com número inventado", () => {
    const r = tempoRespostaLeads({ funil: null, robo: null, link: { cadastros: 4 } });
    for (const o of r.origens) assert.equal(o.disponivel, false);
    assert.match(r.origens.find((o) => o.id === "funil").motivo, /não está ligado/);
    const link = r.origens.find((o) => o.id === "link");
    assert.equal(link.cadastros, 4);
    assert.match(link.motivo, /não guarda/);
    assert.equal(r.total, 0);
    assert.equal(r.medianaMin, null);
  });
});

describe("3. Volta da paciente e sumidas", () => {
  it("% das pacientes do período anterior que voltaram neste", () => {
    const agenda = [ag("A", "2026-11-05"), ag("A", "2026-12-03"), ag("B", "2026-11-10"), ag("C", "2026-11-12"), ag("C", "2026-11-20"), ag("D", "2026-12-04")];
    const v = voltaPacientes({ agenda, periodo: P_MES });
    assert.equal(v.anteriores, 3);
    assert.equal(v.voltaram, 1);
    assert.equal(v.pct, 33.3);
    assert.match(v.fonte, /2026-11-01 a 2026-11-30/);
  });
  it("sumidas: última baixa há mais de N dias e nada marcado; mais tempo primeiro", () => {
    const agenda = [
      ag("A", "2026-05-01"),
      ag("B", "2026-08-01"),
      ag("C", "2026-07-01"),
      ag("C", "2026-12-20", { status: "scheduled" }), // tem horário futuro → não é sumida
      ag("D", "2026-11-30"), // recente
      ag("E", "2026-06-01", { cancelled_at: "2026-06-01T10:00:00Z" }), // cancelado não conta
    ];
    const s = pacientesSumidas({ agenda, hoje: HOJE, dias: 90 });
    assert.deepEqual(s.lista.map((x) => x.clientId), ["A", "B"]);
    assert.equal(s.lista[0].diasSem, diasEntre("2026-05-01", "2026-12-10"));
    assert.equal(s.total, 2);
    assert.match(s.formula, /90 dias/);
    assert.equal(pacientesSumidas({ agenda, hoje: HOJE, dias: 200 }).total, 1);
  });
});

describe("4. Assinantes do clube", () => {
  it("% das pacientes ativas no clube, receita por mês e cancelamentos do período", () => {
    const agenda = [ag("A", "2026-11-01"), ag("B", "2026-10-01"), ag("C", "2026-09-01"), ag("Z", "2025-01-01")];
    const ativas = pacientesAtivas(agenda, HOJE);
    assert.deepEqual([...ativas].sort(), ["A", "B", "C"]);
    const assinaturas = [
      { client_id: "A", status: "ativa", valor_mensal: 199.9 },
      { client_id: "Z", status: "atrasada", valor_mensal: 100 },
      { client_id: "B", status: "cancelada", valor_mensal: 150, cancelada_em: "2026-12-05T10:00:00Z" },
      { client_id: "C", status: "cancelada", valor_mensal: 150, cancelada_em: "2026-10-05T10:00:00Z" },
      { client_id: "D", status: "pendente", valor_mensal: 150 },
    ];
    const c = assinantesClube({ assinaturas, ativas, periodo: P_MES });
    assert.equal(c.disponivel, true);
    assert.equal(c.assinantes, 2);
    assert.equal(c.atrasadas, 1);
    assert.equal(c.ativasAssinantes, 1);
    assert.equal(c.pct, 33.3);
    assert.equal(c.mrr, 299.9);
    assert.equal(c.cancelamentos, 1);
  });
  it("clube fora do banco → sem dado", () => {
    const c = assinantesClube({ assinaturas: null, ativas: new Set(), periodo: P_MES });
    assert.equal(c.disponivel, false);
    assert.match(c.motivo, /clube/);
  });
});

describe("5. Agendamento online", () => {
  it("portal, página pública e robô contam como online; cancelados e eventos ficam fora", () => {
    const agenda = [
      ag("A", "2026-12-02", { origem: "portal" }),
      ag("B", "2026-12-03", { origem: "publico" }),
      ag("C", "2026-12-04", { origem: "clinica" }),
      ag("D", "2026-12-05"),
      ag("E", "2026-12-05", { origem: "portal", cancelled_at: "2026-12-04T10:00:00Z" }),
      ag("F", "2026-11-05", { origem: "portal" }),
    ];
    const o = agendamentoOnline({ agenda, periodo: P_MES });
    assert.equal(o.total, 4);
    assert.equal(o.online, 2);
    assert.equal(o.portal, 1);
    assert.equal(o.publico, 1);
    assert.equal(o.pct, 50);
    assert.equal(o.meta, 30);
    assert.match(o.aviso, /robô/);
  });
});

describe("Mensagens prontas", () => {
  it("usam o primeiro nome e a clínica; não prometem nada automático", () => {
    assert.match(textoSemRetorno("Ana Souza", "Clínica Bela"), /^Oi, Ana! Aqui é da Clínica Bela\./);
    assert.match(textoSumida("", ""), /^Oi! Aqui é da clínica\./);
  });
});

describe("Tela e banco", () => {
  it("o painel mora em Chamar de volta (item 21), só para quem vê o financeiro", () => {
    const html = src("dashboard.html");
    assert.ok(!html.includes('data-cockpit-tab="retencao"'));
    assert.ok(html.includes('id="chamarRetorno"'));
    const v = src("js/views/crm.views.js");
    assert.match(v, /montarRetencao\(root\)/);
    assert.match(v, /checkPermission\("financeiro:view"\)/);
  });
  it("cada cartão mostra Conta e Fonte; WhatsApp só no clique pelo mesmo caminho do CRM", () => {
    const v = src("js/views/retencao.views.js");
    assert.match(v, /<strong>Conta:<\/strong>/);
    assert.match(v, /<strong>Fonte:<\/strong>/);
    assert.match(v, /sendWhatsapp\(/);
    assert.match(v, /closest\?\.\("\.retencao-wa"\)/);
    assert.doesNotMatch(v, /toLocaleString\("pt-BR"\)|toLocaleDateString\("pt-BR"\)/);
    assert.match(v, /from "\.\.\/utils\/formato\.js"/);
  });
  it("serviço só lê, sempre filtrando pela clínica ativa", () => {
    const s = src("js/services/retencao.service.js");
    assert.doesNotMatch(s, /\.(insert|update|upsert|delete)\(/);
    for (const t of ["agenda", "leads", "lead_contatos", "whatsapp_conversas", "whatsapp_mensagens", "clube_assinaturas", "clients"]) {
      assert.match(s, new RegExp(`from\\("${t}"\\)[^;]*\\.eq\\("org_id", orgId\\)`), t);
    }
    assert.match(s, /\.range\(/); // lê todas as páginas, não só as 1000 primeiras
  });
});
