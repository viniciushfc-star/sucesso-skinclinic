/**
 * Fotos de evolução (antes/depois) do cliente para prontuário.
 * Upload no bucket client-photos em org_id/client_id/evolution/{id}.ext
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { signedStorageUrl } from "../core/storage-url.js";
import { retryUnknownColumns } from "../utils/supabase-unknown-col.js";

function missingEvolutionTable(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  return code === "42P01" || code === "PGRST205" || /client_evolution_photos|does not exist|schema cache/i.test(msg);
}

const BUCKET = "client-photos";

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/**
 * Lista fotos de evolução do cliente (ordenadas por data decrescente).
 */
export async function listEvolutionPhotosByClient(clientId) {
  if (!clientId) return [];
  const orgId = getOrgOrThrow();
  const consulta = (campos) =>
    supabase
      .from("client_evolution_photos")
      .select(campos)
      .eq("org_id", orgId)
      .eq("client_id", clientId)
      .order("taken_at", { ascending: false });
  let { data, error } = await consulta("id, taken_at, photo_url, type, procedure_id, notes, angulo, created_at");
  // Banco ainda sem o SQL das fotos padronizadas: segue sem o ângulo.
  if (error && /angulo/i.test(String(error?.message || ""))) {
    ({ data, error } = await consulta("id, taken_at, photo_url, type, procedure_id, notes, created_at"));
  }
  if (error) {
    if (missingEvolutionTable(error)) return [];
    throw error;
  }
  const rows = data ?? [];
  return Promise.all(
    rows.map(async (row) => {
      const signed = await signedStorageUrl(BUCKET, row.photo_url);
      return signed ? { ...row, photo_url: signed } : row;
    })
  );
}

/**
 * Upload de arquivo e criação do registro.
 * @param {string} clientId
 * @param {Date|string} takenAt - data da foto (YYYY-MM-DD)
 * @param {"antes"|"depois"} type
 * @param {File} file
 * @param {string} [procedureId]
 * @param {string} [notes]
 * @param {{ angulo?: string|null }} [extra] ângulo padronizado (frente, 45_direita…)
 */
export async function addEvolutionPhoto(clientId, takenAt, type, file, procedureId = null, notes = null, extra = {}) {
  const orgId = getOrgOrThrow();
  if (!clientId || !takenAt || !type || !file) throw new Error("Dados obrigatórios: cliente, data, tipo e arquivo.");
  const dateStr = typeof takenAt === "string" ? takenAt.slice(0, 10) : new Date(takenAt).toISOString().slice(0, 10);
  const ext = (String(file.name || "foto.jpg").split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "jpg");
  const id = crypto.randomUUID();
  const path = `${orgId}/${clientId}/evolution/${id}.${ext}`;

  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: true });
  if (uploadError) throw uploadError;
  return addEvolutionPhotoRecord(orgId, clientId, dateStr, type, path, procedureId, notes, extra?.angulo || null);
}

async function addEvolutionPhotoRecord(orgId, clientId, dateStr, type, path, procedureId, notes, angulo = null) {
  const { data, error } = await retryUnknownColumns(
    {
      org_id: orgId,
      client_id: clientId,
      taken_at: dateStr,
      photo_url: path,
      type: type === "depois" ? "depois" : "antes",
      procedure_id: procedureId || null,
      notes: notes || null,
      angulo: angulo || null,
    },
    (row) => supabase.from("client_evolution_photos").insert(row).select().single(),
    { immutable: ["org_id", "client_id", "taken_at", "photo_url"] }
  );
  if (error) {
    if (missingEvolutionTable(error)) {
      throw new Error("Rode o SQL supabase-fase0-equipe-fotos-convite-colar.sql para gravar fotos de evolução.");
    }
    throw error;
  }
  const signed = await signedStorageUrl(BUCKET, path);
  return signed ? { ...data, photo_url: signed } : data;
}

/**
 * Remove foto de evolução (não remove do Storage para não quebrar histórico; opcionalmente limpar Storage depois).
 */
export async function deleteEvolutionPhoto(id) {
  const orgId = getOrgOrThrow();
  const { error } = await supabase
    .from("client_evolution_photos")
    .delete()
    .eq("id", id)
    .eq("org_id", orgId);
  if (error) throw error;
}
