/**
 * Lote 170 — trazer a clínica de outro sistema: estoque, desfazer, relatório,
 * agenda sem paciente encontrada, arquivo grande em partes e roteiro.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarMapa, camposDestino, decodificarTexto, parsePlanilhaTexto, sugerirMapa } from "../js/utils/import-mapa.js";
import { COLUNA_MOTIVO, acharPaciente, csvParaCorrigir, indicePacientes, lerCpf, lerData, lerHora, lerNumero, preparar } from "../js/utils/import-linhas.js";
import { gravarEmPartes } from "../js/utils/import-partes.js";
import { htmlListaImportacoes, htmlPerguntasPacientes, htmlPerguntasProdutos, htmlRelatorio, htmlRoteiro, situacaoRoteiro, textoConfirmarDesfazer } from "../js/utils/import-tela.js";
import { lerTodas } from "../js/core/paginas.js";
import { problemasIdempotencia } from "./lib-sql-idempotente.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const linhasDe = (p, tabela) => p.lotes.find((l) => l.tabela === tabela).linhas;
const daPlanilha = (csv, tipo) => {
  const x = parsePlanilhaTexto(csv);
  return aplicarMapa(x.rows, sugerirMapa(x.headers, tipo));
};

describe("Lote 170: estoque de outro sistema", () => {
  const ctx = () => ({
    produtos: [
      { id: "p1", nome: "Luva Nitrílica P", ativo: true, apelidos: [], distintos: [] },
      { id: "p2", nome: "Gaze", ativo: true, apelidos: ["Compressa de gaze"], distintos: [] },
      { id: "p3", nome: "Soro antigo", ativo: false },
    ],
    entradasImportadas: [],
  });

  it("reconhece as colunas e grava produto novo + quantidade como entrada", () => {
    const rows = daPlanilha(
      "Descrição do produto;Estoque atual;Estoque mínimo;Nº do lote;Data de validade;Preço de custo;Preço de venda;Unidade\nÁcido hialurônico;1.500;10;A1;12/2028;R$ 12,50;1.250,00;ml",
      "estoque"
    );
    const p = preparar("estoque", rows, ctx(), {}, { hoje: "2027-01-02" });
    assert.deepEqual(p.erros, []);
    assert.deepEqual(linhasDe(p, "estoque_produtos")[0].dados, {
      nome: "Ácido hialurônico", custo_pago: 12.5, preco_profissional: null, preco_cliente: 1250, unidade: "ml", quantidade_minima: 10,
    });
    const e = linhasDe(p, "estoque_entradas")[0].dados;
    assert.equal(e.quantidade, 1500);
    assert.equal(e.valor_total, 18750);
    assert.equal(e.data_validade, "2028-12-31");
    assert.equal(e.lote, "A1");
    assert.equal(e.origem, "importacao");
    assert.equal(p.lotes[0].tabela, "estoque_produtos", "o cadastro vem antes da entrada");
  });

  it("nome parecido pergunta antes; a resposta decide", () => {
    const rows = [{ produto: "Luva nitrilica tam P cx", quantidade: "5" }];
    const sem = preparar("estoque", rows, ctx());
    assert.equal(sem.prontas, 0);
    assert.match(sem.erros[0].msg, /é o mesmo que "Luva Nitrílica P"/);
    const chave = sem.perguntas.produtos[0].chave;
    assert.match(htmlPerguntasProdutos(sem.perguntas.produtos), /É o mesmo que Luva Nitrílica P/);
    const mesmo = preparar("estoque", rows, ctx(), { produtos: { [chave]: "p1" } });
    assert.equal(linhasDe(mesmo, "estoque_produtos").length, 0);
    assert.equal(linhasDe(mesmo, "estoque_entradas")[0].dados.produto_nome, "Luva Nitrílica P");
    const outro = preparar("estoque", rows, ctx(), { produtos: { [chave]: "outro" } });
    assert.equal(linhasDe(outro, "estoque_produtos")[0].dados.nome, "Luva nitrilica tam P cx");
  });

  it("produto que já existe só recebe entrada; apelido vale; dois lotes são um produto só", () => {
    const p = preparar("estoque", [
      { produto: "GAZE", quantidade: "2", preco_cliente: "9" },
      { produto: "compressa de gaze", quantidade: "3" },
      { produto: "Toxina X", quantidade: "1", lote: "L1" },
      { produto: "toxina x", quantidade: "4", lote: "L2", unidade: "frasco" },
      { produto: "Creme Y", quantidade: "" },
      { produto: "Soro antigo", quantidade: "1" },
    ], ctx());
    assert.deepEqual(linhasDe(p, "estoque_entradas").map((l) => l.dados.produto_nome), ["Gaze", "Gaze", "Toxina X", "Toxina X"]);
    assert.deepEqual(linhasDe(p, "estoque_produtos").map((l) => [l.dados.nome, l.dados.unidade]), [["Toxina X", "frasco"], ["Creme Y", null]]);
    assert.match(p.avisos[0].msg, /preços e mínimo continuam/);
    assert.match(p.erros[0].msg, /desativado/);
  });

  it("número ou validade estranhos não entram calados; reenviar não dobra o saldo", () => {
    const p = preparar("estoque", [
      { produto: "A1 teste", quantidade: "dez" },
      { produto: "B2 outro", quantidade: "-1" },
      { produto: "C3 mais", quantidade: "1", validade: "31/02/2027" },
    ], ctx());
    assert.equal(p.prontas, 0);
    assert.equal(p.erros.length, 3);
    const c = ctx();
    c.entradasImportadas = [{ produto_nome: "gaze", quantidade: 5, lote: "x", data_validade: "2028-01-01" }];
    const linha = { produto: "Gaze", quantidade: "5", lote: "X", validade: "01/01/2028" };
    const r = preparar("estoque", [linha, linha], c);
    assert.equal(r.ignorados.length, 1, "uma já entrou antes; a segunda igual no arquivo é outra caixa");
    assert.equal(r.prontas, 1);
    assert.equal(preparar("estoque", [linha], c, {}, { pularDuplicados: false }).prontas, 1);
  });
});

describe("Lote 170: agenda não liga no palpite", () => {
  const clientes = [
    { id: "c1", name: "Maria Silva", phone: "(11) 99999-0001" },
    { id: "c2", name: "Maria Silva", phone: "11 99999-0002" },
    { id: "c3", name: "Ana Souza", phone: "11988887777", email: "ana@ex.com", cpf: "52998224725" },
  ];
  const ctx = () => ({ clientes, procedimentos: [{ id: "x1", name: "Limpeza de pele" }], agenda: [] });
  const l = (cliente, extra = {}) => ({ data: "05/01/2027", hora: "14:30", cliente, procedimento: "Limpeza de Pele", ...extra });

  it("acha pelo nome inteiro, desempata pelo telefone e não aceita pedaço de nome", () => {
    const idx = indicePacientes(clientes);
    assert.equal(acharPaciente("ANA SOUZÁ", "", idx).paciente.id, "c3");
    assert.equal(acharPaciente("Ana", "", idx).tipo, "nao_achou");
    assert.equal(acharPaciente("Maria Silva", "", idx).tipo, "repetido");
    assert.equal(acharPaciente("maria silva", "+55 11 99999-0002", idx).paciente.id, "c2");
    assert.equal(acharPaciente("529.982.247-25", "", idx).paciente.id, "c3");
    const outra = acharPaciente("Bia Souza", "11988887777", idx);
    assert.equal(outra.tipo, "nao_achou", "mesmo telefone com outro nome só sugere");
    assert.equal(outra.candidatas[0].id, "c3");
  });

  it("não encontrada ou repetida fica de fora até a pessoa responder", () => {
    const rows = [l("Ana Souza"), l("Maria Silva"), l("Joana Nova"), l("")];
    const p = preparar("agenda", rows, ctx());
    assert.equal(p.prontas, 1);
    assert.deepEqual(p.erros.map((e) => e.linha), [3, 4, 5]);
    assert.deepEqual(p.perguntas.pacientes.map((q) => q.tipo), ["repetido", "nao_achou"]);
    const html = htmlPerguntasPacientes(p.perguntas.pacientes);
    assert.match(html, /1 não encontrada/);
    assert.match(html, /1 com nome repetido/);
    const [rep, falta] = p.perguntas.pacientes.map((q) => q.chave);
    const r = preparar("agenda", rows, ctx(), { pacientes: { [rep]: "c2", [falta]: "sem_ficha" } });
    const dados = linhasDe(r, "agenda").map((x) => x.dados);
    assert.equal(dados[1].cliente_id, "c2");
    assert.equal(dados[2].cliente_id, null);
    assert.equal(dados[2].procedimento, "Limpeza de Pele (Joana Nova)", "o nome não se perde");
    assert.equal(dados[2].procedure_id, "x1");
  });

  it("duas pacientes no mesmo horário entram; a mesma paciente repetida não", () => {
    const c = ctx();
    c.agenda = [{ data: "2027-01-05", hora: "14:30:00", cliente_id: "c1", procedimento: "x" }];
    const p = preparar("agenda", [l("Ana Souza"), l("Maria Silva", { telefone: "11999990001" })], c);
    assert.equal(p.prontas, 1);
    assert.match(p.ignorados[0].msg, /já está na agenda/);
  });
});

describe("Lote 170: leitura da planilha", () => {
  it("datas, horas, números e CPF como saem do Excel e de outros sistemas", () => {
    assert.equal(lerData("46020"), "2025-12-29");
    assert.equal(lerData("29/12/2025 10:00"), "2025-12-29");
    assert.equal(lerData("31/02/2025"), null);
    assert.equal(lerData("05/03/85", { nascimento: true }), "1985-03-05");
    assert.equal(lerHora("0.604166666"), "14:30");
    assert.equal(lerHora("14h30"), "14:30");
    assert.equal(lerHora("25:00"), null);
    assert.equal(lerNumero("R$ 1.234,56"), 1234.56);
    assert.equal(lerNumero("1.500"), 1500);
    assert.equal(lerNumero("1.125", { pontoDecimal: true }), 1.125);
    assert.ok(Number.isNaN(lerNumero("abc")));
    assert.equal(lerCpf("529.982.247-25"), "52998224725");
    assert.equal(lerCpf("111.111.111-11"), null);
  });

  it("aspas, coluna vazia no meio e acento do Excel antigo não trocam dados de lugar", () => {
    const p = parsePlanilhaTexto('nome;obs;;telefone\n"Ana";"linha 1\nlinha 2; fim";;11988887777');
    assert.equal(p.rows.length, 1);
    assert.equal(p.rows[0].telefone, "11988887777");
    assert.equal(p.rows[0].obs, "linha 1\nlinha 2; fim");
    assert.equal(decodificarTexto(Uint8Array.from([0x4a, 0x6f, 0xe3, 0x6f])), "João");
    assert.equal(decodificarTexto(new TextEncoder().encode("João")), "João");
  });

  it("financeiro: saída com acento é saída, valor negativo é saída, tipo estranho não entra", () => {
    const f = (o) => ({ data: "01/02/2026", valor: "10", ...o });
    const p = preparar("financeiro", [f({ tipo: "Saída" }), f({ valor: "-10,00", descricao: "x" }), f({ tipo: "Receita" }), f({ tipo: "talvez" })], {});
    assert.deepEqual(linhasDe(p, "financeiro").map((x) => x.dados.tipo), ["saida", "saida", "entrada"]);
    assert.match(p.erros[0].msg, /talvez/);
  });

  it("pacientes: repetida por CPF, e-mail ou nome + telefone; respeita o limite do plano", () => {
    const ctx = { clientes: [{ id: "1", name: "Ana", phone: "11 98888-7777", email: "a@x.com", cpf: "52998224725" }] };
    const p = preparar("clientes", [
      { nome: "Outra", telefone: "1", cpf: "52998224725" },
      { nome: "Outra", email: "A@x.com" },
      { nome: "ana", telefone: "(11) 98888-7777" },
      { nome: "Ana", telefone: "11 97777-0000" },
      { nome: "Sem contato" },
    ], ctx);
    assert.equal(p.ignorados.length, 3);
    assert.equal(p.prontas, 1);
    const cheio = preparar("clientes", [{ nome: "B", telefone: "11 95555-0000" }], { ...ctx, limiteClientes: 1 });
    assert.match(cheio.erros[0].msg, /plano/);
  });
});

describe("Lote 170: partes e relatório", () => {
  const lote = (n) => [{ tabela: "clients", linhas: Array.from({ length: n }, (_, i) => ({ linha: i + 2, dados: { name: "P" + i } })) }];

  it("5000 linhas vão em partes, com andamento", async () => {
    const tamanhos = [];
    const passos = [];
    const r = await gravarEmPartes(lote(5000), {
      enviar: async (_t, l) => (tamanhos.push(l.length), l.map((x) => ({ linha: x.linha, ok: true }))),
      aoProgresso: (p) => passos.push(p.feitas),
    });
    assert.equal(r.inseridos, 5000);
    assert.equal(tamanhos.length, 25);
    assert.ok(Math.max(...tamanhos) <= 200);
    assert.equal(passos.at(-1), 5000);
  });

  it("queda de internet: tenta de novo; se não voltar, diz exatamente o que faltou", async () => {
    let n = 0;
    const volta = await gravarEmPartes(lote(10), { pausa: 0, enviar: async (_t, l) => { if (++n === 1) throw new Error("rede"); return l.map((x) => ({ linha: x.linha, ok: true })); } });
    assert.equal(volta.inseridos, 10);
    n = 0;
    const cai = await gravarEmPartes(lote(500), { pausa: 0, enviar: async (_t, l) => { if (++n > 1) throw new Error("rede"); return l.map((x) => ({ linha: x.linha, ok: true })); } });
    assert.equal(cai.inseridos, 200);
    assert.equal(cai.erros.length, 300);
    assert.equal(cai.interrompida, true);
  });

  it("produto recusado leva junto a quantidade; Parar para na próxima parte", async () => {
    const r = await gravarEmPartes([
      { tabela: "estoque_produtos", linhas: [{ linha: 2, chave: "a", dados: {} }] },
      { tabela: "estoque_entradas", linhas: [{ linha: 2, chave: "a", dados: {} }, { linha: 3, chave: "b", dados: {} }] },
    ], { enviar: async (t, l) => l.map((x) => (t === "estoque_produtos" ? { linha: x.linha, ok: false, motivo: "recusado" } : { linha: x.linha, ok: true })) });
    assert.equal(r.inseridos, 1);
    assert.deepEqual(r.erros, [{ linha: 2, msg: "recusado" }]);
    const sinal = { parar: false };
    const p = await gravarEmPartes(lote(400), { sinal, enviar: async (_t, l) => { sinal.parar = true; return l.map((x) => ({ linha: x.linha, ok: true })); } });
    assert.equal(p.inseridos, 200);
    assert.equal(p.interrompida, true);
  });

  it("relatório mostra o que entrou e o que não; o arquivo corrigido volta pela mesma tela", () => {
    const csv = 'Paciente;Celular;Obs\nAna;;"a; ""b"""\nBia;+55 11 98888-7777;';
    const x = parsePlanilhaTexto(csv);
    const erros = [{ linha: 2, msg: "Informe telefone ou e-mail." }, { linha: 3, msg: "Teste." }];
    const html = htmlRelatorio("clientes", { id: "i", numero: 7, inseridos: 3, erros, ignorados: [{ linha: 9, msg: "<b>" }], avisos: [] });
    assert.match(html, /Importação nº 7: 3 linha/);
    assert.match(html, /2 linha\(s\) não entraram/);
    assert.match(html, /Linha 2: Informe telefone/);
    assert.match(html, /data-desfazer="i"/);
    assert.doesNotMatch(html, /<b>/);
    const volta = parsePlanilhaTexto(csvParaCorrigir(x.headers, x.rows, erros));
    assert.deepEqual(volta.headers, ["Paciente", "Celular", "Obs", COLUNA_MOTIVO]);
    assert.equal(volta.rows[0].Obs, 'a; "b"');
    assert.equal(volta.rows[1].Celular, "+55 11 98888-7777");
    for (const t of ["clientes", "procedimentos", "estoque", "agenda", "financeiro"]) {
      assert.ok(!Object.values(sugerirMapa([COLUNA_MOTIVO], t)).includes(COLUNA_MOTIVO), t);
    }
  });

  it("lerTodas passa de 1000", async () => {
    const base = Array.from({ length: 2500 }, (_, i) => i);
    const r = await lerTodas(async (de, ate) => ({ data: base.slice(de, ate + 1), error: null }));
    assert.equal(r.data.length, 2500);
  });
});

describe("Lote 170: roteiro e desfazer", () => {
  it("ordem certa e o que falta", () => {
    const s = situacaoRoteiro({ procedimentos: 3, clientes: 0, estoque: 0, agenda: 0, financeiro: null }, ["estoque"]);
    assert.deepEqual(s.map((p) => p.tipo), ["procedimentos", "clientes", "estoque", "agenda", "financeiro"]);
    assert.deepEqual(s.map((p) => p.situacao), ["feito", "falta", "pulado", "falta", "sem_leitura"]);
    assert.equal(s[3].espera, "clientes");
    assert.match(htmlRoteiro({ procedimentos: 3, clientes: 0 }, []), /btn-primary" data-roteiro-trazer="clientes"/);
  });

  it("avisa o que fica e por quê; lista mostra número e Desfazer", () => {
    const t = textoConfirmarDesfazer(4, { saem: 8, ficam: 2, motivos: [{ motivo: "já tem ficha preenchida", total: 2, linhas: [3, 9] }] });
    assert.match(t, /8 registro\(s\) saem/);
    assert.match(t, /2: já tem ficha preenchida \(linha 3, 9\)/);
    const base = { id: "a", numero: 1, tipo: "estoque", inseridos: 2, created_at: "2027-01-01T10:00:00Z" };
    assert.match(htmlListaImportacoes([{ ...base, status: "concluida" }]), /data-desfazer="a"/);
    assert.doesNotMatch(htmlListaImportacoes([{ ...base, status: "desfeita" }]), /data-desfazer/);
  });

  it("banco: RLS, contador fora, só registro da própria importação, conferência antes de apagar", () => {
    const sql = ler("supabase/supabase-importacoes-colar.sql");
    const mig = ler("supabase/migrations/20270103100000_importacoes.sql");
    assert.equal(mig.split("\n").slice(3).join("\n"), sql);
    assert.deepEqual(problemasIdempotencia(sql), []);
    assert.match(sql, /AS RESTRICTIVE FOR ALL TO authenticated USING \(NOT public\.eh_contador_na_org\(org_id\)\)/);
    assert.match(sql, /IS DISTINCT FROM now\(\)/);
    assert.match(sql, /importacao_gravar\([^)]*\)\nRETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER/);
    const desfazer = sql.slice(sql.indexOf("FUNCTION public.importacao_desfazer("));
    assert.ok(desfazer.indexOf("importacao_pode_desfazer") < desfazer.indexOf("DELETE FROM"));
    assert.ok(desfazer.indexOf("FOR UPDATE") < desfazer.indexOf("importacao_avaliar("));
    assert.ok(desfazer.indexOf("importacao_avaliar(") < desfazer.indexOf("DELETE FROM"));
    for (const f of ["abrir", "anotar", "gravar", "fechar", "conferir", "desfazer", "avaliar"]) {
      assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.importacao_${f}\\([^)]*\\) FROM public, anon`), f);
    }
  });

  it("tela: estoque no seletor, roteiro, histórico; nada muda o saldo direto", () => {
    const html = ler("dashboard.html");
    assert.match(html, /<option value="estoque">/);
    assert.match(html, /id="importRoteiro"/);
    assert.match(html, /id="importHistorico"/);
    assert.ok(camposDestino("estoque").find((c) => c.id === "produto").required);
    const svc = ler("js/services/importacao-lote.service.js");
    assert.match(svc, /importacao_gravar/);
    assert.doesNotMatch(svc, /\.(insert|update|delete)\(/);
    assert.doesNotMatch(svc, /saldo/);
  });
});
