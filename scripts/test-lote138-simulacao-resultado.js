/**
 * Lote 138 — Simulação de resultado sobre a foto da paciente (consulta).
 * Banco, Storage e IA simulados: nada sai para a internet.
 * Regras: aceite da paciente (pode recusar), quem gerou e quando, plano Com IA + usos + teto,
 * só o recorte vai para a IA e não fica guardado, aviso "não é promessa" fixo e gravado na imagem,
 * fora da montagem antes/depois e sem download, avisos do CFM só no Brasil.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANGULOS_SIMULACAO,
  AVISO_SIMULACAO,
  AVISO_CFM_SIMULACAO,
  FEATURE_SIMULACAO,
  INTENSIDADES_SIMULACAO,
  TIPOS_SIMULACAO,
  VERSAO_CONSENTIMENTO_SIMULACAO,
  ajustarQuadro,
  caminhoSimulacao,
  fotosSimulaveis,
  lerImagemDataUrl,
  normalizarPedido,
  podeSimularFoto,
  promptSimulacao,
  quadroSugerido,
  rotuloSimulacao,
} from "../js/utils/simulacao-resultado.js";
import { CONSENTIMENTO_IA_SIMULACAO, AVISO_IA_SIMULACAO_CLINICA } from "../js/utils/avisos-legais.js";
import {
  SimulacaoErro,
  gerarSimulacao,
  registrarConsentimentoSimulacao,
  salvarSimulacao,
  simulacoesSalvas,
} from "../lib/simulacao-resultado.js";
import { estimarCustoImagem, simularImagem } from "../ai/core/imagem.js";
import { IMAGE_EDIT_MODEL_PADRAO } from "../lib/openai-config.js";
import { regrasMontagem } from "../js/utils/fotos-padronizadas.js";
import handler from "../routes/simulacao-resultado.js";
import textos from "../js/i18n/textos.js";
import { t } from "../js/i18n/index.js";
import { problemasIdempotencia } from "./lib-sql-idempotente.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/* ---------- Banco e Storage em memória ---------- */
function bancoFalso(tabelas = {}) {
  const db = Object.fromEntries(Object.entries(tabelas).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  const arquivos = new Map();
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
  const storage = {
    from: (bucket) => ({
      async upload(path, buf, opts) {
        if (arquivos.has(`${bucket}/${path}`) && !opts?.upsert) return { error: { message: "já existe" } };
        arquivos.set(`${bucket}/${path}`, { bytes: Buffer.from(buf), opts });
        return { data: { path }, error: null };
      },
      async createSignedUrl(path, seg) {
        return { data: { signedUrl: `https://storage.test/${bucket}/${path}?token=x&exp=${seg}` }, error: null };
      },
    }),
  };
  return { db, from, storage, arquivos };
}

const ORG = "org1";
const USER = { id: "user_1", email: "bia@clinica.test", user_metadata: {} };
const NOME = "Dra. Bia Ramos";
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(400, 7)]);
const dataUrl = (buf, tipo = "jpeg") => `data:image/${tipo};base64,${buf.toString("base64")}`;
const RESPOSTA_IA = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 9)]).toString("base64");

function cenario(extra = {}) {
  return bancoFalso({
    clients: [
      { id: "cli1", org_id: ORG, name: "Ana Souza" },
      { id: "cli2", org_id: ORG, name: "Bruna Lima" },
    ],
    client_evolution_photos: [
      { id: "f_frente", org_id: ORG, client_id: "cli1", angulo: "frente", photo_url: "org1/cli1/evolution/a.jpg", taken_at: "2026-12-01" },
      { id: "f_mao", org_id: ORG, client_id: "cli1", angulo: "maos", photo_url: "org1/cli1/evolution/b.jpg", taken_at: "2026-12-01" },
      { id: "f_antiga", org_id: ORG, client_id: "cli1", angulo: null, photo_url: "org1/cli1/evolution/c.jpg", taken_at: "2026-01-01" },
      { id: "f_outra", org_id: ORG, client_id: "cli2", angulo: "frente", photo_url: "org1/cli2/evolution/d.jpg", taken_at: "2026-12-01" },
    ],
    simulacoes_resultado: [],
    ai_usage_events: [],
    profiles: [{ id: USER.id, nome: NOME }],
    ...extra,
  });
}

/** IA simulada: registra o que recebeu (com cópia do recorte) e devolve uma imagem. */
function iaFalsa({ b64 = RESPOSTA_IA, falha = false } = {}) {
  const chamadas = [];
  return {
    chamadas,
    simular: async (o) => {
      chamadas.push({ ...o, copia: Buffer.from(o.imagem), ref: o.imagem });
      if (falha) throw new Error("IA fora do ar");
      return { b64, model: IMAGE_EDIT_MODEL_PADRAO, quality: "medium", costUsd: 0.012 };
    },
  };
}

async function aceitar(admin, extra = {}) {
  return registrarConsentimentoSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, clientId: "cli1", fotoId: "f_frente", resposta: "aceito", ...extra });
}

const pedido = { tipo: "rugas_testa", intensidade: "leve" };

/* ---------- Regras puras ---------- */
describe("Simulação — regras", () => {
  it("tipos pedidos e três intensidades", () => {
    const chaves = TIPOS_SIMULACAO.map((x) => x.chave);
    for (const k of ["rugas_testa", "rugas_olhos", "olheira", "labios", "mandibula", "manchas"]) assert.ok(chaves.includes(k), k);
    assert.deepEqual(INTENSIDADES_SIMULACAO.map((i) => i.chave), ["leve", "moderada", "acentuada"]);
    assert.equal(FEATURE_SIMULACAO, "simulacao-resultado");
    assert.match(VERSAO_CONSENTIMENTO_SIMULACAO, /^ia-simulacao-/);
  });

  it("só foto padronizada de frente, 45° ou perfil", () => {
    assert.deepEqual([...ANGULOS_SIMULACAO], ["frente", "45_direita", "45_esquerda", "perfil_direito", "perfil_esquerdo"]);
    assert.ok(podeSimularFoto({ photo_url: "u", angulo: "45_direita" }));
    assert.ok(!podeSimularFoto({ photo_url: "u", angulo: "maos" }));
    assert.ok(!podeSimularFoto({ photo_url: "u" }));
    assert.ok(!podeSimularFoto({ angulo: "frente" }));
    assert.equal(fotosSimulaveis([{ photo_url: "u", angulo: "frente" }, { photo_url: "u", angulo: "olhos" }]).length, 1);
    assert.equal(normalizarPedido({ ...pedido, angulo: "olhos" }).ok, false);
    assert.equal(normalizarPedido({ tipo: "nariz", intensidade: "leve", angulo: "frente" }).ok, false);
    assert.equal(normalizarPedido({ tipo: "olheira", intensidade: "forte", angulo: "frente" }).ok, false);
    assert.deepEqual(normalizarPedido({ ...pedido, angulo: "perfil_direito" }), { ok: true, ...pedido, angulo: "perfil_direito" });
  });

  it("instrução da IA: uma mudança só, mantém a pessoa, sem filtro de beleza", () => {
    const p = promptSimulacao({ tipo: "labios", intensidade: "acentuada" });
    assert.match(p, /lips/);
    assert.match(p, /Make one change only/);
    assert.match(p, /identity/);
    assert.match(p, /No makeup, no beauty filter/);
    assert.match(p, /still realistic/);
    assert.equal(promptSimulacao({ tipo: "x", intensidade: "leve" }), "");
    assert.ok(!/nome|Ana/i.test(p), "sem dado da paciente no pedido");
  });

  it("quadro sempre quadrado e dentro da foto", () => {
    const q = quadroSugerido("labios", 1200, 1500);
    assert.ok(q.x >= 0 && q.y >= 0 && q.x + q.lado <= 1200 && q.y + q.lado <= 1500);
    const canto = ajustarQuadro({ cx: -500, cy: 99999, lado: 5000 }, 800, 1000);
    assert.deepEqual(canto, { x: 0, y: 200, lado: 800 });
    assert.equal(ajustarQuadro({ cx: 10, cy: 10, lado: 1 }, 800, 1000).lado, 64);
  });

  it("imagem só JPEG/PNG de verdade e dentro do limite", () => {
    assert.equal(lerImagemDataUrl(dataUrl(JPEG), 10_000).mime, "image/jpeg");
    assert.equal(lerImagemDataUrl(dataUrl(PNG, "png"), 10_000).mime, "image/png");
    assert.equal(lerImagemDataUrl(dataUrl(Buffer.from("<svg onload=alert(1)>")), 10_000).ok, false);
    assert.equal(lerImagemDataUrl("data:image/gif;base64,R0lGOD", 10_000).ok, false);
    assert.equal(lerImagemDataUrl(dataUrl(JPEG), 100).ok, false);
    assert.equal(lerImagemDataUrl("https://x/y.jpg", 10_000).ok, false);
  });

  it("Storage: sempre com o prefixo da clínica; nada de caminho estranho", () => {
    assert.equal(caminhoSimulacao("org1", "cli1", "s1"), "org1/cli1/simulacao/s1.jpg");
    assert.equal(caminhoSimulacao("org1", "../cli1", "s1"), null);
    assert.equal(caminhoSimulacao("", "cli1", "s1"), null);
  });

  it("registro mostra o quê, quando e quem gerou", () => {
    const r = rotuloSimulacao({ tipo: "olheira", intensidade: "moderada", gerado_em: "2026-12-12T15:00:00Z", gerado_por_nome: NOME });
    assert.equal(r, `12/12/2026 · Preencher olheira (moderada) · por ${NOME}`);
  });
});

/* ---------- Fluxo no servidor ---------- */
describe("Simulação — aceite, geração e prontuário", () => {
  it("paciente recusa: fica registrado e nada vai para a IA", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    const r = await aceitar(admin, { resposta: "recusado" });
    assert.equal(r.status, "recusada");
    const linha = admin.db.simulacoes_resultado[0];
    assert.equal(linha.consentimento, "recusado");
    assert.equal(linha.consentimento_versao, VERSAO_CONSENTIMENTO_SIMULACAO);
    assert.equal(linha.gerado_por_nome, NOME);
    await assert.rejects(
      gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id: r.id, ...pedido, recorte: dataUrl(JPEG), ia }),
      (e) => e instanceof SimulacaoErro && e.status === 403 && e.motivo === "recusado"
    );
    assert.equal(ia.chamadas.length, 0);
  });

  it("aceite só com foto padronizada da própria paciente", async () => {
    const admin = cenario();
    await assert.rejects(aceitar(admin, { resposta: "talvez" }), (e) => e.status === 400);
    await assert.rejects(aceitar(admin, { fotoId: "f_mao" }), (e) => e.status === 400 && /frente, 45° ou perfil/.test(e.message));
    await assert.rejects(aceitar(admin, { fotoId: "f_antiga" }), (e) => e.status === 400);
    await assert.rejects(aceitar(admin, { fotoId: "f_outra" }), (e) => e.status === 404);
    await assert.rejects(aceitar(admin, { clientId: "cli_de_outra_clinica" }), (e) => e.status === 404);
    assert.equal(admin.db.simulacoes_resultado.length, 0);
  });

  it("aceita → gera: só o recorte vai, sem nome; volta para a tela; nada guardado; registra quem e quando", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    const { id } = await aceitar(admin);
    const r = await gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: dataUrl(JPEG), ia });
    assert.equal(r.imagem, `data:image/jpeg;base64,${RESPOSTA_IA}`);
    assert.equal(r.aviso, AVISO_SIMULACAO);
    assert.equal(ia.chamadas.length, 1);
    const c = ia.chamadas[0];
    assert.ok(c.copia.equals(JPEG), "manda o recorte como veio");
    assert.equal(c.mime, "image/jpeg");
    assert.equal(c.feature, FEATURE_SIMULACAO);
    assert.equal(c.orgId, ORG);
    assert.ok(!JSON.stringify({ ...c, copia: null, ref: null, imagem: null }).includes("Ana"), "sem nome da paciente");
    assert.ok(c.ref.every((b) => b === 0), "recorte zerado na memória depois");
    const linha = admin.db.simulacoes_resultado[0];
    assert.equal(linha.status, "gerada");
    assert.equal(linha.gerado_por, USER.id);
    assert.equal(linha.gerado_por_nome, NOME);
    assert.ok(linha.gerado_em);
    assert.equal(linha.modelo, IMAGE_EDIT_MODEL_PADRAO);
    assert.equal(linha.custo_usd, 0.012);
    assert.equal(linha.imagem_path, undefined);
    assert.equal(admin.arquivos.size, 0, "mostrar sem salvar não grava imagem");
  });

  it("recorte zerado mesmo quando a IA falha; recorte inválido nem chega à IA", async () => {
    const admin = cenario();
    const ia = iaFalsa({ falha: true });
    const { id } = await aceitar(admin);
    await assert.rejects(gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: dataUrl(JPEG), ia }));
    assert.ok(ia.chamadas[0].ref.every((b) => b === 0));
    const ia2 = iaFalsa();
    await assert.rejects(
      gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: "data:image/svg+xml;base64,PHN2Zz4=", ia: ia2 }),
      (e) => e.status === 413
    );
    await assert.rejects(gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, tipo: "nariz", intensidade: "leve", recorte: dataUrl(JPEG), ia: ia2 }), (e) => e.status === 400);
    assert.equal(ia2.chamadas.length, 0);
  });

  it("outra variação na mesma consulta: registro novo ligado ao mesmo aceite; aceite vencido pede de novo", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    const { id } = await aceitar(admin);
    await gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: dataUrl(JPEG), ia });
    const r2 = await gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, tipo: "olheira", intensidade: "moderada", recorte: dataUrl(JPEG), ia });
    assert.notEqual(r2.id, id);
    const nova = admin.db.simulacoes_resultado.find((x) => x.id === r2.id);
    assert.equal(nova.consentimento_ref, id);
    assert.equal(nova.tipo, "olheira");
    assert.equal(nova.status, "gerada");
    assert.equal(ia.chamadas.length, 2);

    const depois = new Date(Date.now() + 4 * 60 * 60 * 1000);
    await assert.rejects(
      gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: dataUrl(JPEG), ia, agora: depois }),
      (e) => e.status === 409 && e.motivo === "aceite_vencido"
    );
    assert.equal(ia.chamadas.length, 2);
  });

  it("plano Essencial e 300 usos: barra antes de chamar a IA", async () => {
    const ia = iaFalsa();
    let admin = cenario({ assinaturas_clinica: [{ org_id: ORG, plano: "essencial", status: "ativa" }] });
    let { id } = await aceitar(admin);
    await assert.rejects(gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: dataUrl(JPEG), ia }), (e) => e.status === 403 && e.motivo === "plano");
    const mes = new Date().toISOString();
    const usos = Array.from({ length: 300 }, (_, i) => ({ id: `u${i}`, org_id: ORG, feature: "copiloto", created_at: mes }));
    admin = cenario({ assinaturas_clinica: [{ org_id: ORG, plano: "ia", status: "ativa" }], ai_usage_events: usos });
    ({ id } = await aceitar(admin));
    await assert.rejects(
      gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: dataUrl(JPEG), ia }),
      (e) => e.status === 429 && e.motivo === "limite" && /300/.test(e.message)
    );
    assert.equal(ia.chamadas.length, 0);
  });

  it("salvar: só depois de gerar, com o aviso, no Storage com o prefixo da clínica; uma vez só", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    const { id } = await aceitar(admin);
    await assert.rejects(salvarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, imagem: dataUrl(JPEG), avisoGravado: AVISO_SIMULACAO }), (e) => e.status === 409);
    await gerarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, ...pedido, recorte: dataUrl(JPEG), ia });
    await assert.rejects(salvarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, imagem: dataUrl(JPEG), avisoGravado: "" }), (e) => e.status === 400);
    await assert.rejects(salvarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, imagem: dataUrl(PNG, "png"), avisoGravado: AVISO_SIMULACAO }), (e) => e.status === 413);
    const r = await salvarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, imagem: dataUrl(JPEG), avisoGravado: AVISO_SIMULACAO });
    assert.equal(r.status, "salva");
    const linha = admin.db.simulacoes_resultado[0];
    assert.equal(linha.imagem_path, `${ORG}/cli1/simulacao/${id}.jpg`);
    assert.equal(linha.aviso_gravado, AVISO_SIMULACAO);
    assert.equal(linha.salvo_por_nome, NOME);
    assert.ok(admin.arquivos.get(`client-photos/${ORG}/cli1/simulacao/${id}.jpg`).bytes.equals(JPEG));
    assert.equal(admin.arquivos.get(`client-photos/${ORG}/cli1/simulacao/${id}.jpg`).opts.upsert, false);
    await assert.rejects(salvarSimulacao(admin, { orgId: ORG, user: USER, nome: NOME, id, imagem: dataUrl(JPEG), avisoGravado: AVISO_SIMULACAO }), (e) => e.status === 409);
    // Fica fora das fotos de evolução (não entra em par antes/depois nem na montagem).
    assert.equal(admin.db.client_evolution_photos.length, 4);
  });

  it("lista do prontuário: só salvas, com URL assinada e só do prefixo da clínica", async () => {
    const admin = cenario({
      simulacoes_resultado: [
        { id: "s1", org_id: ORG, client_id: "cli1", status: "salva", imagem_path: `${ORG}/cli1/simulacao/s1.jpg`, tipo: "manchas", intensidade: "leve", salvo_em: "2026-12-12" },
        { id: "s2", org_id: ORG, client_id: "cli1", status: "gerada", tipo: "manchas" },
        { id: "s3", org_id: ORG, client_id: "cli1", status: "salva", imagem_path: "outra_org/cli1/simulacao/s3.jpg", salvo_em: "2026-12-11" },
        { id: "s4", org_id: "outra_org", client_id: "cli1", status: "salva", imagem_path: "outra_org/cli1/simulacao/s4.jpg" },
      ],
    });
    const l = await simulacoesSalvas(admin, { orgId: ORG, clientId: "cli1" });
    assert.deepEqual(l.map((x) => x.id), ["s1", "s3"]);
    assert.match(l[0].url, /^https:\/\/storage\.test\/client-photos\/org1\/cli1\/simulacao\/s1\.jpg\?token=x&exp=3600$/);
    assert.equal(l[1].url, null);
    assert.deepEqual(await simulacoesSalvas(admin, { orgId: ORG, clientId: "" }), []);
  });
});

/* ---------- Camada oficial de IA ---------- */
describe("Simulação — custo e travas pela camada ai/core", () => {
  it("custo: pelos tokens quando a API informa; senão pela estimativa (≈ US$ 0,01)", () => {
    assert.equal(IMAGE_EDIT_MODEL_PADRAO, "gpt-image-1-mini");
    assert.equal(estimarCustoImagem({ model: "gpt-image-1-mini", quality: "medium" }), 0.012);
    const c = estimarCustoImagem({
      model: "gpt-image-1-mini",
      quality: "medium",
      usage: { input_tokens: 400, output_tokens: 1056, input_tokens_details: { text_tokens: 100, image_tokens: 300 } },
    });
    assert.equal(c, Math.round((100 * 2e-6 + 300 * 2.5e-6 + 1056 * 8e-6) * 1e6) / 1e6);
    assert.ok(c < 0.02);
  });

  it("simularImagem usa o executor, registra o custo como um uso e respeita os 300 usos", async () => {
    let recebido;
    const r = await simularImagem({
      imagem: JPEG,
      mime: "image/jpeg",
      prompt: "p",
      orgId: `org_sim_${Date.now()}`,
      feature: FEATURE_SIMULACAO,
      executar: async (img, opts) => {
        recebido = opts;
        return { b64: "QUJD", usage: null };
      },
    });
    assert.equal(r.b64, "QUJD");
    assert.equal(r.model, "gpt-image-1-mini");
    assert.equal(recebido.model, "gpt-image-1-mini");
    assert.equal(recebido.prompt, "p");
    assert.ok(r.costUsd > 0);

    const mes = new Date().toISOString();
    const usos = Array.from({ length: 300 }, (_, i) => ({ id: `x${i}`, org_id: ORG, feature: "copiloto", created_at: mes }));
    let chamou = false;
    await assert.rejects(
      simularImagem({ imagem: JPEG, prompt: "p", orgId: ORG, feature: FEATURE_SIMULACAO, adminLimites: cenario({ ai_usage_events: usos }), executar: async () => { chamou = true; return { b64: "x" }; } }),
      (e) => e.motivo === "limite"
    );
    assert.equal(chamou, false);
  });

  it("cliente OpenAI: edição de imagem sem guardar nada e passando pela camada ai/core", () => {
    const cli = src("lib/openai-client.js");
    assert.match(cli, /export async function editarImagem/);
    assert.match(cli, /images\.edit\(/);
    assert.match(src("ai/core/imagem.js"), /exigirLimitesDaClinica/);
    assert.match(src("ai/core/imagem.js"), /logUsageCusto/);
    assert.ok(!/openai-client/.test(src("lib/simulacao-resultado.js")), "a regra não chama a OpenAI direto");
  });
});

/* ---------- Rotas ---------- */
function resFalso() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.end = () => res;
  res.setHeader = () => {};
  return res;
}

describe("Simulação — rotas", () => {
  const auth = { user: USER, orgId: ORG };

  it("consentir → gerar → salvar → listar pela API", async () => {
    const admin = cenario();
    const ia = iaFalsa();
    let res = resFalso();
    await handler({ method: "POST", body: { acao: "consentir", client_id: "cli1", foto_id: "f_frente", resposta: "aceito" } }, res, { auth, admin });
    assert.equal(res.statusCode, 200);
    const id = res.body.id;
    res = resFalso();
    await handler({ method: "POST", body: { acao: "gerar", id, ...pedido, recorte: dataUrl(JPEG) } }, res, { auth, admin, ia });
    assert.equal(res.statusCode, 200);
    assert.match(res.body.imagem, /^data:image\/jpeg;base64,/);
    assert.equal(res.body.gerado_por_nome, NOME);
    res = resFalso();
    await handler({ method: "POST", body: { acao: "salvar", id, imagem: dataUrl(JPEG), aviso_gravado: AVISO_SIMULACAO } }, res, { auth, admin });
    assert.equal(res.statusCode, 200);
    res = resFalso();
    await handler({ method: "GET", query: { client_id: "cli1" } }, res, { auth, admin });
    assert.equal(res.body.salvas.length, 1);
  });

  it("erros viram mensagem em português com o código certo", async () => {
    const admin = cenario();
    let res = resFalso();
    await handler({ method: "POST", body: { acao: "baixar" } }, res, { auth, admin });
    assert.equal(res.statusCode, 400);
    res = resFalso();
    await handler({ method: "POST", body: { acao: "gerar", id: "nao_existe", ...pedido, recorte: dataUrl(JPEG) } }, res, { auth, admin, ia: iaFalsa() });
    assert.equal(res.statusCode, 404);
    assert.match(res.body.error, /não encontrada/);
    res = resFalso();
    await handler({ method: "DELETE" }, res, { auth, admin });
    assert.equal(res.statusCode, 405);
  });

  it("servidor: rotas registradas e permissão de IA (plano Com IA)", () => {
    const s = src("server.js");
    assert.match(s, /useApi\("get", "\/api\/simulacao-resultado"/);
    assert.match(s, /useApi\("post", "\/api\/simulacao-resultado"/);
    assert.match(src("routes/simulacao-resultado.js"), /permission: "ia:assist"/);
    assert.match(src("lib/api-auth.js"), /if \(isPermissaoDeIA\(permission\)\) await exigirPlanoComIA\(orgId\)/);
  });
});

/* ---------- Tela, avisos e regras do CFM ---------- */
describe("Simulação — tela e avisos", () => {
  const view = src("js/views/simulacao-resultado.views.js");

  it("aviso 'não é promessa' fixo na tela e gravado em toda imagem salva", () => {
    assert.equal(AVISO_SIMULACAO, "Simulação ilustrativa — não é promessa de resultado");
    assert.match(view, /function htmlAvisos\(\)[\s\S]*simulacao-aviso-fixo[\s\S]*AVISO_SIMULACAO/);
    assert.match(view, /function compor\([\s\S]*carimbarAviso\(ctx, c\.width, c\.height\)/);
    assert.match(view, /simulacao-aviso-sobre/);
    assert.match(view, /aviso_gravado: t\(AVISO_SIMULACAO\)/);
    // todas as telas da simulação começam pelos avisos
    assert.equal((view.match(/\$\{htmlAvisos\(\)\}/g) || []).length, 4);
  });

  it("CFM só no Brasil; 'não é promessa' em qualquer país", () => {
    assert.match(view, /recursoDisponivel\("cfm"\) \? `<p class="simulacao-aviso-cfm">/);
    assert.match(AVISO_CFM_SIMULACAO, /2\.336\/2023/);
    assert.match(AVISO_CFM_SIMULACAO, /2\.454\/2026/);
    assert.equal(t(AVISO_SIMULACAO, undefined, "en"), "Illustrative simulation — not a promise of results");
    assert.equal(t(AVISO_SIMULACAO, undefined, "es"), "Simulación ilustrativa — no es promesa de resultado");
  });

  it("sem baixar e fora da montagem antes/depois", () => {
    assert.ok(!/download|\.toBlob\(|href=/.test(view), "nenhum link ou botão de baixar");
    assert.match(view, /contextmenu/);
    for (const arq of ["js/views/fotos-padronizadas.views.js", "js/services/evolution-photos.service.js", "js/utils/antes-depois.js", "js/utils/fotos-padronizadas.js"]) {
      assert.ok(!/simulac/i.test(src(arq)), `${arq} não pode ler simulações`);
    }
    assert.ok(!/client_evolution_photos"\)\s*\.insert|addEvolutionPhoto/.test(src("lib/simulacao-resultado.js") + view), "simulação não vira foto de evolução");
    assert.equal(regrasMontagem({ finalidade: "divulgacao", nivel: "prontuario" }).permitido, false);
  });

  it("aceite da paciente antes da IA, com recusa; a decisão é da profissional", () => {
    assert.match(CONSENTIMENTO_IA_SIMULACAO, /não é promessa de resultado/);
    assert.match(CONSENTIMENTO_IA_SIMULACAO, /recorte da área, sem seu nome/);
    assert.match(CONSENTIMENTO_IA_SIMULACAO, /Você pode recusar/);
    assert.match(AVISO_IA_SIMULACAO_CLINICA, /decisão são suas/);
    assert.ok(view.indexOf('simulacaoAcao("consentir"') < view.indexOf('simulacaoAcao("gerar"'));
    assert.match(view, /id="simRecusa"/);
  });

  it("todo texto da tela passa pelo t() e tem tradução em espanhol e inglês", () => {
    const chaves = new Map(textos.map((l) => [l[0], l]));
    const usados = [...view.matchAll(/\bt\("([^"]+)"\)/g)].map((m) => m[1]);
    usados.push(AVISO_SIMULACAO, CONSENTIMENTO_IA_SIMULACAO, AVISO_IA_SIMULACAO_CLINICA);
    for (const x of [...TIPOS_SIMULACAO, ...INTENSIDADES_SIMULACAO]) usados.push(x.rotulo);
    const faltam = [...new Set(usados)].filter((k) => !chaves.get(k)?.[1] || !chaves.get(k)?.[2]);
    assert.deepEqual(faltam, []);
    assert.equal(new Set(textos.map((l) => l[0])).size, textos.length, "sem chave repetida");
  });

  it("botão na ficha só com IA e só nas fotos que podem ser simuladas", () => {
    const ficha = src("js/views/cliente-perfil.views.js");
    assert.match(ficha, /cachedCanIaAssist \? botaoSimularResultado\(ph\)/);
    assert.match(ficha, /cachedCanIaAssist \? `<button type="button" class="btn-secondary" id="btnSimularResultado">/);
    assert.match(view, /export function botaoSimularResultado\(foto\) \{\n  if \(!podeSimularFoto\(foto\)\) return "";/);
  });
});

/* ---------- Banco ---------- */
describe("Simulação — banco", () => {
  it("tabela separada, leitura só da clínica, salva exige aviso e aceite", () => {
    const colar = src("supabase/supabase-simulacao-resultado-colar.sql");
    const mig = src("supabase/migrations/20261217100000_simulacao_resultado.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), colar);
    assert.deepEqual(problemasIdempotencia(mig), []);
    assert.match(colar, /CREATE TABLE IF NOT EXISTS public\.simulacoes_resultado/);
    assert.match(colar, /ENABLE ROW LEVEL SECURITY/);
    assert.match(colar, /FOR SELECT TO authenticated/);
    assert.ok(!/FOR (INSERT|UPDATE|DELETE|ALL)/.test(colar), "equipe só lê; quem grava é o servidor");
    assert.match(colar, /status <> 'salva' OR \(imagem_path IS NOT NULL AND aviso_gravado IS NOT NULL AND consentimento = 'aceito'\)/);
    for (const col of ["consentimento", "consentimento_em", "gerado_por", "gerado_por_nome", "gerado_em", "modelo", "custo_usd"]) {
      assert.match(colar, new RegExp(`\\n  ${col} `), col);
    }
  });

  it("lote 138 está no npm test", () => {
    const pkg = JSON.parse(src("package.json"));
    assert.match(pkg.scripts.test, /scripts\/test-lote138-simulacao-resultado\.js/);
  });
});
