/**
 * Lote 115 — estoque: o mesmo material não sai duas vezes na mesma sessão,
 * e o mesmo produto escrito de jeitos diferentes conta como um só.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chaveProduto, ehBaixaRepetida, grupoProduto } from "../js/utils/estoque-chave.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");
const SQL = src("supabase/supabase-estoque-baixa-unica-colar.sql");

describe("Lote 115 chave do produto", () => {
  it("maiúsculas, acentos e espaços não mudam o produto", () => {
    assert.equal(chaveProduto("  Luva  Nitrílica "), "luva nitrilica");
    assert.equal(chaveProduto("LUVA NITRÍLICA"), "luva nitrilica");
    assert.equal(chaveProduto("Ácido Hialurônico"), "acido hialuronico");
    assert.equal(chaveProduto(null), "");
    assert.notEqual(chaveProduto("Luva P"), chaveProduto("Luva M"));
  });

  it("mesma regra no app e no banco (mesmas letras trocadas)", () => {
    const js = src("js/utils/estoque-chave.js");
    const comJs = js.match(/const COM = "([^"]+)"/)[1];
    const semJs = js.match(/const SEM = "([^"]+)"/)[1];
    const [, comSql, semSql] = SQL.match(/translate\(coalesce\(p, ''\),\s*'([^']+)',\s*'([^']+)'\)/);
    assert.equal(comSql, comJs);
    assert.equal(semSql, semJs);
    assert.equal(comJs.length, semJs.length);
  });

  it("agrupa pela chave e o primeiro nome (cadastro) vence", () => {
    const m = new Map();
    const novo = () => ({ qtd: 0 });
    grupoProduto(m, "Luva Nitrílica", novo).qtd += 10;
    grupoProduto(m, "luva nitrilica ", novo).qtd += 5;
    assert.equal(m.size, 1);
    assert.equal([...m.values()][0].produto_nome, "Luva Nitrílica");
    assert.equal([...m.values()][0].qtd, 15);
    assert.equal(grupoProduto(m, "   ", novo), null);
  });

  it("trava do banco (23505) é reconhecida como baixa repetida", () => {
    assert.equal(ehBaixaRepetida({ code: "23505" }), true);
    assert.equal(ehBaixaRepetida({ code: "42501" }), false);
  });
});

describe("Lote 115 trava no banco", () => {
  it("uma baixa por produto em cada protocolo aplicado e em cada atendimento", () => {
    assert.match(SQL, /CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_consumo_protocolo_produto[\s\S]*?WHERE protocolo_aplicado_id IS NOT NULL AND tipo = 'estimado';/);
    assert.match(SQL, /CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_consumo_agenda_produto[\s\S]*?WHERE agenda_id IS NOT NULL AND protocolo_aplicado_id IS NULL AND tipo = 'estimado';/);
  });

  it("não apaga nada: se já houver repetido, para e avisa antes da trava", () => {
    const semComentario = SQL.replace(/--[^\n]*/g, "");
    assert.ok(!/\bdelete\s+from\b/i.test(semComentario));
    assert.ok(!/\bdrop\s+table\b/i.test(semComentario));
    assert.ok(SQL.indexOf("RAISE EXCEPTION 'Há baixas repetidas") < SQL.indexOf("CREATE UNIQUE INDEX"));
  });

  it("gatilho do protocolo respeita a trava e não repete o que saiu pela agenda", () => {
    assert.match(SQL, /ON CONFLICT DO NOTHING;/);
    assert.match(SQL, /c\.agenda_id = NEW\.agenda_id AND c\.protocolo_aplicado_id IS NULL/);
    assert.match(SQL, /estoque_chave_produto\(c\.produto_nome\) = public\.estoque_chave_produto\(d\.produto_nome\)/);
  });

  it("migration idêntica ao script colar", () => {
    const mig = src("supabase/migrations/20261202130000_estoque_baixa_unica.sql").replace(/\r\n/g, "\n");
    assert.equal(mig.split("\n").slice(3).join("\n"), SQL.replace(/\r\n/g, "\n"));
  });
});

describe("Lote 115 app", () => {
  it("baixa recusada pela trava vira 'já registrado', sem erro", () => {
    const s = src("js/services/estoque-entradas.service.js");
    assert.match(s, /if \(error && ehBaixaRepetida\(error\)\) \{[\s\S]*?return \{ ja_registrado: true/);
    assert.match(s, /\.is\("protocolo_aplicado_id", null\)/);
  });

  it("saldo e acurácia agrupam pela chave do produto", () => {
    const s = src("js/services/estoque-entradas.service.js");
    assert.match(s, /grupoProduto\(byProduto, c\.produto_nome, novo\)/);
    assert.match(s, /grupoProduto\(grupos, r\.produto_nome/);
  });

  it("agenda: segunda baixa não tira o mesmo material de novo", () => {
    const a = src("js/views/agenda.views.js");
    assert.match(a, /const jaSaiu = await chavesJaBaixadasNoAtendimento\(item\.id\)/);
    assert.match(a, /if \(k && jaSaiu\.has\(k\)\) \{ repetidos\+\+; continue \}/);
  });

  it("protocolo: pula o que já saiu pela agenda e produto repetido na lista", () => {
    const p = src("js/services/protocolo-db.service.js");
    assert.match(p, /const ja = await chavesJaBaixadasNoAtendimento\(agendaId\);/);
    assert.match(p, /if \(key\) ja\.add\(key\);/);
  });
});
