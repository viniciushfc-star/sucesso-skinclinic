/**
 * Topo do portal: regras puras (sem DOM) para logo, iniciais e WhatsApp da clínica.
 */

/** Telefone brasileiro em link do WhatsApp (55 + DDD + número). Inválido → "". */
export function linkWhatsApp(telefone) {
  let d = String(telefone || "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d.length >= 12 && d.length <= 13 ? `https://wa.me/${d}` : "";
}

/** Só https: o logo é um endereço digitado pela clínica. */
export function logoSeguro(url) {
  try {
    const u = new URL(String(url || ""));
    return u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}

/** Até duas iniciais do nome da clínica, ignorando "da", "de", "e". */
export function iniciaisClinica(nome) {
  const ignorar = new Set(["da", "de", "do", "das", "dos", "e"]);
  const partes = String(nome || "")
    .split(/\s+/)
    .filter((p) => p && !ignorar.has(p.toLowerCase()));
  return partes.slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "•";
}
