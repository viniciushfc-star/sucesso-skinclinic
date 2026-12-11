/**
 * Aviso de pagamento da operadora (Pix pago). Sem login: a operadora se identifica
 * pelo segredo/assinatura que o provedor confere. Idempotente: o mesmo aviso não
 * lança duas vezes no financeiro.
 * Também recebe os avisos do clube de assinatura (Pix Automático e mensalidades).
 * POST /api/pagamento-webhook
 */
import { getAdminClient } from "../lib/api-auth.js";
import { provedor, provedorAtivo } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { atualizarNotaPorAviso } from "../lib/nfse-emitir.js";
import { avisoAtraso, avisoAutorizacao, cobrancaDaMensalidade } from "../lib/clube-assinatura.js";

export default async function pagamentoWebhook(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });
  const nomeProv = provedorAtivo();
  if (!nomeProv) return res.status(404).json({ error: "Não encontrado" });
  const aviso = provedor(nomeProv).lerWebhook(req);
  if (!aviso) return res.status(401).json({ error: "Aviso não reconhecido" });
  if (aviso.tipo === "nota") {
    try {
      const r = await atualizarNotaPorAviso(getAdminClient(), { provedor: nomeProv, ref: aviso.ref, nota: aviso.nota });
      return res.status(200).json({ ok: true, nota: r.ok });
    } catch (e) {
      console.error("[pagamento-webhook] nota", e?.message || e);
      return res.status(500).json({ error: "Erro interno" });
    }
  }
  if (aviso.tipo === "autorizacao") {
    try {
      const r = await avisoAutorizacao(getAdminClient(), aviso);
      return res.status(200).json({ ok: true, clube: r.status || null });
    } catch (e) {
      console.error("[pagamento-webhook] clube", e?.message || e);
      return res.status(500).json({ error: "Erro interno" });
    }
  }
  if (!aviso.pago) {
    if (aviso.atrasado) {
      try {
        await avisoAtraso(getAdminClient(), aviso);
      } catch (e) {
        console.warn("[pagamento-webhook] atraso", e?.message || e);
      }
    }
    return res.status(200).json({ ok: true, ignorado: "nao_pago" });
  }
  try {
    const admin = getAdminClient();
    let r = await darBaixaPix(admin, { provedor: nomeProv, ref: aviso.ref, valor_pago: aviso.valor_pago, pago_em: aviso.pago_em });
    if (!r.ok && r.erro === "cobranca_nao_encontrada") {
      // Mensalidade do clube: o Asaas cria a cobrança sozinho. Registra e dá a baixa.
      const m = await cobrancaDaMensalidade(admin, { provedor: nomeProv, aviso });
      if (m.ok) r = await darBaixaPix(admin, { provedor: nomeProv, ref: aviso.ref, valor_pago: aviso.valor_pago, pago_em: aviso.pago_em });
      else if (m.erro !== "nao_e_clube") return res.status(500).json({ error: "Não foi possível registrar" });
    }
    // Cobrança feita fora do app (ex.: direto no painel do Asaas): responde 200 para a fila de avisos não travar.
    if (!r.ok && r.erro === "cobranca_nao_encontrada") return res.status(200).json({ ok: true, ignorado: "fora_do_app" });
    if (!r.ok) return res.status(500).json({ error: "Não foi possível registrar" });
    return res.status(200).json({ ok: true, ja_pago: !!r.ja_pago });
  } catch (e) {
    console.error("[pagamento-webhook]", e?.message || e);
    return res.status(500).json({ error: "Erro interno" });
  }
}
