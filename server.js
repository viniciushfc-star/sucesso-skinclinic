/**
 * Servidor que serve o frontend estático e conecta as rotas da pasta api/.
 * Use: npm install && npm start
 * Configure as variáveis em .env (copie de .env.example).
 */

import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { corsOriginFor, isBlockedStaticPath, applyBrowserSecurityHeaders } from "./lib/http-security.js";
import { startApiObservation } from "./lib/observability.js";
import { enforceHttpRateLimit } from "./lib/http-rate-limit.js";
import { CRITICAL_API_ROUTES, healthPayload } from "./lib/api-health.js";
import { ApiAuthError, sendAuthError } from "./lib/api-auth.js";

export { CRITICAL_API_ROUTES, healthPayload };
export const apiRouteLoadErrors = [];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

// O aviso da Meta é conferido pela assinatura do corpo cru (X-Hub-Signature-256).
app.use(
  express.json({
    limit: "10mb",
    verify: (req, _res, buf) => {
      if (String(req.url || "").startsWith("/api/whatsapp-webhook")) req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));
// Áudio da consulta chega cru (sem base64) e só fica na memória até a transcrição.
app.use("/api/transcricao-consulta-audio", express.raw({ type: () => true, limit: "5mb" }));

/* CORS: allowlist. Origin não listada não recebe ACAO. */
app.use((req, res, next) => {
  const allowed = corsOriginFor(req.headers.origin);
  if (allowed) {
    res.setHeader("Access-Control-Allow-Origin", allowed);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Webhook-Secret, X-Webhook-Transactions-Secret, X-Cron-Secret");
  applyBrowserSecurityHeaders(res, req);
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

/* Saúde da API (rotas críticas quebradas → 503; Copilot/OCR não entram nesta lista) */
app.get("/api/health", (req, res) => {
  const { status, body } = healthPayload(apiRouteLoadErrors);
  return res.status(status).json(body);
});

/* Envolve handler async para capturar erros */
function wrap(handler) {
  return (req, res, next) => {
    if (!enforceHttpRateLimit(req, res)) return;
    const obs = startApiObservation(req, res);
    Promise.resolve(handler(req, res)).catch((err) => {
      obs.noteError(err);
      if (err instanceof ApiAuthError || err?.status === 401 || err?.status === 403 || err?.status === 400) {
        if (!res.headersSent) return sendAuthError(res, err);
        return;
      }
      console.error("[API]", err?.message || err);
      if (!res.headersSent) res.status(500).json({ error: "Erro interno" });
    });
  };
}

/**
 * import("./arquivo.js") com string LITERAL: o bundler da Vercel inclui o arquivo
 * na função. import(path.resolve(...)) é dinâmico e as rotas somem no deploy
 * (só /api/health, definido acima, continuava respondendo).
 */
async function useApi(method, pathName, load) {
  try {
    const mod = await load();
    const handler = mod.default;
    if (handler) app[method](pathName, wrap(handler));
    else {
      console.warn("[server] Rota sem export default:", pathName);
      if (CRITICAL_API_ROUTES.includes(pathName)) {
        apiRouteLoadErrors.push(`${pathName} sem export default`);
      }
    }
  } catch (e) {
    console.warn("[server] Rota não carregada:", pathName, e.message);
    if (CRITICAL_API_ROUTES.includes(pathName)) {
      apiRouteLoadErrors.push(`${pathName}: ${e.message}`);
    }
  }
}

let routesPromise;

async function registerRoutesOnce() {
  await useApi("post", "/api/copiloto", () => import("./routes/copiloto.js"));
  await useApi("post", "/api/preco", () => import("./routes/preco.js"));
  await useApi("post", "/api/marketing", () => import("./routes/marketing.js"));
  await useApi("post", "/api/ocr", () => import("./routes/ocr.js"));
  await useApi("post", "/api/lista-precos", () => import("./routes/lista-precos.js"));
  await useApi("post", "/api/estoque", () => import("./routes/estoque.js"));
  await useApi("post", "/api/estudo-caso-pergunta", () => import("./routes/estudo-caso-pergunta.js"));
  await useApi("post", "/api/estudo-caso-esclarecer", () => import("./routes/estudo-caso-esclarecer.js"));
  await useApi("post", "/api/discussao-caso", () => import("./routes/discussao-caso.js"));
  await useApi("post", "/api/protocolo", () => import("./routes/protocolo.js"));
  await useApi("post", "/api/injetaveis-revisao", () => import("./routes/injetaveis-revisao.js"));
  await useApi("post", "/api/pele", () => import("./routes/pele.js"));
  await useApi("post", "/api/skincare", () => import("./routes/skincare.js"));
  await useApi("post", "/api/skincare-ai", () => import("./routes/skincare.js"));
  await useApi("post", "/api/analise-pele", () => import("./routes/analise-pele.js"));
  await useApi("post", "/api/analise-pele-fotos", () => import("./routes/analise-pele-fotos.js"));
  await useApi("post", "/api/analise-pele-portal-list", () => import("./routes/analise-pele-portal-list.js"));
  await useApi("post", "/api/calendario-conteudo", () => import("./routes/calendario-conteudo.js"));
  await useApi("post", "/api/webhook-transacoes", () => import("./routes/webhook-transacoes.js"));
  await useApi("post", "/api/create-portal-session", () => import("./routes/create-portal-session.js"));
  await useApi("post", "/api/send-invite-email", () => import("./routes/send-invite-email.js"));
  await useApi("post", "/api/cadastro-foto", () => import("./routes/cadastro-foto.js"));
  await useApi("post", "/api/lembretes-auto", () => import("./routes/lembretes-auto.js"));
  await useApi("post", "/api/whatsapp-send", () => import("./routes/whatsapp-send.js"));
  await useApi("get", "/api/whatsapp-conexao", () => import("./routes/whatsapp-conexao.js"));
  await useApi("post", "/api/whatsapp-conexao", () => import("./routes/whatsapp-conexao.js"));
  await useApi("post", "/api/seguranca-equipe", () => import("./routes/seguranca-equipe.js"));
  await useApi("post", "/api/audit-log", () => import("./routes/audit-log.js"));
  await useApi("get", "/api/lembretes-auto", () => import("./routes/lembretes-auto.js"));
  await useApi("get", "/api/integracoes-status", () => import("./routes/integracoes-status.js"));
  await useApi("get", "/api/pagamento-app", () => import("./routes/pagamento-app.js"));
  await useApi("post", "/api/pagamento-app", () => import("./routes/pagamento-app.js"));
  await useApi("post", "/api/pagamento-webhook", () => import("./routes/pagamento-webhook.js"));
  await useApi("post", "/api/sinal-portal", () => import("./routes/sinal-portal.js"));
  await useApi("post", "/api/finalizar-atendimento", () => import("./routes/finalizar-atendimento.js"));
  await useApi("get", "/api/clube", () => import("./routes/clube.js"));
  await useApi("post", "/api/clube", () => import("./routes/clube.js"));
  await useApi("post", "/api/clube-portal", () => import("./routes/clube-portal.js"));
  await useApi("get", "/api/avaliacoes", () => import("./routes/avaliacoes.js"));
  await useApi("post", "/api/avaliacoes", () => import("./routes/avaliacoes.js"));
  await useApi("post", "/api/avaliacao-publica", () => import("./routes/avaliacao-publica.js"));
  await useApi("post", "/api/indicacao-publica", () => import("./routes/indicacao-publica.js"));
  await useApi("post", "/api/indicacao-portal", () => import("./routes/indicacao-portal.js"));
  await useApi("get", "/api/vale-presente", () => import("./routes/vale-presente.js"));
  await useApi("post", "/api/vale-presente", () => import("./routes/vale-presente.js"));
  await useApi("post", "/api/vale-publico", () => import("./routes/vale-publico.js"));
  await useApi("post", "/api/pedidos-profissionais", () => import("./routes/pedidos-profissionais.js"));
  await useApi("post", "/api/pedidos-portal", () => import("./routes/pedidos-portal.js"));
  await useApi("get", "/api/campanhas", () => import("./routes/campanhas.js"));
  await useApi("post", "/api/campanhas", () => import("./routes/campanhas.js"));
  await useApi("post", "/api/campanhas-portal", () => import("./routes/campanhas-portal.js"));
  await useApi("get", "/api/transcricao-consulta", () => import("./routes/transcricao-consulta.js"));
  await useApi("post", "/api/transcricao-consulta", () => import("./routes/transcricao-consulta.js"));
  await useApi("post", "/api/transcricao-consulta-audio", () => import("./routes/transcricao-consulta-audio.js"));
  await useApi("get", "/api/simulacao-resultado", () => import("./routes/simulacao-resultado.js"));
  await useApi("post", "/api/simulacao-resultado", () => import("./routes/simulacao-resultado.js"));
  await useApi("get", "/api/whatsapp-webhook", () => import("./routes/whatsapp-webhook.js"));
  await useApi("post", "/api/whatsapp-webhook", () => import("./routes/whatsapp-webhook.js"));
  await useApi("get", "/api/robo-atendimento", () => import("./routes/robo-atendimento.js"));
  await useApi("post", "/api/robo-atendimento", () => import("./routes/robo-atendimento.js"));
  await useApi("get", "/api/pagamento-conta", () => import("./routes/pagamento-conta.js"));
  await useApi("post", "/api/pagamento-conta", () => import("./routes/pagamento-conta.js"));
  await useApi("get", "/api/nfse", () => import("./routes/nfse.js"));
  await useApi("get", "/api/nfse-auto", () => import("./routes/nfse-auto.js"));
  await useApi("post", "/api/nfse", () => import("./routes/nfse.js"));
  await useApi("get", "/api/assinatura", () => import("./routes/assinatura.js"));
  await useApi("post", "/api/assinatura", () => import("./routes/assinatura.js"));
  await useApi("get", "/api/portal-push", () => import("./routes/portal-push.js"));
  await useApi("post", "/api/portal-push", () => import("./routes/portal-push.js"));
  await useApi("post", "/api/obs-login-fail", () => import("./routes/obs-login-fail.js"));
  await useApi("get", "/api/ops-summary", () => import("./routes/ops-summary.js"));
  await useApi("post", "/api/ops-summary", () => import("./routes/ops-summary.js"));
  await useApi("get", "/api/calendario-conteudo", () => import("./routes/calendario-conteudo.js"));
  await useApi("get", "/api/google-calendar/auth", () => import("./routes/google-calendar/auth.js"));
  await useApi("get", "/api/google-calendar/callback", () => import("./routes/google-calendar/callback.js"));
  await useApi("get", "/api/google-calendar/status", () => import("./routes/google-calendar/status.js"));
  await useApi("post", "/api/google-calendar/sync", () => import("./routes/google-calendar/sync.js"));
  await useApi("post", "/api/google-calendar/occupy", () => import("./routes/google-calendar/occupy.js"));
  await useApi("post", "/api/google-calendar/disconnect", () => import("./routes/google-calendar/disconnect.js"));
}

function registerRoutes() {
  if (!routesPromise) routesPromise = registerRoutesOnce();
  return routesPromise;
}

/* Servir arquivos estáticos (frontend). Bloqueia rotas/servidor/.env. */
app.use((req, res, next) => {
  if (req.method === "GET" && isBlockedStaticPath(req.path)) {
    return res.status(404).end();
  }
  next();
});
app.use(express.static(__dirname, { index: false, dotfiles: "deny" }));

/* Rewrites estilo serve.json para SPA */
app.get("/onboarding", (req, res) => res.sendFile(path.join(__dirname, "onboarding.html")));
app.get("/onboarding/*", (req, res) => res.sendFile(path.join(__dirname, "onboarding.html")));
app.get("/accept-invite", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/accept-invite/*", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/select-org", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/select-org/*", (req, res) => res.sendFile(path.join(__dirname, "index.html")));

app.get("/agendar", (req, res) => res.sendFile(path.join(__dirname, "agendar.html")));
app.get("/agendar.html", (req, res) => res.sendFile(path.join(__dirname, "agendar.html")));
app.get("/cadastro", (req, res) => res.sendFile(path.join(__dirname, "cadastro.html")));
app.get("/cadastro.html", (req, res) => res.sendFile(path.join(__dirname, "cadastro.html")));

app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/reset", (req, res) => res.sendFile(path.join(__dirname, "reset.html")));
app.get("/dashboard", (req, res) => res.sendFile(path.join(__dirname, "dashboard.html")));
app.get("/dashboard.html", (req, res) => res.sendFile(path.join(__dirname, "dashboard.html")));

/** Export para uso na Vercel (api/index.js). Em ambiente local, inicia o servidor. */
export { app, registerRoutes };

if (!process.env.VERCEL) {
  registerRoutes().then(() => {
    function tryListen(port, maxTries = 6) {
      const server = app.listen(port, () => {
        console.log("Servidor rodando em http://localhost:" + port);
        console.log("Frontend: http://localhost:" + port + "/dashboard.html");
        console.log("API saúde: http://localhost:" + port + "/api/health");
        if (!process.env.OPENAI_KEY) console.warn("OPENAI_KEY não definida: Copilot, Preço, Marketing etc. podem falhar.");
        if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) console.warn("Supabase não configurado: defina SUPABASE_URL e SUPABASE_SERVICE_KEY no .env");
        if (!process.env.SUPABASE_ANON_KEY) console.warn("SUPABASE_ANON_KEY não definida: link do portal do cliente pode falhar.");
      });
      server.on("error", (err) => {
        if (err.code === "EADDRINUSE" && maxTries > 1) {
          console.warn("Porta " + port + " em uso, tentando " + (port + 1) + "...");
          tryListen(port + 1, maxTries - 1);
        } else {
          console.error("Erro ao iniciar servidor:", err.message);
          process.exit(1);
        }
      });
    }
    tryListen(PORT);
  });
}
