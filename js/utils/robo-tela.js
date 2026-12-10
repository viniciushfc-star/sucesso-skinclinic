/** Textos da tela do robô de atendimento (puros, testáveis). */

export function rotuloConversa(c, agora = new Date()) {
  if (c?.precisa_humano) return { texto: "Precisa da equipe", tipo: "erro" };
  if (c?.estado === "humano" && (!c.humano_ate || new Date(c.humano_ate) > agora)) return { texto: "Com a equipe", tipo: "espera" };
  return { texto: "Robô", tipo: "ok" };
}

export function textoUsoRobo(usadas, limite) {
  const u = Number(usadas) || 0;
  const l = Number(limite) || 0;
  if (l && u >= l) return `${u} de ${l} respostas usadas neste mês. Limite atingido: as novas mensagens vão direto para a equipe.`;
  return `${u} de ${l} respostas do robô usadas neste mês.`;
}
