/**
 * Lote 108 — busca de paciente por digitação, assinatura da paciente na anamnese
 * e seção Documentos na ficha.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { filtrarOpcoes, normalizarBusca } from "../js/ui/busca-select.js";
import {
  CHAVE_ASSINATURA,
  conferirAssinaturaAnamnese,
  fichaSemAssinatura,
  hashAnamnese,
  montarAssinaturaAnamnese,
  respostasParaCopiar,
  textoAssinadoAnamnese,
} from "../js/utils/anamnese-ficha.js";
import { pendenciasDocumentos, resumoDocumentos } from "../js/utils/documentos-cliente.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

const PACIENTES = [
  { value: "", label: "— Selecione o cliente —" },
  { value: "1", label: "Ana Paula Silva", busca: "(11) 99202-6954" },
  { value: "2", label: "Mariana Souza", busca: "433.283.768-10" },
  { value: "3", label: "Márcia Antunes", busca: "" },
  { value: "4", label: "Paula Mar", busca: "" },
];

describe("Lote 108 busca de paciente", () => {
  it("ignora acento e maiúscula, aceita pedaços de palavras", () => {
    assert.equal(normalizarBusca("  MÁRCIA  Antunes "), "marcia antunes");
    assert.deepEqual(filtrarOpcoes(PACIENTES, "ana sil").map((o) => o.value), ["1"]);
    assert.deepEqual(filtrarOpcoes(PACIENTES, "marcia").map((o) => o.value), ["3"]);
  });

  it("quem começa com o termo vem primeiro; opção vazia nunca aparece", () => {
    const r = filtrarOpcoes(PACIENTES, "mar").map((o) => o.value);
    assert.deepEqual(r.slice(0, 2).sort(), ["2", "3"]);
    assert.equal(r[r.length - 1], "4");
    assert.ok(!filtrarOpcoes(PACIENTES, "").some((o) => o.value === ""));
  });

  it("acha por telefone ou CPF sem pontuação", () => {
    assert.deepEqual(filtrarOpcoes(PACIENTES, "99202").map((o) => o.value), ["1"]);
    assert.deepEqual(filtrarOpcoes(PACIENTES, "43328376810").map((o) => o.value), ["2"]);
    assert.deepEqual(filtrarOpcoes(PACIENTES, "zzz"), []);
  });

  it("ligada na anamnese e nos dois formulários da agenda", () => {
    assert.match(src("js/views/anamnese.views.js"), /tornarSelectBuscavel\(clienteSelect/);
    const ag = src("js/views/agenda.views.js");
    assert.match(ag, /tornarSelectBuscavel\(clienteSelect,/);
    // Novo e Editar usam o mesmo formulário (ligarFormAgendamento).
    assert.match(ag, /"Editar agendamento",\s*htmlFormAgendamento\(/);
    assert.match(ag, /await ligarFormAgendamento\(\{\s*modo: "editar"/);
    assert.match(ag, /data-busca=/);
    const ui = src("js/ui/busca-select.js");
    assert.match(ui, /e\.key === "Escape"\) \{ e\.preventDefault\(\)/, "Esc não apaga o nome");
    assert.match(ui, /Object\.defineProperty\(select, "value"/, "select.value = x atualiza o campo");
  });
});

describe("Lote 108 assinatura da anamnese", () => {
  const ficha = { fumante: "nao", gestante: "nao", pontos_aplicacao: [{ x: 1, y: 2 }] };

  it("texto assinado é estável (ordem das chaves) e ignora a própria assinatura", async () => {
    assert.equal(textoAssinadoAnamnese({ b: 1, a: 2 }), textoAssinadoAnamnese({ a: 2, b: 1 }));
    const h1 = await hashAnamnese(ficha);
    assert.match(h1, /^[0-9a-f]{64}$/);
    assert.equal(await hashAnamnese({ ...ficha, [CHAVE_ASSINATURA]: { nome: "x" } }), h1);
  });

  it("confere: igual → ok; resposta mudada → mudou; sem assinatura → vazio", async () => {
    const a = await montarAssinaturaAnamnese({ ficha, nome: " Ana Silva ", imagem: "data:image/png;base64,AA", agora: new Date("2026-12-02T10:00:00Z") });
    assert.equal(a.nome, "Ana Silva");
    assert.equal(a.assinado_em, "2026-12-02T10:00:00.000Z");
    assert.match(a.declaracao, /verdadeiras e completas/);
    const salva = { ...ficha, [CHAVE_ASSINATURA]: a };
    assert.equal(await conferirAssinaturaAnamnese(salva), "ok");
    assert.equal(await conferirAssinaturaAnamnese({ ...salva, gestante: "sim" }), "mudou");
    assert.equal(await conferirAssinaturaAnamnese(ficha), "");
  });

  it("assinatura não vai para a IA nem é copiada para a ficha nova", () => {
    const salva = { fumante: "nao", [CHAVE_ASSINATURA]: { nome: "Ana", imagem: "data:image/png;base64,AA" } };
    assert.deepEqual(fichaSemAssinatura(salva), { fumante: "nao" });
    assert.equal(fichaSemAssinatura(null), null);
    assert.deepEqual(respostasParaCopiar(salva), { fumante: "nao" });
    assert.match(src("js/views/skincare.views.js"), /ficha: fichaSemAssinatura\(r\.ficha\)/);
  });

  it("ficha: quadro compartilhado com o contrato, validação antes das fotos, selo no histórico", () => {
    const v = src("js/views/anamnese.views.js");
    assert.match(v, /criarQuadroAssinatura\(document\.getElementById\("anamneseQuadroAssinatura"\)\)/);
    assert.ok(v.indexOf("assin.quadro.temTraco()") < v.indexOf("uploadFotoAnamnese(item.file"), "valida antes de enviar fotos");
    assert.match(v, /fichaLimpa\[CHAVE_ASSINATURA\] = await montarAssinaturaAnamnese/);
    assert.match(v, /anamnese-badge-assinada/);
    assert.match(v, /as respostas mudaram depois da assinatura/);
    assert.match(src("js/Client/contratos.client.js"), /criarQuadroAssinatura/);
    assert.match(src("dashboard.html"), /id="anamneseQuadroAssinatura"/);
  });
});

describe("Lote 108 Documentos na ficha", () => {
  const client = { consent_terms_accepted_at: "2026-12-01T12:00:00Z" };
  const reg = (id, area, created_at, ficha) => ({ id, created_at, ficha, anamnesis_funcoes: { nome: area } });

  it("termo, anamnese assinada por área (só a última ficha) e contratos", () => {
    const itens = resumoDocumentos({
      client,
      registrosAnamnese: [
        reg("a", "Rosto", "2026-11-01T10:00:00Z", { fumante: "nao", [CHAVE_ASSINATURA]: { nome: "Ana", assinado_em: "2026-11-01T10:00:00Z" } }),
        reg("b", "Rosto", "2026-12-01T10:00:00Z", { fumante: "sim" }),
        reg("c", "Corporal", "2026-12-01T10:00:00Z", { marca_passo: "nao", [CHAVE_ASSINATURA]: { nome: "Ana", assinado_em: "2026-12-01T10:00:00Z" } }),
        reg("d", "Corporal", "2026-12-02T10:00:00Z", {}), // evolução não conta
      ],
      contratos: [{ status: "assinado" }, { status: "enviado" }, { status: "cancelado" }],
    });
    const por = (t) => itens.find((i) => i.titulo === t);
    assert.equal(por("Termo de consentimento").estado, "ok");
    assert.equal(por("Anamnese · Rosto").estado, "pendente", "a última ficha do rosto não foi assinada");
    assert.equal(por("Anamnese · Corporal").estado, "ok");
    assert.equal(por("Contratos").texto, "1 assinado · 1 aguardando assinatura");
    assert.equal(pendenciasDocumentos(itens), 2);
  });

  it("sem nada: termo pendente, anamnese e contratos informativos; sem tabela de contratos some a linha", () => {
    const itens = resumoDocumentos({ client: {}, registrosAnamnese: [], contratos: [] });
    assert.deepEqual(itens.map((i) => i.estado), ["pendente", "info", "info"]);
    assert.ok(!resumoDocumentos({ client: {} }).some((i) => i.chave === "contratos"));
  });

  it("ficha da paciente agrupa termo, contratos e liberação na seção", () => {
    const v = src("js/views/cliente-perfil.views.js");
    const a = v.indexOf('id="clienteDocumentos"');
    const fim = v.indexOf("</section>", a);
    const secao = v.slice(a, fim);
    for (const s of ["cliente-consent-block", "clienteContratosBlock", "clienteLiberacaoAnaliseBlock", "clienteDocsResumo"]) {
      assert.ok(secao.includes(s), s);
    }
    assert.match(v, /atualizarResumoDocumentos\(client, registrosAnamnese\)/);
  });
});
