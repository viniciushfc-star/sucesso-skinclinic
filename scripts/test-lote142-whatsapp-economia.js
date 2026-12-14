/**
 * Lote 142 — Economia no WhatsApp oficial: portal primeiro, janela de 24h grátis,
 * campanha dividida entre portal e WhatsApp, "só portal", mensagens juntadas e o
 * cartão de economia do mês.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CANAIS,
  FOLGA_JANELA_MIN,
  conviteAvisosPortal,
  corpoTextoLivre,
  escolherCanal,
  janelaAberta,
  juntarMensagens,
  registroEnvio,
  resumoEconomia,
  textoLembreteJanela,
  textoPreparo,
  textoSinalPendente,
  variantesTelefone,
} from "../js/utils/whatsapp-economia.js";
import { canalDaPaciente, divisaoCampanha, normalizarCampanha } from "../js/utils/campanhas.js";
import { confirmarCampanha, previaCampanha, processarFilaCampanhas } from "../lib/campanhas.js";
import { janelaDaPaciente, marcarMensagemDaPaciente, painelEconomia, registrarEnvio } from "../lib/whatsapp-economia.js";
import { enviarPesquisasPendentes } from "../lib/avaliacoes-indicacao.js";
import { processarAvisoMeta } from "../lib/robo-atendimento.js";
import { avisoLembrete } from "../lib/portal-push.js";
import { BOTAO_AVISOS_PORTAL, MODELOS, definicoesModelos, mensagemCampanha, mensagemLembrete } from "../lib/whatsapp-clinica.js";
import { podeConvidar, DIAS_SEM_CONVITE } from "../js/Client/avisos-celular.client.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* Banco falso: o suficiente para as consultas do servidor. */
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
      ilike() { return q; },
      order() { return q; },
      limit(n) { limite = n; return q; },
      async maybeSingle() { const r = await q.run(); return { data: r.data?.[0] || null, error: r.error }; },
      async single() { const r = await q.run(); return { data: r.data?.[0] || null, error: r.error }; },
      then(ok, err) { return q.run().then(ok, err); },
      async run() {
        const alvo = db[nome].filter((r) => filtros.every((f) => f(r)));
        if (op === "insert" || op === "upsert") {
          const linhas = (Array.isArray(dados) ? dados : [dados]).map((r) => ({ id: r.id || `${nome}_${++seq}`, created_at: r.created_at || new Date().toISOString(), ...r }));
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
const horasAtras = (h) => new Date(AGORA.getTime() - h * 3600000).toISOString();

/* =========================================================
   1. Escolha de canal: portal → 24h grátis → modelo pago
========================================================= */

describe("Escolha de canal do aviso", () => {
  const base = { whatsappOk: true, telefoneOk: true, emSilencio: false, janelaAberta: false, modeloAprovado: true, dentroDoLimite: true };

  it("portal primeiro, mesmo com WhatsApp e janela disponíveis", () => {
    assert.deepEqual(escolherCanal({ ...base, portalChegou: true, janelaAberta: true }), { canal: CANAIS.portal, gratis: true, motivo: null });
    // Portal vale em qualquer país: sem WhatsApp oficial, ainda vai pelo portal.
    assert.equal(escolherCanal({ portalChegou: true, whatsappOk: false }).canal, CANAIS.portal);
  });

  it("sem portal e paciente escreveu há menos de 24h: texto normal, grátis", () => {
    assert.deepEqual(escolherCanal({ ...base, janelaAberta: true }), { canal: CANAIS.janela, gratis: true, motivo: null });
    // A janela não depende do modelo aprovado nem do limite pago do plano.
    assert.equal(escolherCanal({ ...base, janelaAberta: true, modeloAprovado: false, dentroDoLimite: false }).canal, CANAIS.janela);
  });

  it("fora da janela: modelo de utilidade pago", () => {
    assert.deepEqual(escolherCanal(base), { canal: CANAIS.modelo, gratis: false, motivo: null });
    assert.equal(escolherCanal({ ...base, modeloAprovado: false }).motivo, "modelo_nao_aprovado");
    assert.equal(escolherCanal({ ...base, dentroDoLimite: false }).motivo, "limite_mensal");
  });

  it("silêncio do WhatsApp vale até dentro da janela; sem conexão ou telefone, nada", () => {
    assert.deepEqual(escolherCanal({ ...base, emSilencio: true, janelaAberta: true }), { canal: CANAIS.nenhum, gratis: false, motivo: "silencio_humano" });
    assert.equal(escolherCanal({ ...base, whatsappOk: false }).motivo, "sem_conexao");
    assert.equal(escolherCanal({ ...base, telefoneOk: false, janelaAberta: true }).motivo, "sem_telefone");
  });

  it("janela de 24h com folga, sem data ou no futuro = fechada", () => {
    assert.equal(janelaAberta(horasAtras(2), AGORA), true);
    assert.equal(janelaAberta(horasAtras(23), AGORA), true);
    assert.equal(janelaAberta(new Date(AGORA.getTime() - (24 * 60 - FOLGA_JANELA_MIN + 1) * 60000).toISOString(), AGORA), false, "quase fechando: usa o modelo");
    assert.equal(janelaAberta(horasAtras(30), AGORA), false);
    assert.equal(janelaAberta(null, AGORA), false);
    assert.equal(janelaAberta("lixo", AGORA), false);
    assert.equal(janelaAberta(horasAtras(-1), AGORA), false);
  });

  it("telefone com e sem o 9 conta como a mesma paciente", () => {
    assert.deepEqual(variantesTelefone("(11) 98888-7777").sort(), ["551188887777", "5511988887777"].sort());
    assert.deepEqual(variantesTelefone("551188887777").sort(), ["551188887777", "5511988887777"].sort());
    assert.deepEqual(variantesTelefone(""), []);
  });

  it("registro do envio marca grátis ou pago", () => {
    assert.equal(registroEnvio({ orgId: ORG, tipo: "lembrete", canal: CANAIS.portal }).gratis, true);
    assert.equal(registroEnvio({ orgId: ORG, tipo: "lembrete", canal: CANAIS.janela }).gratis, true);
    assert.equal(registroEnvio({ orgId: ORG, tipo: "lembrete", canal: CANAIS.modelo }).gratis, false);
  });
});

/* =========================================================
   2. Mensagens juntadas
========================================================= */

describe("Lembrete, sinal e preparo numa mensagem só", () => {
  const sinal = { valor: 50, copiaECola: "00020126PIXCOPIAECOLA", prazo: null };

  it("texto da janela junta lembrete + confirmação + sinal + preparo + convite do portal", () => {
    const txt = textoLembreteJanela({
      tipo: "vespera",
      nome: "Ana Souza",
      clinica: "Clínica Bella",
      data: "11/12",
      hora: "14:00",
      linkConfirmar: "https://app.x/portal.html?confirmToken=abc",
      sinal,
      preparo: "Venha sem maquiagem.",
      procedimento: "Limpeza de pele",
      baseUrl: "https://app.x/",
    });
    assert.match(txt, /^Olá, Ana! Lembrete da Clínica Bella: seu horário é amanhã, 11\/12, às 14:00\./);
    assert.match(txt, /Confirme sua presença: https:\/\/app\.x\/portal\.html\?confirmToken=abc/);
    assert.match(txt, /Falta o sinal de R\$ 50,00\. Pix Copia e Cola:\n00020126PIXCOPIAECOLA/);
    assert.match(txt, /Preparo para Limpeza de pele:\nVenha sem maquiagem\./);
    assert.match(txt, /Receba os avisos de graça pelo app: https:\/\/app\.x\/portal\.html\?avisos=1/);
    assert.equal(txt.split("\n\n").length, 4, "quatro blocos, uma mensagem");
  });

  it("quem já tem o portal não recebe o convite; partes vazias somem", () => {
    const txt = textoLembreteJanela({ tipo: "dia", nome: "Bia", clinica: "X", hora: "09:00", baseUrl: "https://app.x", temPortal: true });
    assert.equal(txt, "Olá, Bia! Lembrete da X: seu horário é hoje, às 09:00.");
    assert.equal(juntarMensagens(["a", "", null, "a", " b "]), "a\n\nb");
    assert.equal(textoPreparo("   "), "");
    assert.equal(textoSinalPendente({}), "");
    assert.equal(conviteAvisosPortal(""), "");
  });

  it("corpo de texto livre da Cloud API", () => {
    assert.deepEqual(corpoTextoLivre("5511988887777", "oi"), { messaging_product: "whatsapp", to: "5511988887777", type: "text", text: { preview_url: true, body: "oi" } });
  });

  it("aviso do portal também leva sinal e preparo no mesmo aviso", () => {
    const a = avisoLembrete({ tipo: "dia", clinica: "X", hora: "10:00", confirmToken: "t1", baseUrl: "https://app.x", sinalPendente: true, preparo: "Sem maquiagem." });
    assert.match(a.body, /Lembrete: seu horário é hoje, às 10:00\. Falta pagar o sinal \(está no portal\)\. Preparo: Sem maquiagem\. Toque para confirmar/);
    assert.equal(avisoLembrete({ tipo: "dia", clinica: "X", hora: "10:00", baseUrl: "" }).body, "Lembrete: seu horário é hoje, às 10:00. Toque para confirmar sua presença.");
  });

  it("lembrete pago (modelo) leva o botão fixo de avisos grátis no app, sem parâmetro novo", () => {
    for (const m of definicoesModelos("https://app.x/").filter((x) => x.name === MODELOS.vespera || x.name === MODELOS.dia)) {
      const botoes = m.components.find((c) => c.type === "BUTTONS").buttons;
      assert.equal(botoes[1].text, BOTAO_AVISOS_PORTAL);
      assert.equal(botoes[1].url, "https://app.x/portal.html?avisos=1");
      assert.ok(!/\{\{/.test(botoes[1].url));
      assert.equal(m.category, "UTILITY");
    }
    assert.ok(BOTAO_AVISOS_PORTAL.length <= 25, "limite da Meta para texto de botão");
    const corpo = mensagemLembrete({ tipo: "vespera", para: "5511988887777", nome: "Ana", clinica: "X", data: "11/12", hora: "14:00", confirmToken: "abc" });
    assert.equal(corpo.template.components.filter((c) => c.type === "button").length, 1);
  });
});

/* =========================================================
   3. Cartão de economia
========================================================= */

describe("Cálculo da economia", () => {
  it("grátis (portal + janela) × custo por mensagem; pagas à parte", () => {
    const envios = [
      { canal: "portal", gratis: true },
      { canal: "portal", gratis: true },
      { canal: "portal", gratis: true },
      { canal: "whatsapp_janela", gratis: true },
      { canal: "whatsapp_modelo", gratis: false },
    ];
    assert.deepEqual(resumoEconomia({ envios, pacientesPortal: 7, custoPorMensagem: 0.35 }), {
      pacientes_portal: 7,
      pelo_portal: 3,
      janela_gratis: 1,
      pagas: 1,
      economia_estimada: 1.4,
      gasto_estimado: 0.35,
      custo_por_mensagem: 0.35,
    });
    assert.equal(resumoEconomia().economia_estimada, 0);
  });

  it("painel do mês lê envios_canal, pacientes com portal e o custo configurado em Campanhas", async () => {
    const admin = bancoFalso({
      campanhas_config: [{ org_id: ORG, custo_whatsapp: 0.5 }],
      portal_push_inscricoes: [
        { org_id: ORG, client_id: "ana" },
        { org_id: ORG, client_id: "ana" },
        { org_id: ORG, client_id: "bia" },
      ],
      envios_canal: [
        { org_id: ORG, canal: "portal", gratis: true, created_at: "2026-12-05T10:00:00Z" },
        { org_id: ORG, canal: "whatsapp_janela", gratis: true, created_at: "2026-12-06T10:00:00Z" },
        { org_id: ORG, canal: "whatsapp_modelo", gratis: false, created_at: "2026-12-06T11:00:00Z" },
        { org_id: ORG, canal: "portal", gratis: true, created_at: "2026-11-30T10:00:00Z" }, // mês passado
      ],
    });
    const e = await painelEconomia(admin, { orgId: ORG, agora: AGORA });
    assert.equal(e.pacientes_portal, 2);
    assert.equal(e.pelo_portal, 1);
    assert.equal(e.janela_gratis, 1);
    assert.equal(e.pagas, 1);
    assert.equal(e.economia_estimada, 1);
    assert.equal(e.falta_sql, null);
  });

  it("sem o SQL novo: o cartão avisa em vez de quebrar", async () => {
    const admin = bancoFalso({});
    const orig = admin.from;
    admin.from = (n) => {
      const q = orig(n);
      if (n !== "envios_canal") return q;
      q.run = async () => ({ data: null, error: { code: "42P01", message: 'relation "envios_canal" does not exist' } });
      return q;
    };
    const e = await painelEconomia(admin, { orgId: ORG, agora: AGORA });
    assert.match(e.falta_sql, /supabase-whatsapp-economia-colar\.sql/);
    assert.equal(e.economia_estimada, 0);
  });
});

/* =========================================================
   4. Janela de 24h no servidor
========================================================= */

describe("Janela de 24h: guarda e consulta", () => {
  it("mensagem da paciente grava a hora; a consulta acha com ou sem o 9", async () => {
    const admin = bancoFalso({ whatsapp_conversas: [{ id: "c1", org_id: ORG, telefone: "551188887777" }] });
    assert.equal(await janelaDaPaciente(admin, { orgId: ORG, telefone: "5511988887777", agora: AGORA }), false);
    await marcarMensagemDaPaciente(admin, { orgId: ORG, telefone: "5511988887777", quando: horasAtras(3) });
    assert.equal(admin.db.whatsapp_conversas[0].ultima_msg_paciente_em, horasAtras(3));
    assert.equal(await janelaDaPaciente(admin, { orgId: ORG, telefone: "5511988887777", agora: AGORA }), true);
    assert.equal(await janelaDaPaciente(admin, { orgId: "outra", telefone: "5511988887777", agora: AGORA }), false, "só a conversa da própria clínica");
  });

  it("aviso da Meta (webhook) abre a janela pela hora da mensagem", async () => {
    const admin = bancoFalso({
      whatsapp_conexoes: [{ org_id: ORG, phone_number_id: "PN1", ativo: true, token_cifrado: "v1:x" }],
      whatsapp_conversas: [{ id: "c1", org_id: ORG, telefone: "5511988887777" }],
      clients: [],
    });
    const ts = Math.floor(new Date(horasAtras(1)).getTime() / 1000);
    const body = { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PN1" }, messages: [{ from: "5511988887777", id: "wamid.1", type: "text", timestamp: String(ts), text: { body: "SAIR" } }] } }] }] };
    await processarAvisoMeta(admin, body, { token: "t", enviar: async () => ({ sent: true }) });
    assert.equal(admin.db.whatsapp_conversas[0].ultima_msg_paciente_em, new Date(ts * 1000).toISOString());
  });

  it("registrarEnvio nunca derruba o envio (banco sem a tabela)", async () => {
    const admin = { from: () => { throw new Error("sem tabela"); } };
    await registrarEnvio(admin, { orgId: ORG, tipo: "lembrete", canal: "portal" });
  });

  it("pesquisa de satisfação: janela aberta vai em texto grátis, mesmo sem o modelo aprovado", async () => {
    const admin = bancoFalso({
      organizations: [{ id: ORG, name: "Clínica Bella" }],
      avaliacao_indicacao_config: [{ org_id: ORG, pesquisa_ativa: true }],
      pesquisas_satisfacao: [{ id: "p1", org_id: ORG, client_id: "ana", token: "tok123", status: "agendada", enviar_apos: horasAtras(1) }],
      clients: [{ id: "ana", org_id: ORG, name: "Ana Souza", phone: "11988887777" }],
      client_events: [],
    });
    const textos = [];
    const registros = [];
    const conexao = { org_id: ORG, ativo: true, phone_number_id: "PN1", token_cifrado: "v1:x", modelos_status: {}, usadas: 0 };
    const r = await enviarPesquisasPendentes(admin, {
      agora: AGORA,
      baseUrl: "https://app.x",
      enviarPush: async () => ({ enviados: 0 }),
      conexaoDaClinica: async () => conexao,
      decisaoWhats: () => ({ enviar: false, reason: "modelo_nao_aprovado" }),
      enviarWhats: async () => assert.fail("não usa o modelo pago com a janela aberta"),
      janelaAberta: async () => true,
      enviarWhatsTexto: async ({ para, texto }) => {
        textos.push({ para, texto });
        return { sent: true };
      },
      registrar: async (d) => registros.push(d),
    });
    assert.equal(r.enviadas, 1);
    assert.match(textos[0].texto, /Olá, Ana! .*https:\/\/app\.x\/avaliacao\.html\?t=tok123$/);
    assert.equal(textos[0].para, "5511988887777");
    assert.deepEqual(registros, [{ orgId: ORG, clientId: "ana", tipo: "pesquisa", canal: "whatsapp_janela" }]);
    assert.equal(conexao.usadas, 0, "grátis não conta no limite do plano");
  });
});

/* =========================================================
   5. Campanhas: portal primeiro, divisão e "só portal"
========================================================= */

const CONEXAO_OK = { org_id: ORG, ativo: true, phone_number_id: "PN1", token_cifrado: "v1:x", modelos_status: { campanha: "APPROVED" } };

function cenarioCampanha() {
  return bancoFalso({
    organizations: [{ id: ORG, name: "Clínica Bella", pais: "BR" }],
    campanhas_config: [{ org_id: ORG, limite_diario: 100, custo_whatsapp: 0.4 }],
    clients: [
      { id: "ana", org_id: ORG, name: "Ana", phone: "11988887777", campanhas_optout: false },
      { id: "bia", org_id: ORG, name: "Bia", phone: "11977776666", campanhas_optout: false },
      { id: "carla", org_id: ORG, name: "Carla", phone: "", campanhas_optout: false },
      { id: "duda", org_id: ORG, name: "Duda", phone: "11966665555", campanhas_optout: true },
    ],
    agenda: [],
    portal_push_inscricoes: [{ org_id: ORG, client_id: "bia", endpoint: "https://push/x" }],
    client_events: [],
    whatsapp_conexoes: [CONEXAO_OK],
    campanhas: [],
    campanha_envios: [],
    envios_canal: [],
  });
}

function depsFalsos() {
  const push = [];
  const whats = [];
  return {
    push,
    whats,
    deps: {
      baseUrl: "https://app.x",
      mensagemCampanha,
      enviarPush: async (admin, { clientId }) => {
        push.push(clientId);
        return { enviados: 1 };
      },
      enviarWhats: async ({ corpo }) => {
        whats.push(corpo);
        return { sent: true, id: `wamid.${whats.length}` };
      },
    },
  };
}

const ENTRADA = { nome: "Volta", mensagem: "Oi, {nome}! Sentimos sua falta.", filtro: {}, usar_portal: true, usar_whatsapp: true };

describe("Campanha pelo portal primeiro", () => {
  it("regras: só portal desliga o WhatsApp e deixa de fora quem não tem portal", () => {
    const n = normalizarCampanha({ ...ENTRADA, so_portal: true });
    assert.deepEqual([n.campanha.usar_portal, n.campanha.usar_whatsapp, n.campanha.so_portal], [true, false, true]);
    assert.equal(normalizarCampanha(ENTRADA).campanha.so_portal, false);
    assert.deepEqual(canalDaPaciente({ soPortal: true, temPortal: false, usarWhatsapp: true, whatsappOk: true, telefoneOk: true }), { canal: "fora", motivo: "sem_portal" });
    assert.equal(canalDaPaciente({ soPortal: true, temPortal: true }).canal, "portal");
    assert.deepEqual(divisaoCampanha({ portal: 3, whatsapp: 2, clique: 1 }, 0.4), { portal: 3, whatsapp: 2, clique: 1, custo: 0.8, economia: 1.2 });
  });

  it("prévia divide: X de graça pelo portal, Y pelo WhatsApp com custo estimado", async () => {
    const admin = cenarioCampanha();
    const p = await previaCampanha(admin, { orgId: ORG, input: ENTRADA, agora: AGORA });
    assert.equal(p.ok, true, p.erro);
    const canal = Object.fromEntries(p.pessoas.map((x) => [x.client_id, x.canal]));
    assert.deepEqual(canal, { ana: "whatsapp", bia: "portal", carla: "clique" });
    assert.deepEqual(p.divisao, { portal: 1, whatsapp: 1, clique: 1, custo: 0.4, economia: 0.4 });
    assert.equal(p.custo_estimado, 0.4);
    assert.equal(p.fora.optout, 1, "quem saiu das campanhas (LGPD) fica de fora");
    assert.equal(admin.db.campanhas.length, 0, "prévia não envia");
  });

  it("só portal: custo zero; quem não tem portal fica de fora (nem WhatsApp, nem clique)", async () => {
    const admin = cenarioCampanha();
    const p = await previaCampanha(admin, { orgId: ORG, input: { ...ENTRADA, so_portal: true }, agora: AGORA });
    assert.deepEqual(p.pessoas.map((x) => x.client_id), ["bia"]);
    assert.equal(p.fora.sem_portal, 2);
    assert.equal(p.custo_estimado, 0);
    assert.equal(p.so_portal, true);

    const f = depsFalsos();
    const r = await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, so_portal: true, client_ids: ["ana", "bia", "carla"] }, agora: AGORA, deps: f.deps });
    assert.equal(r.ok, true, r.erro);
    assert.equal(r.total, 1);
    assert.deepEqual(f.push, ["bia"]);
    assert.equal(f.whats.length, 0);
    assert.equal(admin.db.campanhas[0].so_portal, true);
    assert.equal(admin.db.campanhas[0].custo_estimado, 0);
    assert.deepEqual(admin.db.envios_canal.map((e) => [e.client_id, e.tipo, e.canal, e.gratis]), [["bia", "campanha", "portal", true]]);
  });

  it("envio registra grátis (portal) e pago (WhatsApp de marketing)", async () => {
    const admin = cenarioCampanha();
    const f = depsFalsos();
    const r = await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, client_ids: ["ana", "bia", "carla"] }, agora: AGORA, deps: f.deps });
    assert.equal(r.ok, true, r.erro);
    assert.deepEqual(f.push, ["bia"]);
    assert.equal(f.whats.length, 1);
    const reg = admin.db.envios_canal.map((e) => `${e.client_id}:${e.canal}:${e.gratis}`).sort();
    assert.deepEqual(reg, ["ana:whatsapp_modelo:false", "bia:portal:true"]);
  });

  it("só portal: aviso que não chega não vira WhatsApp nem clique", async () => {
    const admin = cenarioCampanha();
    const f = depsFalsos();
    f.deps.enviarPush = async () => ({ enviados: 0 });
    await confirmarCampanha(admin, { orgId: ORG, input: { ...ENTRADA, so_portal: true, client_ids: ["bia"] }, agora: AGORA, deps: f.deps });
    const e = admin.db.campanha_envios[0];
    assert.equal(e.canal, "portal");
    assert.equal(e.status, "pulada");
    await processarFilaCampanhas(admin, { agora: AGORA, deps: f.deps });
    assert.equal(f.whats.length, 0);
  });
});

/* =========================================================
   6. Fiação: robô diário, telas, idiomas, SQL e npm test
========================================================= */

describe("Fiação", () => {
  it("robô diário: portal, depois janela grátis, depois modelo pago; registra cada envio", () => {
    const c = src("routes/lembretes-auto.js");
    const iPush = c.indexOf("enviarParaPaciente(admin");
    const iJanela = c.indexOf("janelaDaPaciente(admin");
    const iModelo = c.indexOf("const corpo = mensagemLembrete(");
    assert.ok(iPush > 0 && iPush < iJanela && iJanela < iModelo, "ordem: portal → janela → modelo");
    assert.match(c, /canal: CANAIS\.portal/);
    assert.match(c, /canal: CANAIS\.janela/);
    assert.match(c, /canal: CANAIS\.modelo/);
    assert.match(c, /channel: "janela_gratis"/, "grátis não conta no limite do plano");
    assert.match(c, /const janela = !emSilencio &&/, "silêncio vale também na janela");
    assert.match(c, /detalhesDoHorario\(admin, ag\)/);
    // Quem tem o portal não recebe WhatsApp; quem não tem continua recebendo.
    assert.match(c, /const conexao = viaPush \? null : await conexaoDaClinica/);
  });

  it("webhook guarda a hora da mensagem da paciente", () => {
    const r = src("lib/robo-atendimento.js");
    assert.match(r, /marcarMensagemDaPaciente\(admin/);
    assert.match(r, /m\.timestamp/);
  });

  it("convites do portal: depois de marcar, ao confirmar, pelo link e no fim do atendimento", () => {
    assert.match(src("js/Client/agenda.client.js"), /convidarParaAvisos\(\{ momento: "marcou" \}\)/);
    assert.match(src("js/Client/portal.js"), /if \(confirmou\) convidarParaAvisos\(\{ momento: "confirmou" \}\)/);
    assert.match(src("js/Client/portal.js"), /params\.get\("avisos"\) === "1"/);
    assert.match(src("js/Client/dashboard.client.js"), /convidarParaAvisos\(\{ momento: "link", forcar: true \}\)/);
    assert.match(src("js/views/avaliacoes-indicacao.views.js"), /r\.avisos_portal === false/);
    assert.match(src("lib/avaliacoes-indicacao.js"), /avisos_portal/);
  });

  it("convite não insiste: 'Agora não' vale 14 dias", () => {
    const agora = Date.parse("2026-12-10T12:00:00Z");
    assert.equal(DIAS_SEM_CONVITE, 14);
    assert.equal(podeConvidar(null, agora), true);
    assert.equal(podeConvidar(agora - 3 * 86400000, agora), false);
    assert.equal(podeConvidar(agora - 15 * 86400000, agora), true);
  });

  it("telas: só portal na campanha, divisão com custo estimado e cartão de economia", () => {
    const v = src("js/views/campanhas.views.js");
    assert.match(v, /id="cpSoPortal"/);
    assert.match(v, /so_portal: !!el\.querySelector\("#cpSoPortal"\)/);
    assert.match(v, /\{p\} de graça pelo portal, \{w\} pelo WhatsApp \(custo estimado \{c\}\)/);
    assert.match(v, /recursoDisponivel\("whatsapp_cloud"\) \? `<p class="cp-divisao">/, "WhatsApp oficial só no Brasil");
    const f = src("js/views/whatsapp-clinica-ficha.js");
    assert.match(f, /cartaoEconomiaHtml\(s\.economia\)/);
    assert.match(f, /O valor real está na fatura da Meta/, "deixa claro que é estimativa");
    assert.match(src("routes/whatsapp-conexao.js"), /painelEconomia\(admin, \{ orgId \}\)/);
    assert.match(src("routes/campanhas.js"), /so_portal: b\.so_portal === true/);
    assert.match(src("js/views/procedimento.views.js"), /id="procPreparo"/);
  });

  it("sem preço fixo da Meta no código novo", () => {
    for (const p of ["js/utils/whatsapp-economia.js", "lib/whatsapp-economia.js"]) {
      assert.ok(!/0[.,][0-9]{2,}/.test(src(p).replace(/\/\*[\s\S]*?\*\//g, "")), `${p} sem valor fixo`);
    }
  });

  it("textos novos das telas estão no sistema de idiomas (pt, es, en)", () => {
    const chaves = new Set(textos.map((l) => l[0]));
    const arquivos = ["js/Client/avisos-celular.client.js", "js/views/whatsapp-clinica-ficha.js", "js/views/campanhas.views.js"];
    assert.ok(chaves.has("Convide a paciente a ligar os avisos no portal (botão “Receber avisos no celular”): os próximos lembretes chegam de graça, sem gastar WhatsApp."));
    const novos = [
      "Quer receber o lembrete deste horário direto no celular? É de graça e tem botão para confirmar.",
      "Economia no WhatsApp (este mês)",
      "{p} de graça pelo portal, {w} pelo WhatsApp (custo estimado {c})",
      "Só pelo portal (custo zero): quem não tem o portal fica de fora",
      "Orientações de preparo (opcional)",
    ];
    for (const k of novos) assert.ok(chaves.has(k), `falta em textos.js: ${k}`);
    for (const a of arquivos) {
      for (const m of src(a).matchAll(/\bt\("([^"]+)"/g)) assert.ok(chaves.has(m[1]), `${a}: "${m[1]}" sem tradução`);
    }
    for (const l of textos.filter((x) => novos.includes(x[0]))) assert.equal(l.length, 3);
  });

  it("SQL colar + migration e lote no npm test", () => {
    const sql = src("supabase/supabase-whatsapp-economia-colar.sql");
    assert.match(sql, /whatsapp_conversas ADD COLUMN IF NOT EXISTS ultima_msg_paciente_em timestamptz/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.envios_canal/);
    assert.match(sql, /gratis boolean NOT NULL DEFAULT false/);
    assert.match(sql, /campanhas ADD COLUMN IF NOT EXISTS so_portal/);
    assert.match(sql, /procedures ADD COLUMN IF NOT EXISTS preparo/);
    assert.match(src("supabase/migrations/20261219100000_whatsapp_economia.sql"), /supabase-whatsapp-economia-colar\.sql/);
    assert.match(src("package.json"), /scripts\/test-lote142-whatsapp-economia\.js/);
  });
});
