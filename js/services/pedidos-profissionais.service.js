/** Pedidos de profissionais (equipe): conversa com /api/pedidos-profissionais. */
import { apiFetch } from "../core/api-fetch.js";

export { fotoParaEnviar } from "../utils/foto-jpeg.js";

export async function pedidosApi(acao, corpo = {}) {
  const res = await apiFetch("/api/pedidos-profissionais", { method: "POST", json: { ...corpo, acao } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível concluir agora. Tente de novo.");
    // Sem .status de propósito: com ele o app troca a mensagem do servidor por uma genérica.
    err.codigo = json.codigo || null;
    throw err;
  }
  return json;
}
