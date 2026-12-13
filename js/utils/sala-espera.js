/**
 * Sala de espera: minutos sentados e rótulo — sem WhatsApp automático.
 */

export function waitingMinutes(arrivedAt, startedAt, now = new Date()) {
  if (!arrivedAt) return 0;
  const start = new Date(arrivedAt).getTime();
  if (Number.isNaN(start)) return 0;
  const end = startedAt ? new Date(startedAt).getTime() : now.getTime();
  if (Number.isNaN(end) || end < start) return 0;
  return Math.floor((end - start) / 60000);
}

export function salaEsperaStatus(row, now = new Date()) {
  if (!row || row.item_type === "event") return { key: "evento", label: "Evento", minutes: 0 };
  if (row.started_at) {
    return { key: "atendimento", label: "Em atendimento", minutes: waitingMinutes(row.arrived_at, row.started_at, now) };
  }
  if (row.arrived_at) {
    const minutes = waitingMinutes(row.arrived_at, null, now);
    return { key: "sala", label: minutes ? `Na espera (${minutes} min)` : "Na espera", minutes };
  }
  return null;
}

/**
 * Uma ação no painel do horário. Sem WhatsApp automático.
 * @returns {{ primary: 'chegou'|'atendimento'|'baixa'|null, hint: string }}
 */
export function proximaAcaoDoHorario(row, { temBaixa = false, temRegistro = false } = {}) {
  if (!row || row.item_type === "event") {
    return { primary: null, hint: "" };
  }
  if (temBaixa || row.baixa_em) {
    return { primary: null, hint: "Baixa já registrada. Prontuário e financeiro estão no cadastro." };
  }
  // O que foi feito já está anotado: falta só receber (passo 2 do Finalizar atendimento).
  if (row.atendido_em || temRegistro) {
    return {
      primary: "pagamento",
      hint: "Atendido, aguardando pagamento.",
    };
  }
  const st = salaEsperaStatus(row);
  if (st?.key === "atendimento") {
    return {
      primary: "baixa",
      hint: "Em atendimento. Próximo: finalizar o atendimento (o que foi feito e o pagamento).",
    };
  }
  if (st?.key === "sala") {
    return {
      primary: "atendimento",
      hint: "Na espera. Quando chamar, marque em atendimento.",
    };
  }
  return {
    primary: "chegou",
    hint: "Marque quando a pessoa chegar.",
  };
}
