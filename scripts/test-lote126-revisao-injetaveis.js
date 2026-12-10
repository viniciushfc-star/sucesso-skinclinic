/**
 * Lote 126 — revisão de segurança do plano de injetáveis (regras sem IA),
 * texto automático do prontuário e segunda opinião da IA sem dados pessoais.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  INTERVALO_TOXINA_DIAS,
  lerRevisaoIa,
  payloadRevisaoIa,
  revisarPlanoInjetaveis,
  textoProntuarioInjetaveis,
} from "../js/utils/revisao-injetaveis.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const HOJE = new Date("2026-12-09T12:00:00Z");
const ponto = (o) => ({ tipo: "ponto", vista: "frontal", pts: [{ x: 0.5, y: 0.5 }], status: "planejado", ...o });
const codigos = (lista) => lista.map((a) => a.codigo);

describe("Revisão de segurança — regras", () => {
  it("sem marcações, nada a revisar", () => {
    assert.deepEqual(revisarPlanoInjetaveis({ plano: { marcas: [] }, ficha: { gestante: "sim" } }), []);
  });

  it("gestante bloqueia e vem primeiro", () => {
    const r = revisarPlanoInjetaveis({ plano: { marcas: [ponto({ camada: "toxina" })] }, ficha: { gestante: "Sim", anticoagulante: "sim" } });
    assert.equal(r[0].nivel, "bloqueio");
    assert.ok(codigos(r).includes("anticoagulante"));
  });

  it("toxina antes de 90 dias da última aplicada", () => {
    const hist = [{ data: "2026-10-20T12:00:00Z", plano: { marcas: [ponto({ camada: "toxina", status: "aplicado" })] } }];
    const r = revisarPlanoInjetaveis({ plano: { marcas: [ponto({ camada: "toxina" })] }, historico: hist, hoje: HOJE });
    const a = r.find((x) => x.codigo === "toxina_intervalo");
    assert.ok(a);
    assert.match(a.texto, /há 50 dias/);
    assert.equal(INTERVALO_TOXINA_DIAS, 90);
    const longe = [{ data: "2026-06-01T12:00:00Z", plano: hist[0].plano }];
    assert.ok(!codigos(revisarPlanoInjetaveis({ plano: { marcas: [ponto({ camada: "toxina" })] }, historico: longe, hoje: HOJE })).includes("toxina_intervalo"));
    const soPlanejada = [{ data: "2026-11-20", plano: { marcas: [ponto({ camada: "toxina", status: "planejado" })] } }];
    assert.ok(!codigos(revisarPlanoInjetaveis({ plano: { marcas: [ponto({ camada: "toxina" })] }, historico: soPlanejada, hoje: HOJE })).includes("toxina_intervalo"));
  });

  it("preenchimento: permanente relatado, nariz/glabela, região já tratada e hialuronidase", () => {
    const plano = { marcas: [ponto({ id: "n1", camada: "preenchimento", regiao: "Nariz" }), ponto({ id: "l1", camada: "preenchimento", regiao: "Lábios" })], checklist: {} };
    const hist = [{ data: "2026-08-01", plano: { marcas: [ponto({ camada: "preenchimento", regiao: "Lábios", status: "aplicado", nome_produto: "AH X", lote: "L9" })] } }];
    const r = revisarPlanoInjetaveis({ plano, ficha: { historico_preenchimentos: "PMMA no bigode chinês em 2015", herpes: "sim" }, historico: hist, hoje: HOJE });
    const c = codigos(r);
    for (const k of ["permanente", "regiao_risco", "preench_anterior", "hialuronidase", "herpes_labios"]) assert.ok(c.includes(k), k);
    assert.equal(r.find((x) => x.codigo === "regiao_risco").marca_id, "n1");
    assert.match(r.find((x) => x.codigo === "preench_anterior").texto, /AH X, lote L9/);
    assert.ok(!c.includes("checklist"));
  });

  it("aplicado sem dose, sem lote e com checklist incompleto", () => {
    const r = revisarPlanoInjetaveis({ plano: { marcas: [ponto({ camada: "toxina", status: "aplicado" })], checklist: { termo: true } } });
    const c = codigos(r);
    for (const k of ["dose_falta", "lote_falta", "checklist"]) assert.ok(c.includes(k), k);
  });

  it("marcação cancelada não conta", () => {
    const r = revisarPlanoInjetaveis({ plano: { marcas: [ponto({ camada: "preenchimento", regiao: "Nariz", status: "cancelado" })] } });
    assert.deepEqual(r, []);
  });
});

describe("Texto do prontuário (sem IA)", () => {
  it("separa aplicado e planejado, com lote, técnica e total", () => {
    const plano = {
      marcas: [
        ponto({ camada: "toxina", status: "aplicado", regiao: "Glabela (entre as sobrancelhas)", dose: 20, profundidade: "Intramuscular", tecnica: "Agulha", nome_produto: "Tox Y", lote: "T1" }),
        ponto({ camada: "toxina", status: "aplicado", regiao: "Testa", dose: 10, profundidade: "Intramuscular", nome_produto: "Tox Y", lote: "T1" }),
        ponto({ tipo: "vetor", camada: "preenchimento", regiao: "Malar (maçã do rosto)", dose: 0.5, tecnica: "Cânula", aplicacao: "Retroinjeção linear" }),
        ponto({ camada: "toxina", status: "cancelado", regiao: "Mento", dose: 4 }),
      ],
      checklist: { termo: true, fotos: true },
      intercorrencias: [{ inicio: "2026-12-09T13:05:00Z", passos: [0, 1], obs: "Melhora em 20 min" }],
    };
    const t = textoProntuarioInjetaveis(plano, { data: HOJE });
    assert.match(t, /Aplicado nesta sessão:\n• Toxina botulínica \(Tox Y, lote T1\)/);
    assert.match(t, /Glabela \(entre as sobrancelhas\) \(ponto\): 20 U · Intramuscular, agulha/);
    assert.match(t, /Total: Toxina botulínica 30 U\./);
    assert.match(t, /Planejado \(não aplicado nesta sessão\):[\s\S]*Malar \(maçã do rosto\) \(vetor\): 0,5 ml · cânula, retroinjeção linear/);
    assert.doesNotMatch(t, /Mento/);
    assert.match(t, /Conferido: termo assinado, fotos do antes\./);
    assert.match(t, /Intercorrência .*2 passo\(s\)\. Melhora em 20 min/);
    assert.equal(textoProntuarioInjetaveis({ marcas: [] }), "");
  });
});

describe("Segunda opinião da IA", () => {
  it("o resumo não leva nome, foto, pontos do rosto nem data exata", () => {
    const plano = {
      vistas: { frontal: { foto_path: "org/cli/x.jpg", w: 100, h: 100, lm: [0.1, 0.2] } },
      marcas: [ponto({ camada: "toxina", regiao: "Testa", dose: 8, nome_produto: "Tox Y", lote: "T1", obs: "Maria pediu natural" })],
    };
    const p = payloadRevisaoIa({
      plano,
      ficha: { nome: "Maria Silva", cpf: "123", queixa_principal: "Rugas na testa", gestante: "não", herpes: "sim" },
      historico: [{ data: "2026-10-01", plano: { marcas: [ponto({ camada: "toxina", status: "aplicado", regiao: "Testa" })] } }],
      hoje: HOJE,
    });
    const s = JSON.stringify(p);
    for (const proibido of ["Maria", "123", "org/cli", "foto_path", "lm", "T1", "Tox Y", "2026-10-01"]) assert.ok(!s.includes(proibido), proibido);
    assert.equal(p.marcas[0].regiao, "Testa");
    assert.deepEqual(p.respostas_seguranca, { gestante: "não", herpes: "sim" });
    assert.equal(p.sessoes_anteriores[0].ha_dias, 69);
  });

  it("resposta da IA: só campos esperados, sem dose e sem HTML", () => {
    const r = lerRevisaoIa(JSON.stringify({
      consideracoes: [
        { nivel: "alto", texto: "Glabela com <b>agulha</b> profunda: considere cânula." },
        { nivel: "x", texto: "Use 20 U na glabela" },
        { nivel: "info", texto: "Oriente não deitar por 4 horas." },
      ],
      perguntas: ["Teve herpes no último mês?", "Quanto aplicou? 0,5 ml?"],
      extra: "ignorar",
    }));
    assert.deepEqual(r.consideracoes, [
      { nivel: "alto", texto: "Glabela com agulha profunda: considere cânula." },
      { nivel: "info", texto: "Oriente não deitar por 4 horas." },
    ]);
    assert.deepEqual(r.perguntas, ["Teve herpes no último mês?"]);
    assert.deepEqual(lerRevisaoIa("não é json"), { consideracoes: [], perguntas: [] });
  });

  it("rota exige permissão de IA, usa o ponto único de IA e está registrada", () => {
    const rota = src("routes/injetaveis-revisao.js");
    assert.match(rota, /requireStaffAccess\(req, \{ permission: "ia:assist" \}\)/);
    assert.match(rota, /askAI\(/);
    assert.match(rota, /lerRevisaoIa/);
    assert.match(src("server.js"), /"\/api\/injetaveis-revisao", \(\) => import\("\.\/routes\/injetaveis-revisao\.js"\)/);
    assert.match(src("js/utils/revisao-injetaveis.js"), /NÃO sugira doses/);
  });

  it("estúdio mostra a revisão, a IA e o texto do prontuário", () => {
    const ui = src("js/ui/estudio-injetaveis.js");
    assert.match(ui, /revisarPlanoInjetaveis/);
    assert.match(ui, /\/api\/injetaveis-revisao/);
    assert.match(ui, /Sem nome e sem foto/);
    assert.match(ui, /data-acao="texto-ficha"/);
    const an = src("js/views/anamnese.views.js");
    assert.match(an, /onTexto: \(texto\) =>/);
    assert.match(an, /historico: \(lastRegistrosList/);
  });
});
