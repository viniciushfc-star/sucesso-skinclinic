/**
 * Lote 130 — robô de atendimento no WhatsApp que aprende com a atendente.
 * Banco, Meta e IA simulados: nenhum teste sai para a internet.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MSG_HUMANO,
  MSG_URGENCIA,
  anonimizar,
  conferirResposta,
  decidirAntesDaIA,
  escolherExemplos,
  estiloDaAtendente,
  exemplosParaRevisar,
  extrairPares,
  lerExportacaoWhatsapp,
  lerRespostaIA,
  montarMensagensIA,
  pedeHumano,
  pedeSemAprendizado,
  temDadoSensivel,
  urgenciaClinica,
  vozDoEstilo,
} from "../lib/robo-regras.js";
import { processarAvisoMeta, registrarAtendente, tratarMensagem } from "../lib/robo-atendimento.js";
import whatsappWebhook, { assinaturaValida } from "../routes/whatsapp-webhook.js";
import { configPublica } from "../routes/robo-atendimento.js";
import { rotuloConversa, textoUsoRobo } from "../js/utils/robo-tela.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const ORG = "00000000-0000-0000-0000-00000000000a";

/* ---------- Supabase de mentira (só o que o robô usa) ---------- */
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

describe("Robô — aprendizado sem dado pessoal nem de saúde", () => {
  it("anonimiza nome, CPF, telefone, e-mail, CEP, data e link", () => {
    const a = anonimizar("Oi Maria! CPF 123.456.789-09, (11) 98888-7777, ana@x.com, CEP 01001-000, nasci 12/03/1990 https://x.com/t?a=1", { nomes: ["Ana Souza"] });
    for (const d of ["Maria", "123.456", "98888", "ana@x.com", "01001", "1990", "https"]) assert.ok(!a.includes(d), d);
    for (const m of ["{nome}", "{cpf}", "{telefone}", "{email}", "{cep}", "{data}", "{link}"]) assert.ok(a.includes(m), m);
    assert.equal(anonimizar("Oi, tudo bem?"), "Oi, tudo bem?");
  });
  it("assuntos de saúde ficam fora do material de aprendizado", () => {
    assert.ok(temDadoSensivel("estou grávida, posso fazer?"));
    assert.ok(temDadoSensivel("tomo Roacutan"));
    assert.ok(!temDadoSensivel("qual o valor da limpeza?"));
    const pares = exemplosParaRevisar([
      { autor: "paciente", texto: "Posso fazer botox grávida?" },
      { autor: "atendente", texto: "Na gestação não fazemos, querida." },
      { autor: "paciente", texto: "Vocês abrem sábado?" },
      { autor: "atendente", texto: "Oii! Abrimos sim, das 9h às 13h 😊" },
    ]);
    assert.equal(pares.length, 1);
    assert.match(pares[0].pergunta, /sábado/);
    assert.match(pares[0].assinatura, /^[a-f0-9]{32}$/);
  });
  it("junta mensagens seguidas e ignora resposta muito tardia", () => {
    const p = extrairPares([
      { autor: "paciente", texto: "oi", created_at: "2026-12-01T10:00:00Z" },
      { autor: "paciente", texto: "quanto é a limpeza?", created_at: "2026-12-01T10:01:00Z" },
      { autor: "atendente", texto: "R$ 150", created_at: "2026-12-01T10:05:00Z" },
      { autor: "paciente", texto: "e botox?", created_at: "2026-12-01T11:00:00Z" },
      { autor: "atendente", texto: "R$ 900", created_at: "2026-12-02T11:00:00Z" },
    ]);
    assert.deepEqual(p, [{ pergunta: "oi\nquanto é a limpeza?", resposta: "R$ 150" }]);
  });
  it("lê a conversa exportada do WhatsApp (Android e iPhone)", () => {
    const txt = [
      "12/03/2025 14:05 - Ana Souza: Oi, vocês fazem limpeza?",
      "12/03/2025 14:07 - Recepção Bella: Oii Ana! Fazemos sim 😊",
      "sai R$ 150,00",
      "[12/03/2025, 14:09:10] Ana Souza: <Mídia oculta>",
    ].join("\n");
    const { mensagens, contatos } = lerExportacaoWhatsapp(txt, { atendente: "recepcao bella" });
    assert.equal(mensagens.length, 2);
    assert.equal(mensagens[1].autor, "atendente");
    assert.match(mensagens[1].texto, /R\$ 150,00/);
    assert.deepEqual(contatos, ["Ana Souza"]);
    const ex = exemplosParaRevisar(mensagens, { nomes: contatos });
    assert.ok(!ex[0].resposta.includes("Ana"));
  });
  it("voz da clínica sai da contagem do jeito de escrever", () => {
    const e = estiloDaAtendente(["Oii! Temos sim 😊 beijos", "Oii querida! Abrimos às 9h 😊", "Bom dia! Qualquer dúvida estou à disposição"]);
    assert.equal(e.total, 3);
    assert.ok(e.usa_emoji > 0.5);
    const voz = vozDoEstilo(e);
    assert.match(voz, /Costuma começar com/);
    assert.match(voz, /querida/);
    assert.match(voz, /emoji/);
  });
  it("escolhe exemplos parecidos com a pergunta", () => {
    const ex = [
      { pergunta: "vocês abrem sábado?", resposta: "a" },
      { pergunta: "quanto custa a limpeza de pele?", resposta: "b" },
      { pergunta: "tem estacionamento?", resposta: "c" },
    ];
    assert.equal(escolherExemplos("qual o preço da limpeza?", ex, 1)[0].resposta, "b");
    assert.equal(escolherExemplos("xyz", ex, 4).length, 2);
  });
});

describe("Robô — quando passa para a equipe (sem gastar IA)", () => {
  const cfg = { ativo: true, horario: "24h", limite_mensal: 10 };
  it("pedido de pessoa, urgência e opt-out", () => {
    assert.ok(pedeHumano("quero falar com uma pessoa"));
    assert.ok(pedeHumano("Atendente por favor"));
    assert.ok(!pedeHumano("quanto custa?"));
    assert.ok(urgenciaClinica("estou com muita dor e inchaço piorando"));
    assert.ok(pedeSemAprendizado("Não quero que usem minhas mensagens"));
  });
  it("ordem das decisões", () => {
    const d = (o) => decidirAntesDaIA({ config: cfg, conversa: {}, planoOk: true, usadasNoMes: 0, texto: "oi", ...o }).acao;
    assert.equal(d({ config: { ...cfg, ativo: false } }), "ignorar");
    assert.equal(d({ planoOk: false }), "ignorar");
    assert.equal(d({ conversa: { estado: "humano", humano_ate: null } }), "ignorar");
    assert.equal(d({ conversa: { estado: "humano", humano_ate: "2000-01-01T00:00:00Z" } }), "ia");
    assert.equal(d({ tipo: "image" }), "so_texto");
    assert.equal(d({ texto: "estou sangrando" }), "urgencia");
    assert.equal(d({ texto: "falar com atendente" }), "humano");
    assert.equal(d({ usadasNoMes: 10 }), "limite");
    assert.equal(d({ config: { ...cfg, limite_mensal: 99999 }, usadasNoMes: 2000 }), "limite");
  });
  it("só fora do expediente: em horário comercial fica com a equipe", () => {
    const terca10h = new Date("2026-12-08T13:00:00Z");
    const dom = new Date("2026-12-06T13:00:00Z");
    const c2 = { ...cfg, horario: "fora_expediente" };
    assert.equal(decidirAntesDaIA({ config: c2, conversa: {}, planoOk: true, texto: "oi", agora: terca10h }).acao, "ignorar");
    assert.equal(decidirAntesDaIA({ config: c2, conversa: {}, planoOk: true, texto: "oi", agora: dom }).acao, "ia");
  });
});

describe("Robô — travas na resposta", () => {
  const procedimentos = [{ name: "Limpeza", valor_cobrado: 150 }];
  it("barra diagnóstico, promessa e remédio", () => {
    for (const t of ["Resultado garantido!", "Você tem melasma, viu?", "Isso é normal, pode ficar tranquila", "Tome 20 mg de antialérgico", "Vai sumir em 1 semana"]) {
      assert.equal(conferirResposta(t, { procedimentos }).ok, false, t);
    }
    assert.equal(conferirResposta("Oii! A limpeza leva 1 hora 😊", { procedimentos }).ok, true);
  });
  it("preço só da tabela", () => {
    assert.equal(conferirResposta("Sai R$ 150,00", { procedimentos }).ok, true);
    assert.equal(conferirResposta("Sai R$ 120", { procedimentos }).motivo, "preco_fora_da_tabela");
  });
  it("prompt leva regras, preços, voz e exemplos; resposta JSON é lida com segurança", () => {
    const { sistema, mensagens } = montarMensagensIA({
      clinica: { name: "Bella" },
      voz: "Curta",
      exemplos: [{ pergunta: "p", resposta: "r" }],
      procedimentos: [{ name: "Limpeza", valor_cobrado: 150, duration_minutes: 60 }],
      historico: [{ autor: "paciente", texto: "oi" }],
      resultadoAcao: "Horários livres: 10:00",
    });
    assert.match(sistema, /Nunca dá diagnóstico/);
    assert.match(sistema, /Limpeza: R\$ 150,00/);
    assert.match(sistema, /Horários livres: 10:00/);
    assert.equal(mensagens.length, 3);
    assert.ok(!mensagens.some((m) => m.role === "system"));
    assert.deepEqual(lerRespostaIA('{"resposta":"oi","acao":{"tipo":"apagar_tudo"}}'), { resposta: "oi", acao: null });
    assert.equal(lerRespostaIA("texto solto").resposta, "texto solto");
    assert.equal(lerRespostaIA("").acao.tipo, "humano");
  });
});

describe("Robô — conversa de ponta a ponta", () => {
  it("responde com IA, se apresenta na primeira vez e grava tudo", async () => {
    const db = bancoFalso(base());
    const { lista, enviar } = enviados();
    const ia = async ({ sistema, mensagens }) => {
      assert.match(sistema, /Curta e carinhosa/);
      assert.equal(mensagens[0].content, "quanto custa a limpeza?");
      return JSON.stringify({ resposta: "Oii! A limpeza sai R$ 150,00 😊", acao: null });
    };
    const r = await tratarMensagem(db, { conexao, telefone: "5511988887777", nome: "Ana", metaId: "w1", tipo: "text", texto: "Qual o valor da limpeza?" }, { ia, enviar, token: "t" });
    assert.equal(r.feito, "respondido");
    assert.match(lista[0].text.body, /assistente virtual da Clínica Bella/);
    assert.match(lista[0].text.body, /R\$ 150,00/);
    assert.deepEqual(db.t.whatsapp_mensagens.map((m) => m.autor), ["paciente", "robo"]);
    const r2 = await tratarMensagem(db, { conexao, telefone: "5511988887777", nome: "Ana", metaId: "w2", tipo: "text", texto: "obrigada" }, { ia: async () => '{"resposta":"Imagina! 😊","acao":null}', enviar, token: "t" });
    assert.equal(r2.feito, "respondido");
    assert.equal(lista[1].text.body, "Imagina! 😊");
  });
  it("mesmo aviso duas vezes não responde duas vezes", async () => {
    const db = bancoFalso(base());
    const { lista, enviar } = enviados();
    const ia = async () => '{"resposta":"Oi!","acao":null}';
    await tratarMensagem(db, { conexao, telefone: "55119", metaId: "dup", tipo: "text", texto: "oi" }, { ia, enviar, token: "t" });
    const r = await tratarMensagem(db, { conexao, telefone: "55119", metaId: "dup", tipo: "text", texto: "oi" }, { ia, enviar, token: "t" });
    assert.equal(r.feito, "repetida");
    assert.equal(lista.length, 1);
  });
  it("olha a agenda e agenda pela regra da página pública", async () => {
    const db = bancoFalso(base());
    const { enviar } = enviados();
    const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    let chamada = 0;
    const ia = async ({ sistema }) => {
      chamada++;
      if (chamada === 1) return JSON.stringify({ resposta: "Vou ver", acao: { tipo: "ver_horarios", data: amanha, procedimento: "limpeza de pele" } });
      if (chamada === 2) {
        assert.match(sistema, /Horários livres em/);
        assert.ok(!/09:00/.test(sistema.split("RESULTADO DA AÇÃO")[1].split(". ")[0]), "09:00 está ocupado");
      }
      if (chamada === 4) assert.match(sistema, /Agendado: Limpeza de pele/);
      if (chamada === 2) return JSON.stringify({ resposta: "Tenho 10:00 e 11:00, qual prefere?", acao: null });
      if (chamada === 3) return JSON.stringify({ resposta: "", acao: { tipo: "agendar", data: amanha, hora: "10:00", procedimento: "Limpeza de pele", nome: "Ana Souza" } });
      return JSON.stringify({ resposta: "Prontinho, Ana! Agendado amanhã às 10h 😊", acao: null });
    };
    const r1 = await tratarMensagem(db, { conexao, telefone: "5511977776666", metaId: "a1", tipo: "text", texto: "quero marcar limpeza amanhã" }, { ia, enviar, token: "t" });
    assert.equal(r1.feito, "respondido");
    const r2 = await tratarMensagem(db, { conexao, telefone: "5511977776666", metaId: "a2", tipo: "text", texto: "10h" }, { ia, enviar, token: "t" });
    assert.equal(r2.feito, "respondido");
    const ag = db.rpcs.find((x) => x.nome === "create_public_appointment");
    assert.ok(ag);
    assert.equal(ag.args.p_hora, "10:00:00");
    assert.equal(ag.args.p_procedure_id, "p1");
    assert.equal(ag.args.p_phone, "5511977776666");
  });
  it("urgência: mensagem fixa, chama a equipe e não usa IA", async () => {
    const db = bancoFalso(base());
    const { lista, enviar } = enviados();
    const r = await tratarMensagem(db, { conexao, telefone: "5511", metaId: "u1", tipo: "text", texto: "fiz botox ontem e estou com muita dor" }, { ia: async () => assert.fail("usou IA"), enviar, token: "t" });
    assert.equal(r.feito, "urgencia");
    assert.ok(lista[0].text.body.endsWith(MSG_URGENCIA));
    const c = db.t.whatsapp_conversas[0];
    assert.equal(c.estado, "humano");
    assert.equal(c.precisa_humano, true);
  });
  it("resposta com promessa ou preço inventado vira passagem para a equipe", async () => {
    const db = bancoFalso(base());
    const { lista, enviar } = enviados();
    const r = await tratarMensagem(db, { conexao, telefone: "5512", metaId: "g1", tipo: "text", texto: "botox resolve minhas rugas?" }, { ia: async () => '{"resposta":"Resultado garantido, sai R$ 500!","acao":null}', enviar, token: "t" });
    assert.equal(r.feito, "humano");
    assert.ok(lista[0].text.body.endsWith(MSG_HUMANO));
  });
  it("IA fora do ar: chama a equipe em vez de ficar mudo", async () => {
    const db = bancoFalso(base());
    const { lista, enviar } = enviados();
    const r = await tratarMensagem(db, { conexao, telefone: "5513", metaId: "f1", tipo: "text", texto: "oi" }, { ia: async () => { throw new Error("sem crédito"); }, enviar, token: "t" });
    assert.equal(r.feito, "humano");
    assert.equal(lista.length, 1);
  });
  it("robô desligado: só guarda a mensagem", async () => {
    const b = base();
    b.robo_config[0].ativo = false;
    const db = bancoFalso(b);
    const { lista, enviar } = enviados();
    const r = await tratarMensagem(db, { conexao, telefone: "5514", metaId: "d1", tipo: "text", texto: "oi" }, { ia: async () => assert.fail(), enviar, token: "t" });
    assert.equal(r.feito, "ignorado");
    assert.equal(lista.length, 0);
    assert.equal(db.t.whatsapp_mensagens.length, 1);
  });
  it("atendente responde: robô pausa 12h e o par vira exemplo PARA REVISAR, anonimizado", async () => {
    const db = bancoFalso(base());
    const { enviar } = enviados();
    await tratarMensagem(db, { conexao, telefone: "5515", nome: "Joana", metaId: "h1", tipo: "text", texto: "Oi, vocês atendem sábado? Sou a Joana" }, { ia: async () => '{"resposta":"","acao":{"tipo":"humano","motivo":"não sei"}}', enviar, token: "t" });
    await registrarAtendente(db, { orgId: ORG, telefone: "5515", texto: "Oii Joana! Atendemos sim, das 9h às 13h 😊", metaId: "h2" });
    const novo = db.t.robo_exemplos.find((e) => e.origem === "aprendido");
    assert.ok(novo);
    assert.equal(novo.status, "pendente");
    assert.ok(!novo.pergunta.includes("Joana") && !novo.resposta.includes("Joana"));
    const c = db.t.whatsapp_conversas[0];
    assert.equal(c.estado, "humano");
    assert.ok(new Date(c.humano_ate) > new Date(Date.now() + 11 * 3600000));
  });
  it("paciente que pediu para não usar as mensagens não vira exemplo", async () => {
    const db = bancoFalso(base());
    const { enviar } = enviados();
    await tratarMensagem(db, { conexao, telefone: "5516", metaId: "o1", tipo: "text", texto: "não quero que usem minhas mensagens. Vocês abrem sábado?" }, { ia: async () => '{"resposta":"Abrimos sim!","acao":null}', enviar, token: "t" });
    await registrarAtendente(db, { orgId: ORG, telefone: "5516", texto: "Abrimos sim, das 9h às 13h!", metaId: "o2" });
    assert.ok(!db.t.robo_exemplos.some((e) => e.origem === "aprendido"));
  });
});

describe("Robô — aviso da Meta (webhook)", () => {
  const env = { META_APP_SECRET: "segredo-app", WHATSAPP_VERIFY_TOKEN: "verifica-123" };
  const res = () => {
    const r = { code: 0, body: null };
    r.status = (c) => ((r.code = c), r);
    r.json = (b) => ((r.body = b), r);
    r.send = (b) => ((r.body = b), r);
    return r;
  };
  it("verificação do webhook só com o token certo", async () => {
    const ok = res();
    await whatsappWebhook({ method: "GET", query: { "hub.mode": "subscribe", "hub.verify_token": "verifica-123", "hub.challenge": "42" } }, ok, { env });
    assert.equal(ok.code, 200);
    assert.equal(ok.body, "42");
    const nao = res();
    await whatsappWebhook({ method: "GET", query: { "hub.mode": "subscribe", "hub.verify_token": "x", "hub.challenge": "42" } }, nao, { env });
    assert.equal(nao.code, 403);
  });
  it("assinatura da Meta conferida sobre o corpo cru", () => {
    const corpo = Buffer.from('{"entry":[]}');
    const sig = "sha256=" + createHmac("sha256", env.META_APP_SECRET).update(corpo).digest("hex");
    assert.equal(assinaturaValida({ rawBody: corpo, headers: { "x-hub-signature-256": sig } }, env), true);
    assert.equal(assinaturaValida({ rawBody: corpo, headers: { "x-hub-signature-256": "sha256=00" } }, env), false);
    assert.equal(assinaturaValida({ rawBody: corpo, headers: { "x-hub-signature-256": sig } }, {}), false);
  });
  it("aviso sem assinatura é recusado", async () => {
    const r = res();
    await whatsappWebhook({ method: "POST", headers: {}, body: {} }, r, { env });
    assert.equal(r.code, 401);
  });
  it("mensagem da paciente e eco da atendente (WhatsApp Business no celular)", async () => {
    const db = bancoFalso({ ...base(), whatsapp_conexoes: [conexao] });
    const { enviar } = enviados();
    const msg = (field, value) => ({ entry: [{ changes: [{ field, value: { metadata: { phone_number_id: "PN1" }, ...value } }] }] });
    const f1 = await processarAvisoMeta(db, msg("messages", { contacts: [{ wa_id: "5517", profile: { name: "Bia" } }], messages: [{ from: "5517", id: "m1", type: "text", text: { body: "vocês têm estacionamento?" } }] }), { ia: async () => '{"resposta":"","acao":{"tipo":"humano"}}', enviar, token: "t" });
    assert.equal(f1[0].feito, "humano");
    assert.equal(db.t.whatsapp_conversas[0].nome_contato, "Bia");
    const f2 = await processarAvisoMeta(db, msg("smb_message_echoes", { message_echoes: [{ from: "PN", to: "5517", id: "m2", type: "text", text: { body: "Temos sim, gratuito na frente da clínica!" } }] }));
    assert.equal(f2[0].feito, "atendente");
    assert.ok(db.t.robo_exemplos.some((e) => /estacionamento/.test(e.pergunta) && e.status === "pendente"));
    const f3 = await processarAvisoMeta(db, { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "OUTRO" }, messages: [] } }] }] });
    assert.equal(f3[0].feito, "numero_desconhecido");
  });
});

describe("Robô — tela, banco e documentação", () => {
  it("configuração com padrões e limite máximo", () => {
    assert.deepEqual(configPublica(null), { ativo: false, horario: "24h", aprender: true, voz_clinica: "", voz_aprovada: false, voz_atualizada_em: null, info_extra: "", limite_mensal: 500 });
    assert.equal(configPublica({ limite_mensal: 99999 }).limite_mensal, 2000);
  });
  it("rótulos da tela", () => {
    assert.equal(rotuloConversa({ precisa_humano: true }).texto, "Precisa da equipe");
    assert.equal(rotuloConversa({ estado: "humano", humano_ate: null }).texto, "Com a equipe");
    assert.equal(rotuloConversa({ estado: "robo" }).texto, "Robô");
    assert.match(textoUsoRobo(500, 500), /Limite atingido/);
  });
  it("rotas, tela e menu registrados; corpo cru guardado para a assinatura", () => {
    const s = src("server.js");
    assert.match(s, /\/api\/whatsapp-webhook/);
    assert.match(s, /\/api\/robo-atendimento/);
    assert.match(s, /req\.rawBody = buf/);
    assert.match(src("js/core/spa.js"), /"robo-atendimento": \{\n\s+view: "robo-atendimento\.views\.js",\n\s+permission: "whatsapp:send"/);
    assert.match(src("dashboard.html"), /id="view-robo-atendimento"/);
    assert.match(src("dashboard.html"), /id="roboAtendimentoContainer"/);
  });
  it("só o plano Com IA liga o robô; gestor configura", () => {
    const r = src("routes/robo-atendimento.js");
    assert.match(r, /exigirPlanoComIA/);
    assert.match(r, /permission: "team:permissions"/);
    assert.match(r, /apagar_aprendizado/);
  });
  it("SQL: tabelas, leitura só da clínica, limpeza de 180 dias e migration", () => {
    const sql = src("supabase/supabase-robo-atendimento-colar.sql");
    for (const tb of ["robo_config", "whatsapp_conversas", "whatsapp_mensagens", "robo_exemplos"]) {
      assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tb}`));
      assert.match(sql, new RegExp(`ALTER TABLE public\\.${tb} ENABLE ROW LEVEL SECURITY`));
    }
    assert.match(sql, /interval '180 days'/);
    assert.match(src("routes/nfse-auto.js"), /robo_limpar_antigas/);
    assert.ok(existsSync(join(ROOT, "supabase/migrations/20261210120000_robo_atendimento.sql")));
  });
  it("documentação cobre LGPD, custo e checklist", () => {
    const d = src("docs/ROBO-ATENDIMENTO.md");
    for (const t of ["LGPD", "Minimização", "Oposição", "plano **Com IA**", "180 dias", "META_APP_SECRET"]) assert.ok(d.includes(t), t);
  });
});
