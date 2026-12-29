/** Pedidos de profissionais (equipe): conversa com /api/pedidos-profissionais. */
import { apiFetch } from "../core/api-fetch.js";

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

/** Foto do celular → JPEG menor (até 1600 px), para subir rápido e caber no limite. */
export async function fotoParaEnviar(arquivo, lado = 1600) {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise((ok, erro) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => erro(new Error("Não consegui abrir esta foto. Tente outra."));
      i.src = url;
    });
    const f = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * f);
    c.height = Math.round(img.naturalHeight * f);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}
