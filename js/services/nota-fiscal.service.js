/**
 * Nota fiscal de serviço: leitura pelo banco (RLS) e emissão pelo servidor.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { apiFetch, apiJson } from "../core/api-fetch.js";
import { recebimentosParaEmitir } from "../utils/nota-fiscal.js";

function orgOuErro() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

export function faltaSqlNota(error) {
  return /notas_fiscais|nfse_|schema cache|does not exist/i.test(error?.message || "");
}

export async function situacaoEmissao() {
  const orgId = orgOuErro();
  const res = await apiFetch(`/api/nfse?org=${encodeURIComponent(orgId)}`);
  if (!res.ok) return { ativo: false, teste: false, emissao_auto: false, pendencias: [] };
  return res.json();
}

async function chamar(corpo) {
  const res = await apiFetch("/api/nfse", { method: "POST", json: corpo });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(json.error || "Não foi possível concluir agora.");
    e.pendencias = json.pendencias || [];
    throw e;
  }
  return json;
}

export const previaNota = (financeiroId) => chamar({ acao: "previa", financeiro_id: financeiroId });
export const emitirNota = ({ financeiroId, descricao, tomador }) => chamar({ acao: "emitir", financeiro_id: financeiroId, descricao, tomador });
export const cancelarNota = (id, motivo) => chamar({ acao: "cancelar", id, motivo });
export const emitirAutomaticasAgora = () => chamar({ acao: "automaticas" });

export async function lerDadosFiscais() {
  const orgId = orgOuErro();
  const { data, error } = await supabase
    .from("organizations")
    .select("cnpj, cidade, estado, regime_tributario, nfse_inscricao_municipal, nfse_codigo_servico, nfse_aliquota_iss, nfse_descricao_padrao, nfse_emissao_auto")
    .eq("id", orgId)
    .maybeSingle();
  if (error) {
    if (faltaSqlNota(error)) return { semSql: true };
    throw error;
  }
  return data || {};
}

export async function salvarDadosFiscais({ inscricao, codigo, aliquota, descricao, automatica }) {
  const orgId = orgOuErro();
  const aliq = aliquota === "" || aliquota == null ? null : Number(String(aliquota).replace(",", "."));
  const { error } = await supabase
    .from("organizations")
    .update({
      nfse_inscricao_municipal: String(inscricao || "").trim() || null,
      nfse_codigo_servico: String(codigo || "").trim() || null,
      nfse_aliquota_iss: Number.isFinite(aliq) ? aliq : null,
      nfse_descricao_padrao: String(descricao || "").trim() || null,
      nfse_emissao_auto: !!automatica,
    })
    .eq("id", orgId);
  if (error) {
    if (faltaSqlNota(error)) throw new Error("Falta o SQL da nota fiscal. Cole supabase-nota-fiscal-colar.sql no Supabase.");
    throw error;
  }
}

export async function listNotas(limite = 100) {
  const { data, error } = await withOrg(supabase.from("notas_fiscais").select("*").order("created_at", { ascending: false }).limit(limite));
  if (error) {
    if (faltaSqlNota(error)) return [];
    throw error;
  }
  return data || [];
}

/** Recebimentos dos últimos dias que ainda não têm nota. */
export async function listRecebimentosSemNota(dias = 30) {
  const desde = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);
  const { data: lancs, error } = await withOrg(
    supabase
      .from("financeiro")
      .select("id, tipo, descricao, valor, valor_recebido, data, agenda_id, importado")
      .eq("tipo", "entrada")
      .gte("data", desde)
      .order("data", { ascending: false })
      .limit(300)
  );
  if (error) throw error;
  const ids = (lancs || []).map((l) => l.id);
  let comNota = new Set();
  if (ids.length) {
    const { data: notas } = await supabase.from("notas_fiscais").select("financeiro_id, status").in("financeiro_id", ids);
    comNota = new Set((notas || []).filter((n) => n.status === "autorizada" || n.status === "processando").map((n) => n.financeiro_id));
  }
  return recebimentosParaEmitir(lancs || [], comNota, { desde });
}
