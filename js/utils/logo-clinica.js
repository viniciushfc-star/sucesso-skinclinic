/**
 * Logo da clínica: tamanho de envio e endereço sem cache velho (sem DOM).
 */
import { dimensoesReduzidas } from "./foto-pele.js";

export const LOGO_LADO_MAXIMO = 512;
export const LOGO_TAMANHO_MAXIMO = 8 * 1024 * 1024; // arquivo original aceito até 8 MB

/** Tamanho final do logo (no máximo 512 px no lado maior, sem aumentar). */
export function tamanhoLogo(largura, altura) {
  return dimensoesReduzidas(largura, altura, LOGO_LADO_MAXIMO);
}

/** SVG vai como está (já é leve e não perde qualidade). */
export function logoEhVetor(tipo) {
  return String(tipo || "").toLowerCase() === "image/svg+xml";
}

/** O arquivo no Storage tem sempre o mesmo nome; ?v= força o navegador a buscar o novo. */
export function urlLogoComVersao(url, agora = Date.now()) {
  if (!url) return "";
  const base = String(url).split("?")[0];
  return `${base}?v=${agora}`;
}
