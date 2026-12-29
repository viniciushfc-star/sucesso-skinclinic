/**
 * Portal da profissional que compra da clínica (pedidos.html).
 * POST /api/pedidos-portal { token, acao, ... }
 *   ver       produtos liberados + os próprios pedidos
 *   enviar    { chave, itens: [{ produto_id, quantidade }], total_visto, observacao }
 *   recebi    { pedido_id }
 *   problema  { pedido_id, tipo, texto }
 * Clínica e compradora saem sempre do link, nunca do corpo da chamada.
 */
import { getAdminClient } from "../lib/api-auth.js";
import { sessaoCompradora, vitrine, criarPedido, confirmarRecebimento, reclamar, responderErro } from "../lib/pedidos-profissionais.js";

export default async function pedidosPortal(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const admin = getAdminClient();
    const sessao = await sessaoCompradora(admin, req.body?.token);
    if (!sessao) return res.status(401).json({ error: "Este link não vale mais. Peça um novo para a clínica." });
    const b = req.body;
    switch (String(b.acao || "ver")) {
      case "ver":
        return res.status(200).json({ ok: true, ...(await vitrine(admin, sessao)) });
      case "enviar":
        return res.status(200).json({ ok: true, pedido: await criarPedido(admin, sessao, b) });
      case "recebi":
        await confirmarRecebimento(admin, sessao, b.pedido_id);
        return res.status(200).json({ ok: true });
      case "problema":
        await reclamar(admin, sessao, b.pedido_id, b.tipo, b.texto);
        return res.status(200).json({ ok: true });
      default:
        return res.status(400).json({ error: "Ação inválida." });
    }
  } catch (e) {
    return responderErro(res, e, "[pedidos-portal]");
  }
}
