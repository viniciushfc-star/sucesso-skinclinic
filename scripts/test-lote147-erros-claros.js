/**
 * Lote 147 — erros claros em todas as telas (relatório de UX, item 23).
 * A função comum (mensagemDeErro / toastErro) diz o que aconteceu e o que fazer;
 * nenhuma tela mostra err.message cru.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mensagemDeErro, ERRO_PT, AVISO_CONFIGURACAO } from "../js/core/errors.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

function arquivosJs(dir) {
  const out = [];
  for (const nome of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, nome);
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...arquivosJs(rel));
    else if (nome.endsWith(".js")) out.push(rel);
  }
  return out;
}

const silencio = () => {
  const w = console.warn;
  console.warn = () => {};
  return () => (console.warn = w);
};

describe("Lote 147 — cada erro vira a frase certa", () => {
  const casos = [
    ["sem rede", new TypeError("Failed to fetch"), ERRO_PT.rede],
    ["sem rede (Safari)", new TypeError("Load failed"), ERRO_PT.rede],
    ["RLS 42501", { code: "42501", message: "new row violates row-level security policy for table \"clients\"" }, ERRO_PT.permissao],
    ["permission denied", { message: "permission denied for table agenda" }, ERRO_PT.permissao],
    ["JWT expirado", { message: "JWT expired" }, ERRO_PT.sessao],
    ["PGRST301", { code: "PGRST301", message: "JWT expired" }, ERRO_PT.sessao],
    ["HTTP 401", { status: 401 }, ERRO_PT.sessao],
    ["coluna 42703", { code: "42703", message: "column clients.foo does not exist" }, ERRO_PT.bancoDesatualizado],
    ["PGRST204", { code: "PGRST204", message: "Could not find the 'foo' column of 'clients' in the schema cache" }, ERRO_PT.bancoDesatualizado],
    ["duplicado 23505", { code: "23505", message: "duplicate key value violates unique constraint \"clients_cpf_key\"" }, ERRO_PT.duplicado],
    ["FK 23503", { code: "23503", message: "update or delete on table \"clients\" violates foreign key constraint" }, ERRO_PT.ligado],
    ["timeout 57014", { code: "57014", message: "canceling statement due to statement timeout" }, ERRO_PT.demora],
    ["AbortError", Object.assign(new Error("The operation was aborted."), { name: "AbortError" }), ERRO_PT.demora],
    ["HTTP 504", { status: 504 }, ERRO_PT.demora],
    ["HTTP 500", { status: 500, message: "Internal Server Error" }, null],
    ["HTTP 507", { status: 507 }, ERRO_PT.servidor],
  ];
  for (const [nome, err, esperado] of casos) {
    it(nome, () => {
      const volta = silencio();
      const msg = mensagemDeErro(err);
      volta();
      if (esperado) assert.equal(msg, esperado);
      else assert.match(msg, /servidor|sistema/i);
    });
  }

  it("genérico: sem texto útil usa o contexto da tela, ou a frase padrão", () => {
    assert.equal(mensagemDeErro(null, "Não foi possível salvar."), "Não foi possível salvar.");
    assert.equal(mensagemDeErro({}), ERRO_PT.generico);
    assert.equal(mensagemDeErro({ code: "XX000" }, "Não foi possível salvar."), "Não foi possível salvar.");
  });

  it("erro interno em inglês não aparece cru", () => {
    const e = new TypeError("Cannot read properties of undefined (reading 'id')");
    assert.equal(mensagemDeErro(e, "Não foi possível abrir."), "Não foi possível abrir.");
    assert.equal(mensagemDeErro(new Error("x is not a function")), ERRO_PT.generico);
  });

  it("mensagem já em português continua igual", () => {
    assert.equal(mensagemDeErro(new Error("Escolha um horário livre.")), "Escolha um horário livre.");
    assert.equal(mensagemDeErro(new Error("Preencha o nome.")), "Preencha o nome.");
  });

  it("detalhe de configuração (SQL, Supabase) vira o aviso simples", () => {
    const volta = silencio();
    assert.equal(mensagemDeErro(new Error("Cole supabase-x-colar.sql no Supabase.")), AVISO_CONFIGURACAO);
    volta();
  });

  it("toda frase nova tem espanhol e inglês em textos.js", () => {
    const chaves = new Set(textos.map((l) => l[0]));
    for (const frase of Object.values(ERRO_PT)) {
      assert.ok(chaves.has(frase), `falta em textos.js: ${frase}`);
    }
  });
});

describe("Lote 147 — telas usam a função comum", () => {
  const arquivos = [...arquivosJs("js/views"), ...arquivosJs("js/ui")].map((p) => p.replace(/\\/g, "/"));

  it("nenhum toast/alert com .message cru em js/views e js/ui", () => {
    const sobras = [];
    for (const p of arquivos) {
      if (p === "js/ui/toast.js") continue;
      src(p).split(/\r?\n/).forEach((linha, i) => {
        if (/\b(toast|alert)\([^;]*\b\w+\??\.message\b/.test(linha) && !/mensagemDeErro|toastErro/.test(linha)) {
          sobras.push(`${p}:${i + 1}`);
        }
      });
    }
    assert.deepEqual(sobras, []);
  });

  it("nenhuma caixa de aviso mostra err.message direto na tela", () => {
    const sobras = [];
    for (const p of arquivos) {
      src(p).split(/\r?\n/).forEach((linha, i) => {
        if (
          /(innerHTML|innerText|textContent)\s*=/.test(linha) &&
          /\b(e|err|error|e2)\??\.message\b/.test(linha) &&
          !/mensagemDeErro|mensagemParaTela|userFacingError/.test(linha)
        ) {
          sobras.push(`${p}:${i + 1}`);
        }
      });
    }
    assert.deepEqual(sobras, []);
  });

  it("toastErro existe e passa pelo tradutor", () => {
    const t = src("js/ui/toast.js");
    assert.match(t, /export function toastErro\(err, contexto/);
    assert.match(t, /mensagemDeErro\(err, contexto\)/);
  });

  it("muitas telas já usam a função comum", () => {
    const usam = arquivos.filter((p) => /toastErro\(|mensagemDeErro\(/.test(src(p)) && p !== "js/ui/toast.js");
    assert.ok(usam.length >= 40, `só ${usam.length} arquivos`);
  });
});
