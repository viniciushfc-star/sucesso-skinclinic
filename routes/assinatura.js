/**
 * Assinatura da clínica no SkinClinic (Essencial / Com IA).
 * GET  /api/assinatura?org=…            → plano, situação, planos, uso
 * POST /api/assinatura { acao: "pedir", plano }        (dono/master: pede a troca)
 *                      { acao: "definir", plano, status, vence_em?, teste_ate?, valor_mensal?, observacao? }
 *                        (só equipe SkinClinic: e-mail em PLATAFORMA_ADMIN_EMAILS)
 * A tabela assinaturas_clinica só é gravada aqui. Cobrança automática em stand by.
 */
import { getAdminClient, lerAssinaturaClinica, limparCacheAssinatura, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import {
  ASSINATURA_COBRANCA_ENABLED,
  DIAS_TESTE,
  LISTA_PLANOS,
  STATUS_ASSINATURA,
  planoValido,
  situacaoAssinatura,
} from "../js/core/planos-skinclinic.js";

export function ehAdminPlataforma(email, env = process.env) {
  const lista = String(env.PLATAFORMA_ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return !!email && lista.includes(String(email).trim().toLowerCase());
}

function faltaSql(e) {
  return /assinaturas_clinica|schema cache|does not exist/i.test(e?.message || "");
}

const dataOk = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) ? String(s) : null);

/** Campos que a equipe SkinClinic pode definir (validados). */
export function camposDefinir(body = {}, hoje = new Date().toISOString().slice(0, 10)) {
  const plano = planoValido(body.plano);
  if (!plano) throw Object.assign(new Error("Plano inválido."), { status: 400 });
  const status = STATUS_ASSINATURA[body.status] ? body.status : "";
  if (!status) throw Object.assign(new Error("Situação inválida."), { status: 400 });
  const valor = body.valor_mensal === "" || body.valor_mensal == null ? null : Number(body.valor_mensal);
  if (valor != null && (!Number.isFinite(valor) || valor < 0)) throw Object.assign(new Error("Valor inválido."), { status: 400 });
  let teste = dataOk(body.teste_ate);
  if (status === "teste" && !teste) {
    const d = new Date(`${hoje}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + DIAS_TESTE);
    teste = d.toISOString().slice(0, 10);
  }
  return {
    plano,
    status,
    valor_mensal: valor,
    teste_ate: teste,
    vence_em: dataOk(body.vence_em),
    observacao: String(body.observacao || "").trim().slice(0, 500) || null,
  };
}

export default async function assinatura(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const acao = req.method === "POST" ? String(req.body?.acao || "") : "";
  const permission = acao === "pedir" ? "team:permissions" : acao === "definir" ? null : "dashboard:view";
  let auth;
  try {
    auth = await requireStaffAccess(req, permission ? { permission } : {});
  } catch (e) {
    return sendAuthError(res, e);
  }
  const admin = getAdminClient();
  const { orgId, user } = auth;
  const souAdmin = ehAdminPlataforma(user?.email);

  try {
    if (req.method === "GET") {
      const row = await lerAssinaturaClinica(admin, orgId);
      const { count } = await admin
        .from("organization_users")
        .select("user_id", { count: "exact", head: true })
        .eq("org_id", orgId);
      return res.status(200).json({
        assinatura: row,
        situacao: situacaoAssinatura(row, new Date().toISOString()),
        planos: LISTA_PLANOS,
        uso: { membros: count ?? null },
        cobranca_automatica: ASSINATURA_COBRANCA_ENABLED,
        admin_plataforma: souAdmin,
      });
    }

    if (acao === "pedir") {
      const plano = planoValido(req.body?.plano);
      if (!plano) return res.status(400).json({ error: "Plano inválido." });
      const atual = await lerAssinaturaClinica(admin, orgId);
      const agora = new Date().toISOString();
      const pedido = { plano_pedido: plano, pedido_em: agora, pedido_por: user.id, updated_at: agora, updated_by: user.id };
      const linha = atual ? pedido : { org_id: orgId, plano: "ia", status: "piloto", ...pedido };
      const q = atual
        ? admin.from("assinaturas_clinica").update(linha).eq("org_id", orgId)
        : admin.from("assinaturas_clinica").insert(linha);
      const { error } = await q;
      if (error) throw error;
      return res.status(200).json({ ok: true, plano_pedido: plano });
    }

    if (acao === "definir") {
      if (!souAdmin) return res.status(403).json({ error: "Sem permissão" });
      const campos = camposDefinir(req.body);
      const agora = new Date().toISOString();
      const linha = { org_id: orgId, ...campos, plano_pedido: null, pedido_em: null, updated_at: agora, updated_by: user.id };
      const { error } = await admin.from("assinaturas_clinica").upsert(linha, { onConflict: "org_id" });
      if (error) throw error;
      limparCacheAssinatura(orgId);
      return res.status(200).json({ ok: true, situacao: situacaoAssinatura(linha, agora) });
    }

    return res.status(400).json({ error: "Ação desconhecida." });
  } catch (e) {
    if (e?.status === 400) return res.status(400).json({ error: e.message });
    if (faltaSql(e)) return res.status(503).json({ error: "Rode supabase-assinaturas-clinica-colar.sql no Supabase.", sql: true });
    console.error("[assinatura]", e?.message || e);
    return res.status(500).json({ error: "Erro interno" });
  }
}
