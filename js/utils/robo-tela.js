/** Textos da tela do robô de atendimento (puros, testáveis). */

export function rotuloConversa(c, agora = new Date()) {
  if (c?.precisa_humano) return { texto: "Precisa da equipe", tipo: "erro" };
  if (c?.estado === "humano" && (!c.humano_ate || new Date(c.humano_ate) > agora)) return { texto: "Com a equipe", tipo: "espera" };
  return { texto: "Robô", tipo: "ok" };
}

/** 40 → "40 s"; 300 → "5 min"; 7200 → "2 h". */
export function duracaoCurta(seg) {
  if (seg == null) return "—";
  const s = Math.max(0, Math.round(Number(seg) || 0));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const h = Math.floor(s / 3600);
  if (h < 48) {
    const m = Math.round((s % 3600) / 60);
    return m && h < 10 && m < 60 ? `${h} h ${m} min` : `${h} h`;
  }
  return `${Math.floor(h / 24)} dias`;
}

export const MINUTOS_PARADA = 10;

/** Conversa sem resposta há mais de 10 minutos (null se não está parada). */
export function esperandoHa(c, agora = new Date()) {
  if (!c?.esperando_desde) return null;
  const seg = (agora - new Date(c.esperando_desde)) / 1000;
  return seg >= MINUTOS_PARADA * 60 ? duracaoCurta(seg) : null;
}

/** Quem espera há mais tempo vem primeiro; o resto segue a ordem original. */
export function ordenarConversas(lista = [], agora = new Date()) {
  const paradas = lista.filter((c) => esperandoHa(c, agora)).sort((a, b) => new Date(a.esperando_desde) - new Date(b.esperando_desde));
  return [...paradas, ...lista.filter((c) => !esperandoHa(c, agora))];
}

export function motivoLegivel(motivo) {
  const m = String(motivo || "");
  if (m.startsWith("cancelar:")) return "a paciente quer cancelar um horário";
  const conhecidos = {
    paciente_pediu: "a paciente pediu uma pessoa",
    urgencia_clinica: "parece urgência",
    limite_mensal: "o limite de respostas do mês acabou",
    ia_indisponivel: "a IA não respondeu",
    ia_pediu: "o robô não soube responder",
    resposta_vazia: "o robô não soube responder",
    vazia: "o robô não soube responder",
    fala_clinica: "é assunto de saúde",
    preco_fora_da_tabela: "o preço não está na tabela",
  };
  return conhecidos[m] || m;
}

export function textoUsoRobo(usadas, limite) {
  const u = Number(usadas) || 0;
  const l = Number(limite) || 0;
  if (l && u >= l) return `${u} de ${l} respostas usadas neste mês. Limite atingido: as novas mensagens vão direto para a equipe.`;
  return `${u} de ${l} respostas do robô usadas neste mês.`;
}
