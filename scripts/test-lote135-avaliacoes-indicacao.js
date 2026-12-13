/**
 * Lote 135 — Avaliações no Google (pesquisa de satisfação) e indicação com recompensa.
 * Banco em memória, aviso no celular e WhatsApp simulados: nada sai para a internet.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  aplicarCreditosNaBaixa,
  avisoPesquisa,
  codigoIndicacaoValido,
  creditosDaConversao,
  destinoDaNota,
  gerarCodigoIndicacao,
  linkGoogleValido,
  linkIndicacao,
  metricasAvaliacoes,
  normalizarConfig,
  normalizarResposta,
  painelIndicacoes,
  podePedirAvaliacao,
  quandoEnviar,
  resumoCreditos,
  saldoDepoisDoUso,
  textoRecompensa,
  textoWhatsIndicacao,
  textoWhatsPesquisa,
  tokenValido,
} from "../js/utils/avaliacoes-indicacao.js";
import {
  aposBaixa,
  codigoDaPaciente,
  enviarPesquisasPendentes,
  fichaIndicacao,
  indicacaoDaPaciente,
  marcarIdaAoGoogle,
  painel,
  pesquisaNoClique,
  registrarIndicacaoCadastro,
  resolverReclamacao,
  responderPesquisa,
  salvarConfig,
  usarCreditos,
  verIndicacaoPublica,
  verPesquisa,
} from "../lib/avaliacoes-indicacao.js";
import { MODELOS, definicoesModelos, mensagemPesquisa } from "../lib/whatsapp-clinica.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* ---------- Banco em memória (com índices únicos) ---------- */
const UNICOS = {
  pesquisas_satisfacao: [["token"], ["agenda_id"]],
  indicacoes: [["org_id", "indicada_client_id"]],
  creditos_paciente: [["indicacao_id", "motivo"]],
  creditos_usos: [["credito_id", "agenda_id"]],
  avaliacao_indicacao_config: [["org_id"]],
};

function bancoFalso(tabelas = {}) {
  const db = Object.fromEntries(Object.entries(tabelas).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let seq = 0;
  const from = (nome) => {
    db[nome] = db[nome] || [];
    const filtros = [];
    let op = "select";
    let dados = null;
    let limite = null;
    const q = {
      select() { return q; },
      insert(row) { op = "insert"; dados = row; return q; },
      upsert(row) { op = "upsert"; dados = row; return q; },
      update(row) { op = "update"; dados = row; return q; },
      delete() { op = "delete"; return q; },
      eq(c, v) { filtros.push((r) => r[c] === v); return q; },
      lt(c, v) { filtros.push((r) => r[c] != null && r[c] < v); return q; },
      lte(c, v) { filtros.push((r) => r[c] != null && r[c] <= v); return q; },
      gte(c, v) { filtros.push((r) => r[c] != null && r[c] >= v); return q; },
      is(c, v) { filtros.push((r) => (r[c] ?? null) === v); return q; },
      in(c, vs) { filtros.push((r) => vs.includes(r[c])); return q; },
      order() { return q; },
      limit(n) { limite = n; return q; },
      async maybeSingle() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      async single() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      then(ok, err) { return q.run().then(ok, err); },
      async run() {
        const alvo = db[nome].filter((r) => filtros.every((f) => f(r)));
        if (op === "insert" || op === "upsert") {
          const linhas = (Array.isArray(dados) ? dados : [dados]).map((r) => ({ id: r.id || `${nome}_${++seq}`, created_at: r.created_at || new Date().toISOString(), ...r }));
          for (const l of linhas) {
            for (const cols of UNICOS[nome] || []) {
              if (cols.some((c) => l[c] == null)) continue;
              const igual = db[nome].find((x) => cols.every((c) => x[c] === l[c]));
              if (igual) {
                if (op === "upsert") { Object.assign(igual, l, { id: igual.id }); return { data: [igual], error: null }; }
                return { data: null, error: { message: "duplicate key value violates unique constraint" } };
              }
            }
          }
          db[nome].push(...linhas);
          return { data: linhas, error: null };
        }
        if (op === "update") {
          alvo.forEach((r) => Object.assign(r, dados));
          return { data: alvo, error: null };
        }
        if (op === "delete") {
          db[nome] = db[nome].filter((r) => !alvo.includes(r));
          return { data: alvo, error: null };
        }
        return { data: limite ? alvo.slice(0, limite) : alvo, error: null };
      },
    };
    return q;
  };
  return { db, from, rpc: async () => ({ data: null, error: null }) };
}

const ORG = "11111111-1111-4111-8111-111111111111";
const AGORA = new Date("2026-12-10T15:00:00Z");
const CONFIG_ON = {
  pesquisa_ativa: true,
  pesquisa_horas_apos: 3,
  pesquisa_intervalo_dias: 120,
  indicacao_ativa: true,
  indicador_tipo: "valor",
  indicador_valor: 50,
  amiga_tipo: "percentual",
  amiga_valor: 10,
};

function cenario({ config = CONFIG_ON, google = "https://g.page/r/abc123/review" } = {}) {
  return bancoFalso({
    organizations: [{ id: ORG, name: "Clínica Bella", google_review_url: google, moeda: "BRL", idioma: "pt-BR" }],
    avaliacao_indicacao_config: config ? [{ org_id: ORG, ...config }] : [],
    clients: [
      { id: "cli_ana", org_id: ORG, name: "Ana Souza", phone: "11988887777", indicacao_codigo: null },
      { id: "cli_bia", org_id: ORG, name: "Bia Lima", phone: "11977776666" },
    ],
    pesquisas_satisfacao: [],
    indicacoes: [],
    creditos_paciente: [],
    creditos_usos: [],
    notificacoes: [],
    client_events: [],
  });
}

/* =========================================================
   Regras puras
========================================================= */

describe("Regras: configuração e pesquisa", () => {
  it("normaliza a configuração e barra % acima de 100 e recompensa vazia", () => {
    const r = normalizarConfig({ pesquisa_ativa: true, pesquisa_horas_apos: "200", pesquisa_intervalo_dias: "1", indicacao_ativa: true, indicador_tipo: "valor", indicador_valor: "50,5" });
    assert.equal(r.ok, true);
    assert.equal(r.config.pesquisa_horas_apos, 72);
    assert.equal(r.config.pesquisa_intervalo_dias, 7);
    assert.equal(r.config.indicador_valor, 50.5);
    assert.equal(r.config.amiga_tipo, null);
    assert.equal(normalizarConfig({ indicacao_ativa: true, indicador_tipo: "percentual", indicador_valor: 150 }).ok, false);
    assert.equal(normalizarConfig({ indicacao_ativa: true, indicador_valor: 0 }).ok, false);
  });

  it("aceita só link do Google com https", () => {
    assert.ok(linkGoogleValido("https://g.page/r/abc/review"));
    assert.ok(linkGoogleValido("https://search.google.com/local/writereview?placeid=X"));
    assert.ok(!linkGoogleValido("http://g.page/r/abc/review"));
    assert.ok(!linkGoogleValido("https://google.com.golpe.io/review"));
    assert.ok(!linkGoogleValido("javascript:alert(1)"));
  });

  it("nota 4 ou 5 leva ao Google; 1 a 3 pede comentário e abre reclamação", () => {
    assert.deepEqual(destinoDaNota(5), { tipo: "google", destaqueGoogle: true, pedeComentario: false, reclamacao: false });
    assert.equal(destinoDaNota(4).destaqueGoogle, true);
    for (const n of [1, 2, 3]) {
      const d = destinoDaNota(n);
      assert.equal(d.pedeComentario, true);
      assert.equal(d.reclamacao, true);
    }
    assert.equal(destinoDaNota(0), null);
    assert.equal(normalizarResposta({ nota: 6 }).ok, false);
    assert.equal(normalizarResposta({ nota: "2", comentario: "  demorou  " }).comentario, "demorou");
  });

  it("uma vez só a cada X dias", () => {
    const anteriores = [{ created_at: "2026-11-01T10:00:00Z", status: "respondida" }];
    assert.equal(podePedirAvaliacao(anteriores, { intervaloDias: 120, agora: AGORA }).pode, false);
    assert.equal(podePedirAvaliacao(anteriores, { intervaloDias: 30, agora: AGORA }).pode, true);
    assert.equal(podePedirAvaliacao([{ created_at: "2026-12-01T10:00:00Z", status: "cancelada" }], { agora: AGORA }).pode, true);
    assert.equal(quandoEnviar(AGORA, 3), "2026-12-10T18:00:00.000Z");
  });

  it("métricas do painel: média, foram ao Google, reclamações abertas", () => {
    const m = metricasAvaliacoes([
      { status: "respondida", nota: 5, clicou_google_em: "x" },
      { status: "respondida", nota: 4 },
      { status: "respondida", nota: 2, reclamacao_status: "aberta" },
      { status: "enviada" },
      { status: "agendada" },
    ]);
    assert.equal(m.media, 3.7);
    assert.equal(m.foramGoogle, 1);
    assert.equal(m.reclamacoesAbertas, 1);
    assert.equal(m.enviadas, 4);
    assert.equal(m.taxaResposta, 75);
    assert.deepEqual(m.distribuicao, [0, 1, 0, 1, 1]);
  });

  it("textos da pesquisa não falam em prêmio (CFM 2.336/2023)", () => {
    const proibido = /cr[ée]dito|desconto|recompensa|pr[êe]mio|brinde|ganh/i;
    assert.doesNotMatch(avisoPesquisa({ clinica: "X", token: "t", baseUrl: "https://a" }).body, proibido);
    assert.doesNotMatch(textoWhatsPesquisa({ nome: "Ana", clinica: "X", url: "u" }), proibido);
    const modelo = definicoesModelos("https://a").find((m) => m.name === MODELOS.pesquisa);
    assert.doesNotMatch(JSON.stringify(modelo), proibido);
    assert.doesNotMatch(src("js/public/avaliacao.js").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), proibido);
    assert.doesNotMatch(src("avaliacao.html"), proibido);
  });
});

describe("Regras: indicação e créditos", () => {
  it("código curto, sem letras confusas, e link de cadastro com o código", () => {
    let i = 0;
    const seq = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.99];
    const c = gerarCodigoIndicacao(() => seq[i++ % seq.length]);
    assert.equal(c.length, 7);
    assert.ok(codigoIndicacaoValido(c));
    assert.doesNotMatch(c, /[01OIL]/);
    assert.ok(!codigoIndicacaoValido("abc"));
    assert.equal(linkIndicacao("https://app.x/", ORG, "abc2345"), `https://app.x/cadastro.html?org=${ORG}&ind=ABC2345`);
    assert.match(textoWhatsIndicacao({ clinica: "Bella", url: "U", beneficioAmiga: "10% de desconto" }), /10% de desconto.*U$/);
  });

  it("conversão gera crédito para quem indicou e, se configurado, para a amiga", () => {
    const l = creditosDaConversao(CONFIG_ON, { indicadorId: "a", indicadaId: "b", indicacaoId: "i" });
    assert.deepEqual(l.map((x) => [x.client_id, x.motivo, x.tipo, x.valor]), [["a", "indicou", "valor", 50], ["b", "foi_indicada", "percentual", 10]]);
    assert.equal(creditosDaConversao({ ...CONFIG_ON, amiga_tipo: null }, { indicadorId: "a", indicadaId: "b", indicacaoId: "i" }).length, 1);
    assert.equal(textoRecompensa("valor", 50, (v) => `R$ ${v}`), "R$ 50 de crédito");
    assert.equal(textoRecompensa("percentual", 10), "10% de desconto");
    assert.equal(textoRecompensa(null, 10), "");
  });

  it("aplica % primeiro e depois o crédito em dinheiro, sem ficar negativo", () => {
    const creditos = [
      { id: "v1", tipo: "valor", saldo: 50, status: "aberto", created_at: "1" },
      { id: "p1", tipo: "percentual", saldo: 10, status: "aberto" },
      { id: "v2", tipo: "valor", saldo: 100, status: "usado" },
    ];
    const r = aplicarCreditosNaBaixa(200, creditos);
    assert.equal(r.desconto, 70); // 10% de 200 = 20, depois 50
    assert.equal(r.valor, 130);
    const pequeno = aplicarCreditosNaBaixa(30, [{ id: "v1", tipo: "valor", saldo: 50, status: "aberto" }]);
    assert.deepEqual([pequeno.valor, pequeno.desconto, pequeno.usos[0].zera], [0, 30, false]);
    assert.deepEqual(saldoDepoisDoUso({ tipo: "valor", saldo: 50 }, 30), { saldo: 20, status: "aberto" });
    assert.deepEqual(saldoDepoisDoUso({ tipo: "percentual", saldo: 10 }, 5), { saldo: 0, status: "usado" });
    assert.equal(resumoCreditos(creditos).valor, 50);
  });

  it("painel de indicações: ranking, convertidas e créditos em aberto", () => {
    const p = painelIndicacoes({
      indicacoes: [
        { indicador_client_id: "a", status: "convertida" },
        { indicador_client_id: "a", status: "cadastrada" },
        { indicador_client_id: "b", status: "convertida" },
        { indicador_client_id: "b", status: "convertida" },
        { indicador_client_id: "c", status: "cancelada" },
      ],
      creditos: [{ tipo: "valor", saldo: 50, status: "aberto" }, { tipo: "percentual", saldo: 10, status: "aberto" }, { tipo: "valor", saldo: 0, status: "usado" }],
      nomes: { a: "Ana", b: "Bia" },
    });
    assert.deepEqual(p.ranking.map((r) => r.nome), ["Bia", "Ana"]);
    assert.equal(p.total, 4);
    assert.equal(p.convertidas, 3);
    assert.equal(p.creditosAbertosValor, 50);
    assert.equal(p.creditosAbertos, 2);
  });
});

/* =========================================================
   Servidor (banco em memória)
========================================================= */

describe("Pesquisa de satisfação no servidor", () => {
  it("baixa agenda a pesquisa; segunda baixa dentro do intervalo não pede de novo", async () => {
    const b = cenario();
    const r1 = await aposBaixa(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", agora: AGORA });
    assert.equal(r1.pesquisa.agendada, true);
    assert.equal(b.db.pesquisas_satisfacao[0].enviar_apos, "2026-12-10T18:00:00.000Z");
    assert.ok(tokenValido(b.db.pesquisas_satisfacao[0].token));
    const r2 = await aposBaixa(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_2", agora: new Date("2026-12-20T15:00:00Z") });
    assert.equal(r2.pesquisa.agendada, false);
    assert.equal(r2.pesquisa.motivo, "pedido_recente");
    const r3 = await aposBaixa(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", agora: AGORA });
    assert.equal(r3.pesquisa.motivo, "ja_existe");
  });

  it("pesquisa desligada não agenda nada", async () => {
    const b = cenario({ config: { ...CONFIG_ON, pesquisa_ativa: false } });
    const r = await aposBaixa(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", agora: AGORA });
    assert.equal(r.pesquisa.agendada, false);
    assert.equal(b.db.pesquisas_satisfacao.length, 0);
  });

  it("robô: manda pelo aviso no celular; sem aviso, pelo WhatsApp; em silêncio, não insiste", async () => {
    const b = cenario();
    await aposBaixa(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", agora: AGORA });
    await aposBaixa(b, { orgId: ORG, clientId: "cli_bia", agendaId: "ag_2", agora: AGORA });
    // Antes da hora: nada sai.
    let r = await enviarPesquisasPendentes(b, { agora: AGORA, baseUrl: "https://app", enviarPush: async () => ({ enviados: 1 }) });
    assert.equal(r.enviadas, 0);

    const depois = new Date("2026-12-11T11:00:00Z");
    const zap = [];
    b.db.client_events.push({ org_id: ORG, client_id: "cli_bia", event_type: "whatsapp_silencio", description: "whatsapp_silencio:2026-12-20", created_at: "2026-12-10T12:00:00Z" });
    r = await enviarPesquisasPendentes(b, {
      agora: depois,
      baseUrl: "https://app",
      enviarPush: async (_a, { clientId }) => ({ enviados: clientId === "cli_ana" ? 0 : 0 }),
      conexaoDaClinica: async () => ({ ativo: true, usadas: 0 }),
      decisaoWhats: ({ emSilencio }) => ({ enviar: !emSilencio }),
      enviarWhats: async (x) => { zap.push(x); return { sent: true }; },
    });
    assert.equal(r.enviadas, 1);
    assert.equal(r.sem_canal, 1);
    assert.equal(zap.length, 1);
    assert.equal(zap[0].para, "5511988887777");
    assert.equal(zap[0].nome, "Ana");
    const ana = b.db.pesquisas_satisfacao.find((p) => p.client_id === "cli_ana");
    const bia = b.db.pesquisas_satisfacao.find((p) => p.client_id === "cli_bia");
    assert.equal(ana.status, "enviada");
    assert.equal(ana.canal, "whatsapp");
    assert.equal(bia.status, "sem_canal");
  });

  it("aviso no celular chega: não gasta WhatsApp", async () => {
    const b = cenario();
    await aposBaixa(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", agora: AGORA });
    let avisos = [];
    const r = await enviarPesquisasPendentes(b, {
      agora: new Date("2026-12-11T11:00:00Z"),
      baseUrl: "https://app",
      enviarPush: async (_a, { aviso }) => { avisos.push(aviso); return { enviados: 1 }; },
      enviarWhats: async () => { throw new Error("não devia"); },
    });
    assert.equal(r.enviadas, 1);
    assert.match(avisos[0].url, /^https:\/\/app\/avaliacao\.html\?t=/);
    assert.equal(b.db.pesquisas_satisfacao[0].canal, "push");
  });

  it("nota 5: Google em destaque e clique contado; nota 2: reclamação aberta e aviso à clínica", async () => {
    const b = cenario();
    await aposBaixa(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", agora: AGORA });
    await aposBaixa(b, { orgId: ORG, clientId: "cli_bia", agendaId: "ag_2", agora: AGORA });
    const [pa, pb] = b.db.pesquisas_satisfacao;

    const v = await verPesquisa(b, pa.token);
    assert.equal(v.nome, "Ana");
    assert.equal(v.clinica, "Clínica Bella");
    assert.equal(v.google_url, "https://g.page/r/abc123/review");

    const r5 = await responderPesquisa(b, pa.token, { nota: 5 });
    assert.equal(r5.destino.destaqueGoogle, true);
    assert.equal(pa.reclamacao_status, undefined);
    await marcarIdaAoGoogle(b, pa.token);
    assert.ok(pa.clicou_google_em);

    const r2 = await responderPesquisa(b, pb.token, { nota: 2, comentario: "Esperei 40 minutos." });
    assert.equal(r2.destino.reclamacao, true);
    assert.equal(r2.google_url, "https://g.page/r/abc123/review"); // não esconde o Google
    assert.equal(pb.reclamacao_status, "aberta");
    assert.equal(b.db.notificacoes.length, 1);
    assert.match(b.db.notificacoes[0].mensagem, /nota 2 de 5.*Esperei 40 minutos/);

    const p = await painel(b, ORG, { agora: AGORA });
    assert.equal(p.avaliacoes.media, 3.5);
    assert.equal(p.avaliacoes.foramGoogle, 1);
    assert.equal(p.reclamacoes.length, 1);
    assert.equal(p.reclamacoes[0].nome, "Bia Lima");

    await resolverReclamacao(b, { orgId: ORG, pesquisaId: pb.id, userId: "u1", nota: "Liguei e remarquei." });
    assert.equal(pb.reclamacao_status, "resolvida");
    assert.equal((await painel(b, ORG, { agora: AGORA })).reclamacoes.length, 0);
  });

  it("link inválido ou desconhecido não abre nada", async () => {
    const b = cenario();
    assert.equal((await verPesquisa(b, "curto")).ok, false);
    assert.equal((await verPesquisa(b, "x".repeat(24))).ok, false);
    assert.equal((await responderPesquisa(b, "x".repeat(24), { nota: 5 })).ok, false);
  });

  it("botão da agenda: link no clique; pedido recente pergunta antes", async () => {
    const b = cenario();
    const r = await pesquisaNoClique(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", baseUrl: "https://app", agora: AGORA });
    assert.equal(r.ok, true);
    assert.match(r.url, /^https:\/\/app\/avaliacao\.html\?t=/);
    assert.equal(b.db.pesquisas_satisfacao[0].canal, "clique");
    const r2 = await pesquisaNoClique(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_9", baseUrl: "https://app", agora: AGORA });
    assert.equal(r2.motivo, "pedido_recente");
    const r3 = await pesquisaNoClique(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_9", forcar: true, baseUrl: "https://app", agora: AGORA });
    assert.equal(r3.ok, true);
    // Mesmo atendimento: reaproveita a pesquisa, não cria outra.
    const r4 = await pesquisaNoClique(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_1", baseUrl: "https://app", agora: AGORA });
    assert.equal(r4.reaproveitada, true);
    assert.equal(b.db.pesquisas_satisfacao.length, 2);
  });

  it("salvar configuração confere o link do Google", async () => {
    const b = cenario({ config: null });
    assert.equal((await salvarConfig(b, ORG, { ...CONFIG_ON, google_review_url: "https://golpe.com/x" })).motivo, "link_google");
    const r = await salvarConfig(b, ORG, { ...CONFIG_ON, google_review_url: "https://g.page/r/novo/review" });
    assert.equal(r.ok, true);
    assert.equal(b.db.organizations[0].google_review_url, "https://g.page/r/novo/review");
    assert.equal(b.db.avaliacao_indicacao_config[0].indicador_valor, 50);
  });
});

describe("Indicação no servidor", () => {
  async function amigaCadastrada(b, { codigo }) {
    // create_public_pre_cadastro criou a ficha da amiga pelo link.
    b.db.clients.push({ id: "cli_carla", org_id: ORG, name: "Carla Dias", phone: "11966665555", cadastro_origem: "link", state: "pre_cadastro", created_at: new Date(AGORA.getTime() - 60000).toISOString() });
    return registrarIndicacaoCadastro(b, { orgId: ORG, codigo, telefone: "(11) 96666-5555", agora: AGORA });
  }

  it("código da paciente, página de cadastro e registro da amiga com origem indicação", async () => {
    const b = cenario();
    const { codigo } = await codigoDaPaciente(b, ORG, "cli_ana");
    assert.ok(codigoIndicacaoValido(codigo));
    assert.equal((await codigoDaPaciente(b, ORG, "cli_ana")).codigo, codigo); // não troca

    const ver = await verIndicacaoPublica(b, { orgId: ORG, codigo });
    assert.equal(ver.indicada_por, "Ana");
    assert.match(ver.beneficio_amiga, /10% de desconto/);

    const r = await amigaCadastrada(b, { codigo });
    assert.equal(r.registrada, true);
    assert.equal(b.db.indicacoes[0].indicador_client_id, "cli_ana");
    assert.equal(b.db.indicacoes[0].status, "cadastrada");
    const ev = b.db.client_events.find((e) => e.client_id === "cli_carla");
    assert.equal(ev.description, "lead_origem:indicacao");
    assert.equal(ev.metadata.indicada_por_nome, "Ana Souza");
    assert.match(b.db.notificacoes[0].mensagem, /Carla Dias.*Ana Souza/);

    // A mesma amiga não conta duas vezes.
    await registrarIndicacaoCadastro(b, { orgId: ORG, codigo, telefone: "11966665555", agora: AGORA });
    assert.equal(b.db.indicacoes.length, 1);
  });

  it("paciente antiga ou a própria indicadora não viram indicação", async () => {
    const b = cenario();
    const { codigo } = await codigoDaPaciente(b, ORG, "cli_ana");
    assert.equal((await registrarIndicacaoCadastro(b, { orgId: ORG, codigo, telefone: "11977776666", agora: AGORA })).registrada, false); // Bia já era paciente
    assert.equal((await registrarIndicacaoCadastro(b, { orgId: ORG, codigo: "ZZZZZZZ", telefone: "11977776666", agora: AGORA })).registrada, false);
    assert.equal(b.db.indicacoes.length, 0);
  });

  it("indicação desligada: link não mostra nada e não registra", async () => {
    const b = cenario({ config: { ...CONFIG_ON, indicacao_ativa: false } });
    b.db.clients[0].indicacao_codigo = "ABCDEFG";
    assert.equal((await verIndicacaoPublica(b, { orgId: ORG, codigo: "ABCDEFG" })).ok, false);
    assert.equal((await amigaCadastrada(b, { codigo: "ABCDEFG" })).registrada, false);
  });

  it("1º atendimento com baixa converte e cria créditos; usar na baixa desconta uma vez só", async () => {
    const b = cenario();
    const { codigo } = await codigoDaPaciente(b, ORG, "cli_ana");
    await amigaCadastrada(b, { codigo });
    const pushes = [];
    const r = await aposBaixa(b, { orgId: ORG, clientId: "cli_carla", agendaId: "ag_c1", agora: AGORA, enviarPush: async (_a, x) => { pushes.push(x); return { enviados: 1 }; } });
    assert.equal(r.indicacao.convertida, true);
    assert.equal(r.indicacao.creditos, 2);
    assert.equal(b.db.indicacoes[0].status, "convertida");
    assert.equal(pushes[0].clientId, "cli_ana");
    assert.match(pushes[0].aviso.body, /R\$\s?50,00 de crédito/);
    assert.ok(b.db.notificacoes.some((n) => n.titulo === "Indicação convertida"));

    // Segunda baixa da amiga: não converte de novo.
    const r2 = await aposBaixa(b, { orgId: ORG, clientId: "cli_carla", agendaId: "ag_c2", agora: AGORA });
    assert.equal(r2.indicacao.convertida, false);
    assert.equal(b.db.creditos_paciente.length, 2);

    const ficha = await fichaIndicacao(b, ORG, "cli_ana");
    assert.equal(ficha.resumo.valor, 50);
    assert.equal(ficha.indicou, 1);
    assert.equal(ficha.convertidas, 1);
    const fichaAmiga = await fichaIndicacao(b, ORG, "cli_carla");
    assert.equal(fichaAmiga.indicada_por.nome, "Ana Souza");
    assert.equal(fichaAmiga.resumo.percentual, 10);

    // Ana usa R$ 30 numa baixa de R$ 30; sobra R$ 20.
    const u1 = await usarCreditos(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_a1", valor: 30 });
    assert.equal(u1.desconto, 30);
    const cAna = b.db.creditos_paciente.find((c) => c.client_id === "cli_ana");
    assert.deepEqual([cAna.saldo, cAna.status], [20, "aberto"]);
    // Baixa dada de novo: não gasta outra vez.
    const u2 = await usarCreditos(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_a1", valor: 30 });
    assert.equal(u2.ja_usado, true);
    assert.equal(cAna.saldo, 20);
    // Próxima baixa usa o resto.
    await usarCreditos(b, { orgId: ORG, clientId: "cli_ana", agendaId: "ag_a2", valor: 200 });
    assert.deepEqual([cAna.saldo, cAna.status], [0, "usado"]);

    const portal = await indicacaoDaPaciente(b, { orgId: ORG, clientId: "cli_ana" });
    assert.equal(portal.codigo, codigo);
    assert.equal(portal.indicacoes[0].nome, "Carla");
    assert.equal(portal.indicacoes[0].status, "convertida");
    assert.equal(portal.creditos.valor, 0);

    const p = await painel(b, ORG, { agora: AGORA });
    assert.equal(p.indicacoes.convertidas, 1);
    assert.equal(p.indicacoes.ranking[0].nome, "Ana Souza");
    assert.equal(p.creditos_abertos.length, 1); // o 10% da Carla
  });

  it("recompensa nunca depende da nota", async () => {
    const lib = src("lib/avaliacoes-indicacao.js");
    // Nenhuma função de crédito lê a nota da pesquisa.
    for (const fn of ["converterIndicacao", "usarCreditos", "creditosDaPaciente"]) {
      const corpo = lib.slice(lib.indexOf(`function ${fn}`), lib.indexOf("\n}\n", lib.indexOf(`function ${fn}`)));
      assert.doesNotMatch(corpo, /nota|pesquisas_satisfacao|clicou_google/, fn);
    }
    const utils = src("js/utils/avaliacoes-indicacao.js");
    const conv = utils.slice(utils.indexOf("function creditosDaConversao"), utils.indexOf("\n}\n", utils.indexOf("function creditosDaConversao")));
    assert.doesNotMatch(conv, /nota/);
  });
});

/* =========================================================
   Ligações nas telas, rotas e SQL
========================================================= */

describe("Ligações", () => {
  it("SQL colar + migration com tabelas, índices únicos e leitura por clínica", () => {
    const sql = src("supabase/supabase-avaliacoes-indicacao-colar.sql");
    for (const t of ["avaliacao_indicacao_config", "pesquisas_satisfacao", "indicacoes", "creditos_paciente", "creditos_usos"]) {
      assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${t}`));
      assert.match(sql, new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY`));
    }
    assert.match(sql, /uq_indicacoes_indicada/);
    assert.match(sql, /uq_creditos_usos_agenda/);
    assert.match(sql, /uq_pesquisas_satisfacao_agenda/);
    assert.match(sql, /indicacao_codigo/);
    const mig = src("supabase/migrations/20261214100000_avaliacoes_indicacao.sql");
    assert.ok(mig.includes("supabase/supabase-avaliacoes-indicacao-colar.sql"));
  });

  it("rotas no servidor e robô diário", () => {
    const s = src("server.js");
    for (const r of ["/api/avaliacoes", "/api/avaliacao-publica", "/api/indicacao-publica", "/api/indicacao-portal"]) assert.ok(s.includes(`"${r}"`), r);
    const l = src("routes/lembretes-auto.js");
    assert.match(l, /enviarPesquisasPendentes/);
    assert.match(l, /mensagemPesquisa/);
  });

  it("modelo de WhatsApp da pesquisa com botão para a página", () => {
    const m = mensagemPesquisa({ para: "5511999999999", nome: "Ana", clinica: "Bella", token: "tok" });
    assert.equal(m.template.name, MODELOS.pesquisa);
    assert.equal(m.template.components[1].parameters[0].text, "tok");
    const def = definicoesModelos("https://app").find((x) => x.name === MODELOS.pesquisa);
    assert.match(def.components[1].buttons[0].url, /avaliacao\.html\?t=\{\{1\}\}$/);
  });

  it("agenda: crédito na baixa, pesquisa depois da baixa, botão usa a pesquisa", () => {
    const a = src("js/views/agenda.views.js");
    assert.match(a, /id="finUsarCredito"/);
    const regra = src("js/utils/finalizar-atendimento.js");
    assert.match(src("lib/finalizar-atendimento.js"), /usarCreditos\(admin, \{/);
    assert.match(a, /aposBaixaAvaliacoes\(item\)/);
    assert.match(a, /pedirAvaliacaoNoClique\(item\)/);
    // O crédito entra antes do sinal.
    assert.ok(regra.indexOf("aplicarCreditosNaBaixa(depoisClube") < regra.indexOf("restanteNaBaixa(depoisVale, sinal)"));
  });

  it("ficha, Empresa, portal e cadastro ligados", () => {
    assert.match(src("js/views/cliente-perfil.views.js"), /montarIndicacaoFicha/);
    assert.match(src("js/views/empresa.views.js"), /montarAvaliacoesIndicacao/);
    assert.match(src("dashboard.html"), /id="empresaAvaliacoes"/);
    assert.match(src("js/Client/portal.js"), /indicacao\.client\.js/);
    assert.match(src("js/Client/dashboard.client.js"), /botaoIndicacaoNoPainel/);
    const cad = src("js/public/cadastro.js");
    assert.match(cad, /get\("ind"\)/);
    assert.match(cad, /indicacaoApi\("registrar"/);
    // Compartilhar é no clique, pelo WhatsApp da própria paciente.
    assert.match(src("js/Client/indicacao.client.js"), /wa\.me\/\?text=/);
  });

  it("textos das telas novas têm tradução", async () => {
    const textos = (await import("../js/i18n/textos.js")).default;
    const pt = new Set(textos.map((l) => l[0]));
    for (const f of ["js/public/avaliacao.js", "js/views/avaliacoes-indicacao.views.js", "js/Client/indicacao.client.js"]) {
      for (const m of src(f).matchAll(/\bt\("((?:[^"\\]|\\.)+)"/g)) {
        const s = JSON.parse(`"${m[1]}"`);
        if (/^[./]/.test(s) || s.length < 2) continue;
        assert.ok(pt.has(s), `${f}: sem tradução "${s}"`);
      }
    }
  });
});
