import { supabase } from "./supabase.js"
import { getBase, redirect, urlFor } from "./base-path.js"
import { userFacingError } from "./errors.js"
import { clearActiveOrg } from "./org.js"
import { clearRoleCache } from "../services/permissions.service.js"
import { exigirCodigo, paradoDemais, sairSeParado, telaTravada, travarTela } from "./entrada-segura.js"

export function authErrorMessage(err, fallback = "Não foi possível concluir. Tente de novo.") {
  return userFacingError(err, fallback)
}

function log(type, msg, data = null) {
  console[type](`[AUTH] ${msg}`, data || "")
}

/* ======================
   LOGIN COM EMAIL
====================== */

function pingLoginFail() {
  try {
    const url = `${getBase()}/api/obs-login-fail`
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {})
  } catch (_) {}
}

export async function loginEmail(email, password) {
  try {
    if (!email || !password) {
      throw new Error("Email e senha obrigatórios")
    }

    log("info", "Tentativa login", email)

    const { data, error } =
      await supabase.auth.signInWithPassword({
        email,
        password
      })

    if (error) throw error
    if (!data?.session?.user) {
      throw new Error("Sessão inválida")
    }

    /* ======================
       ✅ LOGIN BEM-SUCEDIDO
       (termina aqui)
    ====================== */
    log("info", "Login sucesso", data.session.user.email)

    return data.session.user

  } catch (err) {
    log("error", "Erro login", err)
    pingLoginFail()
    throw err
  }
}

/* ======================
   LOGIN COM GOOGLE
====================== */

export async function loginGoogle() {
  try {
    log("info", "Login Google iniciado")

    const { data, error } =
      await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth-callback.html`
        }
      })

    if (error) throw error
    return data

  } catch (err) {
    log("error", "Erro Google", err)
    throw err
  }
}


/* ======================
   REGISTER
====================== */

/** exigeCpf: no Brasil o CPF é obrigatório; fora dele o campo nem aparece. */
export async function registerEmail(name, cpf, email, password, { exigeCpf = true } = {}) {
  try {
    if (!name || (exigeCpf && !cpf) || !email || !password) {
      throw new Error("Campos obrigatórios")
    }

    const origin = typeof window !== "undefined" ? window.location.origin : ""
    const { data, error } =
      await supabase.auth.signUp({
        email: String(email).trim(),
        password,
        options: {
          data: { name: String(name).trim(), cpf: String(cpf || "").replace(/\D/g, "") },
          emailRedirectTo: origin ? `${origin}/auth-callback.html` : undefined,
        }
      })

    if (error) throw error

    const identities = data?.user?.identities
    if (data?.user && Array.isArray(identities) && identities.length === 0) {
      throw new Error("Este e-mail já tem conta. Entre com a senha ou use “Esqueci minha senha”.")
    }

    log("info", "Usuário criado", data.user?.id)
    return data

  } catch (err) {
    log("error", "Erro cadastro", err)
    throw err
  }
}

/* ======================
   RESET / SESSION
====================== */

export async function sendReset(email) {
  if (!email) throw new Error("Email obrigatório")

  const { error } = await supabase.auth.resetPasswordForEmail(
    email,
    { redirectTo: urlFor("/new-password.html") }
  )
  if (error) throw error
}

/** Mesma regra do Supabase Auth: 8+ caracteres, com letra e número. */
export function senhaForte(senha) {
  const s = String(senha || "")
  return s.length >= 8 && /[A-Za-z]/.test(s) && /[0-9]/.test(s)
}

export async function updatePassword(password) {
  if (!senhaForte(password)) {
    throw new Error("A senha precisa ter pelo menos 8 caracteres, com letras e números.")
  }

  const { data: sessionData } = await supabase.auth.getSession()
  if (!sessionData?.session) {
    throw new Error("Link expirado ou inválido. Volte em “Esqueci minha senha” e peça um link novo.")
  }

  // Com duas etapas ligadas, trocar a senha também pede o código.
  await exigirCodigo()
  const { error } = await supabase.auth.updateUser({ password: String(password) })
  if (error) throw error
}

export async function getSession() {
  const { data } = await supabase.auth.getSession()
  return data.session || null
}

/** Chaves de sessionStorage que guardam estado de navegação (perfil, edição, etc.). Limpar ao sair para não vazar entre usuários. */
const SESSION_KEYS_TO_CLEAR = [
  "clientePerfilId", "clientePerfilOpenEdit", "clientePerfilOpenTab", "clientePerfilAgendaId", "clientePerfilOrcamentoId",
  "profissionalPerfilId", "procedimentoEditId", "teamShowManage",
  "anamnese_client_id", "anamnese_agenda_id", "anamnese_procedimento", "anamnese_funcao_slug",
  "skincare_client_id", "skincare_from_profile", "skincare_protocol_id",
  "financeiro_open_tab", "precificacaoValorSimulador",
  "protocolo_analise_id", "calendario_paste_content",
];

export function clearSessionState() {
  if (typeof sessionStorage === "undefined") return;
  SESSION_KEYS_TO_CLEAR.forEach((key) => sessionStorage.removeItem(key));
  log("info", "Session state cleared");
}

export async function logout() {
  clearSessionState();
  clearActiveOrg();
  clearRoleCache();
  await supabase.auth.signOut();
  log("info", "Logout realizado");
}

/** Como o logout, mas os outros aparelhos da pessoa continuam abertos. */
export async function sairDesteAparelho() {
  clearSessionState();
  clearActiveOrg();
  clearRoleCache();
  await supabase.auth.signOut({ scope: "local" });
}
/* ======================
   PROTECT PAGE
====================== */

export async function protectPage() {
  const pathname = typeof window !== "undefined" ? window.location.pathname : ""
  const base = getBase()
  const isLoginPage =
    typeof window !== "undefined" &&
    (pathname === "/" || pathname === base || pathname === base + "/" ||
     pathname.endsWith("/index.html") || pathname === base + "/index.html");

  const { data, error } = await supabase.auth.getSession();

  if (error) {
    console.error("[AUTH] Erro ao verificar sessão", error);
    if (!isLoginPage) redirect("/index.html");
    return;
  }

  if (!data?.session) {
    if (!isLoginPage) {
      console.warn("[AUTH] Sessão inexistente, redirecionando para login");
      redirect("/index.html");
    }
    return;
  }

  // No login sem convite pendente, a pessoa vai entrar de novo: não pede nada aqui.
  if (isLoginPage && !window.location.hash) return;
  if (await sairSeParado()) return new Promise(() => {}); // a página está trocando
  await exigirCodigo();
}

/* ======================
   SESSÃO EXPIRADA / 401
====================== */

/**
 * Redireciona para login e limpa estado quando a sessão for invalidada
 * (ex.: token expirado, logout em outra aba). Chame uma vez no bootstrap do app.
 */
export function setupSessionExpiredRedirect() {
  function isLoginPage() {
    const pathname = typeof window !== "undefined" ? window.location.pathname : "";
    const base = getBase();
    return pathname === "/" || pathname === base || pathname === base + "/" ||
      pathname.endsWith("/index.html") || pathname === base + "/index.html";
  }
  supabase.auth.onAuthStateChange(function (event, session) {
    if (telaTravada()) return;
    // Outra aba travou por falta de uso: esta trava também, sem perder o que está aberto.
    if (event === "SIGNED_OUT" && !isLoginPage() && paradoDemais()) return void setTimeout(travarTela, 0);
    if (event === "SIGNED_OUT" || event === "TOKEN_REFRESH_FAILED") {
      clearSessionState();
      clearActiveOrg();
      clearRoleCache();
      if (!isLoginPage()) {
        log("warn", "Sessão encerrada ou expirada, redirecionando para login");
        redirect("/index.html");
      }
    }
  });
}

/**
 * Útil após uma chamada à API/Supabase: se o erro for 401 ou PGRST301 (JWT expirado),
 * redireciona para login. Use em serviços que fazem fetch direto (ex.: /api/*).
 */
export function redirectToLoginIfUnauthorized(error) {
  if (telaTravada()) return true;
  const code = error?.code || error?.status;
  const msg = String(error?.message || error?.error_description || "").toLowerCase();
  if (code === 401 || code === "401" || msg.includes("jwt") && (msg.includes("expired") || msg.includes("invalid"))) {
    clearSessionState();
    clearActiveOrg();
    clearRoleCache();
    if (typeof window !== "undefined" && !window.location.pathname.endsWith("index.html"))
      redirect("/index.html");
    return true;
  }
  return false;
}
