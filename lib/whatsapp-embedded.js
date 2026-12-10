/**
 * Cadastro embutido da Meta (Embedded Signup): a clínica clica em
 * "Conectar com Facebook", escolhe/cria a conta e o número, e a Meta devolve
 * um código que o servidor troca pela chave da clínica. Ninguém copia ID nem chave.
 *
 * Exige (dono do SkinClinic): app na Meta aprovado como Tech Provider, com
 *   META_APP_ID, META_APP_SECRET e META_ES_CONFIG_ID (configuração do Embedded Signup).
 */
import { randomInt } from "node:crypto";
import { GRAPH } from "./whatsapp-clinica.js";
import { erroMetaPt } from "./whatsapp-erros.js";

export function cadastroEmbutidoLigado(env = process.env) {
  return !!(env.META_APP_ID && env.META_APP_SECRET && env.META_ES_CONFIG_ID);
}

/** O que o navegador precisa para abrir a janela da Meta (nada secreto). */
export function configPublica(env = process.env) {
  if (!cadastroEmbutidoLigado(env)) return { ligado: false };
  return { ligado: true, app_id: String(env.META_APP_ID), config_id: String(env.META_ES_CONFIG_ID), versao: "v21.0" };
}

async function graph(caminho, { token, method = "GET", body, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(`${GRAPH}/${caminho}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(erroMetaPt(json));
  return json;
}

/**
 * Conclui o cadastro: troca o código pela chave, inscreve o app na conta (para
 * receber as mensagens das pacientes) e registra o número.
 * O PIN de duas etapas é criado aqui e devolvido para ser guardado (cifrado).
 * @returns {{ token, phone_number_id, waba_id, pin, registrado }}
 */
export async function concluirCadastroEmbutido({ code, phone_number_id, waba_id, env = process.env, fetchImpl }) {
  if (!cadastroEmbutidoLigado(env)) throw new Error("O botão da Meta ainda não foi ligado no servidor.");
  const phone = String(phone_number_id || "").replace(/\D/g, "");
  const waba = String(waba_id || "").replace(/\D/g, "");
  if (!code || !phone || !waba) throw new Error("A janela da Meta fechou antes de terminar. Tente de novo e vá até o fim.");
  const q = new URLSearchParams({ client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, code: String(code) });
  const tok = await graph(`oauth/access_token?${q}`, { fetchImpl });
  const token = tok.access_token;
  if (!token) throw new Error("A Meta não devolveu a chave. Tente conectar de novo.");
  await graph(`${waba}/subscribed_apps`, { token, method: "POST", fetchImpl });
  const pin = String(randomInt(100000, 999999));
  let registrado = true;
  try {
    await graph(`${phone}/register`, { token, method: "POST", body: { messaging_product: "whatsapp", pin }, fetchImpl });
  } catch (e) {
    // Número já registrado (reconexão) ou registro pendente: segue, a tela avisa.
    console.warn("[whatsapp-embedded] register", e?.message || e);
    registrado = false;
  }
  return { token, phone_number_id: phone, waba_id: waba, pin: registrado ? pin : null, registrado };
}
