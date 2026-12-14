/**
 * Notificações no celular da paciente (Web Push), sem custo por mensagem.
 * Chaves VAPID só no servidor (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT).
 * Aparelho que não existe mais (404/410) sai da lista sozinho.
 */
import webpush from "web-push";

export function vapidConfigurado(env = process.env) {
  return !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

let configurado = false;
function configurar(env = process.env) {
  if (configurado || !vapidConfigurado(env)) return vapidConfigurado(env);
  webpush.setVapidDetails(env.VAPID_SUBJECT || "mailto:contato@skinclinic.app", env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  configurado = true;
  return true;
}

/** Confere o que o navegador mandou ao aceitar as notificações. */
export function inscricaoValida(sub) {
  const endpoint = String(sub?.endpoint || "");
  return /^https:\/\//.test(endpoint) && endpoint.length < 2000 && !!sub?.keys?.p256dh && !!sub?.keys?.auth;
}

/** Aviso de lembrete. Ao tocar, abre a confirmação de presença no portal. */
export function avisoLembrete({ tipo, clinica, data, hora, confirmToken, baseUrl, sinalPendente = false, preparo = "" }) {
  const base = String(baseUrl || "").replace(/\/$/, "");
  const quando = tipo === "vespera" ? `amanhã${data ? `, ${data}` : ""}, às ${hora}` : `hoje, às ${hora}`;
  return {
    title: clinica || "Sua clínica",
    // Lembrete, sinal e preparo do mesmo horário num aviso só.
    body: [
      `Lembrete: seu horário é ${quando}.`,
      sinalPendente ? "Falta pagar o sinal (está no portal)." : "",
      preparo ? `Preparo: ${String(preparo).replace(/\s+/g, " ").slice(0, 140)}` : "",
      "Toque para confirmar sua presença.",
    ]
      .filter(Boolean)
      .join(" "),
    url: confirmToken ? `${base}/portal.html?confirmToken=${encodeURIComponent(confirmToken)}` : `${base}/portal.html`,
    tag: `lembrete-${tipo}`,
  };
}

/**
 * Envia para todos os aparelhos da paciente.
 * @returns {{ enviados: number, removidos: number }}
 */
export async function enviarParaPaciente(admin, { orgId, clientId, aviso, enviar = null, env = process.env }) {
  if (!enviar && !configurar(env)) return { enviados: 0, removidos: 0 };
  const mandar = enviar || ((sub, corpo) => webpush.sendNotification(sub, corpo, { TTL: 12 * 3600 }));
  const { data: inscricoes } = await admin
    .from("portal_push_inscricoes")
    .select("id, endpoint, p256dh, auth, falhas")
    .eq("org_id", orgId)
    .eq("client_id", clientId);
  let enviados = 0;
  let removidos = 0;
  for (const i of inscricoes || []) {
    try {
      await mandar({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, JSON.stringify(aviso));
      enviados++;
      await admin.from("portal_push_inscricoes").update({ ultimo_envio_em: new Date().toISOString(), falhas: 0 }).eq("id", i.id);
    } catch (e) {
      const status = Number(e?.statusCode || 0);
      if (status === 404 || status === 410 || (i.falhas || 0) >= 4) {
        await admin.from("portal_push_inscricoes").delete().eq("id", i.id);
        removidos++;
      } else {
        await admin.from("portal_push_inscricoes").update({ falhas: (i.falhas || 0) + 1 }).eq("id", i.id);
      }
    }
  }
  return { enviados, removidos };
}
