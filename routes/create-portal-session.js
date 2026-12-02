/**
 * POST /api/create-portal-session
 * Body: { org_id, client_id } — contexto; identidade vem do JWT.
 */

import { randomUUID, randomBytes } from "node:crypto";
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import {
  PORTAL_SESSION_TTL_MS,
  hashPortalToken,
  isPortalSessionDevBypassEnabled,
} from "../lib/portal-token.js";

/** Quantos links do portal podem valer ao mesmo tempo por paciente. */
export const PORTAL_LINKS_ATIVOS = 5;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }

  const skipPermissao = isPortalSessionDevBypassEnabled();
  let auth;
  try {
    if (skipPermissao) {
      auth = await requireStaffAccess(req, { permission: undefined });
      console.warn("[create-portal-session] ALLOW_PORTAL_SESSION_DEV só vale em desenvolvimento local");
    } else {
      try {
        auth = await requireStaffAccess(req, { permission: "clientes:manage" });
      } catch (e) {
        if (e?.status !== 403) throw e;
        auth = await requireStaffAccess(req, { permission: "clientes:edit" });
      }
    }
  } catch (e) {
    return sendAuthError(res, e);
  }

  const { orgId } = auth;
  const clientId = String(req.body?.client_id ?? "").trim();
  if (!clientId) {
    return res.status(400).json({ error: "Envie org_id e client_id no body" });
  }

  let supabase;
  try {
    supabase = getAdminClient();
  } catch (e) {
    return sendAuthError(res, e);
  }

  const { data: client, error: clientErr } = await supabase
    .from("clients")
    .select("id")
    .eq("id", clientId)
    .eq("org_id", orgId)
    .maybeSingle();

  // Erro do banco (ex.: chave do servidor errada) não pode virar "não encontrado".
  if (clientErr) {
    console.error("[create-portal-session] consulta do cliente:", clientErr);
    return res.status(500).json({ error: "O servidor não conseguiu consultar o banco. Confira as chaves do Supabase no servidor." });
  }
  if (!client) {
    return res.status(404).json({ error: "Cliente não encontrado" });
  }

  // Links anteriores continuam valendo até expirar: a clínica manda o link do contrato
  // e depois o da análise sem que o primeiro pare de funcionar. Limite de links ativos abaixo.
  const newToken = randomUUID() + "-" + randomBytes(12).toString("hex");
  const tokenHash = hashPortalToken(newToken);

  const { error: insertErr } = await supabase
    .from("client_sessions")
    .insert({
      org_id: orgId,
      client_id: clientId,
      token: tokenHash,
      token_hash: tokenHash,
      expires_at: new Date(Date.now() + PORTAL_SESSION_TTL_MS).toISOString(),
    });

  if (insertErr) {
    console.error("[create-portal-session]", insertErr);
    return res.status(500).json({ error: "Erro ao criar sessão" });
  }

  // Mantém só os PORTAL_LINKS_ATIVOS mais novos; os mais antigos expiram agora.
  const agora = new Date().toISOString();
  const { data: ativos } = await supabase
    .from("client_sessions")
    .select("id")
    .eq("org_id", orgId)
    .eq("client_id", clientId)
    .gt("expires_at", agora)
    .order("created_at", { ascending: false });
  const sobrando = (ativos || []).slice(PORTAL_LINKS_ATIVOS).map((s) => s.id);
  if (sobrando.length) {
    await supabase.from("client_sessions").update({ expires_at: agora }).in("id", sobrando);
  }

  const baseUrl = process.env.BASE_URL || (req.headers.origin || "").replace(/\/$/, "") || "http://localhost:3000";
  const url = `${baseUrl}/portal.html?token=${encodeURIComponent(newToken)}`;

  return res.status(200).json({ token: newToken, url });
}
