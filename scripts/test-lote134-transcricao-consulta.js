/**
 * Lote 134 — Transcrição da consulta por IA.
 * Banco em memória, transcrição e IA simuladas: nada sai para a internet.
 * Regras: consentimento (pode recusar), áudio não guardado, plano Com IA + usos do mês,
 * nada inventado, nada no prontuário sem aprovação, marca "revisado por <nome>".
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAMPOS_RASCUNHO,
  FEATURE_TRANSCRICAO,
  MINUTOS_PADRAO,
  MINUTOS_TETO,
  TIPO_EVOLUCAO_IA,
  VERSAO_CONSENTIMENTO_GRAVACAO,
  audioCabe,
  codigosDeLote,
  instrucaoRascunho,
  marcaRevisao,
  minutosMaximos,
  montarTextoEvolucao,
  normalizarConsentimento,
  normalizarRascunho,
  payloadEvolucaoProntuario,
  podarLotesInventados,
  rascunhoTemConteudo,
  tituloEvolucaoIaNaLinha,
} from "../js/utils/transcricao-consulta.js";
import { CONSENTIMENTO_IA_GRAVACAO, AVISO_IA_GRAVACAO_CLINICA } from "../js/utils/avisos-legais.js";
import { montarLinhaDoTempo } from "../js/utils/linha-tempo.js";
import {
  FEATURE_AUDIO,
  TranscricaoErro,
  aprovarTranscricao,
  descartarTranscricao,
  pendentesDaPaciente,
  registrarConsentimento,
  transcreverConsulta,
  usosIaNoMes,
} from "../lib/transcricao-consulta.js";
import { estimarCustoTranscricao, transcreverAudio } from "../ai/core/transcribe.js";
import handler, { audioHandler } from "../routes/transcricao-consulta.js";
import textos from "../js/i18n/textos.js";
import { t } from "../js/i18n/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* ---------- Banco em memória ---------- */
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
      update(row) { op = "update"; dados = row; return q; },
      eq(c, v) { filtros.push((r) => r[c] === v); return q; },
      gte(c, v) { filtros.push((r) => r[c] != null && r[c] >= v); return q; },
      order() { return q; },
      limit(n) { limite = n; return q; },
      async maybeSingle() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      async single() { const r = await q.run(); return { data: r.data[0] || null, error: r.error }; },
      then(ok, err) { return q.run().then(ok, err); },
      async run() {
        const alvo = db[nome].filter((r) => filtros.every((f) => f(r)));
        if (op === "insert") {
          const linhas = (Array.isArray(dados) ? dados : [dados]).map((r) => ({ id: r.id || `${nome}_${++seq}`, created_at: new Date().toISOString(), ...r }));
          db[nome].push(...linhas);
          return { data: linhas, error: null };
        }
        if (op === "update") {
          alvo.forEach((r) => Object.assign(r, dados));
          return { data: alvo, error: null };
        }
        return { data: limite ? alvo.slice(0, limite) : alvo, error: null };
      },
    };
    return q;
  };
  return { db, from };
}

const ORG = "org_1";
const USER = { id: "user_1", email: "bia@clinica.test", user_metadata: {} };
const NOME = "Dra. Bia Ramos";
const TRANSCRICAO =
  "Paciente conta que as manchas na bochecha pioraram depois do verão. " +
  "Na avaliação vejo melasma leve nas duas maçãs do rosto. " +
  "Hoje fizemos peeling de ácido mandélico 30%, lote MD4471. " +
  "Use protetor solar fator 50 e reaplique de três em três horas. Volta em 30 dias.";

function cenario(extra = {}) {
  return bancoFalso({
    clients: [{ id: "cli_1", org_id: ORG, name: "Ana Souza" }],
    consulta_transcricoes: [],
    client_events: [],
    ai_usage_events: [],
    organizations: [{ id: ORG, idioma: "pt-BR", gravacao_minutos_max: null }],
    ...extra,
  });
}

/** IA simulada: registra as chamadas e devolve o que o teste quiser. */
function iaFalsa({ texto = TRANSCRICAO, rascunho, falhaRascunho = false } = {}) {
  const chamadas = { transcrever: [], perguntar: [] };
  return {
    chamadas,
    transcrever: async (o) => {
      chamadas.transcrever.push({ ...o, bytes: o.audio?.length, copia: Buffer.from(o.audio) });
      return { text: texto };
    },
    perguntar: async (o) => {
      chamadas.perguntar.push(o);
      if (falhaRascunho) throw new Error("IA fora do ar");
      return {
        content: JSON.stringify(
          rascunho ?? {
            queixa: "Manchas na bochecha pioraram depois do verão.",
            avaliacao: "Melasma leve nas maçãs do rosto.",
            procedimento: "Peeling de ácido mandélico 30%.",
            produtos_lotes: "Ácido mandélico 30% — lote MD4471\nToxina botulínica — lote ZZ9999",
            orientacoes: "Protetor solar FPS 50, reaplicar a cada 3 horas.",
            retorno: "",
          }
        ),
      };
    },
  };
}

const audioFalso = () => Buffer.from("audio-de-teste-".repeat(100));

async function consentir(admin, resposta = "aceito") {
  return registrarConsentimento(admin, { orgId: ORG, user: USER, nome: NOME, clientId: "cli_1", agendaId: "ag_1", resposta });
}

/* ---------- Regras puras ---------- */
describe("Transcrição — regras", () => {
  it("tempo máximo fica entre 1 e o teto; padrão 20 min", () => {
    assert.equal(MINUTOS_PADRAO, 20);
    assert.equal(minutosMaximos(null), 20);
    assert.equal(minutosMaximos("abc"), 20);
    assert.equal(minutosMaximos(0), 20);
    assert.equal(minutosMaximos(5), 5);
    assert.equal(minutosMaximos(500), MINUTOS_TETO);
    assert.equal(audioCabe(0), false);
    assert.equal(audioCabe(3_600_000), true, "30 min a 16 kbit/s cabe");
    assert.equal(audioCabe(10_000_000), false);
  });

  it("consentimento: só aceito ou recusado", () => {
    assert.equal(normalizarConsentimento("aceito"), "aceito");
    assert.equal(normalizarConsentimento("SIM"), "aceito");
    assert.equal(normalizarConsentimento("recusado"), "recusado");
    assert.equal(normalizarConsentimento("não"), "recusado");
    assert.equal(normalizarConsentimento(""), null);
    assert.equal(normalizarConsentimento("talvez"), null);
  });

  it("rascunho: só os seis campos; o que não foi dito fica em branco", () => {
    const r = normalizarRascunho(
      { queixa: "  Manchas  ", avaliacao: "Não mencionado", retorno: "N/A", procedimento: null, extra: "sai", orientacoes: "—" },
      TRANSCRICAO
    );
    assert.deepEqual(Object.keys(r).sort(), CAMPOS_RASCUNHO.map(([k]) => k).sort());
    assert.equal(r.queixa, "Manchas");
    assert.equal(r.avaliacao, "");
    assert.equal(r.retorno, "");
    assert.equal(r.procedimento, "");
    assert.equal(r.orientacoes, "");
    assert.equal(r.extra, undefined);
  });

  it("rascunho sem transcrição: tudo em branco (nada a inventar); JSON quebrado não derruba", () => {
    const r = normalizarRascunho({ queixa: "Acne" }, "");
    assert.ok(Object.values(r).every((v) => v === ""));
    assert.ok(Object.values(normalizarRascunho("{quebrado", TRANSCRICAO)).every((v) => v === ""));
  });

  it("lote que não foi dito na conversa sai do rascunho", () => {
    assert.deepEqual(codigosDeLote("lote MD4471 e L-2291; sem número"), ["MD4471", "L-2291"]);
    const p = podarLotesInventados("Mandélico — lote MD4471\nToxina — lote ZZ9999\nProtetor solar", TRANSCRICAO);
    assert.equal(p, "Mandélico — lote MD4471\nProtetor solar");
    assert.equal(podarLotesInventados("Lote md-4471", "falei lote MD 4471"), "Lote md-4471", "acha o lote com espaço ou traço");
  });

  it("texto da evolução: só campos preenchidos, com rótulo", () => {
    const txt = montarTextoEvolucao({ queixa: "Manchas", avaliacao: "", retorno: "30 dias" });
    assert.equal(txt, "Queixa: Manchas\nRetorno sugerido: 30 dias");
    assert.equal(rascunhoTemConteudo({ queixa: "  " }), false);
    assert.equal(rascunhoTemConteudo({ orientacoes: "FPS 50" }), true);
  });

  it("evento do prontuário leva a marca de revisão e o título na linha do tempo", () => {
    const ev = payloadEvolucaoProntuario({ campos: { queixa: "Manchas" }, transcricaoId: "tr_1", agendaId: "ag_1", revisadoPor: "u1", revisadoPorNome: NOME });
    assert.equal(ev.event_type, TIPO_EVOLUCAO_IA);
    assert.equal(ev.metadata.marca, "Rascunho de IA revisado por Dra. Bia Ramos");
    assert.equal(ev.metadata.origem, "transcricao_ia");
    assert.equal(ev.metadata.agenda_id, "ag_1");
    assert.equal(payloadEvolucaoProntuario({ campos: {} }), null, "em branco não grava");
    assert.equal(marcaRevisao(""), "Rascunho de IA revisado por profissional da clínica");
    assert.equal(tituloEvolucaoIaNaLinha("outro"), "");
    const linha = montarLinhaDoTempo({ events: [{ ...ev, event_date: "2026-12-10", created_by_client: false }] });
    assert.equal(linha.length, 1);
    assert.equal(linha[0].titulo, "Evolução da consulta · rascunho de IA revisado por Dra. Bia Ramos");
    assert.equal(linha[0].detalhe, "Queixa: Manchas");
  });

  it("instrução da IA proíbe inventar e pede campo vazio", () => {
    const i = instrucaoRascunho();
    assert.match(i, /SOMENTE o que foi dito/);
    assert.match(i, /string vazia/);
    assert.match(i, /Não diagnostique/);
    assert.match(instrucaoRascunho("es"), /espanhol/);
  });
});

/* ---------- Fluxo com banco ---------- */
describe("Transcrição — fluxo", () => {
  it("paciente recusa: fica registrado e nada vai para a IA", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    const r = await consentir(admin, "recusado");
    assert.equal(r.status, "recusada");
    const linha = admin.db.consulta_transcricoes[0];
    assert.equal(linha.consentimento, "recusado");
    assert.equal(linha.gravado_por, USER.id);
    assert.equal(linha.gravado_por_nome, NOME);
    assert.equal(linha.consentimento_versao, VERSAO_CONSENTIMENTO_GRAVACAO);
    assert.ok(linha.consentimento_em);
    await assert.rejects(
      transcreverConsulta(admin, { orgId: ORG, user: USER, id: r.id, audio: audioFalso(), duracaoSeg: 60, ia }),
      (e) => e instanceof TranscricaoErro && e.status === 403 && e.motivo === "recusado"
    );
    assert.equal(ia.chamadas.transcrever.length, 0);
    assert.equal(ia.chamadas.perguntar.length, 0);
  });

  it("consentimento sem resposta ou de paciente de outra clínica não grava", async () => {
    const admin = cenario();
    await assert.rejects(consentir(admin, ""), (e) => e.status === 400);
    await assert.rejects(
      registrarConsentimento(admin, { orgId: "org_2", user: USER, clientId: "cli_1", resposta: "aceito" }),
      (e) => e.status === 404
    );
    assert.equal(admin.db.consulta_transcricoes.length, 0);
  });

  it("aceita → transcreve, monta rascunho, apaga o áudio e não grava no prontuário", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    const { id } = await consentir(admin);
    const audio = audioFalso();
    const r = await transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio, mime: "audio/webm", duracaoSeg: 125, ia });
    assert.equal(r.transcricao, TRANSCRICAO);
    assert.equal(r.rascunho.queixa, "Manchas na bochecha pioraram depois do verão.");
    assert.equal(r.rascunho.retorno, "", "retorno não veio da IA: fica em branco");
    assert.equal(r.rascunho.produtos_lotes, "Ácido mandélico 30% — lote MD4471", "lote inventado saiu");
    // A IA recebeu o áudio, com a feature do áudio (não conta uso à parte)
    assert.equal(ia.chamadas.transcrever[0].feature, FEATURE_AUDIO);
    assert.equal(ia.chamadas.transcrever[0].bytes, audioFalso().length);
    assert.equal(ia.chamadas.transcrever[0].idioma, "pt-BR");
    assert.equal(ia.chamadas.perguntar[0].feature, FEATURE_TRANSCRICAO);
    assert.match(ia.chamadas.perguntar[0].question, /MD4471/);
    // LGPD: áudio zerado na memória e nada de áudio no banco
    assert.ok(audio.every((b) => b === 0), "áudio apagado da memória");
    const linha = admin.db.consulta_transcricoes[0];
    assert.equal(linha.status, "transcrita");
    assert.equal(linha.audio_guardado, false);
    assert.equal(linha.duracao_seg, 125);
    assert.ok(!Object.keys(linha).some((k) => /audio/.test(k) && k !== "audio_guardado"));
    // Sem aprovação, nada no prontuário
    assert.equal(admin.db.client_events.length, 0);
    assert.equal((await pendentesDaPaciente(admin, { orgId: ORG, clientId: "cli_1" })).length, 1);
    // Não transcreve duas vezes
    await assert.rejects(
      transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: audioFalso(), duracaoSeg: 10, ia }),
      (e) => e.status === 409
    );
  });

  it("áudio apagado mesmo quando a transcrição falha", async () => {
    const admin = cenario();
    const { id } = await consentir(admin);
    const audio = audioFalso();
    await assert.rejects(
      transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio, duracaoSeg: 30, ia: iaFalsa({ texto: "   " }) }),
      (e) => e.status === 422
    );
    assert.ok(audio.every((b) => b === 0));
    assert.equal(admin.db.consulta_transcricoes[0].status, "consentida", "pode gravar de novo");
  });

  it("áudio vazio ou grande demais é recusado antes da IA", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    const { id } = await consentir(admin);
    await assert.rejects(transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: Buffer.alloc(0), duracaoSeg: 5, ia }), (e) => e.status === 413);
    await assert.rejects(transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: Buffer.alloc(5_000_000), duracaoSeg: 5, ia }), (e) => e.status === 413);
    assert.equal(ia.chamadas.transcrever.length, 0);
  });

  it("IA do rascunho fora do ar: guarda a transcrição com rascunho em branco", async () => {
    const admin = cenario();
    const { id } = await consentir(admin);
    const r = await transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: audioFalso(), duracaoSeg: 60, ia: iaFalsa({ falhaRascunho: true }) });
    assert.equal(r.transcricao, TRANSCRICAO);
    assert.ok(Object.values(r.rascunho).every((v) => v === ""));
  });

  it("aprovar: entra no prontuário com a marca; duas vezes não; em branco não", async () => {
    const admin = cenario();
    const { id } = await consentir(admin);
    await transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: audioFalso(), duracaoSeg: 60, ia: iaFalsa() });
    await assert.rejects(aprovarTranscricao(admin, { orgId: ORG, user: USER, nome: NOME, id, campos: { queixa: " " } }), (e) => e.status === 400);
    assert.equal(admin.db.client_events.length, 0);

    const campos = { queixa: "Manchas (editado)", orientacoes: "FPS 50", retorno: "30 dias" };
    const r = await aprovarTranscricao(admin, { orgId: ORG, user: USER, nome: NOME, id, campos });
    assert.equal(r.marca, "Rascunho de IA revisado por Dra. Bia Ramos");
    const ev = admin.db.client_events[0];
    assert.equal(ev.event_type, TIPO_EVOLUCAO_IA);
    assert.equal(ev.client_id, "cli_1");
    assert.equal(ev.org_id, ORG);
    assert.equal(ev.created_by_client, false);
    assert.equal(ev.description, "Queixa: Manchas (editado)\nOrientações: FPS 50\nRetorno sugerido: 30 dias");
    assert.equal(ev.metadata.revisado_por, USER.id);
    assert.equal(ev.metadata.agenda_id, "ag_1");
    const linha = admin.db.consulta_transcricoes[0];
    assert.equal(linha.status, "aprovada");
    assert.equal(linha.aprovado_por_nome, NOME);
    assert.equal(linha.client_event_id, ev.id);
    assert.equal(linha.texto_aprovado, ev.description);
    await assert.rejects(aprovarTranscricao(admin, { orgId: ORG, user: USER, nome: NOME, id, campos }), (e) => e.status === 409);
    assert.equal(admin.db.client_events.length, 1);
    await assert.rejects(descartarTranscricao(admin, { orgId: ORG, id }), (e) => e.status === 409);
  });

  it("descartar apaga transcrição e rascunho; nada no prontuário", async () => {
    const admin = cenario();
    const { id } = await consentir(admin);
    await transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: audioFalso(), duracaoSeg: 60, ia: iaFalsa() });
    await descartarTranscricao(admin, { orgId: ORG, id });
    const linha = admin.db.consulta_transcricoes[0];
    assert.equal(linha.status, "descartada");
    assert.equal(linha.transcricao, null);
    assert.equal(linha.rascunho, null);
    assert.equal(admin.db.client_events.length, 0);
    await assert.rejects(aprovarTranscricao(admin, { orgId: ORG, user: USER, nome: NOME, id, campos: { queixa: "x" } }), (e) => e.status === 409);
  });

  it("plano Essencial: barra antes de chamar a IA", async () => {
    const admin = cenario({ assinaturas_clinica: [{ org_id: ORG, plano: "essencial", status: "ativa" }] });
    const ia = iaFalsa();
    const { id } = await consentir(admin);
    await assert.rejects(
      transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: audioFalso(), duracaoSeg: 60, ia }),
      (e) => e.status === 403 && e.motivo === "plano"
    );
    assert.equal(ia.chamadas.transcrever.length, 0);
  });

  it("300 usos de IA no mês: barra; o áudio da gravação não conta como uso à parte", async () => {
    const agora = new Date();
    const mes = agora.toISOString();
    const usos = Array.from({ length: 300 }, (_, i) => ({ id: `u${i}`, org_id: ORG, feature: "copiloto", created_at: mes }));
    const admin = cenario({ assinaturas_clinica: [{ org_id: ORG, plano: "ia", status: "ativa" }], ai_usage_events: usos });
    const ia = iaFalsa();
    const { id } = await consentir(admin);
    await assert.rejects(
      transcreverConsulta(admin, { orgId: ORG, user: USER, id, audio: audioFalso(), duracaoSeg: 60, ia, agora }),
      (e) => e.status === 429 && e.motivo === "limite" && /300/.test(e.message)
    );
    assert.equal(ia.chamadas.transcrever.length, 0);

    const admin2 = cenario({
      ai_usage_events: [
        { org_id: ORG, feature: FEATURE_AUDIO, created_at: mes },
        { org_id: ORG, feature: FEATURE_TRANSCRICAO, created_at: mes },
        { org_id: ORG, feature: "copiloto", created_at: "2000-01-01T00:00:00.000Z" },
      ],
    });
    assert.equal(await usosIaNoMes(admin2, ORG, agora), 1);
  });
});

/* ---------- Camada oficial de IA: custo e teto ---------- */
describe("Transcrição — custo pela camada ai/core", () => {
  it("custo por minuto do modelo padrão (gpt-4o-mini-transcribe, US$ 0,003/min)", () => {
    assert.equal(estimarCustoTranscricao(600), 0.03);
    assert.equal(estimarCustoTranscricao(0), 0);
  });

  it("transcreverAudio usa o executor, manda idioma e devolve custo", async () => {
    let recebido;
    const r = await transcreverAudio({
      audio: Buffer.from("x"),
      mime: "audio/webm",
      duracaoSeg: 120,
      idioma: "es",
      orgId: "org_custo_teste",
      feature: FEATURE_AUDIO,
      executar: async (audio, opts) => {
        recebido = opts;
        return { text: "hola" };
      },
    });
    assert.equal(r.text, "hola");
    assert.equal(r.model, "gpt-4o-mini-transcribe");
    assert.equal(r.costUsd, 0.006);
    assert.equal(recebido.language, "es");
    assert.equal(recebido.model, "gpt-4o-mini-transcribe");
  });
});

/* ---------- Rotas (com dependências simuladas) ---------- */
function resFalso() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.end = () => res;
  res.setHeader = () => {};
  return res;
}

describe("Transcrição — rotas", () => {
  const auth = { user: USER, orgId: ORG };

  it("GET: tempo máximo da clínica e rascunhos pendentes", async () => {
    const admin = cenario();
    const res = resFalso();
    await handler({ method: "GET", query: { client_id: "cli_1" } }, res, { auth, admin });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.minutos_max, 20);
    assert.deepEqual(res.body.pendentes, []);
  });

  it("consentir → áudio → aprovar pela API", async () => {
    const admin = cenario({ profiles: [{ id: USER.id, nome: NOME }] });
    const ia = iaFalsa();
    let res = resFalso();
    await handler({ method: "POST", body: { acao: "consentir", client_id: "cli_1", resposta: "aceito" } }, res, { auth, admin });
    assert.equal(res.statusCode, 200);
    const id = res.body.id;
    assert.equal(admin.db.consulta_transcricoes[0].gravado_por_nome, NOME);

    res = resFalso();
    await audioHandler({ method: "POST", body: audioFalso(), query: { id, duracao: "90" }, headers: { "content-type": "audio/webm;codecs=opus" } }, res, { auth, admin, ia });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.transcricao, TRANSCRICAO);
    const rascunho = res.body.rascunho;

    res = resFalso();
    await handler({ method: "POST", body: { acao: "aprovar", id, campos: rascunho } }, res, { auth, admin });
    assert.equal(res.statusCode, 200);
    assert.equal(admin.db.client_events[0].metadata.marca, `Rascunho de IA revisado por ${NOME}`);
  });

  it("erros viram mensagem em português com o código certo", async () => {
    const admin = cenario();
    let res = resFalso();
    await handler({ method: "POST", body: { acao: "aprovar", id: "nao_existe", campos: {} } }, res, { auth, admin });
    assert.equal(res.statusCode, 404);
    assert.match(res.body.error, /não encontrada/);
    res = resFalso();
    await handler({ method: "POST", body: { acao: "xyz" } }, res, { auth, admin });
    assert.equal(res.statusCode, 400);
    res = resFalso();
    await audioHandler({ method: "POST", body: "texto", query: { id: "x" }, headers: {} }, res, { auth, admin, ia: iaFalsa() });
    assert.equal(res.statusCode, 404);
  });

  it("config: tempo máximo fica entre 1 e 30", async () => {
    const admin = cenario();
    const res = resFalso();
    await handler({ method: "POST", body: { acao: "config", minutos_max: 90 } }, res, { auth, admin });
    assert.equal(res.body.minutos_max, 30);
    assert.equal(admin.db.organizations[0].gravacao_minutos_max, 30);
  });
});

/* ---------- Telas, avisos, idiomas, banco ---------- */
describe("Transcrição — telas e entrega", () => {
  it("aviso de consentimento cita IA, apagar o áudio, revisão e recusa", () => {
    for (const re of [/inteligência artificial/, /apagado/, /fora do Brasil/, /sem uso para treinar/, /revisão da profissional/, /pode recusar/]) {
      assert.match(CONSENTIMENTO_IA_GRAVACAO, re);
    }
    assert.match(AVISO_IA_GRAVACAO_CLINICA, /Só vai para o prontuário depois que você aprovar/);
    assert.match(src("docs/LEGAL-IA-E-ASSINATURA.md"), /CFM 2\.454\/2026/);
    assert.match(src("docs/LEGAL-IA-E-ASSINATURA.md"), /CONSENTIMENTO_IA_GRAVACAO/);
  });

  it("tela usa os avisos legais, grava com MediaRecorder, pausa, para e tem tempo máximo", () => {
    const v = src("js/views/transcricao-consulta.views.js");
    assert.match(v, /CONSENTIMENTO_IA_GRAVACAO/);
    assert.match(v, /AVISO_IA_GRAVACAO_CLINICA/);
    assert.match(v, /new MediaRecorder/);
    assert.match(v, /rec\.pause\(\)/);
    assert.match(v, /rec\.resume\(\)/);
    assert.match(v, /g\.segundos >= max/);
    assert.match(v, /"recusado"/);
    assert.match(v, /data-sem-traducao/, "transcrição não passa pelo tradutor automático");
    assert.doesNotMatch(v, /localStorage|indexedDB|createObjectURL/, "áudio não fica no aparelho");
  });

  it("todo texto da tela passa pelo t() e tem tradução em espanhol e inglês", () => {
    const v = src("js/views/transcricao-consulta.views.js");
    const chaves = [...v.matchAll(/\bt\("((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
    chaves.push(CONSENTIMENTO_IA_GRAVACAO, AVISO_IA_GRAVACAO_CLINICA, ...CAMPOS_RASCUNHO.map(([, r]) => r));
    const mapa = new Map(textos.map(([pt, es, en]) => [pt, { es, en }]));
    const faltam = chaves.filter((k) => !mapa.get(k)?.es || !mapa.get(k)?.en);
    assert.deepEqual(faltam, []);
    assert.equal(t("Gravar consulta", undefined, "en"), "Record visit");
    assert.equal(t("Aprovar e salvar no prontuário", undefined, "es"), "Aprobar y guardar en la historia clínica");
  });

  it("botão na ficha (só com IA) e no atendimento da agenda", () => {
    const ficha = src("js/views/cliente-perfil.views.js");
    assert.match(ficha, /cachedCanIaAssist \? botaoGravarConsulta\(\)/);
    assert.match(ficha, /abrirGravacaoConsulta\(\{/);
    const agenda = src("js/views/agenda.views.js");
    assert.match(agenda, /agendaPanelBtnGravar/);
    assert.match(agenda, /abrirGravacaoConsulta\(\{ client: \{ id: clientId/);
  });

  it("servidor: rotas registradas, áudio cru com limite e permissão de IA", () => {
    const s = src("server.js");
    assert.match(s, /express\.raw\(\{ type: \(\) => true, limit: "5mb" \}\)/);
    assert.match(s, /"\/api\/transcricao-consulta"/);
    assert.match(s, /"\/api\/transcricao-consulta-audio"/);
    const r = src("routes/transcricao-consulta.js");
    assert.match(r, /permission: "ia:assist"/);
    assert.match(src("lib/transcricao-consulta.js"), /from "\.\.\/ai\/core\/index\.js"/, "IA só pela camada oficial");
    assert.doesNotMatch(src("lib/transcricao-consulta.js"), /from "openai"/);
  });

  it("banco: tabela com consentimento, sem coluna de áudio, leitura só da clínica", () => {
    const colar = src("supabase/supabase-transcricao-consulta-colar.sql");
    for (const c of ["CREATE TABLE IF NOT EXISTS public.consulta_transcricoes", "consentimento text NOT NULL", "consentimento_em timestamptz", "gravado_por uuid", "audio_guardado boolean NOT NULL DEFAULT false", "texto_aprovado text", "aprovado_por_nome text", "ENABLE ROW LEVEL SECURITY", "gravacao_minutos_max int"]) {
      assert.ok(colar.includes(c), c);
    }
    assert.doesNotMatch(colar, /audio_(url|path|base64|bytes)|bytea/);
    const mig = src("supabase/migrations/20261213100000_transcricao_consulta.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), colar);
    assert.match(src("supabase/migrations/README.md"), /20261213100000_transcricao_consulta\.sql/);
  });

  it("lote 134 está no npm test", () => {
    assert.match(JSON.parse(src("package.json")).scripts.test, /scripts\/test-lote134-transcricao-consulta\.js/);
  });
});

/* ---------- Travas da clínica para todas as IAs ---------- */
import { exigirLimitesDaClinica, IaLimiteErro, respostaLimiteIA } from "../ai/core/clinica.js";
import { checkOrgBudget, logUsageCusto } from "../lib/openai-cost.js";
import { BUDGET_USD_PER_ORG_PER_MONTH } from "../lib/openai-config.js";

describe("IA — travas da clínica (todas as IAs)", () => {
  const mes = new Date().toISOString();

  it("teto por clínica é US$ 5 e soma o gasto de todas as pessoas da clínica", () => {
    assert.equal(BUDGET_USD_PER_ORG_PER_MONTH, 5);
    const org = `org_teto_${Date.now()}`;
    assert.equal(checkOrgBudget(org).over, false);
    logUsageCusto({ userId: "pessoa_a", orgId: org, feature: "copiloto", model: "gpt-4o-mini", costUsd: 3 });
    logUsageCusto({ userId: "pessoa_b", orgId: org, feature: "copiloto", model: "gpt-4o-mini", costUsd: 2 });
    const t = checkOrgBudget(org);
    assert.equal(t.currentUsd, 5);
    assert.equal(t.over, true);
    // uso já marcado como "org:<id>" não conta duas vezes
    const org2 = `org_dobro_${Date.now()}`;
    logUsageCusto({ userId: `org:${org2}`, orgId: org2, feature: "x", model: "m", costUsd: 1 });
    assert.equal(checkOrgBudget(org2).currentUsd, 1);
  });

  it("passou do teto: barra com mensagem clara", async () => {
    const org = `org_teto2_${Date.now()}`;
    logUsageCusto({ userId: "p", orgId: org, feature: "copiloto", model: "m", costUsd: 6 });
    await assert.rejects(exigirLimitesDaClinica(org, { admin: cenario() }), (e) => e instanceof IaLimiteErro && e.motivo === "teto" && e.status === 429);
  });

  it("300 usos valem para qualquer IA; plano Essencial barra; dentro do limite libera", async () => {
    const usos = Array.from({ length: 300 }, (_, i) => ({ id: `c${i}`, org_id: ORG, feature: i % 2 ? "copiloto" : "marketing", created_at: mes }));
    await assert.rejects(exigirLimitesDaClinica(ORG, { admin: cenario({ ai_usage_events: usos }) }), (e) => e.motivo === "limite" && /300/.test(e.message));
    await assert.rejects(
      exigirLimitesDaClinica(ORG, { admin: cenario({ assinaturas_clinica: [{ org_id: ORG, plano: "essencial", status: "ativa" }] }) }),
      (e) => e.motivo === "plano" && e.status === 403
    );
    const ok = await exigirLimitesDaClinica(ORG, { admin: cenario({ ai_usage_events: usos.slice(0, 10) }) });
    assert.equal(ok.usados, 10);
    assert.equal(ok.limite, 300);
  });

  it("transcrição pela camada oficial também respeita as travas", async () => {
    const usos = Array.from({ length: 300 }, (_, i) => ({ id: `d${i}`, org_id: ORG, feature: "copiloto", created_at: mes }));
    let chamou = false;
    await assert.rejects(
      transcreverAudio({ audio: Buffer.from("x"), duracaoSeg: 60, orgId: ORG, feature: FEATURE_AUDIO, adminLimites: cenario({ ai_usage_events: usos }), executar: async () => { chamou = true; return { text: "x" }; } }),
      (e) => e.motivo === "limite"
    );
    assert.equal(chamou, false);
  });

  it("rotas respondem o limite com mensagem, não 'Erro interno'", () => {
    const res = resFalso();
    assert.equal(respostaLimiteIA(res, new IaLimiteErro("Acabou", "limite")), true);
    assert.equal(res.statusCode, 429);
    assert.deepEqual(res.body, { error: "Acabou", motivo: "limite" });
    assert.equal(respostaLimiteIA(resFalso(), new Error("outro")), false);
    assert.match(src("ai/core/index.js"), /await exigirLimitesDaClinica\(orgId\)/);
    for (const r of ["discussao-caso", "estoque", "estudo-caso-esclarecer", "estudo-caso-pergunta", "injetaveis-revisao", "marketing", "pele", "preco", "protocolo", "skincare"]) {
      assert.match(src(`routes/${r}.js`), /if \(respostaLimiteIA\(res, err\)\) return;/, r);
    }
    assert.match(src("routes/copiloto.js"), /err\?\.limiteIA/);
  });
});
