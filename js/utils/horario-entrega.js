/**
 * Horário em que a profissional pode receber a entrega.
 * O motoqueiro da clínica fica na rua até as 22h: nada passa disso.
 */
export const PRIMEIRA_HORA = 8;
export const ULTIMA_HORA = 22;

const FORMATO = /^das (\d{1,2})h às (\d{1,2})h$/;

/** Texto do horário → [de, até], ou null se não vale. */
export function lerHorario(texto) {
  const m = FORMATO.exec(String(texto ?? "").trim());
  const [de, ate] = m ? [Number(m[1]), Number(m[2])] : [];
  return m && de >= PRIMEIRA_HORA && ate <= ULTIMA_HORA && de < ate ? [de, ate] : null;
}

export const textoHorario = (de, ate) => `das ${Number(de)}h às ${Number(ate)}h`;

/** O horário vai na primeira linha do recado do pedido: assim fica guardado como foi pedido. */
export const juntarHorario = (horario, recado) => [`Entregar ${horario}.`, recado].filter(Boolean).join("\n");

/** Recado gravado → { horario, recado }. Pedido antigo, sem horário, volta inteiro em recado. */
export function separarHorario(observacao) {
  const [linha, ...resto] = String(observacao ?? "").split("\n");
  const h = /^Entregar (.+)\.$/.exec(linha)?.[1];
  return lerHorario(h) ? { horario: h, recado: resto.join("\n") } : { horario: "", recado: String(observacao ?? "") };
}

/** Dois campos "Das" e "Até" com horas cheias. */
export function camposHorario(texto, prefixo) {
  const [de, ate] = lerHorario(texto) || [PRIMEIRA_HORA, ULTIMA_HORA];
  const opcoes = (i, f, atual) => Array.from({ length: f - i + 1 }, (_, n) => `<option value="${i + n}"${i + n === atual ? " selected" : ""}>${i + n}h</option>`).join("");
  return `<div class="pd-horario"><div><label for="${prefixo}De">Das</label><select id="${prefixo}De" name="receber_de">${opcoes(PRIMEIRA_HORA, ULTIMA_HORA - 1, de)}</select></div>
    <div><label for="${prefixo}Ate">Até</label><select id="${prefixo}Ate" name="receber_ate">${opcoes(PRIMEIRA_HORA + 1, ULTIMA_HORA, ate)}</select></div></div>`;
}
