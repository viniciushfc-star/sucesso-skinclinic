/**
 * Idioma, país, moeda e fuso da clínica (organizations) e idioma da pessoa (profiles).
 * Banco sem as colunas ainda (migration não rodada): tudo segue em pt-BR / Brasil / R$.
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import {
  IDIOMAS,
  MOEDAS,
  normalizarIdioma,
  normalizarRegiao,
  setIdiomaUsuario,
  setRegiaoClinica,
} from "../i18n/index.js";

const PADRAO_BR = { idioma: "pt-BR", pais: "BR", moeda: "BRL", fuso: null };

/** Lê a região da clínica ativa e a escolha da pessoa, e aplica no app. */
export async function carregarRegiaoClinica(orgId = getActiveOrg()) {
  if (!orgId) return null;
  let regiao = PADRAO_BR;
  try {
    const { data, error } = await supabase
      .from("organizations")
      .select("idioma, pais, moeda, fuso")
      .eq("id", orgId)
      .maybeSingle();
    if (!error && data) regiao = normalizarRegiao(data);
  } catch (_) {}
  setRegiaoClinica(regiao);

  try {
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth?.user?.id;
    if (uid) {
      const { data, error } = await supabase.from("profiles").select("idioma").eq("id", uid).maybeSingle();
      // Coluna ausente: mantém o que está neste aparelho.
      if (!error) setIdiomaUsuario(normalizarIdioma(data?.idioma));
    }
  } catch (_) {}
  return regiao;
}

/** Valida o que veio da tela antes de gravar. */
export function validarRegiao({ idioma, pais, moeda, fuso } = {}) {
  const erros = [];
  if (!IDIOMAS.includes(idioma)) erros.push("Escolha um idioma.");
  if (!/^[A-Z]{2}$/.test(String(pais || ""))) erros.push("Escolha o país.");
  if (!MOEDAS.includes(moeda)) erros.push("Escolha a moeda.");
  if (fuso) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: fuso });
    } catch (_) {
      erros.push("Fuso horário inválido.");
    }
  }
  return erros;
}

export async function salvarRegiaoClinica(regiao) {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  const erros = validarRegiao(regiao);
  if (erros.length) throw new Error(erros[0]);
  const row = { idioma: regiao.idioma, pais: regiao.pais, moeda: regiao.moeda, fuso: regiao.fuso || null };
  const { error } = await supabase.from("organizations").update(row).eq("id", orgId);
  if (error) {
    if (/column|schema cache/i.test(String(error.message || ""))) {
      throw new Error("Rode no Supabase o arquivo supabase-idioma-moeda-colar.sql e tente de novo.");
    }
    throw error;
  }
  setRegiaoClinica(row);
  return row;
}

/** idioma null = seguir a clínica. */
export async function salvarIdiomaUsuario(idioma) {
  const valor = normalizarIdioma(idioma);
  setIdiomaUsuario(valor);
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth?.user?.id;
  if (!uid) return valor;
  const { error } = await supabase.from("profiles").update({ idioma: valor }).eq("id", uid);
  if (error && !/column|schema cache/i.test(String(error.message || ""))) throw error;
  return valor;
}
