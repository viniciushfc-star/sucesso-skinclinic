/**
 * Duas etapas da equipe: quem tem ligado e, se a pessoa perdeu o celular, desligar.
 * Só a administradora (master) da clínica. Desliga apenas quem trabalha só em clínicas dela.
 */
import { ApiAuthError, getAdminClient, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { normalizeRole } from "../js/core/permissions.map.js";

const verificados = (user) => (user?.factors || []).filter((f) => f.status === "verified");

async function pessoa(admin, id) {
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error) throw error;
  return data.user;
}

async function vinculos(admin, coluna, valor) {
  const { data, error } = await admin.from("organization_users").select("org_id, user_id, role").eq(coluna, valor);
  if (error) throw error;
  return data || [];
}

export async function acaoSeguranca(admin, { eu, orgId, papel }, body) {
  if (normalizeRole(papel) !== "master") throw new ApiAuthError(403, "Sem permissão");
  const equipe = await vinculos(admin, "org_id", orgId);
  if (body?.acao === "lista") {
    const lista = await Promise.all(equipe.map(async (m) => {
      const u = await pessoa(admin, m.user_id).catch(() => null);
      return { user_id: m.user_id, ligada: verificados(u).length > 0 };
    }));
    return { pessoas: lista };
  }
  if (body?.acao !== "desligar") throw new ApiAuthError(400, "Ação inválida.");
  const alvo = String(body.pessoa || "");
  if (alvo === eu.id) throw new ApiAuthError(400, "Para a sua conta, use Minha segurança.");
  if (!equipe.some((m) => m.user_id === alvo)) throw new ApiAuthError(403, "Sem permissão");
  const minhas = new Set((await vinculos(admin, "user_id", eu.id)).filter((m) => normalizeRole(m.role) === "master").map((m) => m.org_id));
  if ((await vinculos(admin, "user_id", alvo)).some((m) => !minhas.has(m.org_id))) {
    throw new ApiAuthError(400, "Essa pessoa também trabalha em outra clínica. Fale com o suporte para desligar.");
  }
  const u = await pessoa(admin, alvo);
  // Anota antes: se a anotação falhar, nada é desligado.
  const { error } = await admin.from("audit_logs").insert({
    org_id: orgId, user_id: eu.id, user_email: eu.email || null, role_technical: papel,
    action: "team.duas_etapas_desligadas", table_name: "organization_users", record_id: alvo, metadata: { nome: u.email || "" },
  });
  if (error) throw error;
  for (const f of verificados(u)) {
    const r = await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId: alvo });
    if (r.error) throw r.error;
  }
  return { ok: true };
}

export default async function segurancaEquipe(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });
  try {
    const { user, orgId, membership } = await requireStaffAccess(req);
    return res.status(200).json(await acaoSeguranca(getAdminClient(), { eu: user, orgId, papel: membership.role }, req.body));
  } catch (e) {
    return sendAuthError(res, e);
  }
}
