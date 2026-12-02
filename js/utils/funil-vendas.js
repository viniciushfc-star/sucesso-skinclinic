/**
 * Funil de vendas: regras puras (sem banco) para etapas, follow-up,
 * motivos de perda e relatório comercial. Usado pela tela e pelos testes.
 */
import { LEAD_ORIGENS, labelOrigemLead, origemValida } from "./crm-origem.js";

export const ETAPAS_FUNIL = [
  { id: "novo", label: "Novo" },
  { id: "contato", label: "Em conversa" },
  { id: "avaliacao", label: "Avaliação marcada" },
  { id: "proposta", label: "Proposta enviada" },
  { id: "ganho", label: "Virou paciente" },
  { id: "perdido", label: "Perdido" },
];

/** Etapas em andamento (as que aparecem no quadro do dia a dia). */
export const ETAPAS_ABERTAS = ["novo", "contato", "avaliacao", "proposta"];

export const MOTIVOS_PERDA = [
  { id: "preco", label: "Achou caro" },
  { id: "sem_resposta", label: "Parou de responder" },
  { id: "concorrente", label: "Fechou em outro lugar" },
  { id: "sem_horario", label: "Não achou horário" },
  { id: "desistiu", label: "Desistiu do procedimento" },
  { id: "contraindicacao", label: "Não podia fazer (contraindicação)" },
  { id: "outro", label: "Outro" },
];

export const CANAIS_CONTATO = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "ligacao", label: "Ligação" },
  { id: "instagram", label: "Instagram" },
  { id: "presencial", label: "Presencial" },
  { id: "email", label: "E-mail" },
  { id: "outro", label: "Outro" },
];

export { LEAD_ORIGENS };

export function labelEtapa(id) {
  return ETAPAS_FUNIL.find((e) => e.id === id)?.label || "Novo";
}

export function labelMotivoPerda(id) {
  return MOTIVOS_PERDA.find((m) => m.id === id)?.label || "Sem motivo";
}

export function etapaValida(id) {
  return ETAPAS_FUNIL.some((e) => e.id === id) ? id : "";
}

/** Próxima etapa natural (para o botão "Avançar"). Ganho e perdido não avançam. */
export function proximaEtapa(etapa) {
  const i = ETAPAS_ABERTAS.indexOf(etapa || "novo");
  if (i < 0) return null;
  return i === ETAPAS_ABERTAS.length - 1 ? "ganho" : ETAPAS_ABERTAS[i + 1];
}

function limpar(s, max = 200) {
  return String(s ?? "").trim().slice(0, max);
}

/** Valida e normaliza o lead antes de gravar. Lança Error com texto para a tela. */
export function normalizarLead(input = {}) {
  const nome = limpar(input.nome, 120);
  if (!nome) throw new Error("Diga o nome de quem procurou a clínica.");
  const phone = String(input.phone ?? "").replace(/\D/g, "").slice(0, 15);
  const email = limpar(input.email, 160).toLowerCase();
  if (!phone && !email) throw new Error("Informe WhatsApp ou e-mail para conseguir retornar.");
  if (phone && phone.length < 10) throw new Error("WhatsApp com DDD, por favor.");
  const etapa = etapaValida(input.etapa) || "novo";
  const valor = input.valor_estimado === "" || input.valor_estimado == null ? null : Number(input.valor_estimado);
  if (valor != null && (!Number.isFinite(valor) || valor < 0)) throw new Error("Valor estimado inválido.");
  const prox = limpar(input.proximo_contato, 10);
  return {
    nome,
    phone: phone || null,
    email: email || null,
    interesse: limpar(input.interesse, 160) || null,
    origem: origemValida(input.origem) || null,
    campanha: limpar(input.campanha, 120) || null,
    etapa,
    valor_estimado: valor,
    proximo_contato: /^\d{4}-\d{2}-\d{2}$/.test(prox) ? prox : null,
    notas: limpar(input.notas, 1000) || null,
  };
}

/** Campos a gravar ao mudar de etapa (perdido exige motivo; ganho marca a conversão). */
export function mudancaDeEtapa(lead, novaEtapa, { motivo = "", agora = new Date() } = {}) {
  const etapa = etapaValida(novaEtapa);
  if (!etapa) throw new Error("Etapa desconhecida.");
  const patch = { etapa, updated_at: agora.toISOString() };
  if (etapa === "perdido") {
    const m = MOTIVOS_PERDA.some((x) => x.id === motivo) ? motivo : "";
    if (!m) throw new Error("Escolha o motivo da perda — é ele que mostra onde melhorar.");
    patch.motivo_perda = m;
    patch.proximo_contato = null;
  } else {
    patch.motivo_perda = null;
  }
  if (etapa === "ganho") {
    patch.convertido_em = lead?.convertido_em || agora.toISOString();
    patch.proximo_contato = null;
  }
  return patch;
}

/** Leads abertos com follow-up para hoje ou atrasado, mais antigos primeiro. */
export function followupsDoDia(leads = [], hoje) {
  return leads
    .filter((l) => ETAPAS_ABERTAS.includes(l.etapa) && l.proximo_contato && l.proximo_contato <= hoje)
    .map((l) => ({ ...l, atrasado: l.proximo_contato < hoje }))
    .sort((a, b) => a.proximo_contato.localeCompare(b.proximo_contato));
}

/** Abertos sem próximo contato marcado (esquecidos). */
export function leadsSemFollowup(leads = []) {
  return leads.filter((l) => ETAPAS_ABERTAS.includes(l.etapa) && !l.proximo_contato);
}

function pct(a, b) {
  return b > 0 ? Math.round((a / b) * 1000) / 10 : 0;
}

/**
 * Relatório comercial do período (leads criados a partir de `desde`, ISO date).
 * Conversão = ganhos / leads que já terminaram (ganho + perdido).
 */
export function relatorioFunil(leads = [], { desde = "" } = {}) {
  const doPeriodo = desde ? leads.filter((l) => String(l.created_at || "").slice(0, 10) >= desde) : leads.slice();
  const porEtapa = Object.fromEntries(ETAPAS_FUNIL.map((e) => [e.id, 0]));
  const origens = new Map();
  const campanhas = new Map();
  const motivos = new Map();
  let valorGanho = 0;
  let valorAberto = 0;
  let diasAteGanho = 0;
  let nGanhoComData = 0;

  for (const l of doPeriodo) {
    const etapa = etapaValida(l.etapa) || "novo";
    porEtapa[etapa] += 1;
    const ganho = etapa === "ganho";
    const fechado = ganho || etapa === "perdido";
    const v = Number(l.valor_estimado) || 0;
    if (ganho) valorGanho += v;
    else if (!fechado) valorAberto += v;

    const oKey = origemValida(l.origem) || "sem_origem";
    const o = origens.get(oKey) || { id: oKey, label: labelOrigemLead(oKey) || "Sem origem", leads: 0, ganhos: 0, fechados: 0 };
    o.leads += 1;
    if (ganho) o.ganhos += 1;
    if (fechado) o.fechados += 1;
    origens.set(oKey, o);

    const cKey = String(l.campanha || "").trim();
    if (cKey) {
      const c = campanhas.get(cKey.toLowerCase()) || { campanha: cKey, leads: 0, ganhos: 0 };
      c.leads += 1;
      if (ganho) c.ganhos += 1;
      campanhas.set(cKey.toLowerCase(), c);
    }

    if (etapa === "perdido") {
      const m = l.motivo_perda || "outro";
      motivos.set(m, (motivos.get(m) || 0) + 1);
    }

    if (ganho && l.created_at && l.convertido_em) {
      const d = (new Date(l.convertido_em) - new Date(l.created_at)) / 86400000;
      if (Number.isFinite(d) && d >= 0) {
        diasAteGanho += d;
        nGanhoComData += 1;
      }
    }
  }

  const fechados = porEtapa.ganho + porEtapa.perdido;
  return {
    total: doPeriodo.length,
    abertos: ETAPAS_ABERTAS.reduce((s, e) => s + porEtapa[e], 0),
    porEtapa,
    ganhos: porEtapa.ganho,
    perdidos: porEtapa.perdido,
    conversao: pct(porEtapa.ganho, fechados),
    valorGanho: Math.round(valorGanho * 100) / 100,
    valorAberto: Math.round(valorAberto * 100) / 100,
    diasMedioAteGanho: nGanhoComData ? Math.round((diasAteGanho / nGanhoComData) * 10) / 10 : null,
    porOrigem: [...origens.values()]
      .map((o) => ({ ...o, conversao: pct(o.ganhos, o.fechados) }))
      .sort((a, b) => b.leads - a.leads),
    porCampanha: [...campanhas.values()]
      .map((c) => ({ ...c, conversao: pct(c.ganhos, c.leads) }))
      .sort((a, b) => b.leads - a.leads),
    motivosPerda: [...motivos.entries()]
      .map(([id, n]) => ({ id, label: labelMotivoPerda(id), n }))
      .sort((a, b) => b.n - a.n),
  };
}

/** Mensagem pronta de retorno (a pessoa revisa antes de mandar). */
export function textoFollowup({ nome, clinica, interesse }) {
  const primeiro = String(nome || "").trim().split(/\s+/)[0] || "";
  const sobre = interesse ? ` sobre ${String(interesse).trim()}` : "";
  const quem = clinica ? ` da ${clinica}` : "";
  return `Oi${primeiro ? `, ${primeiro}` : ""}! Aqui é${quem || " da clínica"}. Passando para saber se ficou alguma dúvida${sobre}. Posso te ajudar a escolher um horário?`;
}

export function linkWhatsapp(phone, texto) {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length < 10) return "";
  if (!d.startsWith("55")) d = `55${d}`;
  return `https://wa.me/${d}?text=${encodeURIComponent(texto || "")}`;
}

/** Dados para criar o paciente a partir do lead (o cadastro completo fica na ficha). */
export function pacienteDoLead(lead) {
  return {
    name: lead.nome,
    phone: lead.phone || undefined,
    email: lead.email || undefined,
    notes: lead.interesse ? `Veio pelo funil: ${lead.interesse}` : "Veio pelo funil de vendas",
  };
}
