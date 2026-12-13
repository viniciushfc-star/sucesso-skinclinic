/**
 * "Finalizar atendimento" (painel do horário na agenda).
 * POST /api/finalizar-atendimento  { acao, agenda_id, escolhas?, ... }
 *   atendido   o que foi feito está anotado: horário fica "atendido, aguardando pagamento"
 *   calcular   conta do pagamento (sinal, clube, crédito, vale, pacote) — só financeiro
 *   pix        gera o Pix pelo total a receber — só financeiro; a baixa sai quando o Pix cai
 *   concluir   baixa manual (dinheiro, cartão…) — só financeiro
 * Nenhuma ação manda mensagem: WhatsApp só no clique, na tela.
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import { provedor, provedorAtivo } from "../lib/pagamento-provedor.js";
import { calcularAtendimento, concluirAtendimento, gerarPixAtendimento, marcarAtendido, mensagemFinalizar } from "../lib/finalizar-atendimento.js";

const SO_FINANCEIRO = new Set(["calcular", "pix", "concluir"]);
const ACOES = new Set(["atendido", ...SO_FINANCEIRO]);

export default async function finalizarAtendimento(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const b = req.body || {};
  const acao = String(b.acao || "");
  if (!ACOES.has(acao)) return res.status(400).json({ error: "Ação inválida." });
  let auth;
  try {
    auth = await requireStaffAccess(req, SO_FINANCEIRO.has(acao) ? { permission: "financeiro:manage" } : {});
  } catch (e) {
    return sendAuthError(res, e);
  }
  const agendaId = String(b.agenda_id || "");
  if (!agendaId) return res.status(400).json({ error: "Escolha o agendamento." });
  const admin = getAdminClient();
  const escolhas = b.escolhas && typeof b.escolhas === "object" ? b.escolhas : {};
  const falha = (r) => res.status(400).json({ error: mensagemFinalizar(r.motivo), motivo: r.motivo || null });

  try {
    if (acao === "atendido") {
      const { data: ag } = await admin.from("agenda").select("id, atendido_em").eq("id", agendaId).eq("org_id", auth.orgId).maybeSingle();
      if (!ag) return falha({ motivo: "agenda_nao_encontrada" });
      await marcarAtendido(admin, ag);
      return res.status(200).json({ ok: true });
    }
    if (acao === "calcular") {
      const r = await calcularAtendimento(admin, { orgId: auth.orgId, agendaId, escolhas });
      if (!r.ok) return falha(r);
      const nomeProv = provedorAtivo();
      return res.status(200).json({ ok: true, calc: r.calc, avisos: r.avisos, pix_ativo: !!nomeProv, pix_teste: nomeProv === "simulado" || !!provedor(nomeProv)?.teste });
    }
    if (acao === "pix") {
      const r = await gerarPixAtendimento(admin, { orgId: auth.orgId, agendaId, escolhas, userId: auth.user?.id || null });
      if (!r.ok) return falha(r);
      return res.status(200).json({ ok: true, cobranca: r.cobranca, calc: r.calc, avisos: r.avisos || [], teste: !!r.teste, reaproveitado: !!r.reaproveitado });
    }
    const r = await concluirAtendimento(admin, {
      orgId: auth.orgId,
      agendaId,
      escolhas,
      forma: String(b.forma || "").slice(0, 30),
      valorRecebido: b.valor_recebido,
      data: /^\d{4}-\d{2}-\d{2}$/.test(String(b.data || "")) ? b.data : null,
      descricao: String(b.descricao || "").slice(0, 200),
      userId: auth.user?.id || null,
    });
    if (!r.ok) return falha(r);
    return res.status(200).json({ ok: true, ja_feito: !!r.ja_feito, financeiro_id: r.financeiro_id || null, calc: r.calc || null, avisos: r.avisos || [] });
  } catch (e) {
    console.error("[finalizar-atendimento]", e?.message || e);
    return res.status(500).json({ error: mensagemFinalizar("erro") });
  }
}
