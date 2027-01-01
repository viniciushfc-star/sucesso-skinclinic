/** Lote 179 — restaurar a cópia completa: baixa o ZIP, apaga, restaura e compara (banco e fotos de mentira). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { register } from "node:module";
import { GravadorZip, crc32 } from "../js/utils/zip-gravar.js";
import { abrirZips } from "../js/utils/zip-ler.js";
import { TABELAS_BACKUP } from "../js/utils/backup-completo.js";
import { ORDEM_RESTAURAR, emLotes, fotosValidas, indicadoraPrimeiro, resumoDaRestauracao, textoDaPrevia, trocarCodigos } from "../js/utils/restaurar-completo.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const PAC = "33333333-3333-4333-8333-333333333333";
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const sql = src("supabase/supabase-restaurar-copia-colar.sql");

const falsos = {
  "core/supabase.js": "export const supabase = globalThis.__banco;",
  "core/org.js": "export const getActiveOrg = () => globalThis.__org; export const withOrg = (q) => q;",
  "core/permissions.js": "export const ehDonaDaClinica = async () => globalThis.__dona;",
  "services/audit.service.js": "export const audit = async () => {};",
};
register("data:text/javascript," + encodeURIComponent(`const f=${JSON.stringify(falsos)};
export async function load(url, ctx, next){ for (const k in f) if (url.endsWith("/js/"+k)) return {format:"module",source:f[k],shortCircuit:true}; return next(url, ctx); }`));

let banco = {};
let fotos = {};
let quebrar = "";
const chamadas = [];
globalThis.__org = ORG;
globalThis.__dona = true;
globalThis.__banco = {
  from(t) {
    let r = banco[t] || [];
    const q = {
      select: () => q, order: () => q,
      eq: (c, v) => { r = r.filter((l) => l[c] === v); return q; },
      maybeSingle: async () => ({ data: { name: "Clínica Teste" } }),
      range: async (a, b) => ({ data: r.slice(a, Math.min(b + 1, a + 1000)), error: null }),
    };
    return q;
  },
  rpc: async (nome, { p_org, p_tabela, p_linhas }) => {
    assert.equal(nome, "restaurar_copia");
    assert.equal(p_org, ORG);
    chamadas.push(p_tabela);
    if (p_tabela === quebrar) return { data: null, error: { message: "x" } };
    (banco[p_tabela] ||= []).push(...p_linhas);
    return { data: { entraram: p_linhas.length, ja_existiam: 0, recusadas: [], trocas: {} }, error: null };
  },
  storage: {
    from: (b) => ({
      download: async (p) => ({ data: fotos[`${b}/${p}`] ? new Blob([fotos[`${b}/${p}`]]) : null }),
      createSignedUrls: async (ps) => ({ data: ps.map((p) => ({ signedUrl: fotos[`${b}/${p}`] ? "ok" : null })), error: null }),
      upload: async (p, blob, o) => { assert.equal(o.upsert, false); fotos[`${b}/${p}`] = await blob.text(); return { error: null }; },
    }),
  },
};
const { gerarBackupCompleto } = await import("../js/services/backup-completo.service.js");
const { prepararRestauracao, restaurarCopia } = await import("../js/services/restaurar-completo.service.js");

const clinicaCheia = () => ({
  clients: [{ id: PAC, org_id: ORG, name: "Ana" }],
  anamnesis_funcoes: [{ id: "f1", org_id: ORG, nome: "Facial" }],
  anamnesis_registros: [{ id: "r1", org_id: ORG, client_id: PAC, funcao_id: "f1", created_at: "2026-01-01T10:00:00Z", fotos: [{ url: `${ORG}/${PAC}/1.jpg` }] }],
  contratos: [{ id: "c1", org_id: ORG, client_id: PAC, status: "assinado", assinado_nome: "Ana Souza" }],
  estoque_produtos: [{ id: "e1", org_id: ORG, nome: "Toxina", imagem_url: `${ORG}/produtos/p.png` }],
  agenda: Array.from({ length: 450 }, (_, i) => ({ id: `a${i}`, org_id: ORG, cliente_id: PAC })),
});
const fotosCheias = () => ({ [`anamnese-fotos/${ORG}/${PAC}/1.jpg`]: "rosto", [`client-photos/${ORG}/produtos/p.png`]: "frasco" });
async function copiar() {
  banco = clinicaCheia();
  fotos = fotosCheias();
  const zips = [];
  await gerarBackupCompleto({ salvar: (z) => zips.push(z) });
  return zips;
}

describe("restaurar de ponta a ponta", () => {
  it("apagou tudo: volta igual, com fotos; na segunda vez não há nada a fazer", async () => {
    const zips = await copiar();
    banco = {};
    fotos = {};
    const copia = await prepararRestauracao(zips);
    assert.equal(copia.vazia, false);
    assert.match(textoDaPrevia(copia.previa), /termos e contratos: 1[\s\S]*fotos: 2[\s\S]*apagou de propósito/);
    const r = await restaurarCopia(copia);
    for (const [t, linhas] of Object.entries(clinicaCheia())) assert.deepEqual(banco[t], linhas, t);
    assert.deepEqual(fotos, fotosCheias());
    assert.equal(r.fotosFalhas, 0);
    assert.equal(chamadas.filter((t) => t === "agenda").length, 3);
    assert.equal((await prepararRestauracao(zips)).vazia, true);
  });
  it("só entra o que falta", async () => {
    const zips = await copiar();
    banco.clients[0].name = "Ana Nova";
    banco.contratos = [];
    chamadas.length = 0;
    await restaurarCopia(await prepararRestauracao(zips));
    assert.deepEqual(chamadas, ["contratos"]);
    assert.equal(banco.clients[0].name, "Ana Nova");
  });
  it("paciente excluída pela LGPD: as fotos não voltam", async () => {
    const zips = await copiar();
    banco.clients[0].lgpd_erased_at = "2026-12-01";
    fotos = {};
    const copia = await prepararRestauracao(zips);
    assert.deepEqual(copia.fotos.map((f) => f.caminho), [`${ORG}/produtos/p.png`]);
  });
  it("caiu no meio: avisa onde parou e dá para repetir", async () => {
    const zips = await copiar();
    banco = {};
    quebrar = "contratos";
    await assert.rejects(restaurarCopia(await prepararRestauracao(zips)), /parou em "termos e contratos"/);
    quebrar = "";
    await restaurarCopia(await prepararRestauracao(zips));
    assert.equal(banco.clients.length, 1);
    assert.equal(banco.contratos.length, 1);
  });
  it("outra clínica, outra pessoa ou outro ZIP: não abre", async () => {
    const zips = await copiar();
    globalThis.__org = "22222222-2222-4222-8222-222222222222";
    await assert.rejects(prepararRestauracao(zips), /outra clínica/);
    globalThis.__org = ORG;
    globalThis.__dona = false;
    await assert.rejects(prepararRestauracao(zips), /administradora/);
    globalThis.__dona = true;
    await assert.rejects(prepararRestauracao([new Blob(["não é zip"])]), /danificado/);
    const outro = [];
    const z = new GravadorZip((b) => outro.push(b));
    await z.adicionar("x.txt", "x");
    await z.terminar();
    await assert.rejects(prepararRestauracao(outro), /Não achei/);
  });
});

describe("ler ZIP", () => {
  it("compactado de novo pelo computador, com pasta extra", async () => {
    const dado = Buffer.from("conteúdo ".repeat(50));
    const comp = deflateRawSync(dado);
    const nome = Buffer.from("minha pasta/dados/copia.json");
    const cab = (central) => {
      const b = Buffer.alloc((central ? 46 : 30) + nome.length);
      const s = central ? 2 : 0;
      b.writeUInt32LE(central ? 0x02014b50 : 0x04034b50, 0);
      b.writeUInt16LE(8, 8 + s);
      b.writeUInt32LE(crc32(dado), 14 + s);
      b.writeUInt32LE(comp.length, 18 + s);
      b.writeUInt32LE(dado.length, 22 + s);
      b.writeUInt16LE(nome.length, 26 + s);
      nome.copy(b, central ? 46 : 30);
      return b;
    };
    const corpo = Buffer.concat([cab(false), comp]);
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0);
    fim.writeUInt16LE(1, 10);
    fim.writeUInt32LE(cab(true).length, 12);
    fim.writeUInt32LE(corpo.length, 16);
    const z = await abrirZips([new Blob([corpo, cab(true), fim])]);
    assert.equal(Buffer.from(await z.ler("dados/copia.json")).toString(), dado.toString());
  });
  it("conteúdo estragado não passa", async () => {
    const zips = [];
    const g = new GravadorZip((b) => zips.push(b));
    await g.adicionar("dados/a.json", "aaaaaaaa");
    await g.terminar();
    const b = new Uint8Array(await zips[0].arrayBuffer());
    b[30 + "dados/a.json".length] = 66;
    await assert.rejects((await abrirZips([new Blob([b])])).ler("dados/a.json"), /danificado/);
  });
});

describe("regras", () => {
  it("lotes pequenos, por quantidade e por peso", () => {
    assert.deepEqual(emLotes(Array.from({ length: 450 }, () => ({}))).map((l) => l.length), [200, 200, 50]);
    assert.equal(emLotes([{ a: "x".repeat(1e6) }, { a: "x".repeat(1e6) }]).length, 2);
  });
  it("quem indicou entra antes, mesmo em círculo", () => {
    assert.deepEqual(indicadoraPrimeiro([{ id: "c", indicado_por: "b" }, { id: "b", indicado_por: "a" }, { id: "a" }]).map((c) => c.id), ["a", "b", "c"]);
    assert.equal(indicadoraPrimeiro([{ id: "a", indicado_por: "b" }, { id: "b", indicado_por: "a" }]).length, 2);
  });
  it("cadastro refeito com outro código", () => {
    assert.deepEqual(trocarCodigos({ id: "1", client_id: "velho" }, { velho: "novo" }), { id: "1", client_id: "novo" });
  });
  it("foto de outra clínica ou fora do lugar não é enviada", () => {
    const f = (balde, caminho) => ({ arquivo: "x", balde, caminho });
    assert.equal(fotosValidas([f("client-photos", `${ORG}/a.jpg`), f("client-photos", "outra/a.jpg"), f("org-logos", `${ORG}/a.jpg`), f("client-photos", `${ORG}/../b.jpg`)], ORG).length, 1);
  });
  it("o que não voltou aparece com o motivo", () => {
    const l = resumoDaRestauracao({ entraram: [["agenda", 2]], recusadas: [{ nome: "agenda", motivo: "m" }, { nome: "agenda", motivo: "m" }], fotos: 0, fotosFalhas: 1 });
    assert.ok(l.includes("2 de agenda: m"));
    assert.match(l.join(" "), /1 foto\(s\) não voltaram/);
  });
});

describe("SQL", () => {
  const cfg = JSON.parse(sql.match(/\$cfg\$([\s\S]*?)\$cfg\$/)[1]);
  // Entrou depois, pelo SQL das fichas antigas (lote 183).
  cfg.fichas_antigas = { liga: { client_id: "!clients" } };
  it("app e banco têm a mesma lista, e cada tabela vem depois das que cita", () => {
    assert.deepEqual([...ORDEM_RESTAURAR].sort(), Object.keys(cfg).sort());
    for (const t of ORDEM_RESTAURAR) {
      assert.ok(TABELAS_BACKUP.some((d) => d.t === t), t);
      for (const v of Object.values(cfg[t].liga || {})) {
        const mae = v.replace("!", "");
        if (mae !== t && ORDEM_RESTAURAR.includes(mae)) assert.ok(ORDEM_RESTAURAR.indexOf(mae) < ORDEM_RESTAURAR.indexOf(t), `${t} antes de ${mae}`);
      }
    }
  });
  it("só a dona, com duas etapas; nada altera nem apaga; migration igual ao colar", () => {
    const f = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.restaurar_copia("));
    assert.match(f, /is_master_for_org\(p_org\)/);
    assert.match(f, /falta_segunda_etapa/);
    assert.match(f, /REVOKE ALL ON FUNCTION public\.restaurar_copia\(uuid, text, jsonb\) FROM PUBLIC, anon/);
    assert.doesNotMatch(f, /\b(UPDATE|DELETE FROM|DO UPDATE)\b/);
    assert.ok(src("supabase/migrations/20270103210000_restaurar_copia.sql").endsWith(sql));
  });
});
