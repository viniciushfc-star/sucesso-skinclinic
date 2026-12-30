/** Entrada segura: regras puras (sem tela nem rede). */
export const MINUTO = 60_000;
/** Aparelho dividido (recepção): trava depois de 30 minutos sem uso. */
export const LIMITE_DIVIDIDO = 30 * MINUTO;
/** "Só eu uso este aparelho": 7 dias. */
export const LIMITE_PESSOAL = 7 * 24 * 60 * MINUTO;

/** "ok" | "aviso" (falta 1 minuto) | "travar". Sem horário guardado, ou relógio que voltou: ok. */
export function situacaoParado(agora, ultima, pessoal = false) {
  const u = Number(ultima);
  if (!u) return "ok";
  const parado = agora - u;
  const limite = pessoal ? LIMITE_PESSOAL : LIMITE_DIVIDIDO;
  if (parado >= limite) return "travar";
  return parado >= limite - MINUTO ? "aviso" : "ok";
}

/** Só os 6 números; null se não for um código. */
export function limparCodigo(v) {
  const s = String(v ?? "").replace(/\D/g, "");
  return s.length === 6 ? s : null;
}
