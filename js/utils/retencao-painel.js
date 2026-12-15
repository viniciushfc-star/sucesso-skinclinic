/**
 * Painel de retenção: regras puras (sem banco). A tela e o lote 133 usam.
 *
 * Por que estes números: no benchmark CorralData/AmSpa do 1º semestre de 2026
 * a receita das clínicas cresceu 19,2% e os pacientes novos só 1,2% — o
 * crescimento veio de quem já é paciente. Clínicas que respondem lead em até
 * 15 minutos e têm mais de 30% dos agendamentos online ficaram na metade de
 * cima em crescimento.
 *
 * Regra de produto: mostra e sugere. Nada sai sozinho (WhatsApp só no clique).
 */

export const FONTE_BENCHMARK = "Benchmark CorralData/AmSpa, 1º semestre de 2026";
export const RESPOSTA_META_MIN = 15;
export const ONLINE_META_PCT = 30;
export const RETORNO_DIAS_PADRAO = 60;
export const SUMIDA_DIAS_PADRAO = 90;
export const ATIVA_DIAS = 180;
/** agenda.origem que contam como "online": área da paciente, página pública / robô. */
export const ORIGENS_ONLINE = ["portal", "publico", "robo"];

export const PERIODOS = [
  { id: "mes", label: "Mês atual" },
  { id: "30", label: "Últimos 30 dias" },
  { id: "90", label: "Últimos 90 dias" },
];

const DIA_MS = 86400000;

/** "AAAA-MM-DD" a partir de Date ou texto, no fuso do aparelho. */
export function diaLocal(v) {
  if (!v) return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Soma dias a "AAAA-MM-DD" (sem fuso: meio-dia UTC evita pulo de horário de verão). */
export function somaDias(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function diasEntre(a, b) {
  return Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / DIA_MS);
}

function inteiroEntre(v, min, max, padrao) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return padrao;
  return Math.min(max, Math.max(min, n));
}

export function normalizarDias(v, padrao) {
  return inteiroEntre(v, 1, 730, padrao);
}

/**
 * Período escolhido e o período anterior do mesmo tamanho.
 * "mes": do dia 1 até hoje; o anterior é o mês anterior inteiro.
 */
export function periodoRetencao(tipo = "mes", hoje = new Date()) {
  const fim = diaLocal(hoje);
  const id = PERIODOS.some((p) => p.id === tipo) ? tipo : "mes";
  if (id === "mes") {
    const inicio = `${fim.slice(0, 7)}-01`;
    const anteriorFim = somaDias(inicio, -1);
    const anteriorInicio = `${anteriorFim.slice(0, 7)}-01`;
    return { id, inicio, fim, anteriorInicio, anteriorFim, label: "Mês atual" };
  }
  const dias = Number(id);
  const inicio = somaDias(fim, -(dias - 1));
  const anteriorFim = somaDias(inicio, -1);
  const anteriorInicio = somaDias(anteriorFim, -(dias - 1));
  return { id, inicio, fim, anteriorInicio, anteriorFim, label: PERIODOS.find((p) => p.id === id).label };
}

function dentro(dia, inicio, fim) {
  return !!dia && dia >= inicio && dia <= fim;
}

export function pct(parte, total) {
  if (!total) return null;
  return Math.round((parte / total) * 1000) / 10;
}

function clienteDe(a) {
  return a?.cliente_id || a?.client_id || null;
}

function valida(a) {
  return a && !a.cancelled_at && a.item_type !== "event" && !!clienteDe(a) && !!a.data;
}

/** Atendimento com baixa (mesma regra do cockpit: status released ou baixa_em). */
export function teveBaixa(a) {
  return valida(a) && (String(a.status || "").toLowerCase() === "released" || !!a.baixa_em);
}

function nomeDe(a) {
  const c = a?.clients || a?.clientes || {};
  return c.name || c.nome || a?.nome || "Paciente";
}

function foneDe(a) {
  const c = a?.clients || a?.clientes || {};
  return String(c.phone || c.telefone || a?.phone || "").replace(/\D/g, "");
}

/* ------------------------------------------------------------------ */
/* 1. Saem com retorno marcado                                         */
/* ------------------------------------------------------------------ */

/**
 * Para cada atendimento com baixa no período: existe outro horário da mesma
 * paciente depois dele, até `dias` dias, que já estava marcado no dia do
 * atendimento (created_at até o fim daquele dia)?
 * Sem created_at no registro, vale só a existência do horário.
 */
export function retornoMarcado({ agenda = [], periodo, dias = RETORNO_DIAS_PADRAO } = {}) {
  const x = normalizarDias(dias, RETORNO_DIAS_PADRAO);
  const porCliente = new Map();
  for (const a of agenda) {
    if (!valida(a)) continue;
    const c = clienteDe(a);
    if (!porCliente.has(c)) porCliente.set(c, []);
    porCliente.get(c).push(a);
  }
  const atendimentos = agenda.filter((a) => teveBaixa(a) && dentro(a.data, periodo.inicio, periodo.fim));
  let comRetorno = 0;
  let marcouDepois = 0;
  const semRetorno = [];
  for (const at of atendimentos) {
    const limite = somaDias(at.data, x);
    const proximos = (porCliente.get(clienteDe(at)) || []).filter(
      (b) => b !== at && b.id !== at.id && b.data > at.data && b.data <= limite
    );
    const naHora = proximos.some((b) => !b.created_at || diaLocal(b.created_at) <= at.data);
    if (naHora) comRetorno += 1;
    else if (proximos.length) marcouDepois += 1;
    else semRetorno.push({ clientId: clienteDe(at), nome: nomeDe(at), phone: foneDe(at), data: at.data, procedimento: at.procedimento || "" });
  }
  // Uma linha por paciente (a visita mais recente), mais antigas primeiro: são as que mais esfriaram.
  const unicas = new Map();
  for (const s of semRetorno) {
    const atual = unicas.get(s.clientId);
    if (!atual || s.data > atual.data) unicas.set(s.clientId, s);
  }
  return {
    total: atendimentos.length,
    comRetorno,
    marcouDepois,
    semRetorno: semRetorno.length,
    pct: pct(comRetorno, atendimentos.length),
    lista: [...unicas.values()].sort((a, b) => a.data.localeCompare(b.data)),
    dias: x,
    formula: `atendimentos com baixa que já tinham o próximo horário marcado (até ${x} dias depois) ÷ atendimentos com baixa no período`,
    fonte: "Agenda: baixas do período e horários futuros da mesma paciente (data de criação do horário).",
  };
}

/* ------------------------------------------------------------------ */
/* 2. Tempo de resposta ao lead                                        */
/* ------------------------------------------------------------------ */

function minutosEntre(a, b) {
  const t0 = new Date(a).getTime();
  const t1 = new Date(b).getTime();
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, (t1 - t0) / 60000);
}

export function mediana(nums) {
  const v = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Leads do funil: chegada = leads.created_at; 1º contato = 1º registro em lead_contatos. */
export function itensDoFunil(leads = [], contatos = []) {
  const primeiro = new Map();
  for (const c of contatos) {
    if (!c?.lead_id || !c.created_at) continue;
    const atual = primeiro.get(c.lead_id);
    if (!atual || c.created_at < atual) primeiro.set(c.lead_id, c.created_at);
  }
  return leads
    .filter((l) => l?.id && l.created_at)
    .map((l) => ({ origem: "funil", chegada: l.created_at, resposta: primeiro.get(l.id) || null }));
}

/**
 * Conversas do WhatsApp (robô): chegada = 1ª mensagem da paciente;
 * resposta = 1ª mensagem que a clínica mandou depois (robô ou equipe).
 */
export function itensDoRobo(conversas = [], mensagens = []) {
  const porConversa = new Map();
  for (const m of mensagens) {
    if (!m?.conversa_id || !m.created_at) continue;
    if (!porConversa.has(m.conversa_id)) porConversa.set(m.conversa_id, []);
    porConversa.get(m.conversa_id).push(m);
  }
  const out = [];
  for (const c of conversas) {
    if (!c?.id) continue;
    const msgs = (porConversa.get(c.id) || []).slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const entrada = msgs.find((m) => m.direcao === "entrada");
    const chegada = entrada?.created_at || c.created_at;
    if (!chegada) continue;
    const saida = msgs.find((m) => m.direcao === "saida" && m.created_at >= chegada);
    out.push({ origem: "robo", chegada, resposta: saida?.created_at || null, porRobo: saida ? saida.autor === "robo" : null });
  }
  return out;
}

function resumoItens(itens, metaMin) {
  const tempos = itens.map((i) => (i.resposta ? minutosEntre(i.chegada, i.resposta) : null));
  const respondidos = tempos.filter((t) => t != null);
  const rapidos = respondidos.filter((t) => t <= metaMin).length;
  const med = mediana(respondidos);
  return {
    total: itens.length,
    respondidos: respondidos.length,
    semResposta: itens.length - respondidos.length,
    medianaMin: med == null ? null : Math.round(med * 10) / 10,
    ate15: rapidos,
    pctAte15: pct(rapidos, itens.length),
  };
}

/**
 * @param {{ funil?: object[]|null, robo?: object[]|null, link?: { cadastros: number }|null, metaMin?: number }} p
 * funil/robo: itens de itensDoFunil / itensDoRobo; null = a tabela não existe no banco.
 */
export function tempoRespostaLeads({ funil = [], robo = [], link = null, metaMin = RESPOSTA_META_MIN } = {}) {
  const origens = [];
  if (funil == null) {
    origens.push({ id: "funil", label: "Funil de vendas", disponivel: false, motivo: "O funil de vendas ainda não está ligado no banco desta clínica." });
  } else {
    origens.push({
      id: "funil",
      label: "Funil de vendas",
      disponivel: true,
      ...resumoItens(funil, metaMin),
      comoMede: "Da hora em que o lead entrou no funil até o 1º contato registrado nele.",
    });
  }
  if (robo == null) {
    origens.push({ id: "robo", label: "WhatsApp (robô)", disponivel: false, motivo: "O robô do WhatsApp ainda não está ligado no banco desta clínica." });
  } else {
    const r = resumoItens(robo, metaMin);
    origens.push({
      id: "robo",
      label: "WhatsApp (robô)",
      disponivel: true,
      ...r,
      pelaEquipe: robo.filter((i) => i.porRobo === false).length,
      comoMede: "Da 1ª mensagem da paciente até a 1ª resposta da clínica (do robô ou da equipe).",
    });
  }
  origens.push({
    id: "link",
    label: "Link de cadastro",
    disponivel: false,
    cadastros: link?.cadastros ?? null,
    motivo: "O app não guarda quando a clínica falou pela primeira vez com quem se cadastrou pelo link. Por isso não há tempo de resposta aqui.",
  });
  const todos = [...(funil || []), ...(robo || [])];
  return {
    ...resumoItens(todos, metaMin),
    metaMin,
    origens,
    formula: `mediana dos minutos entre a chegada do lead e o 1º contato da clínica; % = leads respondidos em até ${metaMin} min ÷ todos os leads que chegaram (sem resposta conta como fora do prazo)`,
    fonte: `Funil (leads e contatos registrados) e conversas do robô do WhatsApp. Referência: ${FONTE_BENCHMARK}.`,
  };
}

/* ------------------------------------------------------------------ */
/* 3. Volta da paciente e sumidas                                      */
/* ------------------------------------------------------------------ */

export function voltaPacientes({ agenda = [], periodo } = {}) {
  const anteriores = new Set();
  const atuais = new Set();
  for (const a of agenda) {
    if (!teveBaixa(a)) continue;
    if (dentro(a.data, periodo.anteriorInicio, periodo.anteriorFim)) anteriores.add(clienteDe(a));
    if (dentro(a.data, periodo.inicio, periodo.fim)) atuais.add(clienteDe(a));
  }
  const voltaram = [...anteriores].filter((c) => atuais.has(c)).length;
  return {
    anteriores: anteriores.size,
    voltaram,
    pct: pct(voltaram, anteriores.size),
    formula: "pacientes atendidas no período anterior que tiveram novo atendimento com baixa neste período ÷ pacientes atendidas no período anterior",
    fonte: `Agenda: baixas de ${periodo.anteriorInicio} a ${periodo.anteriorFim} e de ${periodo.inicio} a ${periodo.fim}.`,
  };
}

/**
 * Sumidas: último atendimento com baixa há mais de `dias` dias e nenhum
 * horário futuro marcado. Mais tempo sumida primeiro.
 */
export function pacientesSumidas({ agenda = [], hoje = new Date(), dias = SUMIDA_DIAS_PADRAO, limite = 50 } = {}) {
  const n = normalizarDias(dias, SUMIDA_DIAS_PADRAO);
  const dHoje = diaLocal(hoje);
  const ultima = new Map();
  const temFuturo = new Set();
  for (const a of agenda) {
    if (!valida(a)) continue;
    const c = clienteDe(a);
    if (a.data >= dHoje && !teveBaixa(a)) temFuturo.add(c);
    if (!teveBaixa(a)) continue;
    const atual = ultima.get(c);
    if (!atual || a.data > atual.data) ultima.set(c, a);
  }
  const corte = somaDias(dHoje, -n);
  const todas = [...ultima.values()]
    .filter((a) => a.data < corte && !temFuturo.has(clienteDe(a)))
    .map((a) => ({ clientId: clienteDe(a), nome: nomeDe(a), phone: foneDe(a), ultima: a.data, diasSem: diasEntre(a.data, dHoje), procedimento: a.procedimento || "" }))
    .sort((a, b) => b.diasSem - a.diasSem);
  return {
    dias: n,
    total: todas.length,
    lista: todas.slice(0, limite),
    formula: `pacientes cujo último atendimento com baixa foi há mais de ${n} dias e que não têm horário marcado`,
    fonte: "Agenda: última baixa de cada paciente e horários futuros.",
  };
}

/* ------------------------------------------------------------------ */
/* 4. Assinantes do clube                                              */
/* ------------------------------------------------------------------ */

/** Pacientes ativas: ao menos um atendimento com baixa nos últimos ATIVA_DIAS dias. */
export function pacientesAtivas(agenda = [], hoje = new Date(), dias = ATIVA_DIAS) {
  const dHoje = diaLocal(hoje);
  const desde = somaDias(dHoje, -dias);
  const s = new Set();
  for (const a of agenda) if (teveBaixa(a) && a.data >= desde && a.data <= dHoje) s.add(clienteDe(a));
  return s;
}

export function assinantesClube({ assinaturas = null, ativas = new Set(), periodo } = {}) {
  if (assinaturas == null) {
    return { disponivel: false, motivo: "O clube de assinatura ainda não está ligado no banco desta clínica." };
  }
  const vivas = assinaturas.filter((a) => a.status === "ativa" || a.status === "atrasada");
  const clientesVivos = new Set(vivas.map((a) => a.client_id).filter(Boolean));
  const ativasAssinantes = [...ativas].filter((c) => clientesVivos.has(c)).length;
  const mrr = Math.round(vivas.reduce((s, a) => s + (Number(a.valor_mensal) || 0), 0) * 100) / 100;
  const canceladas = assinaturas.filter((a) => a.status === "cancelada" && dentro(diaLocal(a.cancelada_em), periodo.inicio, periodo.fim));
  return {
    disponivel: true,
    assinantes: clientesVivos.size,
    atrasadas: vivas.filter((a) => a.status === "atrasada").length,
    ativas: ativas.size,
    ativasAssinantes,
    pct: pct(ativasAssinantes, ativas.size),
    mrr,
    cancelamentos: canceladas.length,
    formula: `pacientes ativas que estão no clube ÷ pacientes ativas (atendidas nos últimos ${ATIVA_DIAS} dias). Receita do mês = soma das mensalidades ativas e atrasadas. Cancelamentos = assinaturas canceladas no período.`,
    fonte: "Clube de assinatura (assinaturas e status) e Agenda (baixas dos últimos 180 dias).",
  };
}

/* ------------------------------------------------------------------ */
/* 5. Agendamento online                                               */
/* ------------------------------------------------------------------ */

export function agendamentoOnline({ agenda = [], periodo } = {}) {
  const doPeriodo = agenda.filter((a) => valida(a) && dentro(a.data, periodo.inicio, periodo.fim));
  const porOrigem = {};
  for (const a of doPeriodo) {
    const o = String(a.origem || "clinica").toLowerCase();
    porOrigem[o] = (porOrigem[o] || 0) + 1;
  }
  const online = doPeriodo.filter((a) => ORIGENS_ONLINE.includes(String(a.origem || "").toLowerCase())).length;
  return {
    total: doPeriodo.length,
    online,
    portal: porOrigem.portal || 0,
    publico: (porOrigem.publico || 0) + (porOrigem.robo || 0),
    pct: pct(online, doPeriodo.length),
    meta: ONLINE_META_PCT,
    formula: "agendamentos marcados pela área da paciente, pela página de agendamento ou pelo robô ÷ todos os agendamentos do período (sem cancelados)",
    fonte: `Agenda: campo de origem de cada horário. Referência: ${FONTE_BENCHMARK}.`,
    aviso: "O robô do WhatsApp marca pela mesma porta da página de agendamento, por isso os dois aparecem juntos.",
  };
}

/* ------------------------------------------------------------------ */
/* Mensagens prontas (só abrem no clique)                              */
/* ------------------------------------------------------------------ */

function primeiroNome(nome) {
  return String(nome || "").trim().split(/\s+/)[0] || "";
}

export function textoSemRetorno(nome, clinica = "") {
  const n = primeiroNome(nome);
  return `Oi${n ? `, ${n}` : ""}! Aqui é da ${clinica || "clínica"}. Passando para ver como você está depois do atendimento e deixar seu próximo horário reservado. Qual dia fica bom para você?`;
}

export function textoSumida(nome, clinica = "") {
  const n = primeiroNome(nome);
  return `Oi${n ? `, ${n}` : ""}! Aqui é da ${clinica || "clínica"}. Faz um tempo que não te vemos por aqui. Quer que a gente separe um horário para você?`;
}
