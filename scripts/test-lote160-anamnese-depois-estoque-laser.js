/**
 * Lote 160 — pedidos da dona da clínica depois de testar:
 * 1) terminar a ficha de anamnese depois (prazo, aviso para quem preencheu, registro de quem mudou);
 * 2) produto usado escolhido do estoque (lista com busca), não digitado;
 * 3) ficha de anamnese para depilação a laser (clínica e portal).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PRAZO_PADRAO_HORAS,
  CHAVE_PENDENTE,
  CHAVE_EDICAO,
  normalizarPrazoHoras,
  rotuloPrazo,
  perguntasFaltando,
  montarPendencia,
  podeCompletar,
  dentroDoPrazo,
  textoPrazoRestante,
  camposAlterados,
  montarEdicao,
  fichasIncompletasDe,
  respostasDaFicha,
  resumoPendencia,
} from "../js/utils/anamnese-completar.js";
import { respostasParaCopiar } from "../js/utils/anamnese-ficha.js";
import {
  CAMPOS_DEPILACAO_LASER,
  PORTAL_CAMPOS_DEPILACAO_LASER,
  SLUG_DEPILACAO_LASER,
  alertasDepilacaoLaser,
} from "../js/constants/anamnese-depilacao-laser.js";
import { PORTAL_FICHA_CAMPOS, PORTAL_FUNCAO_OPCOES, etapasDaFichaPortal } from "../js/constants/anamnese-portal-ficha.js";
import { nomesProdutosEstoque, opcoesProdutoEstoqueHtml } from "../js/ui/produto-estoque-select.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

const H = 3600 * 1000;
const agora = new Date("2026-12-19T12:00:00Z");
const antes = (horas) => new Date(agora.getTime() - horas * H).toISOString();

describe("terminar a ficha de anamnese depois", () => {
  it("prazo padrão de 72 h, configurável entre 1 h e 30 dias", () => {
    assert.equal(PRAZO_PADRAO_HORAS, 72);
    assert.equal(normalizarPrazoHoras(""), 72);
    assert.equal(normalizarPrazoHoras("48"), 48);
    assert.equal(normalizarPrazoHoras(99999), 720);
    assert.equal(rotuloPrazo(72), "3 dias (72 h)");
    assert.equal(rotuloPrazo(24), "1 dia (24 h)");
  });

  it("cobra só as perguntas essenciais que aparecem para a paciente", () => {
    const campos = [
      { key: "afecacao_interesse", label: "Queixa" },
      { key: "isotretinoina", label: "Isotretinoína" },
      { key: "alergias_cremes", label: "Alergias" },
      { key: "medicacao_habitual", label: "Medicação" },
      // sem "gestante": paciente do sexo masculino
    ];
    const faltando = perguntasFaltando("rosto_pele", { afecacao_interesse: "acne", isotretinoina: "nao" }, campos);
    assert.deepEqual(faltando.map((f) => f.key), ["alergias_cremes", "medicacao_habitual"]);
    assert.equal(montarPendencia({ faltando: [], marcada: false }), null);
    assert.deepEqual(montarPendencia({ faltando: [], marcada: true }), { faltando: [], marcada: true });
    assert.match(resumoPendencia(montarPendencia({ faltando })), /Falta: Alergias; Medicação/);
  });

  it("completa só a versão mais nova, com ficha, dentro do prazo", () => {
    const velha = { id: "a", created_at: antes(50), ficha: { queixa: "x" } };
    const nova = { id: "b", created_at: antes(10), ficha: { queixa: "y", [CHAVE_PENDENTE]: { faltando: [], marcada: true } } };
    const evolucao = { id: "c", created_at: antes(1), ficha: {} };
    const lista = [evolucao, nova, velha];
    assert.equal(podeCompletar(nova, lista, 72, agora), true, "evolução mais nova não tira a ficha da vez");
    assert.equal(podeCompletar(velha, lista, 72, agora), false, "versão antiga não reabre");
    assert.equal(podeCompletar(evolucao, lista, 72, agora), false, "só evolução não é ficha");
    assert.equal(podeCompletar(nova, lista, 8, agora), false, "prazo acabou");
    assert.equal(textoPrazoRestante(new Date(agora.getTime() + 5 * H), agora), "faltam 5 h");
    assert.equal(textoPrazoRestante(new Date(agora.getTime() + 49 * H), agora), "faltam 2 dias");
  });

  it("o prazo conta da primeira gravação, não da última correção", () => {
    const corrigida = {
      id: "b2",
      created_at: antes(1),
      ficha: { queixa: "y", [CHAVE_EDICAO]: { versao_original_em: antes(80), autor_original_id: "u1" } },
    };
    assert.equal(dentroDoPrazo(corrigida, 72, agora), false);
    assert.equal(dentroDoPrazo(corrigida, 96, agora), true);
  });

  it("registra quem mudou, quando e o que mudou (sem sobrescrever a anterior)", () => {
    const original = { id: "r1", created_at: antes(5), author_id: "u1", ficha: { gestante: "", fumante: "sim", fumante_complement: "1 maço", [CHAVE_PENDENTE]: { faltando: [] } } };
    const depois = { gestante: "nao", fumante: "sim", fumante_complement: "2 maços" };
    const alterados = camposAlterados(original.ficha, depois, { gestante: "Gestante?", fumante: "Fumante?" });
    assert.deepEqual(alterados, [
      { key: "gestante", label: "Gestante?", tipo: "preencheu" },
      { key: "fumante", label: "Fumante?", tipo: "mudou" },
    ]);
    const ed = montarEdicao({ original, porId: "u2", porNome: "Ana", agora, alterados });
    assert.equal(ed.complementa_id, "r1");
    assert.equal(ed.autor_original_id, "u1");
    assert.equal(ed.editado_por_id, "u2");
    assert.equal(ed.editado_por_nome, "Ana");
    assert.equal(ed.editado_em, agora.toISOString());
    assert.equal(ed.versao_original_em, original.created_at);
    assert.deepEqual(Object.keys(respostasDaFicha({ a: 1, [CHAVE_EDICAO]: ed, [CHAVE_PENDENTE]: {} })), ["a"]);
    assert.deepEqual(respostasParaCopiar({ a: "1", [CHAVE_EDICAO]: ed, [CHAVE_PENDENTE]: { faltando: [] } }), { a: "1" });
  });

  it("aviso só para quem preencheu, da versão mais nova e dentro do prazo", () => {
    const pend = { faltando: [{ key: "gestante", label: "Gestante?" }], marcada: false };
    const regs = [
      { id: "1", client_id: "c1", funcao_id: "f1", author_id: "eu", created_at: antes(2), pendente: pend },
      { id: "2", client_id: "c2", funcao_id: "f1", author_id: "eu", created_at: antes(3), pendente: null }, // já completada
      { id: "3", client_id: "c2", funcao_id: "f1", author_id: "eu", created_at: antes(20), pendente: pend },
      { id: "4", client_id: "c3", funcao_id: "f1", author_id: "outra", created_at: antes(2), pendente: pend },
      { id: "5", client_id: "c4", funcao_id: "f1", author_id: "outra", created_at: antes(1), pendente: pend, edicao: { autor_original_id: "eu", versao_original_em: antes(30) } },
      { id: "6", client_id: "c5", funcao_id: "f1", author_id: "eu", created_at: antes(100), pendente: pend }, // fora do prazo
    ];
    const meus = fichasIncompletasDe(regs, "eu", 72, agora);
    assert.deepEqual(meus.map((m) => m.id).sort(), ["1", "5"]);
    assert.ok(meus.every((m) => m.restante.startsWith("falta")));
  });

  it("tela: completar vira versão nova e o Hoje mostra o aviso", () => {
    const view = ler("js/views/anamnese.views.js");
    assert.match(view, /entrarModoCompletar/);
    assert.match(view, /montarEdicao\(/);
    assert.match(view, /montarPendencia\(/);
    assert.match(view, /createRegistro\(/);
    assert.match(view, /anamnese\.ficha_completada/);
    assert.match(view, /anamnese_completar_id/);
    const svc = ler("js/services/anamnesis.service.js");
    assert.doesNotMatch(svc, /\.update\(\{[\s\S]*ficha:/, "completar não sobrescreve a ficha");
    assert.match(svc, /listRegistrosRecentesResumo/);
    assert.match(ler("js/services/agenda-config.service.js"), /anamnese_prazo_horas/);
    const html = ler("dashboard.html");
    assert.match(html, /id="hojeFichasIncompletas"/);
    assert.match(html, /id="anamneseTerminarDepois"/);
    assert.match(html, /id="anamnesePrazoSelect"/);
    assert.match(ler("js/views/dashboard.views.js"), /renderAvisoFichasIncompletas/);
    assert.match(ler("js/views/fichas-incompletas.views.js"), /navigate\("anamnese"\)/);
  });
});

describe("produto usado escolhido do estoque", () => {
  it("lista sem repetição e mantém produto antigo que não está mais no estoque", () => {
    assert.deepEqual(nomesProdutosEstoque([{ produto_nome: "Ácido Hialurônico" }, "acido hialuronico", " Toxina ", ""]), ["Ácido Hialurônico", "Toxina"]);
    const html = opcoesProdutoEstoqueHtml(["Toxina"], "Luva antiga");
    assert.match(html, /Luva antiga \(não está no estoque\)/);
    assert.match(opcoesProdutoEstoqueHtml(["Toxina"], "toxina"), /<option value="Toxina" selected>/);
  });

  it("onde se registra produto usa a busca do estoque, não texto livre", () => {
    const proc = ler("js/views/procedimento.views.js");
    assert.doesNotMatch(proc, /list="procUsageProdutosList"/);
    assert.match(proc, /<select class="proc-usage-produto">/);
    assert.match(proc, /ligarBuscaProdutos\(/);
    const est = ler("js/views/estoque.views.js");
    for (const id of ["estoquePerdaProduto", "estoqueInvProduto"]) {
      assert.doesNotMatch(est, new RegExp(`id="${id}" list=`));
      assert.match(est, new RegExp(`selectProdutoHtml\\("${id}"`));
    }
    assert.match(ler("js/views/agenda.views.js"), /ligarBuscaProdutos\(listEl, "\.baixa-receita-sku"\)/);
    assert.match(ler("js/views/agenda.views.js"), /ligarBuscaProdutos\(document\.getElementById\("finProdutoSelect"\)\)/);
    assert.match(ler("js/views/cliente-perfil.views.js"), /ligarBuscaProdutos\(document\.getElementById\("protocoloProdutoSelect"\)\)/);
    assert.match(ler("js/ui/produto-estoque-select.js"), /tornarSelectBuscavel/);
  });
});

describe("ficha de anamnese para depilação a laser", () => {
  const chaves = CAMPOS_DEPILACAO_LASER.map((c) => c.key);

  it("tem as perguntas pedidas", () => {
    for (const k of [
      "fototipo", "cor_pelo", "espessura_pelo", "areas_tratar", "exposicao_solar_recente",
      "medicamento_fotossensibilizante", "isotretinoina", "gestante", "tatuagem_mancha_area",
      "queloide", "herpes", "epiletico", "metodo_depilacao_recente", "sessoes_anteriores", "reacoes_anteriores",
    ]) assert.ok(chaves.includes(k), `falta ${k}`);
    const fototipo = CAMPOS_DEPILACAO_LASER.find((c) => c.key === "fototipo");
    assert.equal(fototipo.options.length, 6, "Fitzpatrick I a VI");
    assert.equal(new Set(chaves).size, chaves.length, "sem pergunta repetida");
  });

  it("alertas do laser: sol, fotossensibilizante, tatuagem e fototipo alto", () => {
    const a = alertasDepilacaoLaser({ exposicao_solar_recente: "sim", medicamento_fotossensibilizante: "sim", tatuagem_mancha_area: "sim", fototipo: "VI", cor_pelo: "loiro" });
    const k = a.map((x) => x.chave);
    assert.deepEqual(k.slice(0, 3), ["exposicao_solar_recente", "medicamento_fotossensibilizante", "tatuagem_mancha_area"]);
    assert.ok(k.includes("fototipo") && k.includes("cor_pelo"));
    assert.deepEqual(alertasDepilacaoLaser({}), []);
  });

  it("aparece na clínica, no portal e no banco", () => {
    assert.equal(SLUG_DEPILACAO_LASER, "depilacao_laser");
    assert.ok(PORTAL_FUNCAO_OPCOES.some((o) => o.slug === "depilacao_laser"));
    assert.equal(PORTAL_FICHA_CAMPOS.depilacao_laser, PORTAL_CAMPOS_DEPILACAO_LASER);
    const etapas = etapasDaFichaPortal("depilacao_laser");
    assert.equal(etapas.flatMap((e) => e.campos).length, PORTAL_CAMPOS_DEPILACAO_LASER.length, "nenhuma pergunta some no portal");
    assert.match(ler("js/views/anamnese.views.js"), /\[SLUG_DEPILACAO_LASER\]: CAMPOS_DEPILACAO_LASER/);
    assert.match(ler("js/services/anamnesis.service.js"), /slug: "depilacao_laser"/);
    const colar = ler("supabase/supabase-anamnese-completar-laser-colar.sql");
    assert.match(colar, /'corporal', 'depilacao_laser'\)/);
    assert.match(colar, /anamnese_prazo_horas integer NOT NULL DEFAULT 72/);
    assert.match(colar, /octet_length\(p_ficha::text\) > 200000/, "mantém o limite do portal");
    const mig = ler("supabase/migrations/20261228100000_anamnese_completar_laser.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), colar);
  });

  it("lote registrado no npm test", () => {
    assert.match(ler("package.json"), /scripts\/test-lote160-anamnese-depois-estoque-laser\.js/);
  });
});
