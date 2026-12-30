/** Lote 178 — cópia completa: fichas, fotos, termos e estoque num ZIP; nada some em silêncio. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GravadorZip, crc32 } from "../js/utils/zip-gravar.js";
import { TABELAS_BACKUP, fichaHtml, fotosDaLinha, limparLinha, nomeDaFoto, nomeSeguro, pastaDaPaciente, planilhaCsv, resumoLegivel } from "../js/utils/backup-completo.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const PAC = "33333333-3333-4333-8333-333333333333";
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("ZIP", () => {
  it("crc conhecido", () => assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926));

  it("abre num programa de verdade, com acento e conteúdo igual", async () => {
    const zips = [];
    const z = new GravadorZip((b) => zips.push(b));
    const foto = new Uint8Array(5000).map((_, i) => i % 256);
    await z.adicionar("pacientes/José Ção/ficha.html", "olá");
    await z.adicionar("pacientes/José Ção/fotos/a.jpg", foto);
    assert.equal(await z.terminar(), 1);
    const dir = mkdtempSync(join(tmpdir(), "bkp-"));
    try {
      writeFileSync(join(dir, "t.zip"), new Uint8Array(await zips[0].arrayBuffer()));
      // bsdtar no Windows e no Mac; unzip no Linux do GitHub.
      if (process.platform === "linux") execFileSync("unzip", ["-q", "t.zip"], { cwd: dir });
      else execFileSync(process.platform === "win32" ? "C:/Windows/System32/tar.exe" : "tar", ["-xf", "t.zip"], { cwd: dir });
      assert.equal(readFileSync(join(dir, "pacientes/José Ção/ficha.html"), "utf8"), "olá");
      assert.deepEqual(new Uint8Array(readFileSync(join(dir, "pacientes/José Ção/fotos/a.jpg"))), foto);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passou do limite: abre outra parte e nada se perde", async () => {
    const zips = [];
    const z = new GravadorZip((b) => zips.push(b), { limite: 1000 });
    for (let i = 0; i < 5; i++) await z.adicionar(`f${i}`, new Uint8Array(600));
    assert.equal(await z.terminar(), 5);
    assert.equal(zips.length, 5);
  });
});

describe("fotos", () => {
  it("acha em qualquer campo e nunca pega de outra clínica", () => {
    const linha = {
      fotos: [{ url: `${ORG}/${PAC}/a.jpg` }, { url: `${OUTRA}/${PAC}/b.jpg` }],
      ficha: { planejamento_foto: { vistas: { frontal: { foto_path: `${ORG}/${PAC}/c.jpg` } } } },
      avatar_url: `https://x.supabase.co/storage/v1/object/sign/client-photos/${ORG}/${PAC}/avatar.jpg?token=1`,
      site: "https://exemplo.com/foto.jpg",
      ruim: `${ORG}/../${OUTRA}/d.jpg`,
    };
    const f = fotosDaLinha(linha, ORG, "anamnese-fotos");
    assert.deepEqual(f.map((x) => [x.balde, x.caminho.split("/").pop()]), [["anamnese-fotos", "a.jpg"], ["anamnese-fotos", "c.jpg"], ["client-photos", "avatar.jpg"]]);
  });
  it("mesmo nome em pastas diferentes não se sobrescreve", () => {
    assert.notEqual(nomeDaFoto(`${ORG}/${PAC}/1/foto_0.jpg`), nomeDaFoto(`${ORG}/${PAC}/2/foto_0.jpg`));
  });
});

describe("arquivos", () => {
  it("pasta com nome aceito no Windows e separada por paciente", () => {
    assert.equal(nomeSeguro('Ana/Bia: "x"..'), "Ana Bia x");
    assert.ok(!pastaDaPaciente({ name: "../../x", id: PAC }).includes("../"));
  });
  it("planilha: aspas, fórmula neutralizada, telefone inteiro, assinatura fora", () => {
    const csv = planilhaCsv([{ a: 'x;"y"', b: "=1+1", c: "+55 11 99999-0000", d: "data:image/png;base64,AAAA" }, { a: "só a", e: 1 }]);
    assert.match(csv, /"x;""y""";'=1\+1;\+55 11 99999-0000;\[imagem/);
    assert.equal(csv.split("\r\n")[0], "\ufeffa;b;c;d;e");
  });
  it("ficha mostra pergunta, assinatura e foto; texto da paciente não vira código", () => {
    const valor = `${ORG}/${PAC}/a.jpg`;
    const h = fichaHtml({
      clinica: "C", paciente: { id: PAC, name: "<script>x</script>" }, fotos: new Map([[valor, "a.jpg"]]), rotulos: { minha: "Pergunta da clínica" },
      secoes: [{ titulo: "Anamneses", linhas: [{ ficha: { minha: "sim", isotretinoina: "nao" }, fotos: [{ url: valor }], assinatura_paciente: { img: "data:image/png;base64,AAAA" } }] }, { titulo: "Vazia", linhas: [] }],
    });
    assert.ok(!h.includes("<script>"));
    assert.match(h, /Pergunta da clínica/);
    assert.match(h, /Roacutan/);
    assert.match(h, /src="fotos\/a\.jpg"/);
    assert.match(h, /src="data:image\/png/);
    assert.ok(!h.includes("Vazia"));
  });
  it("chave de acesso e rascunho da IA não saem", () => {
    assert.deepEqual(limparLinha({ id: 1, token: "x", ia_preliminar: {} }), { id: 1 });
  });
  it("falha aparece no resumo", () => {
    const base = { clinica: "C", quando: new Date(), contagens: [["pacientes", 1]], fotos: 0, partes: 1 };
    assert.match(resumoLegivel({ ...base, falhas: ["agenda"], fotosFalhas: ["p/f.jpg"] }), /INCOMPLETA[\s\S]*Planilha agenda[\s\S]*p\/f\.jpg/);
    assert.doesNotMatch(resumoLegivel({ ...base, falhas: [], fotosFalhas: [] }), /INCOMPLETA/);
  });
});

describe("cobertura e travas", () => {
  it("fichas, fotos, termos e estoque estão na lista; senhas e logins não", () => {
    const t = TABELAS_BACKUP.map((d) => d.t);
    for (const x of ["clients", "anamnesis_registros", "client_evolution_photos", "contratos", "consentimentos_imagem", "estoque_produtos", "estoque_entradas", "estoque_consumo"]) assert.ok(t.includes(x), x);
    assert.equal(new Set(TABELAS_BACKUP.map((d) => d.arquivo)).size, t.length);
    assert.ok(!t.some((x) => /login|sessions|conexoes|contas_pagamento|compradora/.test(x)));
    for (const d of TABELAS_BACKUP.filter((x) => x.pai)) assert.ok(t.indexOf(d.pai[1]) < t.indexOf(d.t), `${d.t}: o pai vem antes`);
  });
  it("só lê, só a dona, em páginas, com registro na auditoria", () => {
    const s = src("js/services/backup-completo.service.js");
    assert.doesNotMatch(s, /\.(insert|update|upsert|delete|remove)\(/);
    assert.match(s, /ehDonaDaClinica/);
    assert.match(s, /lerTodas/);
    assert.match(s, /backup\.completo/);
    assert.match(src("js/services/export.service.js"), /lerTodas/);
    assert.match(src("dashboard.html"), /id="btnBackupCompleto"/);
  });
});
