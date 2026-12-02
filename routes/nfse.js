/**
 * Nota fiscal de serviço pelo app (stand by até NFSE_PROVEDOR existir).
 * GET  /api/nfse?org=…  → { ativo, teste, emissao_auto, pendencias }
 * POST /api/nfse { acao: "previa", financeiro_id }
 *               { acao: "emitir", financeiro_id, descricao?, tomador? }
 *               { acao: "cancelar", id, motivo }
 *               { acao: "automaticas" }   (emite os recebimentos da clínica que ligou o automático)
 * Só quem cuida do financeiro. A tabela notas_fiscais só é gravada aqui.
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import { nfseProvedor, nfseProvedorAtivo } from "../lib/nfse-provedor.js";
import { cancelarNota, dadosFiscaisClinica, emitirAutomaticas, emitirNota, previaNota } from "../lib/nfse-emitir.js";
import { pendenciasClinica } from "../js/utils/nota-fiscal.js";

function faltaSql(e) {
  return /notas_fiscais|nfse_|schema cache|does not exist|column/i.test(e?.message || "");
}

export default async function nfse(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "financeiro:manage" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  const admin = getAdminClient();
  const nomeProv = nfseProvedorAtivo();

  try {
    if (req.method === "GET") {
      const org = await dadosFiscaisClinica(admin, auth.orgId);
      return res.status(200).json({
        ativo: !!nomeProv,
        teste: !!nfseProvedor(nomeProv)?.teste,
        emissao_auto: !!org.nfse_emissao_auto,
        pendencias: pendenciasClinica(org),
      });
    }

    const acao = String(req.body?.acao || "");
    const financeiroId = String(req.body?.financeiro_id || "");
    if (acao === "previa") {
      const r = await previaNota(admin, { orgId: auth.orgId, financeiroId });
      if (r.erro) return res.status(404).json({ error: r.erro });
      return res.status(200).json(r);
    }
    if (acao === "emitir") {
      const t = req.body?.tomador;
      const tomador = t && typeof t === "object" ? { nome: String(t.nome || "").slice(0, 150), cpf: String(t.cpf || "").slice(0, 20), email: String(t.email || "").slice(0, 150) } : null;
      const r = await emitirNota(admin, {
        orgId: auth.orgId,
        financeiroId,
        userId: auth.user.id,
        descricao: String(req.body?.descricao || "").slice(0, 1000),
        tomador,
      });
      return res.status(r.ok ? 200 : 400).json(r.ok ? r : { error: r.erro, pendencias: r.pendencias || [], nota: r.nota || null });
    }
    if (acao === "cancelar") {
      const r = await cancelarNota(admin, { orgId: auth.orgId, notaId: String(req.body?.id || ""), motivo: req.body?.motivo });
      return res.status(r.ok ? 200 : 400).json(r.ok ? r : { error: r.erro });
    }
    if (acao === "automaticas") {
      return res.status(200).json(await emitirAutomaticas(admin, { orgId: auth.orgId }));
    }
    return res.status(400).json({ error: "Ação inválida." });
  } catch (e) {
    if (faltaSql(e)) return res.status(400).json({ error: "Falta o SQL da nota fiscal. Cole supabase-nota-fiscal-colar.sql no Supabase." });
    console.error("[nfse]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
