/**
 * Lote 121 — nota fiscal de serviço (NFS-e) em stand by: dados fiscais,
 * revisão antes de emitir, uma nota por recebimento e emissão automática opcional.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cnpjValido, cpfValido, montarNota, pendenciasClinica, recebimentosParaEmitir } from "../js/utils/nota-fiscal.js";
import { nfseProvedorAtivo } from "../lib/nfse-provedor.js";
import { cancelarNota, emitirAutomaticas, emitirNota } from "../lib/nfse-emitir.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

const ORG = {
  id: "o1",
  cnpj: "11.222.333/0001-81",
  cidade: "São Paulo",
  estado: "SP",
  regime_tributario: "simples",
  nfse_inscricao_municipal: "1234567",
  nfse_codigo_servico: "06.02",
  nfse_aliquota_iss: 2,
  nfse_descricao_padrao: "Procedimento estético",
  nfse_emissao_auto: true,
};

/** Banco de mentira: só o que o emissor usa. */
function bancoFalso(tabelas) {
  const t = Object.fromEntries(Object.entries(tabelas).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let seq = 0;
  const from = (nome) => {
    const filtros = [];
    let op = "select";
    let dados = null;
    const linhas = () => (t[nome] ||= []).filter((r) => filtros.every((f) => f(r)));
    const exec = () => {
      if (op === "insert") {
        const row = { id: `n${++seq}`, ...dados };
        if (nome === "notas_fiscais" && t[nome].some((r) => r.financeiro_id && r.financeiro_id === row.financeiro_id)) {
          return { data: null, error: { code: "23505", message: "duplicate" } };
        }
        t[nome].push(row);
        return { data: [row], error: null };
      }
      if (op === "update") {
        const alvo = linhas();
        alvo.forEach((r) => Object.assign(r, dados));
        return { data: alvo, error: null };
      }
      return { data: linhas(), error: null };
    };
    const q = {
      select: () => q,
      insert: (row) => ((op = "insert"), (dados = row), q),
      update: (row) => ((op = "update"), (dados = row), q),
      eq: (k, v) => (filtros.push((r) => r[k] === v), q),
      in: (k, vs) => (filtros.push((r) => vs.includes(r[k])), q),
      gte: (k, v) => (filtros.push((r) => String(r[k]) >= v), q),
      limit: () => q,
      maybeSingle: async () => {
        const r = exec();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      single: async () => {
        const r = exec();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (ok) => ok(exec()),
    };
    return q;
  };
  return { t, from };
}

const ENV = { NFSE_PROVEDOR: "simulado" };

describe("Lote 121 regras da nota", () => {
  it("CPF e CNPJ conferem os dígitos", () => {
    assert.ok(cpfValido("529.982.247-25"));
    assert.ok(!cpfValido("529.982.247-24"));
    assert.ok(!cpfValido("111.111.111-11"));
    assert.ok(cnpjValido("11.222.333/0001-81"));
    assert.ok(!cnpjValido("11.222.333/0001-80"));
  });

  it("diz em português o que falta na clínica", () => {
    assert.deepEqual(pendenciasClinica(ORG), []);
    const p = pendenciasClinica({ cnpj: "123" });
    assert.ok(p.includes("CNPJ da clínica (em Configurações › Minha clínica)"));
    assert.ok(p.includes("Inscrição municipal"));
    assert.ok(p.includes("Alíquota do ISS (entre 2% e 5%)"));
  });

  it("monta a nota com ISS calculado; CPF errado não passa", () => {
    const { nota } = montarNota({ org: ORG, lancamento: { valor: 500, data: "2026-12-02", descricao: "Limpeza de pele" }, tomador: { nome: "Ana", cpf: "529.982.247-25" } });
    assert.equal(nota.servico.valor, 500);
    assert.equal(nota.servico.iss, 10);
    assert.equal(nota.servico.codigo, "06.02");
    assert.equal(nota.tomador.cpf, "52998224725");
    assert.equal(nota.prestador.cnpj, "11222333000181");
    const r = montarNota({ org: ORG, lancamento: { valor: 500 }, tomador: { cpf: "123" } });
    assert.equal(r.nota, null);
    assert.ok(r.pendencias.includes("CPF da paciente está inválido"));
  });

  it("sem paciente vira consumidor não identificado; valor recebido vale mais que o previsto", () => {
    const { nota } = montarNota({ org: ORG, lancamento: { valor: 500, valor_recebido: 450 } });
    assert.equal(nota.tomador, null);
    assert.equal(nota.servico.valor, 450);
    assert.equal(nota.servico.descricao, "Procedimento estético");
  });

  it("automática ignora saída, importado de extrato e quem já tem nota", () => {
    const l = [
      { id: "a", tipo: "entrada", valor: 10, data: "2026-12-01" },
      { id: "b", tipo: "saida", valor: 10, data: "2026-12-01" },
      { id: "c", tipo: "entrada", valor: 10, data: "2026-12-01", importado: true },
      { id: "d", tipo: "entrada", valor: 10, data: "2026-12-01" },
      { id: "e", tipo: "entrada", valor: 10, data: "2026-11-01" },
    ];
    assert.deepEqual(recebimentosParaEmitir(l, new Set(["d"]), { desde: "2026-11-28" }).map((x) => x.id), ["a"]);
  });
});

describe("Lote 121 emissão", () => {
  it("stand by: sem NFSE_PROVEDOR não emite", async () => {
    assert.equal(nfseProvedorAtivo({}), null);
    assert.equal(nfseProvedorAtivo({ NFSE_PROVEDOR: "qualquer" }), null);
    const r = await emitirNota(bancoFalso({}), { orgId: "o1", financeiroId: "f1", env: {} });
    assert.equal(r.ok, false);
    assert.match(r.erro, /ainda não está ligada/);
  });

  it("uma nota por recebimento, mesmo clicando duas vezes", async () => {
    const db = bancoFalso({
      organizations: [ORG],
      financeiro: [{ id: "f1", org_id: "o1", tipo: "entrada", valor: 300, data: "2026-12-02", descricao: "Peeling", agenda_id: "ag1" }],
      agenda: [{ id: "ag1", org_id: "o1", cliente_id: "c1" }],
      clients: [{ id: "c1", org_id: "o1", name: "Ana Souza", cpf: "529.982.247-25" }],
      contas_a_receber: [],
      notas_fiscais: [],
    });
    const a = await emitirNota(db, { orgId: "o1", financeiroId: "f1", env: ENV });
    const b = await emitirNota(db, { orgId: "o1", financeiroId: "f1", env: ENV });
    assert.equal(a.ok, true);
    assert.equal(a.nota.status, "autorizada");
    assert.equal(a.nota.tomador_nome, "Ana Souza");
    assert.equal(a.nota.teste, true);
    assert.equal(b.ja_emitida, true);
    assert.equal(db.t.notas_fiscais.length, 1);
  });

  it("recebimento de outra clínica não emite", async () => {
    const db = bancoFalso({ organizations: [ORG], financeiro: [{ id: "f9", org_id: "outra", tipo: "entrada", valor: 10 }], notas_fiscais: [] });
    const r = await emitirNota(db, { orgId: "o1", financeiroId: "f9", env: ENV });
    assert.equal(r.ok, false);
    assert.equal(db.t.notas_fiscais.length, 0);
  });

  it("cancelar pede motivo e só vale para nota emitida", async () => {
    const db = bancoFalso({ notas_fiscais: [{ id: "n1", org_id: "o1", status: "autorizada", provedor: "simulado", provedor_ref: "x" }] });
    assert.match((await cancelarNota(db, { orgId: "o1", notaId: "n1", motivo: "erro", env: ENV })).erro, /motivo/);
    const ok = await cancelarNota(db, { orgId: "o1", notaId: "n1", motivo: "Valor lançado errado na nota", env: ENV });
    assert.equal(ok.ok, true);
    assert.equal(db.t.notas_fiscais[0].status, "cancelada");
  });

  it("automática: só com paciente; o resto fica para revisão", async () => {
    const hoje = new Date().toISOString().slice(0, 10);
    const db = bancoFalso({
      organizations: [ORG],
      financeiro: [
        { id: "f1", org_id: "o1", tipo: "entrada", valor: 100, data: hoje, agenda_id: "ag1" },
        { id: "f2", org_id: "o1", tipo: "entrada", valor: 50, data: hoje },
      ],
      agenda: [{ id: "ag1", org_id: "o1", cliente_id: "c1" }],
      clients: [{ id: "c1", org_id: "o1", name: "Ana" }],
      contas_a_receber: [],
      notas_fiscais: [],
    });
    assert.deepEqual(await emitirAutomaticas(db, { orgId: "o1", env: ENV }), { emitidas: 1, pendentes: 1, erros: 0 });
    const desligada = bancoFalso({ organizations: [{ ...ORG, nfse_emissao_auto: false }] });
    assert.deepEqual(await emitirAutomaticas(desligada, { orgId: "o1", env: ENV }), { emitidas: 0, pendentes: 0, erros: 0 });
  });
});

describe("Lote 121 banco, rotas e tela", () => {
  const sql = src("supabase/supabase-nota-fiscal-colar.sql");
  it("só o servidor grava notas; equipe só lê", () => {
    assert.match(sql, /financeiro_id uuid UNIQUE/);
    assert.match(sql, /REVOKE INSERT, UPDATE, DELETE ON public\.notas_fiscais FROM anon, authenticated;/);
    assert.match(sql, /FOR SELECT TO authenticated\s+USING \(org_id IN \(SELECT public\.org_ids_of_uid\(\)\)\)/);
    assert.ok(!/FOR (INSERT|UPDATE|DELETE|ALL)/.test(sql));
    assert.ok(src("supabase/migrations/20261202190000_nota_fiscal.sql").endsWith(sql));
  });

  it("rota exige permissão do financeiro; cron só com segredo", () => {
    assert.match(src("routes/nfse.js"), /requireStaffAccess\(req, \{ permission: "financeiro:manage" \}\)/);
    assert.match(src("routes/nfse-auto.js"), /if \(!isCronAuthorized\(req\)\) return res\.status\(401\)/);
    const v = JSON.parse(src("vercel.json"));
    assert.ok(v.crons.some((c) => c.path === "/api/nfse-auto"));
    assert.match(src("server.js"), /"\/api\/nfse"/);
  });

  it("tela: dados fiscais, escolha do modo, revisão e link da prefeitura", () => {
    const h = src("dashboard.html");
    assert.match(h, /id="nfseDadosForm"/);
    assert.match(h, /name="nfseModo" value="revisao" checked/);
    assert.match(h, /name="nfseModo" value="auto"/);
    assert.match(h, /id="ocrEmitirLink"/);
    const v = src("js/views/ocr.views.js");
    assert.match(v, /Conferir a nota/);
    assert.match(v, /Emissão pelo app em preparação/);
  });
});
