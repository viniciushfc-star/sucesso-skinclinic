/**
 * Tela Hoje por função (a dona escolheu "por função" entre 3 layouts): regras puras.
 * Sem DOM e sem Supabase, para o teste ler direto.
 *
 * - dona e gestora (e qualquer função desconhecida) → "painel": números, "Precisa de você", próximos horários
 * - recepção → "lista": o dia como tarefas marcáveis, abas Agora / Hoje / Amanhã
 * - profissional → "linha": atendendo agora + linha do tempo só com os horários dela
 *
 * Tudo sai dos dados que a tela Hoje já carrega (agenda do dia, cockpit, primeiro dia).
 * Nenhuma consulta a mais ao banco.
 */
import { funcaoDoPapel } from "./menu-funcao.js";
import { salaEsperaStatus } from "./sala-espera.js";

export const LAYOUTS = Object.freeze(["painel", "lista", "linha"]);

/** Papel gravado no banco → layout da tela Hoje. Desconhecido → painel. */
export function layoutDaFuncao(papel) {
  const f = funcaoDoPapel(papel);
  if (f === "recepcao") return "lista";
  if (f === "profissional") return "linha";
  return "painel";
}

/* ---------- ajudantes ---------- */

export function horaDe(a) {
  const s = String(a?.hora || "");
  return /^\d{2}:\d{2}/.test(s) ? s.slice(0, 5) : "";
}

/** "HH:MM" de um Date. */
export function hhmm(d = new Date()) {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Soma minutos a "HH:MM" (sem passar da meia-noite). */
export function somarMinutos(h, min) {
  const m = /^(\d{2}):(\d{2})/.exec(String(h || ""));
  if (!m) return "";
  const total = Math.max(0, Math.min(23 * 60 + 59, Number(m[1]) * 60 + Number(m[2]) + Number(min || 0)));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function ehEvento(a) {
  return a?.item_type === "event";
}

export function nomeDoHorario(a) {
  if (ehEvento(a)) return a.event_title || "Evento";
  const c = a?.clients || a?.clientes || {};
  return c.name || c.nome || "—";
}

export function procDoHorario(a) {
  if (ehEvento(a)) return a.event_type || "";
  return a?.procedimento || "Agendamento";
}

export function clienteIdDe(a) {
  return a?.client_id || a?.cliente_id || null;
}

/** Atendimento concluído (baixa feita). */
export function concluido(a) {
  return String(a?.status || "").toLowerCase() === "released" || !!a?.baixa_em;
}

/** Horários de verdade do dia: sem eventos e sem cancelados, em ordem de hora. */
export function horariosDoDia(appointments) {
  return (appointments || [])
    .filter((a) => a && !ehEvento(a) && !a.cancelled_at && String(a.status || "").toLowerCase() !== "cancelled")
    .slice()
    .sort((x, y) => horaDe(x).localeCompare(horaDe(y)));
}

/**
 * Status de um horário para o selo: { key, label }.
 * key: feito | atendimento | sala | ok | atraso | espera
 */
export function statusDoHorario(a, agora = hhmm(), agoraDate = new Date()) {
  if (concluido(a)) return { key: "feito", label: "Concluída" };
  if (a?.atendido_em) return { key: "sala", label: "Falta receber" };
  const espera = salaEsperaStatus(a, agoraDate);
  if (espera && espera.key === "atendimento") return { key: "atendimento", label: "Em atendimento" };
  if (espera && espera.key === "sala") return { key: "sala", label: "Na espera" };
  const st = String(a?.status || "").toLowerCase();
  if (st === "confirmed" || a?.confirmed_at) return { key: "ok", label: "Confirmada" };
  const h = horaDe(a);
  if (h && h < agora) return { key: "atraso", label: "Atraso" };
  return { key: "espera", label: "Aguardando" };
}

/* ---------- painel (dona e gestora) ---------- */

/**
 * Os três números do topo. "A receber hoje" só para quem vê o financeiro.
 * @param {{hojeCount?:number, confirmados?:number, previsto?:number, recebido?:number}} kpis
 */
export function numerosDoPainel(kpis = {}, { podeVerFinanceiro = false } = {}) {
  const k = kpis || {};
  const lista = [
    { id: "hoje", valor: Number(k.hojeCount) || 0, rotulo: "atendimentos hoje", tipo: "numero" },
    { id: "confirmados", valor: Number(k.confirmados) || 0, rotulo: "confirmados", tipo: "numero" },
  ];
  if (podeVerFinanceiro) {
    const aReceber = Math.max(0, (Number(k.previsto) || 0) - (Number(k.recebido) || 0));
    lista.push({ id: "receber", valor: aReceber, rotulo: "a receber hoje", tipo: "dinheiro" });
  }
  return lista;
}

/** Pix de sinal esperando pagamento: quantos, quanto e o primeiro (para abrir na agenda). */
export function resumoPixPendentes(linhas = []) {
  const lista = (Array.isArray(linhas) ? linhas : []).filter(
    (a) => a && (a.sinal_status === "pendente" || a.sinal_status === "atrasado") && !a.cancelled_at
  );
  const valor = Math.round(lista.reduce((s, a) => s + (Number(a.sinal_valor) || 0), 0) * 100) / 100;
  const primeiro = lista[0] ? { id: lista[0].id, data: String(lista[0].data || "").slice(0, 10) } : null;
  return { n: lista.length, valor, primeiro };
}

const reais = (v) => `R$ ${(Number(v) || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;

/** Cartão "N Pix esperando pagamento — R$ X". Valor só para quem vê o financeiro. null quando N = 0. */
export function cartaoPixPendente(pix, { podeVerFinanceiro = false } = {}) {
  const n = Number(pix?.n) || 0;
  if (n <= 0) return null;
  const base = `${n} Pix esperando pagamento`;
  const titulo = podeVerFinanceiro && Number(pix.valor) > 0 ? `${base} — ${reais(pix.valor)}` : base;
  const p = pix.primeiro || {};
  return {
    id: "pix-pendente",
    titulo,
    acao: n === 1 ? "Ver o horário" : "Ver na agenda",
    icone: "dinheiro",
    view: "agenda",
    hojeAcao: "abrir",
    // Um só: abre o horário (com "Ver Pix do sinal"). Vários: a agenda no dia do primeiro.
    data: { id: n === 1 ? p.id || "" : "", data: p.data || "" },
  };
}

/** Ícone de linha de cada tema do cockpit (nomes de js/ui/icones.js). */
const ICONE_DO_TEMA = Object.freeze({
  atraso: "relogio",
  contas: "cartao",
  receber_atrasado: "dinheiro",
  pele: "microscopio",
  contrato: "documento",
  portal_irritou: "alerta",
  portal_pedido: "caixa",
  portal_recado: "mensagem",
  estoque_pendencias: "caixa",
  margem: "grafico",
  inativos: "coracao",
  espera: "relogio",
  radar: "coracao",
});

/** Temas que só fazem sentido para quem vê o financeiro. */
const TEMAS_FINANCEIROS = new Set(["contas", "receber_atrasado", "margem"]);

/**
 * Cartões de "Precisa de você", em ordem: confirmar amanhã, primeiro dia, e os avisos
 * que o cockpit já calcula (cobrança atrasada, pacientes sumidas → Chamar de volta…).
 * @returns {Array<{id:string, titulo:string, acao:string, icone:string, view:string, data?:object}>}
 */
export function cartoesPrecisaDeVoce({
  lembretesAmanha = [],
  atencao = [],
  oportunidades = [],
  proximoPasso = null,
  podeVerFinanceiro = false,
  pixPendentes = null,
  limite = 6,
} = {}) {
  const cartoes = [];
  const pix = cartaoPixPendente(pixPendentes, { podeVerFinanceiro });
  const n = (lembretesAmanha || []).length;
  if (n > 0) {
    cartoes.push({
      id: "confirmar-amanha",
      titulo: n === 1 ? "Confirmar 1 horário de amanhã" : `Confirmar ${n} horários de amanhã`,
      acao: "Mandar lembrete",
      icone: "whatsapp",
      view: "agenda",
      data: { agendaAmanha: "1" },
    });
  }
  if (pix) cartoes.push(pix);
  if (proximoPasso && proximoPasso.view) {
    cartoes.push({
      id: "primeiro-dia",
      titulo: proximoPasso.label || "Próximo passo do primeiro dia",
      acao: "Fazer agora",
      icone: "check",
      view: proximoPasso.view,
      data: proximoPasso.openPlanos ? { openPlanos: "1" } : undefined,
    });
  }
  const vistos = new Set();
  for (const c of [...(atencao || []), ...(oportunidades || [])]) {
    if (!c || !c.title) continue;
    const tema = c.theme || "outro";
    if (!podeVerFinanceiro && TEMAS_FINANCEIROS.has(tema)) continue;
    const chave = `${tema}:${c.title}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const data = {};
    if (tema === "radar") data.crmSection = "radar";
    if (tema === "espera") data.crmSection = "espera";
    if (c.financeiroTab) data.financeiroTab = c.financeiroTab;
    cartoes.push({
      id: `aviso-${tema}`,
      titulo: c.title,
      acao: c.action || (tema === "inativos" ? "Chamar de volta" : "Ver"),
      icone: ICONE_DO_TEMA[tema] || "alerta",
      view: c.view || "dashboard",
      data: Object.keys(data).length ? data : undefined,
    });
  }
  return cartoes.slice(0, Math.max(0, limite));
}

/** Próximos horários (ainda não concluídos), a partir de agora menos 30 min. */
export function proximosHorarios(appointments, { agora = hhmm(), agoraDate = new Date(), limite = 5 } = {}) {
  const desde = somarMinutos(agora, -30);
  return horariosDoDia(appointments)
    .filter((a) => !concluido(a))
    .filter((a) => {
      const h = horaDe(a);
      const st = salaEsperaStatus(a, agoraDate);
      return !h || h >= desde || !!st || !!a.atendido_em;
    })
    .slice(0, limite)
    .map((a) => ({
      id: a.id,
      hora: horaDe(a) || "—",
      nome: nomeDoHorario(a),
      proc: procDoHorario(a),
      status: statusDoHorario(a, agora, agoraDate),
      data: String(a.data || "").slice(0, 10),
    }));
}

/* ---------- lista do que fazer (recepção) ---------- */

/** Chave do localStorage com as tarefas marcadas (por dia e pessoa). */
export function chaveTarefasFeitas(userId, dataIso) {
  return `sc_hoje_feitas:${userId || "anon"}:${String(dataIso || "").slice(0, 10)}`;
}

/** Lê a lista guardada (texto JSON) com segurança. */
export function lerFeitas(texto) {
  try {
    const v = JSON.parse(texto || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Marca/desmarca uma tarefa na lista guardada. */
export function alternarFeita(feitas, id) {
  const s = new Set(feitas || []);
  if (s.has(id)) s.delete(id);
  else s.add(id);
  return [...s];
}

/**
 * Tarefas da recepção.
 * Cada tarefa: { id, titulo, detalhe, hora, feita, acao, agendaId?, clientId? }
 * acao: "chegou" (marca a chegada, a mesma ação da sala de espera) | "finalizar" (abre a finalização)
 *     | "mensagens" | "amanha" (abre a agenda de amanhã) | "caixa" (fechar o dia) | "marcar" (só guarda no aparelho)
 * aba: "agora" | "hoje" | "amanha"
 */
export function tarefasRecepcao({
  appointments = [],
  lembretesAmanha = [],
  recados = 0,
  feitas = [],
  caixaFechado = false,
  temMovimento = false,
  aba = "hoje",
  agora = hhmm(),
  agoraDate = new Date(),
} = {}) {
  const feitasSet = new Set(feitas || []);
  if (aba === "amanha") {
    const lista = (lembretesAmanha || []).map((x, i) => {
      const id = `amanha:${x.hora || ""}:${x.nome || i}`;
      return {
        id,
        titulo: `Confirmar ${x.nome || "—"}`,
        detalhe: x.hora ? `${x.hora} · amanhã` : "amanhã",
        hora: x.hora || "",
        feita: feitasSet.has(id),
        acao: "amanha",
      };
    });
    return lista;
  }

  const tarefas = [];
  for (const a of horariosDoDia(appointments)) {
    const h = horaDe(a);
    const nome = nomeDoHorario(a);
    const proc = procDoHorario(a);
    const chegou = !!(a.arrived_at || a.started_at || a.atendido_em || concluido(a));
    tarefas.push({
      id: `receber:${a.id}`,
      titulo: `Receber ${nome}`,
      detalhe: [h, proc].filter(Boolean).join(" · "),
      hora: h,
      feita: chegou,
      acao: "chegou",
      agendaId: a.id,
      clientId: clienteIdDe(a),
      data: String(a.data || "").slice(0, 10),
    });
    tarefas.push({
      id: `atender:${a.id}`,
      titulo: `Atender ${nome} · ${proc}`,
      detalhe: a.atendido_em && !concluido(a) ? `${h} · falta receber o pagamento` : [h, statusDoHorario(a, agora, agoraDate).label].filter(Boolean).join(" · "),
      hora: h,
      feita: concluido(a),
      acao: "finalizar",
      agendaId: a.id,
      clientId: clienteIdDe(a),
      data: String(a.data || "").slice(0, 10),
    });
  }
  const nRec = Number(recados) || 0;
  if (nRec > 0) {
    tarefas.push({
      id: "mensagens",
      titulo: nRec === 1 ? "Responder 1 mensagem" : `Responder ${nRec} mensagens`,
      detalhe: "Recados do portal",
      hora: "",
      feita: feitasSet.has("mensagens"),
      acao: "mensagens",
    });
  }
  const nAm = (lembretesAmanha || []).length;
  if (nAm > 0) {
    tarefas.push({
      id: "amanha",
      titulo: "Confirmar horários de amanhã",
      detalhe: nAm === 1 ? "1 paciente" : `${nAm} pacientes`,
      hora: "",
      feita: feitasSet.has("amanha"),
      acao: "amanha",
    });
  }
  if (temMovimento) {
    tarefas.push({
      id: "caixa",
      titulo: "Fechar o caixa do dia",
      detalhe: "Fim do expediente",
      hora: "",
      feita: !!caixaFechado || feitasSet.has("caixa"),
      acao: "caixa",
    });
  }

  if (aba === "agora") {
    // Agora: o que ainda não foi feito e cabe na próxima hora (atrasados também).
    const ate = somarMinutos(agora, 60);
    return tarefas.filter((t) => !t.feita && (!t.hora || t.hora <= ate));
  }
  return tarefas;
}

/** "X de Y feitas" e a porcentagem da barra. */
export function progresso(tarefas) {
  const total = (tarefas || []).length;
  const feitas = (tarefas || []).filter((t) => t.feita).length;
  return { feitas, total, pct: total ? Math.round((feitas / total) * 100) : 0 };
}

/* ---------- linha do tempo (profissional) ---------- */

/** Só os horários da profissional (agenda.user_id = quem atende). */
export function horariosDaProfissional(appointments, userId) {
  if (!userId) return [];
  return horariosDoDia(appointments).filter((a) => a.user_id === userId);
}

/**
 * Linha do tempo + cartão de cima ("Atendendo agora" ou "Próximo").
 * @returns {{ destaque: null|{modo:"agora"|"proximo", item:object}, itens: Array }}
 */
export function linhaDoTempo(appointments, userId, { agora = hhmm(), agoraDate = new Date() } = {}) {
  const meus = horariosDaProfissional(appointments, userId);
  let destaque = null;
  const emAtendimento = meus.find((a) => !concluido(a) && (a.started_at || a.atendido_em));
  if (emAtendimento) destaque = { modo: "agora", item: emAtendimento };
  if (!destaque) {
    // Horário cuja janela inclui agora (começou e ainda não terminou).
    const naHora = meus.find((a) => {
      if (concluido(a)) return false;
      const h = horaDe(a);
      const fim = somarMinutos(h, Number(a.duration_minutes) || 60);
      return h && h <= agora && agora < fim;
    });
    if (naHora) destaque = { modo: "agora", item: naHora };
  }
  if (!destaque) {
    const prox = meus.find((a) => !concluido(a) && horaDe(a) >= agora);
    if (prox) destaque = { modo: "proximo", item: prox };
  }
  const itens = meus.map((a) => {
    const h = horaDe(a);
    const ehDestaque = destaque && destaque.item.id === a.id;
    const passado = concluido(a) || (!ehDestaque && !!h && somarMinutos(h, Number(a.duration_minutes) || 60) <= agora);
    const status = ehDestaque && destaque.modo === "agora" && !concluido(a)
      ? { key: "atendimento", label: "Agora" }
      : statusDoHorario(a, agora, agoraDate);
    return {
      id: a.id,
      hora: h || "—",
      nome: nomeDoHorario(a),
      proc: procDoHorario(a),
      status,
      passado,
      atual: !!ehDestaque,
      clientId: clienteIdDe(a),
      data: String(a.data || "").slice(0, 10),
    };
  });
  return { destaque, itens };
}

/** Saudação pela hora do dia. */
export function saudacao(agoraDate = new Date()) {
  const h = agoraDate.getHours();
  if (h < 12) return "Bom dia";
  if (h < 18) return "Boa tarde";
  return "Boa noite";
}
