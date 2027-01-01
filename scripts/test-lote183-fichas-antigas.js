/** Lote 183 — fichas antigas: foto ou PDF guardado na paciente, com alergias e remédios nos alertas. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_PDF, alertasDaFichaAntiga, dataDaFichaValida, linhaDaFicha, problemaDoArquivo, temResposta } from "../js/utils/fichas-antigas.js";
import { TABELAS_BACKUP, fichaHtml, fotosDaLinha, nomeDaFoto } from "../js/utils/backup-completo.js";
import { ORDEM_RESTAURAR, tipoDaImagem } from "../js/utils/restaurar-completo.js";

const ler = (p) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", p), "utf8").replace(/\r\n/g, "\n");
const sql = ler("supabase/supabase-fichas-antigas-colar.sql");

describe("lote183 fichas antigas", () => {
  it("aceita foto e PDF; recusa o resto e PDF grande demais", () => {
    assert.equal(problemaDoArquivo({ type: "image/heic", name: "a.heic", size: 1 }), "");
    assert.equal(problemaDoArquivo({ type: "", name: "Ficha.PDF", size: 1 }), "");
    assert.match(problemaDoArquivo({ type: "application/pdf", name: "a.pdf", size: MAX_PDF + 1 }), /20 MB/);
    assert.match(problemaDoArquivo({ type: "application/msword", name: "a.doc", size: 1 }), /foto ou PDF/);
  });
  it("data pode faltar, mas não pode ser futura nem absurda", () => {
    const hoje = new Date("2026-12-31T12:00:00");
    for (const [d, ok] of [["", true], ["2026-12-31", true], ["2027-01-01", false], ["0024-03-10", false], ["lixo", false]]) assert.equal(dataDaFichaValida(d, hoje), ok, d);
  });
  it("alergia vira alerta grave com a origem; 'não' e vazio não viram", () => {
    const a = alertasDaFichaAntiga({ alergias: " dipirona ", remedios: "Não", outros: "" }, "2024-03-10");
    assert.deepEqual(a, [{ tipo: "aviso", gravidade: "alta", texto: "Alergia: dipirona (ficha antiga de 10/03/2024)" }]);
    assert.equal(alertasDaFichaAntiga({ outros: "Nega.", remedios: "nenhum" }).length, 0);
    assert.equal(alertasDaFichaAntiga({ alergias: "Não pode lidocaína" }).length, 1);
    assert.equal(temResposta({ alergias: "não" }), true);
    assert.equal(temResposta({ alergias: "  " }), false);
    assert.ok(alertasDaFichaAntiga({ alergias: "x".repeat(2000) })[0].texto.length <= 1000);
  });
  it("a linha diz a data e o que tem dentro", () => {
    assert.equal(linhaDaFicha({ data_ficha: null, arquivos: ["o/c/1.jpg", "o/c/2.jpg", "o/c/3.pdf"] }), "Sem data na ficha · 2 fotos e 1 PDF");
  });
  it("entra na cópia completa e volta: PDF como PDF, nunca como imagem quebrada", () => {
    const d = TABELAS_BACKUP.find((t) => t.t === "fichas_antigas");
    assert.equal(d.balde, "anamnese-fotos");
    const linha = { titulo: "Ficha", arquivos: ["org/c1/ficha-antiga/x-1.pdf", "org/c1/ficha-antiga/x-2.jpg"] };
    const fotos = fotosDaLinha(linha, "org", d.balde);
    assert.equal(fotos.length, 2);
    const html = fichaHtml({ clinica: "C", paciente: { name: "Ana" }, secoes: [{ titulo: d.ficha, linhas: [linha] }], fotos: new Map(fotos.map((f) => [f.valor, nomeDaFoto(f.caminho)])) });
    assert.match(html, /<a href="fotos\/ficha-antiga_x-1\.pdf">Abrir o PDF/);
    assert.match(html, /<img src="fotos\/ficha-antiga_x-2\.jpg"/);
    assert.ok(ORDEM_RESTAURAR.indexOf("fichas_antigas") > ORDEM_RESTAURAR.indexOf("clients"));
    assert.equal(tipoDaImagem("a/b.pdf"), "application/pdf");
  });
  it("banco: contador fora, ninguém apaga, só a pasta da paciente; migration igual ao colar", () => {
    assert.match(sql, /"contador sem prontuario" ON public\.fichas_antigas AS RESTRICTIVE/);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
    assert.doesNotMatch(sql, /GRANT[^;]*DELETE|FOR DELETE/);
    assert.match(sql, /\/ficha-antiga\//);
    assert.equal(ler("supabase/migrations/20270104000000_fichas_antigas.sql").split("\n").slice(3).join("\n"), sql);
  });
  it("aparece na ficha da paciente e redesenha os alertas depois de guardar", () => {
    const p = ler("js/views/cliente-perfil.views.js");
    assert.match(p, /id="clienteFichasAntigasBox"/);
    assert.match(p, /montarFichasAntigas\([^\n]*aoMudarAlertas: montarJornada/);
  });
});
