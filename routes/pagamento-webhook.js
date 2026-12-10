/**
 * Aviso de pagamento da operadora (Pix pago). Sem login: a operadora se identifica
 * pelo segredo/assinatura que o provedor confere. Idempotente: o mesmo aviso não
 * lança duas vezes no financeiro.
 * POST /api/pagamento-webhook
 */
import { getAdminClient } from "../lib/api-auth.js";
import { provedor, provedorAtivo } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { atualizarNotaPorAviso } from "../lib/nfse-emitir.js";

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
  if (!aviso.pago) return res.status(200).json({ ok: true, ignorado: "nao_pago" });
  try {
    const r = await darBaixaPix(getAdminClient(), { provedor: nomeProv, ref: aviso.ref, valor_pago: aviso.valor_pago, pago_em: aviso.pago_em });
    // Cobrança feita fora do app (ex.: direto no painel do Asaas): responde 200 para a fila de avisos não travar.
    if (!r.ok && r.erro === "cobranca_nao_encontrada") return res.status(200).json({ ok: true, ignorado: "fora_do_app" });
    if (!r.ok) return res.status(500).json({ error: "Não foi possível registrar" });
    return res.status(200).json({ ok: true, ja_pago: !!r.ja_pago });
  } catch (e) {
    console.error("[pagamento-webhook]", e?.message || e);
    return res.status(500).json({ error: "Erro interno" });
  }
}
