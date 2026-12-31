/**
 * Lote 153 — tela Hoje por função (a dona escolheu "por função"):
 * dona/gestora → Painel com números; recepção → Lista do que fazer; profissional → Linha do tempo.
 * Regras puras em js/utils/hoje-layout.js; tela em js/views/hoje-funcao.views.js.
 * O que a tela Hoje já tinha continua em "Mais do dia", recolhido. Nenhuma consulta a mais ao banco.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  layoutDaFuncao,
  numerosDoPainel,
  cartoesPrecisaDeVoce,
  proximosHorarios,
  statusDoHorario,
  tarefasRecepcao,
  progresso,
  linhaDoTempo,
  horariosDaProfissional,
  chaveTarefasFeitas,
  lerFeitas,
  alternarFeita,
  somarMinutos,
  saudacao,
} from "../js/utils/hoje-layout.js";
import { NOMES_ICONES } from "../js/ui/icones.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => readFileSync(join(ROOT, f), "utf8").replace(/\r\n/g, "\n");

const ag = (id, hora, extra = {}) => ({ id, hora: hora + ":00", data: "2026-12-14", clients: { name: "Pac " + id }, procedimento: "Limpeza", client_id: "c" + id, ...extra });
const DIA = [
  ag("1", "09:00", { baixa_em: "2026-12-14T09:50:00Z", user_id: "u1" }),
  ag("2", "10:30", { arrived_at: "2026-12-14T10:25:00Z", started_at: "2026-12-14T10:31:00Z", user_id: "u1", duration_minutes: 45 }),
  ag("3", "14:00", { status: "confirmed", user_id: "u2" }),
  ag("4", "16:30", { user_id: "u1" }),
  { id: "ev", item_type: "event", hora: "12:00", event_title: "Almoço" },
  ag("5", "11:00", { cancelled_at: "2026-12-13T10:00:00Z", user_id: "u1" }),
];
const AGORA = "10:40";
const AGORA_D = new Date("2026-12-14T10:40:00");

describe("lote153: layout da tela Hoje pela função", () => {
  it("dona e gestor → painel; recepção → lista; profissional → linha; desconhecido → painel", () => {
    assert.equal(layoutDaFuncao("master"), "painel");
    assert.equal(layoutDaFuncao("admin"), "painel");
    assert.equal(layoutDaFuncao("gestor"), "painel");
    assert.equal(layoutDaFuncao("recepcao"), "lista");
    assert.equal(layoutDaFuncao("profissional"), "linha");
    for (const p of ["", null, "__NO_ROLE__", "__ERROR__", "staff", "viewer", "qualquer"]) assert.equal(layoutDaFuncao(p), "painel", String(p));
  });

  it("painel: três números; «a receber hoje» só para quem vê o financeiro", () => {
    const k = { hojeCount: 4, confirmados: 3, previsto: 900, recebido: 250 };
    const com = numerosDoPainel(k, { podeVerFinanceiro: true });
    assert.deepEqual(com.map((n) => n.id), ["hoje", "confirmados", "receber"]);
    assert.equal(com[2].valor, 650);
    const sem = numerosDoPainel(k, { podeVerFinanceiro: false });
    assert.deepEqual(sem.map((n) => n.id), ["hoje", "confirmados"]);
    assert.equal(numerosDoPainel({ previsto: 10, recebido: 50 }, { podeVerFinanceiro: true })[2].valor, 0);
    assert.equal(numerosDoPainel(undefined)[0].valor, 0);
  });

  it("Precisa de você: amanhã, primeiro dia, avisos (Chamar de volta); sem financeiro não vê cobrança", () => {
    const atencao = [
      { theme: "receber_atrasado", title: "R$ 300 a receber em atraso", action: "Cobrar", view: "financeiro", financeiroTab: "receber" },
      { theme: "inativos", title: "3 pessoas sem retorno recente", view: "chamar-de-volta" },
      { theme: "portal_recado", title: "2 recados pelo portal", action: "Ver", view: "clientes" },
    ];
    const cs = cartoesPrecisaDeVoce({
      lembretesAmanha: [{ hora: "09:00", nome: "A" }, { hora: "10:00", nome: "B" }],
      atencao,
      oportunidades: [{ theme: "radar", title: "1 pessoa no radar de retorno", view: "chamar-de-volta" }],
      proximoPasso: { view: "procedimento", label: "Cadastrar procedimentos" },
      podeVerFinanceiro: true,
    });
    assert.equal(cs[0].id, "confirmar-amanha");
    assert.equal(cs[0].titulo, "Confirmar 2 horários de amanhã");
    assert.equal(cs[1].id, "primeiro-dia");
    assert.equal(cs[1].view, "procedimento");
    const fin = cs.find((c) => c.id === "aviso-receber_atrasado");
    assert.equal(fin.data.financeiroTab, "receber");
    const voltar = cs.find((c) => c.id === "aviso-inativos");
    assert.equal(voltar.view, "chamar-de-volta");
    assert.equal(voltar.acao, "Chamar de volta");
    assert.equal(cs.find((c) => c.id === "aviso-radar").data.crmSection, "radar");
    for (const c of cs) assert.ok(NOMES_ICONES.includes(c.icone), c.icone);

    const semFin = cartoesPrecisaDeVoce({ atencao, podeVerFinanceiro: false });
    assert.ok(!semFin.some((c) => c.id === "aviso-receber_atrasado"));
    assert.equal(cartoesPrecisaDeVoce({ lembretesAmanha: [{}] })[0].titulo, "Confirmar 1 horário de amanhã");
    assert.equal(cartoesPrecisaDeVoce({ atencao: Array.from({ length: 20 }, (_, i) => ({ theme: "x" + i, title: "t" + i })) }).length, 6);
  });

  it("próximos: sem eventos, cancelados nem concluídos; com status", () => {
    const p = proximosHorarios(DIA, { agora: AGORA, agoraDate: AGORA_D });
    assert.deepEqual(p.map((x) => x.id), ["2", "3", "4"]);
    assert.equal(p[0].status.key, "atendimento");
    assert.equal(p[1].status.label, "Confirmada");
    assert.equal(p[2].status.label, "Aguardando");
    assert.equal(statusDoHorario(ag("9", "08:00"), AGORA, AGORA_D).key, "atraso");
    assert.equal(statusDoHorario(DIA[0], AGORA, AGORA_D).label, "Concluída");
    assert.equal(statusDoHorario(ag("9", "08:00", { atendido_em: "x" }), AGORA, AGORA_D).label, "Falta receber");
  });
});

describe("lote153: lista do que fazer (recepção)", () => {
  const base = { appointments: DIA, lembretesAmanha: [{ hora: "09:00", nome: "Bia" }], recados: 2, temMovimento: true, agora: AGORA, agoraDate: AGORA_D };

  it("hoje: receber e atender cada paciente, mensagens, amanhã e fechar o caixa", () => {
    const ts = tarefasRecepcao({ ...base, aba: "hoje" });
    const ids = ts.map((x) => x.id);
    assert.deepEqual(ids, ["receber:1", "atender:1", "receber:2", "atender:2", "receber:3", "atender:3", "receber:4", "atender:4", "mensagens", "amanha", "caixa"]);
    assert.equal(ts.find((x) => x.id === "receber:2").feita, true); // chegou
    assert.equal(ts.find((x) => x.id === "atender:1").feita, true); // baixa feita
    assert.equal(ts.find((x) => x.id === "atender:2").acao, "finalizar");
    assert.equal(ts.find((x) => x.id === "receber:3").acao, "chegou");
    assert.equal(ts.find((x) => x.id === "mensagens").titulo, "Responder 2 mensagens");
    assert.equal(ts.find((x) => x.id === "amanha").acao, "amanha");
    const p = progresso(ts);
    assert.equal(p.total, 11);
    assert.equal(p.feitas, 3);
    assert.equal(p.pct, 27);
  });

  it("feito guardado no aparelho só nas tarefas sem ação própria; caixa conta o fechamento do dia", () => {
    const ts = tarefasRecepcao({ ...base, feitas: ["mensagens", "receber:3"], caixaFechado: true });
    assert.equal(ts.find((x) => x.id === "mensagens").feita, true);
    assert.equal(ts.find((x) => x.id === "caixa").feita, true);
    // "receber" só conta com a chegada de verdade (sala de espera), não pelo que ficou guardado.
    assert.equal(ts.find((x) => x.id === "receber:3").feita, false);
    assert.ok(!tarefasRecepcao({ ...base, temMovimento: false }).some((x) => x.id === "caixa"));
    assert.ok(!tarefasRecepcao({ ...base, recados: 0 }).some((x) => x.id === "mensagens"));
  });

  it("abas Agora e Amanhã", () => {
    const agora = tarefasRecepcao({ ...base, aba: "agora" });
    assert.ok(agora.every((x) => !x.feita));
    assert.ok(agora.some((x) => x.id === "atender:2"));
    assert.ok(!agora.some((x) => x.id === "receber:3")); // 14:00 ainda está longe
    const am = tarefasRecepcao({ ...base, aba: "amanha" });
    assert.equal(am.length, 1);
    assert.equal(am[0].titulo, "Confirmar Bia");
    assert.equal(am[0].acao, "amanha");
  });

  it("chave por dia e pessoa; leitura segura", () => {
    assert.equal(chaveTarefasFeitas("u1", "2026-12-14T10:00"), "sc_hoje_feitas:u1:2026-12-14");
    assert.deepEqual(lerFeitas("lixo"), []);
    assert.deepEqual(lerFeitas('["a",1]'), ["a"]);
    assert.deepEqual(alternarFeita(["a"], "b"), ["a", "b"]);
    assert.deepEqual(alternarFeita(["a", "b"], "a"), ["b"]);
  });
});

describe("lote153: linha do tempo (profissional)", () => {
  it("só os horários dela; atendendo agora; passados marcados", () => {
    assert.deepEqual(horariosDaProfissional(DIA, "u1").map((a) => a.id), ["1", "2", "4"]);
    assert.deepEqual(horariosDaProfissional(DIA, ""), []);
    const { destaque, itens } = linhaDoTempo(DIA, "u1", { agora: AGORA, agoraDate: AGORA_D });
    assert.equal(destaque.modo, "agora");
    assert.equal(destaque.item.id, "2");
    assert.equal(itens.find((i) => i.id === "1").passado, true);
    assert.equal(itens.find((i) => i.id === "2").atual, true);
    assert.equal(itens.find((i) => i.id === "2").status.label, "Agora");
    assert.equal(itens.find((i) => i.id === "4").passado, false);
  });

  it("sem ninguém em atendimento: o próximo", () => {
    const { destaque } = linhaDoTempo(DIA, "u1", { agora: "12:00", agoraDate: new Date("2026-12-14T12:00:00") });
    assert.equal(destaque.modo, "agora"); // 10:30 começou e não terminou (sem baixa)
    const dia = [ag("a", "09:00", { user_id: "u9", baixa_em: "x" }), ag("b", "15:00", { user_id: "u9" })];
    const r = linhaDoTempo(dia, "u9", { agora: "12:00", agoraDate: new Date("2026-12-14T12:00:00") });
    assert.equal(r.destaque.modo, "proximo");
    assert.equal(r.destaque.item.id, "b");
    assert.equal(linhaDoTempo(dia, "outra").destaque, null);
  });

  it("ajudantes", () => {
    assert.equal(somarMinutos("10:30", 45), "11:15");
    assert.equal(somarMinutos("00:10", -30), "00:00");
    assert.equal(saudacao(new Date("2026-12-14T08:00:00")), "Bom dia");
    assert.equal(saudacao(new Date("2026-12-14T15:00:00")), "Boa tarde");
    assert.equal(saudacao(new Date("2026-12-14T20:00:00")), "Boa noite");
  });
});

describe("lote153: tela", () => {
  const html = ler("dashboard.html");
  const dash = ler("js/views/dashboard.views.js");
  const tela = ler("js/views/hoje-funcao.views.js");

  it("layout novo no topo; a tela antiga inteira em «Mais do dia», recolhida", () => {
    const sec = html.slice(html.indexOf('id="view-dashboard"'), html.indexOf('id="view-export"'));
    assert.ok(sec.indexOf('id="hojeFuncao"') < sec.indexOf('id="hojeMaisDoDia"'));
    assert.match(sec, /<details class="hoje-mais" id="hojeMaisDoDia">\s*<summary>Mais do dia<\/summary>/);
    const mais = sec.slice(sec.indexOf('id="hojeMaisDoDia"'));
    for (const id of ["setupProgressBar", "hojeVerMesWrap", "cockpitKpis", "dashboardAgendaHojeList", "dashboardSalaEsperaList", "dashboardConcluidosHojeList", "cockpitAtencaoList", "cockpitOportunidadesList", "cockpitFecharDia", "cockpitAnalise", "dashboardMoreMetrics", "dashboardProtocolosDiaList"]) {
      assert.ok(mais.includes(`id="${id}"`), id);
    }
  });

  it("sem consultas a mais: o layout usa o que as seções já trouxeram", () => {
    assert.match(dash, /const secoes = Promise\.all\(\[/);
    assert.match(dash, /secoes\s*\n?\s*\.then\(\(\[snap, setup, , agenda\]\) => renderHojeFuncao\(/);
    assert.match(dash, /return snap\n/);
    assert.match(dash, /return \{ appointments: appointments \|\| \[\], procedures: procedures \|\| \[\] \}/);
    // A tela nova não busca nada: nada de supabase nem dos serviços de listagem.
    assert.doesNotMatch(tela, /supabase|listAppointments|getCockpitSnapshot|getSetupProgress|from\(/);
    assert.match(ler("js/services/cockpit.service.js"), /recadosPortal: \(recados \|\| \[\]\)\.length/);
  });

  it("ações reais: finalizar, agenda de amanhã, novo agendamento, câmera guiada; feito no localStorage", () => {
    assert.match(tela, /sessionStorage\.setItem\("agendaOpenAplicado", "1"\)/);
    assert.match(tela, /sessionStorage\.setItem\("agendaAbrirNovo", "1"\)/);
    assert.match(tela, /abrirCameraGuiadaPaciente/);
    assert.match(tela, /markAgendaArrival\(tf\.agendaId, "chegou"\)/);
    assert.match(tela, /localStorage\.setItem\(chave/);
    assert.match(tela, /checkPermission\("financeiro:view"\)/);
    assert.match(tela, /checkPermission\("agenda:manage"\)/);
  });

  it("acessível: botão só com ícone tem aria-label; abas com role; textos traduzidos; sem emoji", () => {
    assert.match(tela, /class="hoje-fab" data-hoje-acao="novo" aria-label=/);
    assert.match(tela, /role="tablist"/);
    assert.match(tela, /role="checkbox" aria-checked=/);
    assert.doesNotMatch(tela, /\p{Extended_Pictographic}/u);
    const chaves = new Set(textos.map((l) => l[0]));
    for (const k of ["Precisa de você", "Próximos", "O que fazer hoje", "Seu dia", "Mais do dia", "Novo agendamento", "Tirar foto", "Confirmar {n} horários de amanhã", "{feitas} de {total} feitas. Toque para concluir.", "Atendendo agora · {hora}", "Receber {nome}", "Atender {nome} · {proc}", "a receber hoje"]) {
      assert.ok(chaves.has(k), k);
    }
    for (const nome of ["mais", "seta"]) assert.ok(NOMES_ICONES.includes(nome), nome);
  });

  it("estilo: toques de 44px e passados sem opacidade (contraste)", () => {
    const css = ler("js/css/style.css");
    assert.match(css, /\.hoje-aba\{[^}]*min-height:44px/);
    assert.match(css, /\.hoje-cartao\{[^}]*min-height:44px/);
    assert.match(css, /\.hoje-fab\{[^}]*width:56px; height:56px/);
    const passado = css.slice(css.indexOf(".hoje-tempo-item.is-passado .hoje-horario-nome"));
    assert.doesNotMatch(passado.slice(0, 200), /opacity/);
    assert.match(html, /style\.css\?v=(hoje-funcao-1|importar-1|importar-2)/);
  });
});
