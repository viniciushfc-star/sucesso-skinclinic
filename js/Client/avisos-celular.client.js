/**
 * Portal: "Receber avisos no celular" (lembrete do horário, sem custo de WhatsApp).
 * Só aparece se o aparelho suporta e o servidor tem as chaves. No iPhone, o aviso
 * só funciona com o portal instalado na tela de início — a tela explica como.
 */
import { getApiBase } from "../core/api-base.js";

export function ehIphoneSemInstalar(nav = globalThis.navigator, win = globalThis) {
  const ios = /iPhone|iPad|iPod/.test(nav?.userAgent || "");
  const instalado = win?.matchMedia?.("(display-mode: standalone)")?.matches || nav?.standalone === true;
  return ios && !instalado;
}

/** Chave pública VAPID (base64url) → bytes para o navegador. */
export function chaveParaBytes(base64url) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const b64 = (base64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function token() {
  try {
    return sessionStorage.getItem("client_portal_token") || "";
  } catch {
    return "";
  }
}

async function post(corpo) {
  const res = await fetch(`${getApiBase()}/api/portal-push`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: token(), ...corpo }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Não foi possível agora.");
  return json;
}

export async function montarAvisosCelular(el) {
  if (!el) return;
  const suporta = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  let cfg = { ativo: false };
  try {
    cfg = await (await fetch(`${getApiBase()}/api/portal-push`)).json();
  } catch {
    return;
  }
  if (!cfg.ativo) return;

  if (ehIphoneSemInstalar()) {
    el.hidden = false;
    el.innerHTML = `<h3>Avisos no celular</h3>
      <p class="client-hint">Para receber o lembrete do seu horário no iPhone: toque em <strong>Compartilhar</strong> e depois em <strong>Adicionar à Tela de Início</strong>. Abra o portal pelo ícone e ative os avisos.</p>`;
    return;
  }
  if (!suporta) return;

  const reg = await navigator.serviceWorker.register("/sw.js").catch(() => null);
  if (!reg) return;
  const atual = await reg.pushManager.getSubscription().catch(() => null);

  const desenhar = (ligado) => {
    el.hidden = false;
    el.innerHTML = ligado
      ? `<h3>Avisos no celular</h3><p class="client-hint">Ligados. A clínica lembra seu horário por aqui.</p>
         <button type="button" class="btn-secondary" id="avisosDesligar">Desligar avisos</button>`
      : `<h3>Avisos no celular</h3><p class="client-hint">Receba o lembrete do seu horário direto no celular, com botão para confirmar.</p>
         <button type="button" class="btn-primary" id="avisosLigar">Receber avisos no celular</button>`;
    el.querySelector("#avisosLigar")?.addEventListener("click", ligar);
    el.querySelector("#avisosDesligar")?.addEventListener("click", desligar);
  };

  async function ligar(ev) {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        el.querySelector(".client-hint").textContent = "Os avisos ficaram bloqueados. Para ligar depois, libere as notificações deste site nas configurações do navegador.";
        btn.disabled = false;
        return;
      }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(cfg.public_key) });
      await post({ acao: "inscrever", inscricao: sub.toJSON(), aparelho: navigator.userAgent.slice(0, 120) });
      desenhar(true);
    } catch (err) {
      el.querySelector(".client-hint").textContent = err?.message || "Não foi possível ligar os avisos agora.";
      btn.disabled = false;
    }
  }

  async function desligar(ev) {
    ev.currentTarget.disabled = true;
    const sub = await reg.pushManager.getSubscription().catch(() => null);
    try {
      if (sub) {
        await post({ acao: "cancelar", endpoint: sub.endpoint }).catch(() => {});
        await sub.unsubscribe();
      }
    } finally {
      desenhar(false);
    }
  }

  desenhar(!!atual && Notification.permission === "granted");
}
