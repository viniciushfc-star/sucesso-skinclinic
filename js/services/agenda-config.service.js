/**
 * Configurações de Agenda — respiro, obrigatoriedades
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { retryUnknownColumns } from "../utils/supabase-unknown-col.js";

function missingAgendaConfig(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  return code === "42P01" || code === "PGRST205" || /agenda_config|does not exist|schema cache/i.test(msg);
}

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/**
 * Valores padrão (caso não haja config no banco)
 */
const DEFAULT_CONFIG = {
  respiro_sala_minutos: 10,
  respiro_profissional_minutos: 5,
  sala_obrigatoria: true,
  profissional_obrigatorio: true,
};

/**
 * Busca configuração da organização (ou retorna defaults)
 */
export async function getAgendaConfig() {
  const orgId = getOrgOrThrow();
  const { data, error } = await withOrg(
    supabase.from("agenda_config").select("*").maybeSingle()
  );
  if (error && (error.code === "PGRST116" || missingAgendaConfig(error))) {
    return { ...DEFAULT_CONFIG, org_id: orgId };
  }
  if (error) throw error;
  return data ?? { ...DEFAULT_CONFIG, org_id: orgId };
}

/**
 * Salva (upsert) configuração da organização
 */
export async function saveAgendaConfig({
  respiroSalaMinutos,
  respiroProfissionalMinutos,
  salaObrigatoria,
  profissionalObrigatorio,
  sinalAtivo,
  sinalPercentual,
  sinalPrazoHoras,
  anamnesePrazoHoras,
}) {
  const orgId = getOrgOrThrow();
  const payload = { org_id: orgId };
  if (sinalAtivo !== undefined) payload.sinal_ativo = Boolean(sinalAtivo);
  if (sinalPercentual !== undefined) payload.sinal_percentual = Math.min(100, Math.max(1, Number(sinalPercentual) || 30));
  if (sinalPrazoHoras !== undefined) payload.sinal_prazo_horas = Math.min(168, Math.max(1, Math.round(Number(sinalPrazoHoras) || 24)));
  if (respiroSalaMinutos !== undefined) payload.respiro_sala_minutos = Number(respiroSalaMinutos);
  if (respiroProfissionalMinutos !== undefined) payload.respiro_profissional_minutos = Number(respiroProfissionalMinutos);
  if (salaObrigatoria !== undefined) payload.sala_obrigatoria = salaObrigatoria;
  if (profissionalObrigatorio !== undefined) payload.profissional_obrigatorio = profissionalObrigatorio;
  if (anamnesePrazoHoras !== undefined) payload.anamnese_prazo_horas = Math.min(720, Math.max(1, Math.round(Number(anamnesePrazoHoras) || 72)));

  const { data, error } = await retryUnknownColumns(
    payload,
    (row) => supabase.from("agenda_config").upsert(row, { onConflict: "org_id" }).select().single(),
    { immutable: ["org_id"] }
  );
  const faltaSqlSinal = new Error("Rode o SQL supabase-sinal-agendamento-colar.sql para gravar o sinal.");
  if (error) {
    if (payload.sinal_ativo !== undefined && /sinal_/i.test(String(error.message || ""))) throw faltaSqlSinal;
    if (missingAgendaConfig(error)) {
      throw new Error("Rode o SQL supabase-fase0-empresa-agenda-colar.sql para gravar o respiro da agenda.");
    }
    throw error;
  }
  // Banco sem as colunas do sinal: a gravação tira as colunas desconhecidas; não deixa parecer que salvou.
  if (payload.sinal_ativo !== undefined && data && !("sinal_ativo" in data)) throw faltaSqlSinal;
  if (payload.anamnese_prazo_horas !== undefined && data && !("anamnese_prazo_horas" in data)) {
    throw new Error("Rode o SQL supabase-anamnese-completar-laser-colar.sql para gravar o prazo da ficha.");
  }
  return data;
}
