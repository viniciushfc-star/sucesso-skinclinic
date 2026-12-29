/**
 * Entrada por nota: o que a clínica já ensinou (códigos e embalagens),
 * conferência de nota repetida e gravação da nota inteira de uma vez.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { avisoConfiguracao } from "../core/errors.js";

const SQL_NOTA = "Estoque: falta supabase/supabase-estoque-nota-completa-colar.sql";

function orgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/** Códigos já conhecidos entre os que vieram nesta nota. Falha não impede a entrada: só não reconhece. */
export async function buscarCodigos(itens) {
  const lista = [...new Set(itens.flatMap((i) => [i.codigo_barras, i.codigo_fornecedor]).filter(Boolean))];
  if (!lista.length) return [];
  const { data, error } = await supabase
    .from("estoque_produto_codigos")
    .select("produto_id, tipo, fornecedor_chave, fornecedor_nome, codigo")
    .eq("org_id", orgOrThrow())
    .in("codigo", lista);
  if (error) console.warn("[ESTOQUE] códigos", error.message);
  return data || [];
}

export async function buscarEmbalagens(produtoIds) {
  const ids = [...new Set(produtoIds.filter(Boolean))];
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from("estoque_produto_embalagens")
    .select("produto_id, fornecedor_chave, fornecedor_nome, codigo, unidade_nota, fator")
    .eq("org_id", orgOrThrow())
    .in("produto_id", ids);
  if (error) console.warn("[ESTOQUE] embalagens", error.message);
  return data || [];
}

/** Nota com esta chave que já entrou (para avisar logo ao abrir o arquivo). */
export async function buscarNotaPorChave(chave) {
  if (!chave) return null;
  const { data, error } = await supabase
    .from("estoque_notas_entrada")
    .select("numero, fornecedor, created_at")
    .eq("org_id", orgOrThrow())
    .eq("chave_acesso", chave)
    .maybeSingle();
  if (error) console.warn("[ESTOQUE] nota repetida", error.message);
  return data ? { numero: data.numero, fornecedor: data.fornecedor, entrou_em: data.created_at } : null;
}

/** Grava a nota inteira ou nada. Devolve as entradas criadas. */
export async function gravarNota({ nota, itens, confirmarParecida = false }) {
  const { data, error } = await supabase.rpc("estoque_entrada_nota", {
    p_org: orgOrThrow(),
    p_nota: nota,
    p_itens: itens,
    p_confirmar_parecida: confirmarParecida,
  });
  if (error?.code === "PGRST202" || error?.code === "42883") throw new Error(avisoConfiguracao(SQL_NOTA));
  if (error) throw error;
  return data?.entradas || [];
}
