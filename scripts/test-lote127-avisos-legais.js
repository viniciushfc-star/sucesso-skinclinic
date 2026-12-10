/**
 * Lote 127 — avisos legais: consentimento das fotos para IA, IA sem guardar
 * o pedido (store:false) e aviso de assinatura simples x ICP-Brasil.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AVISO_ASSINATURA_CLINICA,
  AVISO_ASSINATURA_PACIENTE,
  AVISO_IA_CLINICA,
  CONSENTIMENTO_IA_FOTOS,
  TIPO_ASSINATURA,
  VERSAO_CONSENTIMENTO_IA,
} from "../js/utils/avisos-legais.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("Avisos legais — textos", () => {
  it("consentimento da IA cita IA, fora do Brasil, sem treino, revisão e exclusão", () => {
    for (const t of [/inteligência artificial/, /fora do Brasil/, /sem uso para treinar/, /revisado por um profissional/, /exclusão/]) {
      assert.match(CONSENTIMENTO_IA_FOTOS, t);
    }
    assert.match(VERSAO_CONSENTIMENTO_IA, /^ia-fotos-\d{4}-\d{2}$/);
    assert.match(AVISO_IA_CLINICA, /sem nome nem CPF/);
  });

  it("assinatura: deixa claro que é simples e não ICP-Brasil", () => {
    assert.equal(TIPO_ASSINATURA, "simples");
    assert.match(AVISO_ASSINATURA_CLINICA, /simples/);
    assert.match(AVISO_ASSINATURA_CLINICA, /ICP-Brasil/);
    assert.match(AVISO_ASSINATURA_CLINICA, /prontuário/);
    assert.match(AVISO_ASSINATURA_PACIENTE, /não usa certificado digital/i);
  });
});

describe("Avisos legais — nas telas", () => {
  it("portal usa o texto de consentimento da IA", () => {
    const s = src("js/Client/analise-pele.client.js");
    assert.match(s, /\$\{CONSENTIMENTO_IA_FOTOS\}/);
    assert.doesNotMatch(s, /Autorizo o uso das imagens apenas para análise preliminar e validação pela clínica\./);
  });
  it("ficha mostra o aviso da IA ao liberar a análise", () => {
    assert.match(src("js/views/analise-liberacao-ficha.js"), /\$\{AVISO_IA_CLINICA\}/);
  });
  it("contratos: aviso para a equipe e para a paciente", () => {
    assert.match(src("js/views/contratos-ficha.js"), /\$\{AVISO_ASSINATURA_CLINICA\}/);
    assert.match(src("js/Client/contratos.client.js"), /\$\{AVISO_ASSINATURA_PACIENTE\}/);
  });
  it("chamadas à OpenAI saem com store:false (e o extra não sobrescreve por engano antes)", () => {
    const s = src("lib/openai-client.js");
    assert.match(s, /store: false,\n\s*\.\.\.extraCreateOptions/);
  });
  it("documentação existe com checklist do DPA e tabela de assinaturas", () => {
    const p = join(ROOT, "docs/LEGAL-IA-E-ASSINATURA.md");
    assert.ok(existsSync(p));
    const d = readFileSync(p, "utf8");
    assert.match(d, /DPA/);
    assert.match(d, /art\. 33/);
    assert.match(d, /ICP-Brasil/);
  });
});
