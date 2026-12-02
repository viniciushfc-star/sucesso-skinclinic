/**
 * Fotos da análise de pele: tamanho de envio e avisos de qualidade (sem DOM).
 * Foto de celular tem 3–5 MB; duas assim passam do limite de envio da hospedagem
 * (~4,5 MB) e custam mais na IA. Reduzimos para no máximo 1600 px no lado maior.
 */

export const LADO_MAXIMO = 1600;
export const QUALIDADE_JPEG = 0.85;

/** Novo tamanho mantendo a proporção; não aumenta foto pequena. */
export function dimensoesReduzidas(largura, altura, max = LADO_MAXIMO) {
  const w = Math.max(1, Math.round(Number(largura) || 0));
  const h = Math.max(1, Math.round(Number(altura) || 0));
  const maior = Math.max(w, h);
  if (maior <= max) return { largura: w, altura: h };
  const f = max / maior;
  return { largura: Math.round(w * f), altura: Math.round(h * f) };
}

/** Brilho médio (0–255) de pixels RGBA, pela luminância percebida. */
export function brilhoMedio(pixels) {
  const n = Math.floor((pixels?.length || 0) / 4);
  if (!n) return 0;
  let soma = 0;
  for (let i = 0; i < n * 4; i += 4) {
    soma += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
  }
  return soma / n;
}

/** Avisos (não bloqueiam): foto escura, clara demais ou pequena. */
export function avisosFotoPele({ largura = 0, altura = 0, brilho = 128 } = {}) {
  const avisos = [];
  if (brilho < 70) avisos.push("A foto ficou escura. Tente de frente para uma janela, com luz do dia.");
  else if (brilho > 215) avisos.push("A foto ficou clara demais. Saia da luz direta do sol ou desligue o flash.");
  if (Math.min(largura, altura) < 500) avisos.push("A foto ficou pequena. Use a câmera do celular e chegue mais perto do rosto.");
  return avisos;
}

/** Dicas mostradas antes de tirar as fotos. */
export const DICAS_FOTO_PELE = [
  { titulo: "Luz do dia", texto: "De frente para uma janela. Sem flash e sem sol direto no rosto." },
  { titulo: "Rosto limpo", texto: "Sem maquiagem, sem filtro do celular e com o cabelo preso." },
  { titulo: "Altura certa", texto: "Celular na altura do rosto, a um braço de distância." },
  { titulo: "Lateral", texto: "Para a segunda foto, vire o rosto de lado, mostrando a bochecha." },
];
