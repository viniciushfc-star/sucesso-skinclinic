/**
 * Lote 168 — robô: áudio, sugestão de resposta, cancelamento com aprovação e tempo de resposta.
 * Banco, Meta e IA simulados: nenhum teste sai para a internet.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MSG_HUMANO, MSG_SO_TEXTO, agendaDoPedido, medirAtendimento, motivoCancelar } from "../lib/robo-regras.js";
import { executarAcao, processarAvisoMeta, proximoHorarioDaPaciente, sugerirResposta, tratarMensagem } from "../lib/robo-atendimento.js";
import { baixarAudio } from "../lib/whatsapp-clinica.js";
import { duracaoCurta, esperandoHa, motivoLegivel, ordenarConversas } from "../js/utils/robo-tela.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const ORG = "00000000-0000-0000-0000-00000000000a";
const TEL = "5511988887777";
const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/* ---------- Supabase de mentira (o mesmo do lote 130) ---------- */
const UNICOS = { whatsapp_mensagens: ["meta_id"], whatsapp_conversas: ["org_id", "telefone"], robo_exemplos: ["org_id", "assinatura"] };
function bancoFalso(inicial = {}) {
  const t = JSON.parse(JSON.stringify(inicial));
  const rpcs = [];
  let seq = 0;
  const tabela = (n) => (t[n] ||= []);
  function q(nome) {
    const f = [];
    let ordem = null;
    let lim = null;
    let op = { tipo: "select" };
    let head = false;
    const api = {
      select(_c, o) {
        if (op.tipo === "select") head = !!o?.head;
        op.retorna = true;
        return api;
      },
      eq: (k, v) => (f.push((r) => r[k] === v), api),
      neq: (k, v) => (f.push((r) => r[k] !== v), api),
      gte: (k, v) => (f.push((r) => String(r[k]) >= String(v)), api),
      in: (k, vs) => (f.push((r) => vs.includes(r[k])), api),
      is: (k, v) => (f.push((r) => (r[k] ?? null) === v), api),
      not: () => api,
      ilike: () => api,
      order: (k, o) => ((ordem = { k, asc: o?.ascending !== false }), api),
      limit: (n) => ((lim = n), api),
      insert: (row) => ((op = { tipo: "insert", row }), api),
      update: (row) => ((op = { tipo: "update", row }), api),
      upsert: (row) => ((op = { tipo: "upsert", row }), api),
      delete: () => ((op = { tipo: "delete" }), api),
      maybeSingle: () => run(true),
      single: () => run(true),
      then: (ok, err) => run(false).then(ok, err),
    };
    async function run(um) {
      const rows = tabela(nome);
      if (op.tipo === "insert") {
        const row = { id: `id-${++seq}`, created_at: new Date(Date.now() + seq).toISOString(), ...op.row };
        const u = UNICOS[nome];
        if (u && u.every((k) => row[k] != null) && rows.some((r) => u.every((k) => r[k] === row[k]))) return { data: null, error: { code: "23505", message: "duplicate" } };
        rows.push(row);
        return { data: row, error: null };
      }
      if (op.tipo === "upsert") {
        const i = rows.findIndex((r) => r.org_id === op.row.org_id);
        if (i >= 0) Object.assign(rows[i], op.row);
        else rows.push({ ...op.row });
        return { data: null, error: null };
      }
      let sel = rows.filter((r) => f.every((fn) => fn(r)));
      if (op.tipo === "update") {
        sel.forEach((r) => Object.assign(r, op.row));
        return { data: um ? sel[0] || null : sel, error: null };
      }
      if (op.tipo === "delete") {
        t[nome] = rows.filter((r) => !sel.includes(r));
        return { data: null, error: null };
      }
      if (ordem) sel = [...sel].sort((a, b) => (a[ordem.k] > b[ordem.k] ? 1 : -1) * (ordem.asc ? 1 : -1));
      if (lim != null) sel = sel.slice(0, lim);
      if (head) return { data: null, count: sel.length, error: null };
      return { data: um ? sel[0] || null : sel, error: null };
    }
    return api;
  }
  return {
    t,
    rpcs,
    from: q,
    rpc: async (nome, args) => {
      rpcs.push({ nome, args });
      if (nome === "list_public_busy_hours") return { data: [{ hora: "09:00:00" }], error: null };
      return { data: "novo-id", error: null };
    },
  };
}

const conexao = { org_id: ORG, phone_number_id: "PN1", token_cifrado: "x", ativo: true };
const base = () => ({
  organizations: [{ id: ORG, name: "Clínica Bella" }],
  procedures: [
    { id: "p1", org_id: ORG, name: "Limpeza de pele", valor_cobrado: 150, duration_minutes: 60, active: true },
    { id: "p2", org_id: ORG, name: "Botox", valor_cobrado: 900, duration_minutes: 30, active: true },
  ],
  robo_config: [{ org_id: ORG, ativo: true, horario: "24h", aprender: true, limite_mensal: 500, voz_clinica: "Curta e carinhosa, usa 😊.", voz_aprovada: true }],
  robo_exemplos: [{ id: "e1", org_id: ORG, pergunta: "quanto custa a limpeza?", resposta: "Oii! A limpeza sai R$ 150,00 😊", status: "aprovado" }],
});
const enviados = () => {
  const lista = [];
  return { lista, enviar: async (corpo) => (lista.push(corpo), { sent: true, id: `wamid.${lista.length}` }) };
};


const comAgenda = () => ({
  ...base(),
  clients: [
    { id: "c1", org_id: ORG, name: "Ana", phone: "(11) 98888-7777" },
    { id: "c2", org_id: ORG, name: "Outra", phone: "(21) 98888-7777" },
  ],
  agenda: [
    { id: "a0", org_id: ORG, cliente_id: "c2", data: dia(2), hora: "08:00:00", cancelled_at: null },
    { id: "a2", org_id: ORG, cliente_id: "c1", data: dia(9), hora: "10:00:00", cancelled_at: null },
    { id: "a1", org_id: ORG, cliente_id: "c1", data: dia(5), hora: "15:00:00", procedure_id: "p1", cancelled_at: null, confirmed_at: "x", reminder_sent_at: "x" },
  ],
});

describe("Lote 168 — áudio", () => {
  it("transcreve, guarda com 🎤 e responde como texto", async () => {
    const db = bancoFalso(base());
    const { lista, enviar } = enviados();
    const ia = async ({ mensagens }) => {
      assert.match(mensagens.at(-1).content, /quanto custa a limpeza/);
      return '{"resposta":"Sai R$ 150,00 😊","acao":null}';
    };
    const r = await tratarMensagem(db, { conexao, telefone: TEL, metaId: "s1", tipo: "audio", texto: "", mediaId: "M1" }, { ia, enviar, token: "t", transcrever: async ({ mediaId }) => (assert.equal(mediaId, "M1"), "quanto custa a limpeza?") });
    assert.equal(r.feito, "respondido");
    assert.equal(db.t.whatsapp_mensagens[0].texto, "🎤 quanto custa a limpeza?");
    assert.match(lista[0].text.body, /150,00/);
  });
  it("urgência falada também chama a equipe, sem IA", async () => {
    const { enviar } = enviados();
    const r = await tratarMensagem(bancoFalso(base()), { conexao, telefone: TEL, metaId: "s2", tipo: "audio", mediaId: "M" }, { ia: async () => assert.fail(), enviar, token: "t", transcrever: async () => "estou com muita dor" });
    assert.equal(r.feito, "urgencia");
  });
  it("não gasta transcrição com o robô desligado; falha pede texto", async () => {
    const b = base();
    b.robo_config[0].ativo = false;
    const { lista, enviar } = enviados();
    const r = await tratarMensagem(bancoFalso(b), { conexao, telefone: TEL, metaId: "s3", tipo: "audio", mediaId: "M" }, { enviar, token: "t", transcrever: async () => assert.fail("transcreveu") });
    assert.equal(r.feito, "ignorado");
    const r2 = await tratarMensagem(bancoFalso(base()), { conexao, telefone: TEL, metaId: "s4", tipo: "audio", mediaId: "M" }, { enviar, token: "t", transcrever: async () => { throw new Error("x"); } });
    assert.equal(r2.feito, "so_texto");
    assert.ok(lista[0].text.body.endsWith(MSG_SO_TEXTO));
  });
  it("o aviso da Meta leva o id do áudio", async () => {
    const db = bancoFalso({ ...base(), whatsapp_conexoes: [conexao] });
    const { enviar } = enviados();
    let id = null;
    await processarAvisoMeta(db, { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PN1" }, messages: [{ from: TEL, id: "s5", type: "audio", audio: { id: "MID" } }] } }] }] }, { ia: async () => '{"resposta":"Oi!","acao":null}', enviar, token: "t", transcrever: async (o) => ((id = o.mediaId), "oi") });
    assert.equal(id, "MID");
  });
  it("a chave da clínica só vai para endereço da Meta", async () => {
    const chamadas = [];
    const f = (url) => async (u) => {
      chamadas.push(u);
      return chamadas.length === 1 ? { ok: true, json: async () => ({ url, mime_type: "audio/ogg" }) } : { ok: true, arrayBuffer: async () => new Uint8Array([1, 2]).buffer };
    };
    await assert.rejects(baixarAudio({ mediaId: "1", token: "t", fetchImpl: f("https://fbsbx.com.golpe.com/a") }), /não é da Meta/);
    assert.equal(chamadas.length, 1);
    chamadas.length = 0;
    const r = await baixarAudio({ mediaId: "1", token: "t", fetchImpl: f("https://lookaside.fbsbx.com/a") });
    assert.equal(r.audio.length, 2);
  });
});

describe("Lote 168 — cancelar e remarcar", () => {
  it("acha o próximo horário da paciente certa (DDD conta) e por data", async () => {
    const db = bancoFalso(comAgenda());
    assert.equal((await proximoHorarioDaPaciente(db, ORG, TEL)).id, "a1");
    assert.equal((await proximoHorarioDaPaciente(db, ORG, "551188887777")).id, "a1", "celular sem o 9");
    assert.equal((await proximoHorarioDaPaciente(db, ORG, TEL, dia(9))).id, "a2");
    assert.equal(await proximoHorarioDaPaciente(db, ORG, "5531988887777"), null);
  });
  it("pedido de cancelamento não cancela: vai para a equipe", async () => {
    const db = bancoFalso(comAgenda());
    const { lista, enviar } = enviados();
    const r = await tratarMensagem(db, { conexao, telefone: TEL, metaId: "k1", tipo: "text", texto: "quero cancelar meu horário" }, { ia: async () => '{"resposta":"Cancelado!","acao":{"tipo":"pedir_cancelamento"}}', enviar, token: "t" });
    assert.equal(r.feito, "cancelamento_pedido");
    assert.ok(db.t.agenda.every((a) => a.cancelled_at === null));
    assert.match(lista[0].text.body, /Já pedi para a equipe confirmar/);
    assert.ok(!/Cancelado!/.test(lista[0].text.body));
    assert.equal(agendaDoPedido(db.t.whatsapp_conversas[0]), "a1");
    assert.equal(agendaDoPedido({ precisa_humano: false, motivo_humano: motivoCancelar("a1") }), null);
  });
  it("remarcar funciona com a coluna real da agenda e zera confirmação e lembretes", async () => {
    const db = bancoFalso(comAgenda());
    const r = await executarAcao(db, { orgId: ORG, acao: { tipo: "remarcar", data: dia(6), hora: "11:00" }, telefone: TEL, procedimentos: base().procedures });
    assert.match(r.texto, /^Remarcado/);
    const a = db.t.agenda.find((x) => x.id === "a1");
    assert.deepEqual([a.data, a.hora, a.confirmed_at, a.reminder_sent_at], [dia(6), "11:00:00", null, null]);
  });
  it("a agenda não tem client_id: nenhuma consulta pede essa coluna", () => {
    for (const p of ["lib/robo-atendimento.js", "routes/pagamento-app.js", "routes/sinal-portal.js"]) {
      assert.ok(!/from\("agenda"\)\s*\.(select|update)\([^)]*\bclient_id\b/.test(src(p)), p);
    }
  });
  it("só quem gerencia a agenda cancela, e uma vez só", () => {
    const r = src("routes/robo-atendimento.js");
    assert.match(r, /ACOES_AGENDA\.has\([^\n]+permission: "agenda:manage"/);
    assert.match(r, /cancelled_at: agora \}\)[^\n]+\.eq\("org_id", orgId\)\.is\("cancelled_at", null\)/);
  });
});

describe("Lote 168 — sugestão de resposta", () => {
  const cenario = (texto) => {
    const b = base();
    b.whatsapp_conversas = [{ id: "v1", org_id: ORG, telefone: TEL }];
    b.whatsapp_mensagens = [{ id: "m1", org_id: ORG, conversa_id: "v1", autor: "paciente", texto, created_at: "2026-12-20T10:00:00Z" }];
    const db = bancoFalso(b);
    return { db, conversa: b.whatsapp_conversas[0] };
  };
  it("devolve rascunho, sem gravar nem enviar", async () => {
    const { db, conversa } = cenario("quanto custa a limpeza?");
    const r = await sugerirResposta(db, { orgId: ORG, conversa }, { ia: async ({ sistema }) => (assert.match(sistema, /RASCUNHO/), '{"resposta":"Sai R$ 150,00","acao":null}') });
    assert.deepEqual(r, { texto: "Sai R$ 150,00" });
    assert.equal(db.t.whatsapp_mensagens.length, 1);
  });
  it("saúde, preço inventado e ação na agenda não viram sugestão", async () => {
    const s = async (texto, resposta) => {
      const { db, conversa } = cenario(texto);
      const r = await sugerirResposta(db, { orgId: ORG, conversa }, { ia: async () => resposta });
      assert.equal(db.rpcs.length, 0);
      return r.motivo;
    };
    assert.equal(await s("estou com febre", "{}"), "saude");
    assert.equal(await s("[image]", "{}"), "sem_texto");
    assert.equal(await s("quanto é?", '{"resposta":"R$ 99,00","acao":null}'), "nao_sabe");
    assert.equal(await s("pode marcar", '{"resposta":"ok","acao":{"tipo":"agendar"}}'), "precisa_equipe");
  });
});

describe("Lote 168 — tempo de resposta", () => {
  const m = (conversa_id, autor, min, texto = "x") => ({ conversa_id, autor, texto, created_at: new Date(Date.UTC(2026, 11, 20, 10, min)).toISOString() });
  const agora = new Date(Date.UTC(2026, 11, 20, 12, 0));
  it("separa robô e equipe; passagem do robô não encerra a espera", () => {
    const r = medirAtendimento([m("a", "atendente", 31), m("a", "paciente", 0), m("a", "robo", 1, MSG_HUMANO), m("b", "paciente", 0), m("b", "robo", 3), m("c", "paciente", 5), m("c", "paciente", 50), m("d", "paciente", 10), m("d", "robo", 12, MSG_HUMANO)], agora);
    assert.equal(r.robo_seg, 120);
    assert.equal(r.equipe_seg, 31 * 60);
    assert.deepEqual(Object.keys(r.esperando).sort(), ["c", "d"]);
    assert.equal(r.esperando.c, m("c", "x", 5).created_at);
  });
  it("textos e ordem da tela", () => {
    assert.deepEqual([null, 40, 300, 7200, 5400, 3 * 86400].map(duracaoCurta), ["—", "40 s", "5 min", "2 h", "1 h 30 min", "3 dias"]);
    const c = m("c", "x", 5).created_at;
    assert.equal(esperandoHa({ esperando_desde: c }, agora), "1 h 55 min");
    assert.equal(esperandoHa({ esperando_desde: new Date(agora - 60000).toISOString() }, agora), null);
    assert.deepEqual(ordenarConversas([{ id: 1 }, { id: 2, esperando_desde: c }], agora).map((x) => x.id), [2, 1]);
    assert.match(motivoLegivel("cancelar:abc"), /quer cancelar/);
  });
});
