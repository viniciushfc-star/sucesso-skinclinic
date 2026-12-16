import { getBase } from "./base-path.js";

let deferredPrompt = null;

export function initPwa() {
  if (typeof navigator?.serviceWorker !== "undefined") {
    const base = getBase();
    navigator.serviceWorker.register(base + "/sw.js?v=v7", { scope: base + "/" }).catch(() => {});
  }

  // Botão sempre à vista enquanto não está instalado: no iPhone o navegador nunca oferece sozinho.
  if (!jaInstalado()) showInstallButtons(true);

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    showInstallButtons(true);
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    showInstallButtons(false);
  });

  document.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("[data-pwa-install]");
    if (!btn) return;
    ev.preventDefault();
    if (!deferredPrompt) {
      alert("Para instalar no celular:\n\niPhone (Safari): toque em Compartilhar (quadrado com seta) → Adicionar à Tela de Início.\n\nAndroid (Chrome): toque nos 3 pontinhos ⋮ → Instalar app (ou Adicionar à tela inicial).");
      return;
    }
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => {});
    deferredPrompt = null;
    showInstallButtons(false);
  });
}

function jaInstalado() {
  try {
    return window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator?.standalone === true;
  } catch (_) {
    return false;
  }
}

function showInstallButtons(visible) {
  document.querySelectorAll("[data-pwa-install]").forEach((el) => {
    el.classList.toggle("hidden", !visible);
  });
}
