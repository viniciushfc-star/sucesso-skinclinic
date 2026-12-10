/**
 * Conta de recebimento da clínica (Asaas). A chave fica cifrada em
 * contas_pagamento e só o servidor a lê.
 */
import { cifrar, decifrar } from "./cifra.js";

export const SQL_CONTA = "supabase/supabase-asaas-colar.sql";

export function semTabelaConta(error) {
  return /contas_pagamento|schema cache|does not exist|42P01|PGRST205/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

/** Linha da conta (sem decifrar) ou null. */
export async function linhaConta(admin, orgId) {
  const { data, error } = await admin.from("contas_pagamento").select("*").eq("org_id", orgId).maybeSingle();
  if (error) {
    if (semTabelaConta(error)) return null;
    throw error;
  }
  return data || null;
}

/** Conta ativa com a chave já decifrada, ou null. */
export async function contaDaClinica(admin, orgId, env) {
  const row = await linhaConta(admin, orgId);
  if (!row || !row.ativo || !row.api_key_cifrada) return null;
  return { ...row, api_key: decifrar(row.api_key_cifrada, env) };
}

export async function salvarConta(admin, orgId, { provedor = "asaas", account_id = null, wallet_id = null, api_key, nome_conta = null, origem, ambiente, userId }, env) {
  const row = {
    org_id: orgId,
    provedor,
    account_id,
    wallet_id,
    api_key_cifrada: cifrar(api_key, env),
    nome_conta,
    origem,
    ambiente,
    ativo: true,
    conectado_por: userId || null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin.from("contas_pagamento").upsert(row, { onConflict: "org_id" });
  if (error) throw error;
}

/** O que a tela pode ver (nunca a chave). */
export function situacaoConta(row) {
  if (!row) return { conectada: false };
  return {
    conectada: !!row.ativo,
    provedor: row.provedor,
    nome_conta: row.nome_conta || "",
    origem: row.origem || "",
    ambiente: row.ambiente || "",
    webhook_ok: !!row.webhook_ok,
    atualizado_em: row.updated_at || null,
  };
}
