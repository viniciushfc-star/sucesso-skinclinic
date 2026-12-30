/**
 * Autenticação/autorização central das APIs (P0-01).
 * Identidade = JWT Supabase. org_id do cliente é contexto, não prova.
 */

import { createClient } from "@supabase/supabase-js";
import { ROLE_PERMISSIONS, normalizeRole } from "../js/core/permissions.map.js";
import { secretsEqual } from "./http-security.js";
import { mensagemSemIA, situacaoAssinatura } from "../js/core/planos-skinclinic.js";

export class ApiAuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let anonClient;
let adminClient;

export function getAnonAuthClient() {
  const url = process.env.SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY;
  if (!url || !anon) {
    throw new ApiAuthError(500, "Erro interno");
  }
  if (!anonClient) {
    anonClient = createClient(url, anon, { auth: { persistSession: false } });
  }
  return anonClient;
}

export function getAdminClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    throw new ApiAuthError(500, "Erro interno");
  }
  if (!adminClient) {
    adminClient = createClient(url, key, { auth: { persistSession: false } });
  }
  return adminClient;
}

/** Cliente PostgREST com o JWT do staff (membership/permissão sem service role). */
export function getUserClient(token) {
  const url = process.env.SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY;
  if (!url || !anon || !token) {
    throw new ApiAuthError(500, "Erro interno");
  }
  return createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function extractBearer(req) {
  const raw = String(req.headers?.authorization || "");
  const m = raw.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

export function getRequestedOrgId(req) {
  const b = req.body || {};
  const q = req.query || {};
  return String(
    b.org_id || b.orgId || b.org || q.org_id || q.orgId || q.org || ""
  ).trim();
}

export function isCronAuthorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers["x-cron-secret"] || extractBearer(req);
  if (!header) return false;
  return secretsEqual(header, secret);
}

export function sendAuthError(res, err) {
  const status = err?.status === 403 ? 403 : err?.status === 401 ? 401 : err?.status === 400 ? 400 : 500;
  if (status === 401) return res.status(401).json({ error: "Não autenticado" });
  if (status === 403) {
    // Bloqueio por plano: a mensagem diz o que fazer (sem detalhe interno).
    if (err?.code === "plano") return res.status(403).json({ error: err.message, code: "plano" });
    return res.status(403).json({ error: "Sem permissão" });
  }
  if (status === 400) return res.status(400).json({ error: err.message || "Requisição inválida" });
  console.error("[API-AUTH]", err?.message || err);
  return res.status(500).json({ error: "Erro interno" });
}

/** Conta com duas etapas ligadas e token de quem só passou pela senha. O token já foi validado pelo Auth. */
export function faltaSegundaEtapa(user, token) {
  if (!(user?.factors || []).some((f) => f.status === "verified")) return false;
  try {
    return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString()).aal !== "aal2";
  } catch {
    return true;
  }
}

export async function authenticateRequest(req) {
  const token = extractBearer(req);
  if (!token) throw new ApiAuthError(401, "Não autenticado");

  async function userFrom(client) {
    const { data, error } = await client.auth.getUser(token);
    if (!error && data?.user) return data.user;
    return null;
  }

  let user = null;
  try {
    user = await userFrom(getAnonAuthClient());
  } catch (e) {
    if (!(e instanceof ApiAuthError)) throw e;
  }
  if (!user) {
    try {
      user = await userFrom(getAdminClient());
    } catch (e) {
      if (!(e instanceof ApiAuthError)) throw e;
    }
  }
  if (!user) throw new ApiAuthError(401, "Não autenticado");
  if (faltaSegundaEtapa(user, token)) throw new ApiAuthError(401, "Não autenticado");
  return { user, token };
}

/** JWT no PostgREST; se a anon key não estiver no runtime, service role só para membership/override. */
function dbForStaffJwt(token) {
  try {
    return getUserClient(token);
  } catch (e) {
    if (e instanceof ApiAuthError) return getAdminClient();
    throw e;
  }
}

async function readMembership(db, userId, orgId) {
  const { data, error } = await db
    .from("organization_users")
    .select("org_id, role")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .maybeSingle();
  return { data, error };
}

export async function requireOrganizationMember(userId, orgId, token) {
  if (!orgId) throw new ApiAuthError(400, "Informe a organização.");
  const jwtRead = await readMembership(dbForStaffJwt(token), userId, orgId);
  if (jwtRead.data) return jwtRead.data;
  if (!jwtRead.error) throw new ApiAuthError(403, "Sem permissão");
  console.error("[API-AUTH] membership", jwtRead.error.message);
  const adminRead = await readMembership(getAdminClient(), userId, orgId);
  if (adminRead.data) return adminRead.data;
  throw new ApiAuthError(403, "Sem permissão");
}

function permissionAllowedByRole(role, permission) {
  const r = normalizeRole(role);
  if (r === "master") return true;
  const allowed = ROLE_PERMISSIONS[r] || [];
  if (allowed.includes("*")) return true;
  if (allowed.includes(permission)) return true;
  if (permission === "auditoria:view" && allowed.includes("logs:view")) return true;
  if (permission === "auditoria:acknowledge" && allowed.includes("logs:acknowledge")) return true;
  return false;
}

/** Tabela de override ainda não existe no projeto: usa só a role, sem 500. */
export function isMissingPermissionCatalog(error) {
  const code = String(error?.code || "");
  const msg = String(error?.message || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /does not exist|could not find the table|schema cache/i.test(msg)
  );
}

/** Produção/preview Vercel: catálogo ausente = negar (não cair na role). */
export function isDeployedRuntime() {
  const vercel = process.env.VERCEL_ENV;
  if (vercel === "production" || vercel === "preview") return true;
  return process.env.NODE_ENV === "production";
}

/**
 * Override no banco ganha da role. Erro na consulta = FAIL-CLOSED (não cai no default da role).
 */
export function applyPermissionDecision(overrideRow, queryError, membershipRole, permission) {
  if (queryError) throw new ApiAuthError(500, "Erro interno");
  if (overrideRow) {
    if (overrideRow.allowed === true) return true;
    throw new ApiAuthError(403, "Sem permissão");
  }
  if (!permissionAllowedByRole(membershipRole, permission)) {
    throw new ApiAuthError(403, "Sem permissão");
  }
  return true;
}

export async function requirePermission(userId, orgId, permission, membershipRole, token) {
  if (!permission) return true;
  const db = dbForStaffJwt(token);
  const { data, error } = await db
    .from("organization_user_permissions")
    .select("allowed")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .eq("permission", permission)
    .maybeSingle();
  if (error) {
    if (!isMissingPermissionCatalog(error)) {
      console.error("[API-AUTH] permission", error.message);
    }
    return applyPermissionDecision(null, null, membershipRole, permission);
  }
  let override = data;
  if (!override && (permission === "auditoria:view" || permission === "auditoria:acknowledge")) {
    const legacy = permission === "auditoria:view" ? "logs:view" : "logs:acknowledge";
    const { data: legacyData, error: legacyErr } = await db
      .from("organization_user_permissions")
      .select("allowed")
      .eq("user_id", userId)
      .eq("org_id", orgId)
      .eq("permission", legacy)
      .maybeSingle();
    if (legacyErr) {
      if (!isMissingPermissionCatalog(legacyErr)) {
        console.error("[API-AUTH] permission-legacy", legacyErr.message);
      }
      return applyPermissionDecision(null, null, membershipRole, permission);
    }
    override = legacyData;
  }
  return applyPermissionDecision(override, null, membershipRole, permission);
}

export async function requireAnyMembership(userId, token) {
  const db = dbForStaffJwt(token);
  const { data, error } = await db
    .from("organization_users")
    .select("org_id, role")
    .eq("user_id", userId)
    .limit(1);
  if (!error && data?.length) return data[0];
  if (error) console.error("[API-AUTH] any-membership", error.message);
  const admin = await getAdminClient()
    .from("organization_users")
    .select("org_id, role")
    .eq("user_id", userId)
    .limit(1);
  if (admin.error) {
    console.error("[API-AUTH] any-membership-admin", admin.error.message);
    throw new ApiAuthError(403, "Sem permissão");
  }
  if (!admin.data?.length) throw new ApiAuthError(403, "Sem permissão");
  return admin.data[0];
}

/**
 * JWT + (opcional) org + membership + permission.
 * org_id do body/query é contexto. user_id do body é ignorado.
 */
export async function requireStaffAccess(req, { permission, orgRequired = true } = {}) {
  const { user, token } = await authenticateRequest(req);
  const bodyUserId = req.body?.user_id || req.body?.userId || req.query?.userId;
  if (bodyUserId && String(bodyUserId) !== String(user.id)) {
    console.warn("[API-AUTH] user_id do cliente ignorado; usando JWT", { jwtUser: user.id });
  }
  const orgId = getRequestedOrgId(req);
  if (orgRequired) {
    if (!orgId) throw new ApiAuthError(400, "Informe a organização.");
    const membership = await requireOrganizationMember(user.id, orgId, token);
    if (permission) await requirePermission(user.id, orgId, permission, membership.role, token);
    if (isPermissaoDeIA(permission)) await exigirPlanoComIA(orgId);
    return { user, orgId, membership };
  }
  await requireAnyMembership(user.id, token);
  let membership = null;
  if (orgId) {
    membership = await requireOrganizationMember(user.id, orgId, token);
    if (permission) await requirePermission(user.id, orgId, permission, membership.role, token);
    if (isPermissaoDeIA(permission)) await exigirPlanoComIA(orgId);
  }
  return { user, orgId: orgId || null, membership };
}

/* ---------- Assinatura do SkinClinic: IA só no plano Com IA ---------- */

export function isPermissaoDeIA(permission) {
  return typeof permission === "string" && permission.startsWith("ia:");
}

const assinaturaCache = new Map();
const ASSINATURA_TTL_MS = 60_000;

/** Lê a assinatura da clínica (null = sem linha ou tabela ainda não criada). */
export async function lerAssinaturaClinica(admin, orgId) {
  const { data, error } = await admin.from("assinaturas_clinica").select("*").eq("org_id", orgId).maybeSingle();
  if (error) {
    if (/assinaturas_clinica|schema cache|does not exist/i.test(error.message || "")) return null;
    throw error;
  }
  return data || null;
}

export function limparCacheAssinatura(orgId) {
  if (orgId) assinaturaCache.delete(orgId);
  else assinaturaCache.clear();
}

/**
 * Barra a IA quando o plano não inclui (ou a assinatura está suspensa).
 * Sem banco configurado ou sem tabela: libera (clínica piloto, não quebra).
 */
export async function exigirPlanoComIA(orgId, { admin = null, hoje = null } = {}) {
  if (!orgId) return;
  let row;
  const hit = assinaturaCache.get(orgId);
  if (hit && Date.now() - hit.t < ASSINATURA_TTL_MS) {
    row = hit.row;
  } else {
    let client = admin;
    if (!client) {
      try {
        client = getAdminClient();
      } catch {
        return;
      }
    }
    try {
      row = await lerAssinaturaClinica(client, orgId);
    } catch (e) {
      console.warn("[API-AUTH] assinatura não lida; IA liberada:", e?.message || e);
      return;
    }
    assinaturaCache.set(orgId, { row, t: Date.now() });
  }
  const sit = situacaoAssinatura(row, hoje || new Date().toISOString());
  if (!sit.ia) {
    const err = new ApiAuthError(403, mensagemSemIA(sit));
    err.code = "plano";
    throw err;
  }
}

export function guardStaffApi(handler, options = {}) {
  return async function guarded(req, res) {
    try {
      req.auth = await requireStaffAccess(req, options);
      return await handler(req, res);
    } catch (err) {
      if (err instanceof ApiAuthError || err?.status === 401 || err?.status === 403 || err?.status === 400) {
        return sendAuthError(res, err);
      }
      throw err;
    }
  };
}

/** Testes unitários: mesma regra de role do frontend. */
export function permissionAllowedByRoleForTest(role, permission) {
  return permissionAllowedByRole(role, permission);
}
