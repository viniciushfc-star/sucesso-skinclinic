/**
 * Lote 102 — contratos com assinatura da paciente pelo portal.
 * Campos automáticos, hash igual ao do banco e regras de integridade no SQL.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAMPOS_CONTRATO,
  MODELOS_PADRAO,
  camposVazios,
  hashContrato,
  nomeCompletoValido,
  preencherContrato,
  rotuloStatusContrato,
} from "../js/utils/contrato.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 102 contratos", () => {
  it("preenche os campos e marca o que ficou vazio", () => {
    const txt = preencherContrato(
      "Eu, {nome}, CPF {cpf}, na {clinica}: {procedimento} por {valor} em {data}. {outra}",
      { nome: "Maria da Silva", cpf: "12345678901", clinica: "Clínica X", valor: 1500, data: "01/12/2026" }
    );
    assert.match(txt, /Eu, Maria da Silva, CPF 123\.456\.789-01, na Clínica X/);
    assert.match(txt, /: ____ por R\$\s?1\.500,00 em 01\/12\/2026/);
    assert.match(txt, /\{outra\}$/, "chave desconhecida fica como está");
    assert.equal(camposVazios(txt), 1);
  });

  it("normaliza quebras de linha para o hash não depender do sistema", () => {
    assert.equal(preencherContrato("a\r\nb", {}), "a\nb");
  });

  it("hash é SHA-256 em UTF-8, igual ao digest do banco", async () => {
    assert.equal(await hashContrato("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const texto = "Autorização de uso de imagem — ação, coração, São Paulo.\nLinha 2";
    assert.equal(await hashContrato(texto), createHash("sha256").update(texto, "utf8").digest("hex"));
  });

  it("nome completo exige duas palavras, igual à regra do banco", () => {
    assert.equal(nomeCompletoValido("Maria"), false);
    assert.equal(nomeCompletoValido("Ana B"), true);
    assert.equal(nomeCompletoValido("  Maria da Silva  "), true);
  });

  it("modelos padrão usam só campos conhecidos", () => {
    const chaves = new Set(CAMPOS_CONTRATO.map((c) => c.chave));
    assert.ok(MODELOS_PADRAO.length >= 2);
    for (const m of MODELOS_PADRAO) {
      assert.ok(m.nome && m.corpo);
      for (const [, chave] of m.corpo.matchAll(/\{(\w+)\}/g)) assert.ok(chaves.has(chave), `${m.nome}: {${chave}}`);
    }
    assert.equal(rotuloStatusContrato("enviado"), "Aguardando assinatura");
    assert.equal(rotuloStatusContrato("assinado"), "Assinado");
  });

  it("SQL guarda a prova e trava o contrato no banco", () => {
    const sql = src("supabase/supabase-contratos-colar.sql");
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.contratos/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.contrato_modelos/);
    for (const col of ["corpo_hash", "assinado_em", "assinado_nome", "assinatura_img", "assinatura_ip", "assinatura_user_agent"]) {
      assert.match(sql, new RegExp(col), col);
    }
    assert.match(sql, /digest\(convert_to\(NEW\.corpo, 'UTF8'\), 'sha256'\)/, "hash calculado no banco");
    assert.match(sql, /Contrato assinado não pode ser alterado/);
    assert.match(sql, /não mudam depois de enviado/);
    assert.match(sql, /app\.contrato_assinando/, "só a função do portal marca como assinado");
    assert.match(sql, /status <> 'assinado'\s+AND org_id IN/, "assinado não pode ser apagado");
    assert.match(sql, /lower\(p_hash\) <> v_hash/, "confere o texto lido pela paciente");
    assert.match(sql, /x-forwarded-for/, "guarda o IP");
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
    assert.doesNotMatch(sql, /GRANT[^;]*ON TABLE public\.contratos[^;]*anon/i, "tabela não fica aberta para anon");
    assert.match(sql, /get_client_session_by_token\(p_token\) AS s\s+LIMIT 1/, "padrão que funciona no banco ao vivo (sem 42601)");
  });

  it("portal tem a rota e a ficha monta o bloco de contratos", () => {
    assert.match(src("js/Client/portal.js"), /contratos: \{\s*view: \(\) => import\("\.\/contratos\.client\.js"\)/);
    const portal = src("js/Client/contratos.client.js");
    assert.match(portal, /hashContrato/);
    assert.match(portal, /sign_contrato_by_token|assinarContratoByToken/);
    assert.match(portal, /<canvas/);
    assert.match(src("js/views/cliente-perfil.views.js"), /montarContratosFicha/);
    assert.match(src("js/services/contratos.service.js"), /from\("contratos"\)/);
  });
});
