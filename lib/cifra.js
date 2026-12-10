/**
 * Cifra de segredos guardados no banco (chave do Asaas da clínica etc.).
 * AES-256-GCM com SEGREDOS_KEY (ou, se ainda não existir, WHATSAPP_TOKEN_KEY).
 * Só no servidor: o navegador nunca recebe o segredo.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function chave(env = process.env) {
  const s = String(env.SEGREDOS_KEY || env.WHATSAPP_TOKEN_KEY || "");
  if (s.length < 16) throw new Error("Falta SEGREDOS_KEY no servidor (mínimo 16 caracteres).");
  return createHash("sha256").update(s).digest();
}

export function cifrar(texto, env) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(env), iv);
  const dados = Buffer.concat([c.update(String(texto), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), dados.toString("base64")].join(":");
}

export function decifrar(cifrado, env) {
  const [v, iv, tag, dados] = String(cifrado || "").split(":");
  if (v !== "v1" || !iv || !tag || !dados) throw new Error("Segredo em formato desconhecido.");
  const d = createDecipheriv("aes-256-gcm", chave(env), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(dados, "base64")), d.final()]).toString("utf8");
}
