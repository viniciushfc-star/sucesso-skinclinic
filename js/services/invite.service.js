import { supabase } from "../core/supabase.js";
import { ALLOWED_INVITE_ROLES } from "../core/permissions.map.js";
import { retryUnknownColumns } from "../utils/supabase-unknown-col.js";
import { userFacingError } from "../core/errors.js";

function newInviteToken() {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createInvite({ orgId, email, role, inviterRole }) {
  const stored = String(role || "").trim();
  if (!ALLOWED_INVITE_ROLES.includes(stored)) {
    throw new Error("Essa função não pode ser atribuída por convite.");
  }
  if (stored === "master" && inviterRole !== "master") {
    throw new Error("Só o administrador pode convidar outro administrador.");
  }
  const { error } = await retryUnknownColumns(
    {
      org_id: orgId,
      email: String(email || "").trim().toLowerCase(),
      role: stored,
      status: "pending",
      token: newInviteToken(),
    },
    (row) => supabase.from("organization_invites").insert(row).select("id").maybeSingle(),
    { immutable: ["org_id", "email", "role", "status"] }
  );

  if (error) {
    console.error("[INVITE-SERVICE] Erro ao criar convite", error);
    throw new Error(userFacingError(error, "Não foi possível criar o convite."));
  }
}

/** Sem a função no banco ainda (script supabase-mais-de-uma-clinica-colar.sql não rodado). */
function semFuncaoDeConvites(error) {
  return error?.code === "PGRST202" || /could not find the function|schema cache/i.test(String(error?.message || ""));
}

/**
 * Convites pendentes do e-mail da pessoa logada, do mais novo para o mais antigo.
 * O banco confere o e-mail pelo login e devolve o nome da clínica (quem ainda não entrou não lê "organizations").
 */
export async function getPendingInvites(email) {
  const needle = String(email || "").trim();
  if (!needle) return [];

  let { data, error } = await supabase.rpc("listar_meus_convites");
  if (error && semFuncaoDeConvites(error)) {
    ({ data, error } = await supabase
      .from("organization_invites")
      .select("id, org_id, email, role, status, created_at")
      .eq("status", "pending")
      .ilike("email", needle.replace(/[\\%_]/g, "\\$&"))
      .order("created_at", { ascending: false }));
  }
  if (error) {
    console.warn("[INVITE-SERVICE] Erro ao buscar convite", error);
    return [];
  }
  return (data || []).map((c) => ({ ...c, organization_name: c.organization_name || "Clínica" }));
}

/** Convite pendente mais novo do e-mail (ou null). */
export async function getInviteByEmail(email) {
  return (await getPendingInvites(email))[0] || null;
}
