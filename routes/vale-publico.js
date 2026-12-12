/**
 * Página pública do vale-presente (vale.html). Sem login.
 * POST /api/vale-publico
 *   { acao: "ver", v }                     vale pelo link (código só aparece depois de pago)
 *   { acao: "loja", org }                  página de compra: nome, marca e limites da clínica
 *   { acao: "comprar", org, vale, comprador }  cria o vale e o Pix (Asaas da clínica)
 */
import { getAdminClient } from "../lib/api-auth.js";
import { iniciarCompraLink, mensagemVale, verLojaPublica, verValePublico } from "../lib/vale-presente.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function valePublico(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const b = req.body || {};
  const acao = String(b.acao || "ver");
  try {
    const admin = getAdminClient();
    if (acao === "ver") {
      const r = await verValePublico(admin, String(b.v || ""));
      return r.ok ? res.status(200).json(r) : res.status(404).json({ error: mensagemVale("nao_encontrado") });
    }
    const orgId = String(b.org || "").toLowerCase();
    if (!UUID.test(orgId)) return res.status(404).json({ error: "Link inválido." });
    if (acao === "loja") {
      const r = await verLojaPublica(admin, orgId);
      return r.ok ? res.status(200).json(r) : res.status(404).json({ error: "Link inválido." });
    }
    if (acao === "comprar") {
      const r = await iniciarCompraLink(admin, { orgId, input: { ...(b.vale || {}), comprador: b.comprador || {} } });
      if (!r.ok) return res.status(400).json({ error: r.erro || mensagemVale(r.motivo), motivo: r.motivo || null });
      return res.status(200).json(r);
    }
    return res.status(400).json({ error: "Ação inválida." });
  } catch (e) {
    console.error("[vale-publico]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
