/**
 * Sinal por Pix no agendamento: regras puras (sem banco e sem DOM).
 * Usadas pelo servidor (gerar o Pix) e pelas telas (mostrar e descontar na baixa).
 */

/** Menor Pix que a operadora aceita cobrar. */
export const SINAL_MINIMO = 5;

export const SINAL_PADRAO = Object.freeze({ sinal_ativo: false, sinal_percentual: 30, sinal_prazo_horas: 24 });

const arred = (v) => Math.round(Number(v) * 100) / 100;

/**
 * Valor do sinal. O valor fixo do procedimento vence a %.
 * Sem preço e sem valor fixo não há como calcular: devolve null.
 */
export function calcularSinal({ precoProcedimento, percentual = SINAL_PADRAO.sinal_percentual, valorFixo } = {}) {
  const preco = Number(precoProcedimento);
  const temPreco = Number.isFinite(preco) && preco > 0;
  const fixo = Number(valorFixo);
  let valor = null;
  if (Number.isFinite(fixo) && fixo > 0) valor = temPreco ? Math.min(fixo, preco) : fixo;
  else if (temPreco) {
    const pct = Math.min(100, Math.max(0, Number(percentual) || 0));
    if (pct <= 0) return null;
    valor = (preco * pct) / 100;
  }
  if (valor == null) return null;
  valor = arred(valor);
  if (valor < SINAL_MINIMO) {
    if (temPreco && preco < SINAL_MINIMO) return null;
    valor = SINAL_MINIMO;
  }
  return valor;
}

/** Início do horário em ms (data "AAAA-MM-DD" + hora "HH:MM", horário de Brasília). */
export function inicioDoHorario(data, hora) {
  if (!data) return null;
  const h = String(hora || "00:00").slice(0, 5);
  const t = Date.parse(`${String(data).slice(0, 10)}T${h}:00-03:00`);
  return Number.isFinite(t) ? t : null;
}

/**
 * Prazo para pagar: agora + horas configuradas, mas nunca depois de 2 h antes do horário
 * e nunca menos de 30 min a partir de agora.
 */
export function prazoDoSinal({ agora = new Date(), prazoHoras = SINAL_PADRAO.sinal_prazo_horas, data, hora } = {}) {
  const base = new Date(agora).getTime();
  let prazo = base + Math.max(1, Number(prazoHoras) || SINAL_PADRAO.sinal_prazo_horas) * 3600000;
  const inicio = inicioDoHorario(data, hora);
  if (inicio != null) prazo = Math.min(prazo, inicio - 2 * 3600000);
  prazo = Math.max(prazo, base + 30 * 60000);
  return new Date(prazo).toISOString();
}

/** Sinal pendente que passou do prazo (a clínica deve ser avisada; nada é cancelado). */
export function sinalVencido(ag, agora = new Date()) {
  if (!ag || ag.sinal_status !== "pendente" || !ag.sinal_prazo || ag.cancelled_at) return false;
  return Date.parse(ag.sinal_prazo) < new Date(agora).getTime();
}

const brl = (v) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;

/** Selo do sinal na agenda. null quando o horário não tem sinal. */
export function seloDoSinal(ag, agora = new Date()) {
  const st = ag?.sinal_status;
  if (!st) return null;
  const valor = ag.sinal_valor != null ? ` ${brl(ag.sinal_valor)}` : "";
  if (st === "pago") return { texto: `Sinal pago${valor}`, classe: "is-pago" };
  if (st === "sem_cpf") return { texto: "Sinal: falta o CPF", classe: "is-alerta" };
  if (st === "atrasado" || sinalVencido(ag, agora)) return { texto: `Sinal atrasado${valor}`, classe: "is-alerta" };
  return { texto: `Sinal pendente${valor}`, classe: "is-pendente" };
}

/** Entrada do financeiro que veio do sinal (não é a baixa do atendimento). */
export function ehEntradaDeSinal(row) {
  return String(row?.webhook_event_id || "").startsWith("sinal:");
}

/** Na baixa: o sinal pago já está no financeiro, então só o restante entra. */
export function restanteNaBaixa(valorTotal, sinalPago) {
  const total = Number(valorTotal) || 0;
  const sinal = Number(sinalPago) || 0;
  return arred(Math.max(0, total - sinal));
}

function dataBr(data) {
  const [a, m, d] = String(data || "").slice(0, 10).split("-");
  return a && m && d ? `${d}/${m}` : "";
}

/** Prazo do sinal em Brasília ("dd/mm, hh:mm"). Pix e WhatsApp oficial só existem no Brasil. */
export function prazoBr(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Mensagem com o Pix do sinal para a paciente. */
export function textoSinalParaPaciente({ nome, clinica, valor, copiaECola, data, hora, prazo }) {
  const primeiro = String(nome || "").trim().split(/\s+/)[0];
  const quando = data ? ` para ${dataBr(data)}${hora ? ` às ${String(hora).slice(0, 5)}` : ""}` : "";
  const ate = prazoBr(prazo);
  return [
    `${primeiro ? `Olá, ${primeiro}! ` : ""}Para garantir seu horário${quando}${clinica ? ` na ${clinica}` : ""}, o sinal é de ${brl(valor)}${ate ? `, até ${ate}` : ""}.`,
    "O valor é descontado no dia do atendimento.",
    "Copie o código abaixo e cole no app do seu banco, na opção Pix Copia e Cola:",
    "",
    copiaECola,
  ].join("\n");
}

export { cpfValido } from "./cadastro-publico.js";
