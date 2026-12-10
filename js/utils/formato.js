/**
 * Dinheiro, número e data num lugar só.
 * Lê o idioma, o país, a moeda e o fuso da clínica (js/i18n).
 * Em pt-BR com BRL o resultado é o mesmo de antes (toLocaleString("pt-BR")).
 *
 *   dinheiro(1500)            → "R$ 1.500,00" | "$1,500.00" | "1.500,00 €"
 *   data(new Date())          → "10/12/2026"  | "12/10/2026"
 *   dataHora(d, opts) / hora(d, opts) / numero(n, opts)
 */

import { getRegiao } from "../i18n/index.js";

/** Idioma + país no formato do Intl: pt-BR, es-MX, en-US, es-ES… */
export function localeIntl(regiao = getRegiao()) {
  const { idioma, pais } = regiao;
  if (idioma === "pt-BR") return pais === "PT" ? "pt-PT" : "pt-BR";
  return `${idioma}-${pais || (idioma === "es" ? "MX" : "US")}`;
}

function comFuso(opts, regiao) {
  const o = { ...(opts || {}) };
  // Só usa o fuso quando a clínica escolheu um: sem isso vale o do aparelho, como sempre foi.
  if (regiao.fuso && !o.timeZone) o.timeZone = regiao.fuso;
  return o;
}

function comoData(valor) {
  if (valor == null || valor === "") return null;
  const d = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Valor em dinheiro na moeda da clínica.
 * @param {number|string} valor
 * @param {{ moeda?: string, casas?: number, minCasas?: number, maxCasas?: number }} [op]
 */
export function dinheiro(valor, op = {}, regiao = getRegiao()) {
  const n = Number(valor || 0);
  const moeda = op.moeda || regiao.moeda || "BRL";
  const intl = { style: "currency", currency: moeda };
  if (op.casas != null) {
    intl.minimumFractionDigits = op.casas;
    intl.maximumFractionDigits = op.casas;
  }
  if (op.minCasas != null) intl.minimumFractionDigits = op.minCasas;
  if (op.maxCasas != null) intl.maximumFractionDigits = op.maxCasas;
  try {
    return (Number.isFinite(n) ? n : 0).toLocaleString(localeIntl(regiao), intl);
  } catch (_) {
    return `${moeda} ${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
  }
}

/**
 * Para as telas que sempre mostraram "R$ 1234,56" (sem ponto de milhar):
 * em pt-BR com BRL continua exatamente assim; nos outros países usa dinheiro().
 */
export function dinheiroSemMilhar(valor, regiao = getRegiao()) {
  const n = Number(valor || 0);
  if (regiao.idioma === "pt-BR" && (regiao.moeda || "BRL") === "BRL") {
    return "R$ " + (Number.isFinite(n) ? n : 0).toFixed(2).replace(".", ",");
  }
  return dinheiro(n, {}, regiao);
}

/** Só o número com 2 casas, sem símbolo ("1234,56" em pt-BR; "1,234.56" em en). */
export function valorSemMilhar(valor, regiao = getRegiao()) {
  const n = Number(valor || 0);
  if (regiao.idioma === "pt-BR") return (Number.isFinite(n) ? n : 0).toFixed(2).replace(".", ",");
  return numero(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, regiao);
}

/** Símbolo da moeda da clínica ("R$", "$", "€"…), para rótulos de campo. */
export function simboloMoeda(regiao = getRegiao()) {
  try {
    const partes = new Intl.NumberFormat(localeIntl(regiao), { style: "currency", currency: regiao.moeda || "BRL" }).formatToParts(0);
    return partes.find((p) => p.type === "currency")?.value || regiao.moeda;
  } catch (_) {
    return regiao.moeda || "R$";
  }
}

export function numero(valor, opts, regiao = getRegiao()) {
  const n = Number(valor);
  return (Number.isFinite(n) ? n : 0).toLocaleString(localeIntl(regiao), opts);
}

/** Só a data ("10/12/2026"). Valor inválido ou vazio → "". */
export function data(valor, opts, regiao = getRegiao()) {
  const d = comoData(valor);
  return d ? d.toLocaleDateString(localeIntl(regiao), comFuso(opts, regiao)) : "";
}

/** Data e hora ("10/12/2026, 14:05:00" ou conforme opts). */
export function dataHora(valor, opts, regiao = getRegiao()) {
  const d = comoData(valor);
  return d ? d.toLocaleString(localeIntl(regiao), comFuso(opts, regiao)) : "";
}

/** Só a hora. */
export function hora(valor, opts, regiao = getRegiao()) {
  const d = comoData(valor);
  return d ? d.toLocaleTimeString(localeIntl(regiao), comFuso(opts, regiao)) : "";
}

/* Nomes de dias e meses: em pt-BR ficam os de sempre ("Seg", "Janeiro"). */
const DIAS_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MESES_PT = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const MESES_CURTOS_PT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

const maiuscula = (s) => (s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s);

/** Domingo primeiro: ["Dom","Seg",…] / ["Sun","Mon",…]. */
export function nomesDiasSemana(regiao = getRegiao()) {
  if (regiao.idioma === "pt-BR") return DIAS_PT.slice();
  const f = new Intl.DateTimeFormat(localeIntl(regiao), { weekday: "short", timeZone: "UTC" });
  // 2023-01-01 foi domingo.
  return Array.from({ length: 7 }, (_, i) => maiuscula(f.format(new Date(Date.UTC(2023, 0, 1 + i))).replace(/\.$/, "")));
}

export function nomesMeses(regiao = getRegiao()) {
  if (regiao.idioma === "pt-BR") return MESES_PT.slice();
  const f = new Intl.DateTimeFormat(localeIntl(regiao), { month: "long", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => maiuscula(f.format(new Date(Date.UTC(2023, i, 15)))));
}

export function nomesMesesCurtos(regiao = getRegiao()) {
  if (regiao.idioma === "pt-BR") return MESES_CURTOS_PT.slice();
  const f = new Intl.DateTimeFormat(localeIntl(regiao), { month: "short", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => maiuscula(f.format(new Date(Date.UTC(2023, i, 15))).replace(/\.$/, "")));
}
