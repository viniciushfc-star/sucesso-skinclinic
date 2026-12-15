/**
 * Funil de vendas: leads e histórico de contatos (tabelas leads e lead_contatos).
 * Script do banco: supabase-funil-vendas-colar.sql.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { mudancaDeEtapa, normalizarLead, pacienteDoLead } from "../utils/funil-vendas.js";
import { createClient } from "./clientes.service.js";
import { createClientEvent } from "./client-events.service.js";
import { payloadLeadOrigem } from "../utils/crm-origem.js";
import { origemDoLead } from "../utils/origem-valor.js";

export const SQL_FUNIL = "supabase-funil-vendas-colar.sql";

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

function tabelaFalta(error) {
  return /leads|lead_contatos|schema cache|does not exist/i.test(error?.message || "");
}

function erroAmigavel(error) {
  if (tabelaFalta(error)) return new Error(`Funil ainda não ligado no banco. Cole ${SQL_FUNIL} no Supabase.`);
  return error;
}

async function userId() {
  const { data } = await supabase.auth.getUser();
  return data?.user?.id || null;
}

/** Leads abertos + fechados nos últimos `desdeDias` dias. */
export async function listLeads({ desdeDias = 180 } = {}) {
  const desde = new Date(Date.now() - desdeDias * 86400000).toISOString().slice(0, 10);
  const { data, error } = await withOrg(
    supabase
      .from("leads")
      .select("*")
      .or(`etapa.in.(novo,contato,avaliacao,proposta),created_at.gte.${desde}`)
      .order("created_at", { ascending: false })
      .limit(1000)
  );
  if (error) {
    if (tabelaFalta(error)) return { lista: [], semTabela: true };
    throw error;
  }
  return { lista: data || [], semTabela: false };
}

export async function criarLead(input) {
  const orgId = getOrgOrThrow();
  const row = { ...normalizarLead(input), org_id: orgId, created_by: await userId() };
  const { data, error } = await supabase.from("leads").insert(row).select().single();
  if (error) throw erroAmigavel(error);
  return data;
}

export async function atualizarLead(id, input) {
  const patch = { ...normalizarLead(input), updated_at: new Date().toISOString() };
  const { data, error } = await withOrg(supabase.from("leads").update(patch).eq("id", id)).select().single();
  if (error) throw erroAmigavel(error);
  return data;
}

export async function moverEtapa(lead, etapa, { motivo = "" } = {}) {
  const patch = mudancaDeEtapa(lead, etapa, { motivo });
  const { data, error } = await withOrg(supabase.from("leads").update(patch).eq("id", lead.id)).select().single();
  if (error) throw erroAmigavel(error);
  return data;
}

/** Registra uma conversa e (opcional) marca o próximo contato. Novo lead passa a "Em conversa". */
export async function registrarContato(lead, { canal = "whatsapp", resumo = "", proximoContato = null } = {}) {
  const orgId = getOrgOrThrow();
  const { error } = await supabase.from("lead_contatos").insert({
    org_id: orgId,
    lead_id: lead.id,
    canal,
    resumo: String(resumo || "").trim().slice(0, 1000) || null,
    created_by: await userId(),
  });
  if (error) throw erroAmigavel(error);
  const patch = { proximo_contato: proximoContato || null, updated_at: new Date().toISOString() };
  if (lead.etapa === "novo") patch.etapa = "contato";
  const { data, error: e2 } = await withOrg(supabase.from("leads").update(patch).eq("id", lead.id)).select().single();
  if (e2) throw erroAmigavel(e2);
  return data;
}

export async function listContatos(leadId) {
  const { data, error } = await withOrg(
    supabase.from("lead_contatos").select("*").eq("lead_id", leadId).order("created_at", { ascending: false }).limit(50)
  );
  if (error) throw erroAmigavel(error);
  return data || [];
}

/**
 * Converte em paciente: cria o cadastro (ou usa o já ligado), grava a origem
 * no prontuário e marca o lead como ganho.
 */
export async function converterEmPaciente(lead) {
  let clientId = lead.client_id;
  if (!clientId) {
    const novo = await createClient({ ...pacienteDoLead(lead), ...origemDoLead(lead) });
    clientId = novo?.id || novo?.data?.id || null;
    if (!clientId) throw new Error("Não consegui criar o cadastro da paciente.");
    const payload = payloadLeadOrigem(clientId, lead.origem);
    if (payload) await createClientEvent(payload).catch(() => {});
  } else {
    // Já era paciente: leva a origem do lead só se a ficha ainda não tem (antes do SQL, só ignora).
    const origem = origemDoLead(lead);
    if (origem.origem) {
      await withOrg(supabase.from("clients").update(origem).eq("id", clientId).is("origem", null)).then(
        () => {},
        () => {}
      );
    }
  }
  const patch = { ...mudancaDeEtapa(lead, "ganho"), client_id: clientId };
  const { data, error } = await withOrg(supabase.from("leads").update(patch).eq("id", lead.id)).select().single();
  if (error) throw erroAmigavel(error);
  return data;
}
