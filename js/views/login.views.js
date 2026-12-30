/* =========================
   IMPORTS
========================= */
import { icone } from "../ui/icones.js";
import { loginEmail, loginGoogle, registerEmail, authErrorMessage, senhaForte }
  from "../core/auth.js";

import { bootstrapAfterLogin }
  from "../core/bootstrap.js";

import { clearActiveOrg }
  from "../core/org.js";

import { redirect }
  from "../core/base-path.js";

import { aparelhoPessoal, marcarAparelhoPessoal }
  from "../core/entrada-segura.js";

import { toast, toastErro } 
  from "../ui/toast.js";

import { showLoader, hideLoader }
  from "../ui/loader.js";

import { bindCpfMask }
  from "../utils/input-masks.js";

import { recursoDisponivel }
  from "../core/regiao.js";

import { t }
  from "../i18n/index.js";

/* =========================
   ELEMENTOS
========================= */
const formLogin = document.getElementById("loginForm");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");

const btnRegister = document.getElementById("registerBtn");
const btnGoogle = document.getElementById("btnGoogle");

const modal = document.getElementById("registerModal");
const closeBtn = document.getElementById("closeModal");

const formRegister = document.getElementById("registerForm");
const nameInput = document.getElementById("name");
const cpfInput = document.getElementById("cpf");
const regEmailInput = document.getElementById("registerEmail");
const regPasswordInput = document.getElementById("registerPassword");
const regConfirmInput = document.getElementById("confirmPassword");

/* =========================
   INIT
========================= */
let loginInitDone = false;

function init() {
  if (loginInitDone) return;
  loginInitDone = true;
  if (modal) modal.classList.add("hidden");
  bindLogin();
  bindRegister();
  bindGoogle();
  bindPasswordToggles();
  bindKeyboardSafeArea();
  bindCpfMask(cpfInput);
  const pessoal = document.getElementById("aparelhoPessoal");
  if (pessoal) {
    pessoal.checked = aparelhoPessoal();
    pessoal.addEventListener("change", () => marcarAparelhoPessoal(pessoal.checked));
  }
  if (new URLSearchParams(location.search).get("motivo") === "parado") toast("Você saiu porque o app ficou um tempo sem uso. Entre de novo.");
  if (btnRegister) btnRegister.addEventListener("click", () => modal?.classList.remove("hidden"));
  if (closeBtn) closeBtn.addEventListener("click", () => modal?.classList.add("hidden"));
}

/** Mantém o campo visível quando o teclado do celular abre. */
function bindKeyboardSafeArea() {
  const vv = window.visualViewport;
  const apply = () => {
    const keyboard = vv
      ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      : 0;
    document.documentElement.style.setProperty("--sc-vv-offset", `${keyboard}px`);
    const el = document.activeElement;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) {
      try {
        el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
      } catch (_) {
        el.scrollIntoView(true);
      }
    }
  };
  if (vv) {
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
  }
  document.addEventListener("focusin", () => setTimeout(apply, 80));
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

/** Botão olho: mostrar/ocultar senha */
function bindPasswordToggles() {
  const pairs = [
    { inputId: "password", btnId: "togglePasswordLogin" },
    { inputId: "registerPassword", btnId: "togglePasswordRegister" },
    { inputId: "confirmPassword", btnId: "togglePasswordConfirm" },
  ];
  pairs.forEach(({ inputId, btnId }) => {
    const input = document.getElementById(inputId);
    const btn = document.getElementById(btnId);
    if (!input || !btn) return;
    btn.type = "button";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isPassword = input.type === "password";
      input.type = isPassword ? "text" : "password";
      input.focus();
      btn.setAttribute("aria-label", t(isPassword ? "Ocultar senha" : "Mostrar senha"));
      btn.setAttribute("title", t(isPassword ? "Ocultar senha" : "Mostrar senha"));
      btn.innerHTML = icone(isPassword ? "olho-fechado" : "olho", { tamanho: 20 });
    });
  });
}

/* =========================
   LOGIN
========================= */
function bindLogin() {
  if (!formLogin) return;

  formLogin.addEventListener("submit", async (e) => {
    e.preventDefault();

    try {
      showLoader();

      const data = await loginEmail(
        emailInput.value,
        passwordInput.value
      );

      if (!data) {
         throw new Error("Falha ao autenticar usuário");
       }

      clearActiveOrg();
      const result = await bootstrapAfterLogin();

      if (result.next === "dashboard" || result.next === "agenda") {
        redirect("/dashboard.html");
        return;
      }

      if (result.next === "onboarding") {
        clearActiveOrg();
        redirect("/onboarding.html");
        return;
      }

      if (result.next === "accept-invite") {
        redirect("/index.html#accept-invite");
        return;
      }

      toast("Estado de usuário inválido");

    } catch (err) {
      console.error("[LOGIN]", err);
      const msg = String(err?.message || err?.error_description || err?.msg || "Erro ao entrar").trim();
      if (msg.includes("Email not confirmed") || String(err?.message || "").includes("email_not_confirmed")) {
        toast("Confirme seu e-mail. Verifique a caixa de entrada (e o spam) e clique no link enviado no cadastro.", "error");
      } else if (msg.includes("Invalid login credentials") || msg.includes("invalid_credentials") || msg.toLowerCase().includes("invalid")) {
        toast("E-mail ou senha incorretos. Tente novamente ou use \"Esqueci minha senha\".", "error");
      } else {
        toastErro(err, "Erro ao entrar. Tente novamente.", "error");
      }
    } finally {
      hideLoader();
    }
  });
}

/* =========================
   CADASTRO
========================= */
function bindRegister() {
  if (!formRegister) return;

  formRegister.addEventListener("submit", async (e) => {
    e.preventDefault();

    const msgEl = document.getElementById("registerMsg");
    if (msgEl) {
      msgEl.textContent = "";
      msgEl.style.color = "";
    }

    try {
      showLoader();

      const pass = (regPasswordInput.value || "").trim();
      const confirm = (regConfirmInput.value || "").trim();
      if (pass !== confirm) {
        throw new Error("Senhas não conferem");
      }
      if (!senhaForte(pass)) {
        throw new Error("A senha precisa ter pelo menos 8 caracteres, com letras e números.");
      }

      const exigeCpf = recursoDisponivel("cpf");
      const created = await registerEmail(
        nameInput.value,
        exigeCpf ? cpfInput.value : "",
        regEmailInput.value,
        pass,
        { exigeCpf }
      );

      if (created?.session) {
        clearActiveOrg();
        toast("Conta criada. Agora dê um nome à clínica.", "success");
        redirect("/onboarding.html");
        return;
      }

      const ok = "Conta criada. Confirme o e-mail (e o spam) e entre de novo — em seguida criamos a clínica.";
      toast(ok, "success", 6000);
      if (msgEl) {
        msgEl.style.color = "#15803d";
        msgEl.textContent = ok;
      }
      if (emailInput && regEmailInput) emailInput.value = regEmailInput.value;
      modal.classList.add("hidden");

    } catch (err) {
      console.error("[REGISTER]", err);
      const msg = authErrorMessage(err, "Não foi possível criar a conta.");
      toast(msg, "error", 8000);
      if (msgEl) {
        msgEl.style.color = "#b91c1c";
        msgEl.textContent = msg;
      }
    } finally {
      hideLoader();
    }
  });
}

/* =========================
   GOOGLE
========================= */
function bindGoogle() {
  if (!btnGoogle) return;

  btnGoogle.onclick = async () => {
    try {
      await loginGoogle();
    } catch (err) {
      console.error("[GOOGLE]", err);
      toast(authErrorMessage(err, "Não foi possível conectar com o Google."), "error");
    }
  };
}
