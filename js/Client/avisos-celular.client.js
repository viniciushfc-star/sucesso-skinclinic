/**
 * Portal: "Receber avisos no celular" (lembrete do horário, sem custo de WhatsApp).
 * Só aparece se o aparelho suporta e o servidor tem as chaves. No iPhone, o aviso
 * só funciona com o portal instalado na tela de início — a tela explica como.
 */
import { getApiBase } from "../core/api-base.js";
import { perguntar } from "../ui/pergunta.js";
import { t } from "../i18n/index.js";

/** "Agora não" vale por 14 dias: o convite não volta a cada horário marcado. */
export const DIAS_SEM_CONVITE = 14;
const CHAVE_RECUSA = "portal_avisos_recusa";
export const CHAVE_CONVITE_LINK = "portal_convite_avisos";

/** Pode convidar de novo? (recusou há mais de 14 dias, ou nunca recusou) */
export function podeConvidar(recusouEm, agora = Date.now()) {
  const t0 = Number(recusouEm) || 0;
  return !t0 || agora - t0 > DIAS_SEM_CONVITE * 86400000;
}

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

async function configServidor() {
  try {
    return await (await fetch(`${getApiBase()}/api/portal-push`)).json();
  } catch {
    return { ativo: false };
  }
}

function suportaAvisos() {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** Pede a permissão e inscreve o aparelho. Lança erro com texto para a paciente. */
async function ligarNoAparelho(reg, cfg) {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(t("Os avisos ficaram bloqueados. Para ligar depois, libere as notificações deste site nas configurações do navegador."));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(cfg.public_key) });
  await post({ acao: "inscrever", inscricao: sub.toJSON(), aparelho: navigator.userAgent.slice(0, 120) });
}

/**
 * Convite nos momentos certos (depois de marcar, ao confirmar o horário, pelo link
 * do lembrete): só aparece se os avisos ainda não estão ligados neste aparelho.
 * Sem login no portal, explica onde ligar. Nunca insiste: "Agora não" vale 14 dias.
 * @returns {Promise<boolean>} true se ligou
 */
export async function convidarParaAvisos({ momento = "", forcar = false } = {}) {
  if (!suportaAvisos() && !ehIphoneSemInstalar()) return false;
  try {
    if (!forcar && !podeConvidar(localStorage.getItem(CHAVE_RECUSA))) return false;
  } catch {}
  const cfg = await configServidor();
  if (!cfg.ativo) return false;
  const texto =
    momento === "marcou"
      ? t("Quer receber o lembrete deste horário direto no celular? É de graça e tem botão para confirmar.")
      : t("Receba os próximos lembretes direto no celular, de graça, com botão para confirmar.");
  if (ehIphoneSemInstalar()) {
    await perguntar({
      titulo: t("Avisos no celular"),
      texto: t("No iPhone: toque em Compartilhar e depois em Adicionar à Tela de Início. Abra o portal pelo ícone e ative os avisos."),
      opcoes: [{ valor: "ok", rotulo: t("Entendi"), principal: true }],
    });
    return false;
  }
  const reg = await navigator.serviceWorker.register("/sw.js").catch(() => null);
  if (!reg) return false;
  const atual = await reg.pushManager.getSubscription().catch(() => null);
  if (atual && Notification.permission === "granted") return false;
  if (!token()) {
    // Sem login (ex.: confirmou pelo link do lembrete): mostra onde ligar.
    const r = await perguntar({ titulo: t("Avisos no celular"), texto, opcoes: [{ valor: "entrar", rotulo: t("Entrar no portal e ligar"), principal: true }, { valor: null, rotulo: t("Agora não") }] });
    if (r === "entrar") {
      try { sessionStorage.setItem(CHAVE_CONVITE_LINK, "1"); } catch {}
      window.location.href = "/portal.html?avisos=1";
    } else {
      try { localStorage.setItem(CHAVE_RECUSA, String(Date.now())); } catch {}
    }
    return false;
  }
  const r = await perguntar({ titulo: t("Avisos no celular"), texto, opcoes: [{ valor: "ligar", rotulo: t("Receber avisos no celular"), principal: true }, { valor: null, rotulo: t("Agora não") }] });
  if (r !== "ligar") {
    try { localStorage.setItem(CHAVE_RECUSA, String(Date.now())); } catch {}
    return false;
  }
  try {
    await ligarNoAparelho(reg, cfg);
    return true;
  } catch (err) {
    await perguntar({ titulo: t("Avisos no celular"), texto: err?.message || t("Não foi possível ligar os avisos agora."), opcoes: [{ valor: "ok", rotulo: t("Entendi"), principal: true }] });
    return false;
  }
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
