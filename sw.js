/**
 * Service Worker mínimo para PWA SkinClinic.
 * Cache de primeiras cargas para uso offline leve; atualização em segundo plano.
 */
const CACHE_NAME = "skinclinic-v8";
const ASSETS = [
  "/",
  "/index.html",
  "/dashboard.html",
  "/js/css/style.css",
  /* CSS por tela (js/core/css-telas.js): mesma lista de TELAS_COM_CSS. */
  "/js/css/telas/agenda.css",
  "/js/css/telas/anamnese.css",
  "/js/css/telas/cliente-perfil.css",
  "/js/css/telas/clientes.css",
  "/js/css/telas/empresa.css",
  "/js/css/telas/estoque.css",
  "/js/css/telas/financeiro.css",
  "/js/css/telas/pedidos-profissionais.css",
  "/js/css/telas/procedimento.css",
  "/js/css/telas/team.css",
  "/js/core/supabase.js",
  "/js/core/auth.js",
  "/js/core/org.js",
  "/js/core/spa.js",
  "/js/core/bootstrap.js",
  "/js/ui/icones.js",
  "/js/ui/toast.js",
  "/js/ui/modal.js",
  "/manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const skipCache = /\/js\/(views|services|core|ui|utils)\//.test(url.pathname);
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (!skipCache && res.ok && (url.pathname.endsWith(".html") || url.pathname.endsWith(".css") || url.pathname.endsWith(".js"))) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => (skipCache ? Promise.reject() : caches.match(event.request)))
  );
});

/* Avisos no celular (portal da paciente). Ao tocar, abre o link do aviso. */
self.addEventListener("push", (event) => {
  let aviso = {};
  try {
    aviso = event.data ? event.data.json() : {};
  } catch (_) {
    aviso = { body: event.data ? event.data.text() : "" };
  }
  const titulo = aviso.title || "Sua clínica";
  event.waitUntil(
    self.registration.showNotification(titulo, {
      body: aviso.body || "Você tem um aviso da clínica.",
      tag: aviso.tag || "skinclinic",
      icon: "/assets/pwa-icon.svg",
      badge: "/assets/pwa-icon.svg",
      data: { url: aviso.url || "/portal.html" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const destino = new URL(event.notification.data?.url || "/portal.html", self.location.origin);
  if (destino.origin !== self.location.origin) return; // só abre páginas do próprio app
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((abertas) => {
      for (const c of abertas) {
        if (c.url.includes("/portal.html") && "focus" in c) {
          c.navigate(destino.href);
          return c.focus();
        }
      }
      return self.clients.openWindow(destino.href);
    })
  );
});
