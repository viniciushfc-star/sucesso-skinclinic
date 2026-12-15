/**
 * De onde vêm as pacientes: leitura do relatório (soma feita no banco) e do gasto por canal.
 * Antes do SQL (supabase-origem-pacientes-colar.sql) responde { semSql: true } em vez de quebrar.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { periodoDoRelatorio, normalizarGastoMensal, mapaGastoMensal } from "../utils/origem-valor.js";
import { origemValida } from "../utils/crm-origem.js";

export function faltaSqlOrigem(error) {
  const code = String(error?.code || "");
  return (
    code === "PGRST202" ||
    code === "PGRST205" ||
    code === "42883" ||
    code === "42P01" ||
    /relatorio_origem_pacientes|origem_gasto_mensal|schema cache|does not exist/i.test(error?.message || "")
  );
}

function orgOuErro() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/** Linhas por origem do período (últimos N dias). */
export async function relatorioOrigem(dias) {
  const orgId = orgOuErro();
  const p = periodoDoRelatorio(dias);
  const { data, error } = await supabase.rpc("relatorio_origem_pacientes", {
    p_org_id: orgId,
    p_desde: p.desde,
    p_ate: p.ate,
  });
  if (error) {
    if (faltaSqlOrigem(error)) return { semSql: true, linhas: [] };
    throw error;
  }
  return { semSql: false, linhas: data || [] };
}

/** { origem: valor por mês } informado pela clínica. */
export async function listGastoMensal() {
  const orgId = orgOuErro();
  const { data, error } = await supabase.from("origem_gasto_mensal").select("origem, valor_mes").eq("org_id", orgId);
  if (error) return {};
  return mapaGastoMensal(data);
}

export async function salvarGastoMensal(origem, valor) {
  const orgId = orgOuErro();
  const id = origemValida(origem);
  if (!id) throw new Error("Escolha o canal.");
  const valor_mes = normalizarGastoMensal(valor);
  const { data: u } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("origem_gasto_mensal")
    .upsert({ org_id: orgId, origem: id, valor_mes, updated_by: u?.user?.id || null, updated_at: new Date().toISOString() }, { onConflict: "org_id,origem" });
  if (error) {
    if (faltaSqlOrigem(error)) throw new Error("Esta parte ainda não está pronta nesta clínica. Fale com o suporte.");
    throw error;
  }
  return valor_mes;
}
