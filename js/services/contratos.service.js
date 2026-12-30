/**
 * Contratos (clínica): modelos editáveis e contratos enviados à paciente.
 * A assinatura em si acontece só no portal (RPC sign_contrato_by_token).
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { MODELOS_PADRAO, preencherContrato } from "../utils/contrato.js";

export const SQL_CONTRATOS = "supabase/supabase-contratos-colar.sql";

function orgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/** Tabela ainda não criada no banco (SQL não rodado). */
export function faltaTabelaContratos(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  return code === "42P01" || code === "PGRST205" || /contratos|contrato_modelos|schema cache|does not exist/i.test(msg);
}

function erroAmigavel(error) {
  if (faltaTabelaContratos(error)) {
    return new Error(`Contratos ainda não estão ativos no banco. Rode o SQL ${SQL_CONTRATOS} no Supabase.`);
  }
  return new Error(error?.message || "Não foi possível concluir. Tente de novo.");
}

/** Lista modelos ativos; na primeira vez cria os modelos padrão para a clínica começar. */
export async function listarModelos({ criarPadrao = true } = {}) {
  const orgId = orgOrThrow();
  const { data, error } = await withOrg(
    supabase.from("contrato_modelos").select("id, nome, corpo, versao, ativo, updated_at").eq("ativo", true).order("nome")
  );
  if (error) throw erroAmigavel(error);
  if ((data || []).length || !criarPadrao) return data || [];
  const linhas = MODELOS_PADRAO.map((m) => ({ org_id: orgId, nome: m.nome, corpo: m.corpo }));
  const ins = await supabase.from("contrato_modelos").insert(linhas).select("id, nome, corpo, versao, ativo, updated_at");
  if (ins.error) throw erroAmigavel(ins.error);
  return (ins.data || []).sort((a, b) => a.nome.localeCompare(b.nome));
}

/** Cria ou edita um modelo. Editar sobe a versão (contratos já enviados guardam o texto antigo). */
export async function salvarModelo({ id, nome, corpo }) {
  const orgId = orgOrThrow();
  const n = String(nome || "").trim();
  const c = String(corpo || "").replace(/\r\n/g, "\n").trim();
  if (n.length < 3) throw new Error("Dê um nome ao modelo.");
  if (c.length < 20) throw new Error("Escreva o texto do modelo.");
  if (id) {
    const atual = await withOrg(supabase.from("contrato_modelos").select("versao").eq("id", id)).maybeSingle();
    if (atual.error) throw erroAmigavel(atual.error);
    const { data, error } = await withOrg(
      supabase
        .from("contrato_modelos")
        .update({ nome: n, corpo: c, versao: (atual.data?.versao || 1) + 1, updated_at: new Date().toISOString() })
        .eq("id", id)
    )
      .select("id, nome, corpo, versao, ativo, updated_at")
      .maybeSingle();
    if (error) throw erroAmigavel(error);
    return data;
  }
  const { data, error } = await supabase
    .from("contrato_modelos")
    .insert({ org_id: orgId, nome: n, corpo: c })
    .select("id, nome, corpo, versao, ativo, updated_at")
    .maybeSingle();
  if (error) throw erroAmigavel(error);
  return data;
}

/** Tira o modelo da lista (não apaga: contratos antigos continuam apontando para ele). */
export async function arquivarModelo(id) {
  const { error } = await withOrg(supabase.from("contrato_modelos").update({ ativo: false }).eq("id", id));
  if (error) throw erroAmigavel(error);
}

export async function listarContratosDoCliente(clientId) {
  if (!clientId) return [];
  const colunas = "id, titulo, status, created_at, assinado_em, assinado_nome, modelo_versao";
  const ler = (cols) => withOrg(
    supabase.from("contratos").select(cols).eq("client_id", clientId).order("created_at", { ascending: false })
  );
  let { data, error } = await ler(`${colunas}, restaurado_em`);
  if (error?.code === "42703") ({ data, error } = await ler(colunas)); // banco sem a restauração
  if (error) throw erroAmigavel(error);
  return data || [];
}

export async function obterContrato(id) {
  const { data, error } = await withOrg(supabase.from("contratos").select("*").eq("id", id)).maybeSingle();
  if (error) throw erroAmigavel(error);
  return data;
}

/** Nome da clínica para o campo {clinica}. */
export async function nomeDaClinica() {
  const orgId = getActiveOrg();
  if (!orgId) return "";
  const { data } = await supabase.from("organizations").select("name").eq("id", orgId).maybeSingle();
  return data?.name || "";
}

/**
 * Gera o contrato com o texto final (campos já preenchidos). O banco calcula o hash
 * e trava o texto a partir daqui.
 */
export async function criarContrato({ client, modelo, procedimento, valor, clinica }) {
  const orgId = orgOrThrow();
  if (!client?.id) throw new Error("Paciente inválida");
  if (!modelo?.corpo) throw new Error("Escolha um modelo");
  const corpo = preencherContrato(modelo.corpo, {
    nome: client.name,
    cpf: client.cpf,
    clinica,
    procedimento,
    valor,
  });
  const { data, error } = await supabase
    .from("contratos")
    .insert({
      org_id: orgId,
      client_id: client.id,
      modelo_id: modelo.id || null,
      modelo_versao: modelo.versao || null,
      titulo: modelo.nome,
      corpo,
    })
    .select("id, titulo, status, created_at, corpo_hash")
    .maybeSingle();
  if (error) throw erroAmigavel(error);
  return data;
}

export async function cancelarContrato(id) {
  const { error } = await withOrg(supabase.from("contratos").update({ status: "cancelado" }).eq("id", id));
  if (error) throw erroAmigavel(error);
}

/**
 * Para a tela Hoje: assinados nas últimas 48h e enviados há 3+ dias sem assinatura.
 * Sem a tabela de contratos, devolve listas vazias (Hoje segue normal).
 */
export async function resumoContratosHoje(agora = new Date()) {
  const desde48h = new Date(agora.getTime() - 48 * 3600 * 1000).toISOString();
  const ate3dias = new Date(agora.getTime() - 3 * 24 * 3600 * 1000).toISOString();
  const [assinados, aguardando] = await Promise.all([
    withOrg(
      supabase.from("contratos").select("id, titulo, assinado_em, clients(name)").eq("status", "assinado").gte("assinado_em", desde48h).order("assinado_em", { ascending: false }).limit(20)
    ),
    withOrg(
      supabase.from("contratos").select("id, titulo, created_at, clients(name)").eq("status", "enviado").lte("created_at", ate3dias).order("created_at").limit(20)
    ),
  ]);
  const nome = (r) => r?.clients?.name || "Paciente";
  return {
    assinadosRecentes: assinados.error ? [] : (assinados.data || []).map((r) => ({ id: r.id, titulo: r.titulo, nome: nome(r) })),
    aguardando: aguardando.error ? [] : (aguardando.data || []).map((r) => ({ id: r.id, titulo: r.titulo, nome: nome(r) })),
  };
}
