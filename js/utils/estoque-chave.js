/**
 * Chave do produto no estoque: o mesmo nome escrito de jeitos diferentes
 * ("Luva", "luva " e "LUVA") é o mesmo produto. Igual à função do banco
 * public.estoque_chave_produto (supabase-estoque-baixa-unica-colar.sql).
 */
const COM = "áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ";
const SEM = "aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC";

export function chaveProduto(nome) {
  let s = "";
  for (const ch of String(nome ?? "")) {
    const i = COM.indexOf(ch);
    s += i >= 0 ? SEM[i] : ch;
  }
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Baixa recusada pela trava do banco (mesmo material já saiu nesta sessão). */
export function ehBaixaRepetida(error) {
  return String(error?.code || "") === "23505";
}

/**
 * Pega (ou cria) o grupo do produto num Map pela chave. O nome mostrado é o
 * primeiro que chegou (o cadastro entra antes, então o nome do cadastro vence).
 */
export function grupoProduto(mapa, nome, criar) {
  const limpo = String(nome ?? "").trim();
  if (!limpo) return null;
  const k = chaveProduto(limpo);
  if (!mapa.has(k)) mapa.set(k, { produto_nome: limpo, ...criar() });
  return mapa.get(k);
}
