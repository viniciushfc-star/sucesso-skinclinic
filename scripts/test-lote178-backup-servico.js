/** Lote 178 — a cópia completa de ponta a ponta, com banco e fotos de mentira. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const PAC = "33333333-3333-4333-8333-333333333333";

// Troca só o que depende do navegador e do login.
const falsos = {
  "core/supabase.js": "export const supabase = globalThis.__banco;",
  "core/org.js": `export const getActiveOrg = () => "${ORG}"; export const withOrg = (q) => q.eq("org_id", "${ORG}");`,
  "core/permissions.js": "export const ehDonaDaClinica = async () => globalThis.__dona;",
  "services/audit.service.js": "export const audit = async (a) => { globalThis.__audit.push(a.action); };",
};
register("data:text/javascript," + encodeURIComponent(`const f=${JSON.stringify(falsos)};
export async function load(url, ctx, next){ for (const k in f) if (url.endsWith("/js/"+k)) return {format:"module",source:f[k],shortCircuit:true}; return next(url, ctx); }`));

const linhas = {
  clients: [{ id: PAC, org_id: ORG, name: "Ana", notes: "Alérgica", state: "arquivado", avatar_url: `${ORG}/${PAC}/avatar.jpg` }, { id: "x", org_id: OUTRA, name: "De outra" }],
  // 1500 agendamentos: passa das 1000 linhas que o banco devolve por vez.
  agenda: Array.from({ length: 1500 }, (_, i) => ({ id: `a${String(i).padStart(4, "0")}`, org_id: ORG, cliente_id: PAC, data: "2026-12-01", hora: "10:00" })),
  anamnesis_registros: [{ id: "r1", org_id: ORG, client_id: PAC, ficha: { gestante: "nao" }, fotos: [{ url: `${ORG}/${PAC}/1.jpg` }, { url: `${ORG}/${PAC}/sumiu.jpg` }] }],
  anamnesis_assinaturas: [{ id: "s1", registro_id: "r1" }, { id: "s2", registro_id: "de-outra-clinica" }],
  contratos: [{ id: "c1", org_id: ORG, client_id: PAC, titulo: "Termo", assinado_nome: "Ana Souza" }],
  estoque_produtos: [{ id: "e1", org_id: ORG, nome: "Toxina", imagem_url: `${ORG}/produtos/p.png` }],
};
const arquivos = { "client-photos": [`${ORG}/${PAC}/avatar.jpg`, `${ORG}/produtos/p.png`], "anamnese-fotos": [`${ORG}/${PAC}/1.jpg`] };
let quebrar = "";
globalThis.__banco = {
  from(t) {
    let r = linhas[t] || [];
    const q = {
      select: () => q, order: () => q,
      eq: (c, v) => { r = r.filter((l) => l[c] === v); return q; },
      maybeSingle: async () => ({ data: { name: "Clínica Teste" } }),
      range: async (a, b) => (t === quebrar ? { data: null, error: { message: "x" } } : { data: r.slice(a, Math.min(b + 1, a + 1000)), error: null }),
    };
    return q;
  },
  storage: { from: (b) => ({ download: async (p) => ({ data: arquivos[b]?.includes(p) ? new Blob(["foto"]) : null }) }) },
};
globalThis.__audit = [];
globalThis.__dona = true;
const { gerarBackupCompleto } = await import("../js/services/backup-completo.service.js");

/** Lê o ZIP pelo índice (sem compressão). */
async function abrir(blob) {
  const b = Buffer.from(await blob.arrayBuffer());
  const fim = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const saida = {};
  for (let i = 0, p = b.readUInt32LE(fim + 16); i < b.readUInt16LE(fim + 10); i++) {
    const n = b.readUInt16LE(p + 28);
    const ini = b.readUInt32LE(p + 42);
    const de = ini + 30 + b.readUInt16LE(ini + 26);
    saida[b.toString("utf8", p + 46, p + 46 + n)] = b.toString("utf8", de, de + b.readUInt32LE(p + 24));
    p += 46 + n;
  }
  return saida;
}
const rodar = async () => {
  const zips = [];
  const r = await gerarBackupCompleto({ salvar: (z) => zips.push(z) });
  return { r, z: await abrir(zips[0]) };
};

describe("cópia completa de ponta a ponta", () => {
  it("leva ficha, fotos, termo e estoque; só desta clínica; e avisa a foto que faltou", async () => {
    const { r, z } = await rodar();
    const pasta = "pacientes/Ana (33333333)";
    const ficha = z[`${pasta}/ficha.html`];
    assert.match(ficha, /Alérgica/);
    assert.match(ficha, /Ana Souza/);
    assert.match(ficha, /src="fotos\/1\.jpg"/);
    assert.equal(z[`${pasta}/fotos/1.jpg`], "foto");
    assert.equal(z[`${pasta}/fotos/avatar.jpg`], "foto");
    assert.ok(Object.keys(z).some((k) => k.startsWith("estoque/fotos/")));
    assert.match(z["planilhas/estoque_produtos.csv"], /Toxina/);
    const tudo = JSON.parse(z["dados/completo.json"]);
    assert.equal(tudo.agenda.length, 1500);
    assert.equal(tudo.anamnese_assinaturas.length, 1);
    assert.ok(!JSON.stringify(z).includes("De outra"));
    const basico = JSON.parse(z["dados/restaurar.json"]);
    assert.equal(basico.agenda.length, 1500);
    assert.equal(basico.clientes[0].observacoes, "Alérgica");
    assert.equal(r.fotos, 3);
    assert.deepEqual(r.fotosFalhas, [`${pasta}/fotos/sumiu.jpg`]);
    assert.match(z["LEIA-ME.txt"], /INCOMPLETA/);
    assert.deepEqual(globalThis.__audit, ["backup.completo"]);
  });
  it("planilha que o banco recusou aparece como falha", async () => {
    quebrar = "contratos";
    const { r, z } = await rodar();
    quebrar = "";
    assert.deepEqual(r.falhas, ["termos_e_contratos"]);
    assert.match(z["LEIA-ME.txt"], /termos e contratos: não consegui ler/);
  });
  it("paciente criada por teste não vai, nem o que é dela; e o LEIA-ME avisa", async () => {
    const antes = { ...linhas };
    linhas.clients = [...linhas.clients, { id: "falsa", org_id: ORG, name: "E2E-GF-1799", state: "arquivado" }];
    linhas.anamnesis_registros = [...linhas.anamnesis_registros, { id: "r9", org_id: ORG, client_id: "falsa", ficha: {} }];
    linhas.anamnesis_assinaturas = [...linhas.anamnesis_assinaturas, { id: "s9", registro_id: "r9" }];
    linhas.agenda = [...linhas.agenda, { id: "b1", org_id: ORG, cliente_id: "falsa" }, { id: "b2", org_id: ORG, cliente_id: null }];
    const { r, z } = await rodar();
    Object.assign(linhas, antes);
    const tudo = JSON.parse(z["dados/completo.json"]);
    assert.equal(r.pacientes, 1);
    assert.ok(!Object.keys(z).some((k) => k.includes("E2E-GF")));
    assert.deepEqual([tudo.pacientes.length, tudo.anamneses.length, tudo.anamnese_assinaturas.length], [1, 1, 1]);
    assert.equal(tudo.agenda.length, 1501, "só o horário da paciente de teste sai");
    assert.match(z["LEIA-ME.txt"], /1 paciente\(s\) criada\(s\) por testes/);
  });
  it("quem não é a dona não baixa", async () => {
    globalThis.__dona = false;
    await assert.rejects(rodar(), /administradora/);
  });
});
