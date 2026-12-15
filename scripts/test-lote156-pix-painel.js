/**
 * Lote 156 — tela Hoje, layout Painel (dona/gestora): cartão "N Pix esperando pagamento — R$ X".
 * Fonte: agenda.sinal_status pendente/atrasado (sinal do agendamento), de hoje em diante.
 * Uma consulta leve a mais, dentro do Promise.all do cockpit (em paralelo, nunca em série).
 * Valor só para quem vê o financeiro. Sem Pix pendente, sem cartão.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { resumoPixPendentes, cartaoPixPendente, cartoesPrecisaDeVoce } from "../js/utils/hoje-layout.js";
import { NOMES_ICONES } from "../js/ui/icones.js";
import textos from "../js/i18n/textos.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(raiz, p), "utf8").replace(/\r\n/g, "\n");

const linhas = [
  { id: "a1", data: "2026-12-15", hora: "09:00", sinal_valor: 50, sinal_status: "pendente" },
  { id: "a2", data: "2026-12-16", hora: "10:00", sinal_valor: 1450.5, sinal_status: "atrasado" },
  { id: "a3", data: "2026-12-16", hora: "11:00", sinal_valor: 80, sinal_status: "pago" },
  { id: "a4", data: "2026-12-17", hora: "11:00", sinal_valor: 80, sinal_status: "pendente", cancelled_at: "2026-12-14" },
];

describe("Lote 156 — Pix esperando pagamento no Painel", () => {
  it("resumo conta só pendente/atrasado não cancelado, soma o valor e guarda o primeiro", () => {
    const r = resumoPixPendentes(linhas);
    assert.equal(r.n, 2);
    assert.equal(r.valor, 1500.5);
    assert.deepEqual(r.primeiro, { id: "a1", data: "2026-12-15" });
    assert.deepEqual(resumoPixPendentes(null), { n: 0, valor: 0, primeiro: null });
  });

  it("cartão: valor só para quem vê o financeiro; nada quando N = 0", () => {
    const r = resumoPixPendentes(linhas);
    const comValor = cartaoPixPendente(r, { podeVerFinanceiro: true });
    assert.equal(comValor.titulo, "2 Pix esperando pagamento — R$ 1.500,50");
    assert.equal(comValor.icone, "dinheiro");
    assert.equal(comValor.hojeAcao, "abrir");
    assert.deepEqual(comValor.data, { id: "", data: "2026-12-15" }, "vários: agenda no dia do primeiro");
    const semValor = cartaoPixPendente(r, { podeVerFinanceiro: false });
    assert.equal(semValor.titulo, "2 Pix esperando pagamento");
    assert.doesNotMatch(semValor.titulo, /R\$/);
    assert.equal(cartaoPixPendente({ n: 0, valor: 0 }), null);
    assert.equal(cartaoPixPendente(undefined), null);
    const um = cartaoPixPendente(resumoPixPendentes(linhas.slice(0, 1)), { podeVerFinanceiro: true });
    assert.equal(um.titulo, "1 Pix esperando pagamento — R$ 50,00");
    assert.deepEqual(um.data, { id: "a1", data: "2026-12-15" }, "um só: abre o horário");
    assert.equal(um.acao, "Ver o horário");
  });

  it("entra em Precisa de você, logo no começo (não é cortado pelo limite)", () => {
    const atencao = Array.from({ length: 8 }, (_, i) => ({ theme: "outro", title: `Aviso ${i}` }));
    const pixPendentes = resumoPixPendentes(linhas);
    const cs = cartoesPrecisaDeVoce({ atencao, pixPendentes, podeVerFinanceiro: true });
    assert.equal(cs[0].id, "pix-pendente");
    assert.equal(cs.length, 6);
    const sem = cartoesPrecisaDeVoce({ atencao, pixPendentes: { n: 0 } });
    assert.ok(!sem.some((c) => c.id === "pix-pendente"));
  });

  it("consulta leve, filtrada, e em paralelo dentro do Promise.all do cockpit", () => {
    const svc = ler("js/services/appointments.service.js");
    const fn = svc.slice(svc.indexOf("export async function listSinaisPixPendentes"));
    const corpo = fn.slice(0, fn.indexOf("\n}\n"));
    assert.match(corpo, /\.select\("id, data, hora, sinal_valor, sinal_status"\)/);
    assert.match(corpo, /\.eq\("org_id", orgId\)/);
    assert.match(corpo, /\.in\("sinal_status", \["pendente", "atrasado"\]\)/);
    assert.match(corpo, /\.gte\("data", desde\)/);
    assert.match(corpo, /\.limit\(/);
    const cockpit = ler("js/services/cockpit.service.js");
    const bloco = cockpit.slice(cockpit.indexOf("] = await Promise.all(["), cockpit.indexOf("]);", cockpit.indexOf("] = await Promise.all([")));
    assert.match(bloco, /listSinaisPixPendentes\(hoje\)/);
    assert.equal((cockpit.match(/listSinaisPixPendentes\(/g) || []).length, 1, "chamada uma vez só");
    assert.match(cockpit, /pixPendentes: resumoPixPendentes\(sinaisPix\)/);
  });

  it("tela passa o resumo e o cartão abre a agenda pela ação existente", () => {
    const v = ler("js/views/hoje-funcao.views.js");
    assert.match(v, /pixPendentes: snap\?\.pixPendentes/);
    assert.match(v, /c\.hojeAcao\s*\n?\s*\?\s*` data-hoje-acao="\$\{esc\(c\.hojeAcao\)\}"\$\{dataAttrs\(c\.data\)\}`/);
    assert.match(v, /acao === "abrir"\) abrirHorarioNaAgenda\(btn\.dataset\.id, btn\.dataset\.data\)/);
  });

  it("textos em pt/es/en, ícone existe, sem emoji", () => {
    const chaves = new Map(textos.map((l) => [l[0], l]));
    for (const k of ["{n} Pix esperando pagamento", "{n} Pix esperando pagamento — {valor}", "Ver o horário", "Ver na agenda"]) {
      assert.ok(chaves.has(k), k);
      assert.equal(chaves.get(k).length, 3, k);
    }
    assert.ok(NOMES_ICONES.includes("dinheiro"));
    const fonte = ler("js/utils/hoje-layout.js");
    assert.doesNotMatch(fonte.slice(fonte.indexOf("export function resumoPixPendentes"), fonte.indexOf("/** Ícone de linha")), /\p{Extended_Pictographic}/u);
  });
});
