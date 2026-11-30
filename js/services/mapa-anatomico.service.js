/**
 * Marcações 3D: a fonte clínica continua em anamnesis_registros.ficha.pontos_aplicacao.
 * Tabela opcional anamnese_mapa_marcacoes (SQL leftover) replica para consulta/RLS dedicado.
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { audit } from "./audit.service.js";
import { ANATOMIA_MODELO } from "../utils/anatomia-modelo.js";
import { serializarMarcacoes } from "../utils/anatomia-marcacoes.js";

const TABLE = "anamnese_mapa_marcacoes";

function tableMissing(error) {
  const msg = String(error?.message || "");
  return error?.code === "PGRST205" || /Could not find the table|schema cache/i.test(msg);
}

export async function gravarMarcacoesMapa({ registroId, clientId, marks }) {
  const orgId = getActiveOrg();
  const rows = serializarMarcacoes(marks);
  if (!orgId || !registroId || !clientId || !rows.length) return { ok: true, tabela: false, n: 0 };
  const payload = rows.map((m) => ({
    org_id: orgId,
    client_id: clientId,
    registro_id: registroId,
    modelo_id: m.modelo_id || ANATOMIA_MODELO.id,
    modelo_versao: m.modelo_versao || ANATOMIA_MODELO.versao,
    region: m.region,
    tipo: m.tipo,
    camada: m.camada,
    status: m.status,
    payload: m,
  }));
  const { error } = await supabase.from(TABLE).insert(payload);
  if (error) {
    if (tableMissing(error)) return { ok: true, tabela: false, n: rows.length };
    console.warn("[MAPA ANATOMICO]", error.message);
    return { ok: false, tabela: true, error };
  }
  audit({
    action: "anamnese.mapa_anatomico",
    tableName: TABLE,
    recordId: registroId,
    permissionUsed: "clientes:edit",
    metadata: { n: rows.length, modelo_id: ANATOMIA_MODELO.id, modelo_versao: ANATOMIA_MODELO.versao },
  });
  return { ok: true, tabela: true, n: rows.length };
}

export async function listarMarcacoesMapa(registroId) {
  if (!registroId) return [];
  const { data, error } = await withOrg(
    supabase.from(TABLE).select("id, payload, status, region, camada").eq("registro_id", registroId)
  );
  if (error) {
    if (tableMissing(error)) return [];
    throw error;
  }
  return (data || []).map((r) => ({ ...(r.payload || {}), id: r.id, status: r.status || r.payload?.status, region: r.region || r.payload?.region }));
}
