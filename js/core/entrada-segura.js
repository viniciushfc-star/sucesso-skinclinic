/**
 * Entrada segura na tela: pede o código das duas etapas e trava a tela parada.
 * Quem barra de verdade o acesso sem o código é o banco (exigir_duas_etapas) e o servidor (api-auth.js).
 */
import { supabase } from "./supabase.js";
import { redirect } from "./base-path.js";
import { hideLoader } from "../ui/loader.js";
import { situacaoParado, limparCodigo } from "../utils/entrada-segura.js";

const CHAVE_USO = "sc_ultimo_uso";
const CHAVE_PESSOAL = "sc_aparelho_pessoal";

const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (_) {} };
const lerDe = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };

export const aparelhoPessoal = () => lerDe(CHAVE_PESSOAL) === "1";
export const marcarAparelhoPessoal = (sim) => guardar(CHAVE_PESSOAL, sim ? "1" : null);
export const marcarUso = () => guardar(CHAVE_USO, String(Date.now()));
const situacao = () => situacaoParado(Date.now(), lerDe(CHAVE_USO), aparelhoPessoal());
export const paradoDemais = () => situacao() === "travar";

/* ---------- Cortina: cobre tudo e desliga o que está atrás ---------- */
const CSS = `
.sc-cortina{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;background:#0f5c62;overflow:auto}
.sc-cortina--leve{background:rgba(10,40,43,.6)}
.sc-cortina form{width:100%;max-width:360px;background:#fff;color:#1f2937;border-radius:16px;padding:24px;display:grid;gap:12px;box-sizing:border-box;box-shadow:0 12px 40px rgba(0,0,0,.25)}
.sc-cortina h2{margin:0;font-size:1.25rem;color:#0f5c62}
.sc-cortina p{margin:0;line-height:1.45;color:#374151}
.sc-cortina label{display:grid;gap:6px;font-weight:600;color:#1f2937}
.sc-cortina input{font-size:1.1rem;padding:12px;border:1px solid #9ca3af;border-radius:10px;background:#fff;color:#111827;width:100%;box-sizing:border-box}
.sc-cortina button{min-height:46px;border-radius:10px;border:0;background:#0f5c62;color:#fff;font-size:1rem;cursor:pointer;width:100%;margin:0}
.sc-cortina button[data-sair]{background:transparent;color:#0f5c62;text-decoration:underline}
.sc-cortina button:disabled{opacity:.6}
.sc-cortina .sc-cortina-erro{color:#b91c1c;min-height:1.2em}`;

/** html fixo do app; texto variável entra por textContent. Devolve { el, form, erro, fechar }. */
function abrirCortina(html, leve = false) {
  hideLoader();
  const el = document.createElement("div");
  el.className = `sc-cortina${leve ? " sc-cortina--leve" : ""}`;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.innerHTML = `<style>${CSS}</style><form novalidate>${html}</form>`;
  const presos = [...document.body.children].filter((x) => !x.inert);
  presos.forEach((x) => { x.inert = true; });
  document.body.appendChild(el);
  const form = el.querySelector("form");
  const erro = el.querySelector(".sc-cortina-erro");
  setTimeout(() => (el.querySelector("input") || el.querySelector("button"))?.focus(), 0);
  return {
    el,
    form,
    erro: (m) => { if (erro) erro.textContent = m || ""; },
    fechar: () => { el.remove(); presos.forEach((x) => { x.inert = false; }); },
  };
}

/** Sai só deste aparelho e volta para o login. */
async function sairDaqui(motivo) {
  const { sairDesteAparelho } = await import("./auth.js");
  await sairDesteAparelho();
  redirect(`/index.html${motivo ? `?motivo=${motivo}` : ""}`);
}

/* ---------- Duas etapas ---------- */
async function faltaCodigo() {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return !error && data?.nextLevel === "aal2" && data.currentLevel !== "aal2";
}

/** Tenta o código em cada aparelho cadastrado (a pessoa pode ter dois). */
async function conferirCodigo(code) {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  let ultimo = null;
  for (const f of data.totp || []) {
    const r = await supabase.auth.mfa.challengeAndVerify({ factorId: f.id, code });
    if (!r.error) return;
    ultimo = r.error;
    if (r.error.status === 429 || !r.error.status) break;
  }
  throw ultimo || new Error("sem aparelho");
}

export function mensagemDoCodigo(e) {
  if (e?.status === 429) return "Muitas tentativas. Espere um minuto e tente de novo.";
  if (!e?.status || e.status >= 500) return "Não consegui conferir agora. Veja a internet e tente de novo.";
  return "Código errado ou vencido. Digite o que aparece agora no aplicativo.";
}

let pedindo = null;
/** Só volta quando a pessoa digitou o código (ou quando a conta não usa duas etapas). */
export function exigirCodigo() {
  pedindo ??= (async () => {
    if (!(await faltaCodigo())) return;
    await new Promise((pronto) => {
      const c = abrirCortina(`
        <h2>Código de segurança</h2>
        <p>Abra o aplicativo autenticador no seu celular e digite os 6 números do SkinClinic.</p>
        <label>Código<input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label>
        <p class="sc-cortina-erro" role="alert"></p>
        <button type="submit">Entrar</button>
        <button type="button" data-sair>Sair e usar outra conta</button>
        <p>Perdeu o celular? Peça à administradora da clínica para desligar as duas etapas em Equipe.</p>`);
      const btn = c.form.querySelector("[type=submit]");
      c.form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const code = limparCodigo(c.form.codigo.value);
        if (!code) return c.erro("O código tem 6 números.");
        btn.disabled = true;
        c.erro("");
        try {
          await conferirCodigo(code);
          c.fechar();
          pronto();
        } catch (err) {
          c.erro(mensagemDoCodigo(err));
          c.form.codigo.value = "";
          c.form.codigo.focus();
        } finally {
          btn.disabled = false;
        }
      });
      c.form.querySelector("[data-sair]").onclick = () => sairDaqui();
    });
  })().finally(() => { pedindo = null; });
  return pedindo;
}

/* ---------- Tela parada ---------- */
let travada = false;
export const telaTravada = () => travada;

/**
 * Encerra a sessão deste aparelho e cobre a tela. O que estava aberto continua atrás:
 * a mesma pessoa digita a senha e segue de onde parou.
 */
export async function travarTela() {
  if (travada) return;
  travada = true;
  avisoAberto?.fechar();
  avisoAberto = null;
  const { data } = await supabase.auth.getSession();
  const user = data?.session?.user || ultimaPessoa;
  const email = user?.email || "";
  const temSenha = !user?.identities || user.identities.some((i) => i.provider === "email");
  const c = abrirCortina(`
    <h2>Tela travada</h2>
    <p>Ficou um tempo sem uso. ${temSenha ? "Digite sua senha para continuar de onde parou." : "Entre de novo com o Google."}</p>
    ${temSenha ? `<p><strong data-email></strong></p><input type="text" autocomplete="username" hidden>
    <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
    <p class="sc-cortina-erro" role="alert"></p>
    <button type="submit">Continuar</button>` : ""}
    <button type="button" data-sair>${temSenha ? "Entrar com outra conta" : "Ir para o login"}</button>`);
  if (temSenha) {
    c.el.querySelector("[data-email]").textContent = email;
    c.el.querySelector("[autocomplete=username]").value = email;
  }
  const abrir = async () => {
    marcarUso();
    await exigirCodigo();
    if (!travada) return;
    travada = false;
    c.fechar();
    inscricao?.data?.subscription?.unsubscribe();
  };
  // Outra aba já entrou com a mesma conta: esta abre junto.
  const inscricao = supabase.auth.onAuthStateChange((evento, s) => {
    if (evento === "SIGNED_IN" && s?.user?.id && s.user.id === user?.id) setTimeout(() => abrir().catch(() => {}), 0);
    else if (evento === "SIGNED_IN" && s?.user?.id) setTimeout(() => redirect("/dashboard.html"), 0);
  });
  c.form.querySelector("[data-sair]").onclick = () => sairDaqui();
  c.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = c.form.querySelector("[type=submit]");
    if (!btn || !c.form.senha.value) return;
    btn.disabled = true;
    c.erro("");
    const { error } = await supabase.auth.signInWithPassword({ email, password: c.form.senha.value });
    c.form.senha.value = "";
    btn.disabled = false;
    if (error) {
      c.erro(error.status === 429 ? "Muitas tentativas. Espere um minuto e tente de novo."
        : error.status && error.status < 500 ? "Senha incorreta. Tente de novo." : "Sem resposta agora. Veja a internet e tente de novo.");
      return;
    }
    await abrir();
  });
  await supabase.auth.signOut({ scope: "local" });
}

let avisoAberto = null;
let ultimaPessoa = null;

function conferirParado() {
  if (travada) return;
  const s = situacao();
  if (s === "travar") return void travarTela();
  if (s === "ok") {
    avisoAberto?.fechar();
    avisoAberto = null;
    return;
  }
  if (avisoAberto) return;
  avisoAberto = abrirCortina(`<h2>Você ainda está aí?</h2><p>A tela vai travar em menos de 1 minuto. Nada do que está aberto se perde.</p><button type="submit">Continuar</button>`, true);
  avisoAberto.form.addEventListener("submit", (e) => { e.preventDefault(); marcarUso(); conferirParado(); });
}

/** App aberto depois de muito tempo sem uso: sai antes de mostrar qualquer dado. */
export async function sairSeParado() {
  if (!paradoDemais()) return false;
  await sairDaqui("parado");
  return true;
}

export function vigiarTelaParada(user) {
  ultimaPessoa = user || null;
  marcarUso();
  let ultima = Date.now();
  const usou = () => {
    // Depois do limite, um toque não conta: primeiro trava.
    if (travada || avisoAberto || Date.now() - ultima < 10_000) return;
    if (paradoDemais()) return conferirParado();
    ultima = Date.now();
    marcarUso();
  };
  for (const ev of ["pointerdown", "keydown", "input", "scroll", "touchmove"]) document.addEventListener(ev, usou, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) conferirParado(); });
  setInterval(conferirParado, 10_000);
}
