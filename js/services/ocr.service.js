import { apiJson } from "../core/api-fetch.js";

/**
 * OCR: imagem → texto e (opcional) parse estruturado.
 */
export function lerNota(base64) {
  return apiJson("/api/ocr", {
    method: "POST",
    json: { imageBase64: base64 },
  });
}

export function parseTextoNota(texto) {
  return apiJson("/api/ocr", {
    method: "POST",
    json: { text: texto, parseOnly: true },
  });
}
