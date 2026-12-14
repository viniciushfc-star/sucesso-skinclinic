/**
 * Campanhas de mensagem para grupos de pacientes — regras puras (sem banco).
 *  - Grupo por filtros simples (todos juntos, "e"): sumidas há N dias, aniversariantes
 *    do mês, fizeram o procedimento X, assinantes ou não do clube, origem do lead.
 *  - Canal de cada paciente: aviso do portal (grátis) > WhatsApp oficial (modelo
 *    aprovado, pago por mensagem no Brasil) > lista para mandar no clique.
 *  - Quem pediu para não receber fica de fora. Ninguém recebe a mesma campanha duas vezes.
 *  - Nada sai sem a clínica ver a lista e confirmar.
 */
import { pacientesSumidas, teveBaixa } from "./retencao-painel.js";
import { origemValida } from "./crm-origem.js";

export const CAMPANHAS_CONFIG_PADRAO = Object.freeze({ limite_diario: 100, custo_whatsapp: 0.4 });
export const DIAS_RESULTADO = 14;
export const MAX_MENSAGEM = 600;

const arred = (v) => Math.round(Number(v || 0) * 100) / 100;
const clienteDe = (a) => a?.cliente_id || a?.client_id || null;

export function primeiroNome(nome) {
  return String(nome || "").trim().split(/\s+/)[0] || "";
}

/** Só os filtros conhecidos, com valores limpos. Filtro vazio = todas as pacientes. */
export function normalizarFiltro(f = {}) {
  const out = {};
  const dias = Math.round(Number(f.sumidas_dias));
  if (Number.isFinite(dias) && dias > 0) out.sumidas_dias = Math.min(Math.max(dias, 15), 1095);
  const mes = Math.round(Number(f.aniversario_mes));
  if (mes >= 1 && mes <= 12) out.aniversario_mes = mes;
  if (f.procedure_id) out.procedure_id = String(f.procedure_id).slice(0, 64);
  if (f.clube === "assinantes" || f.clube === "nao_assinantes") out.clube = f.clube;
  const origem = origemValida(f.origem);
  if (origem) out.origem = origem;
  return out;
}

export function filtroVazio(f = {}) {
  return Object.keys(normalizarFiltro(f)).length === 0;
}

/** Mês (1–12) da data de nascimento "AAAA-MM-DD". */
function mesNascimento(d) {
  const m = /^\d{4}-(\d{2})-\d{2}/.exec(String(d || ""));
  return m ? Number(m[1]) : null;
}

/**
 * Pacientes que entram no grupo.
 * @param dados.clientes     [{ id, name, phone, birth_date, campanhas_optout }]
 * @param dados.agenda       horários (para sumidas e procedimento X)
 * @param dados.assinantes   Set de client_id com clube ativo/atrasado (só se o filtro pedir)
 * @param dados.origens      Map client_id → origem do lead
 * @returns {{ lista: object[], fora: { optout: number } }}
 */
export function filtrarPublico({ clientes = [], agenda = [], assinantes = new Set(), origens = new Map(), filtro = {}, hoje = new Date() } = {}) {
  const f = normalizarFiltro(filtro);
  let ids = null;
  const restringir = (set) => {
    ids = ids == null ? new Set(set) : new Set([...ids].filter((x) => set.has(x)));
  };
  if (f.sumidas_dias) {
    const s = pacientesSumidas({ agenda, hoje, dias: f.sumidas_dias, limite: 100000 });
    restringir(new Set(s.lista.map((x) => x.clientId)));
  }
  if (f.procedure_id) {
    restringir(new Set(agenda.filter((a) => teveBaixa(a) && a.procedure_id === f.procedure_id).map(clienteDe)));
  }
  if (f.aniversario_mes) restringir(new Set(clientes.filter((c) => mesNascimento(c.birth_date) === f.aniversario_mes).map((c) => c.id)));
  if (f.clube === "assinantes") restringir(assinantes);
  if (f.clube === "nao_assinantes") restringir(new Set(clientes.filter((c) => !assinantes.has(c.id)).map((c) => c.id)));
  if (f.origem) restringir(new Set(clientes.filter((c) => origens.get(c.id) === f.origem).map((c) => c.id)));
  const dentro = clientes.filter((c) => ids == null || ids.has(c.id));
  const optout = dentro.filter((c) => c.campanhas_optout === true);
  return { lista: dentro.filter((c) => c.campanhas_optout !== true), fora: { optout: optout.length } };
}

/** Texto da mensagem para uma paciente. Aceita {nome}, {nome_cliente} e {nome_clinica}. */
export function montarMensagem(modelo, { nome = "", clinica = "" } = {}) {
  const p = primeiroNome(nome);
  return String(modelo || "")
    .replace(/\{nome_cliente\}|\{nome\}/g, p)
    .replace(/\{nome_clinica\}|\{clinica\}/g, clinica || "")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
    .slice(0, MAX_MENSAGEM);
}

/**
 * A Meta não aceita quebra de linha nem tabulação dentro da parte que muda do modelo.
 * A mensagem vira uma linha só no WhatsApp oficial.
 */
export function textoParaModelo(msg) {
  return String(msg || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {4,}/g, "   ")
    .trim()
    .slice(0, 1000);
}

export function normalizarCampanha(input = {}) {
  const nome = String(input.nome ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!nome) return { ok: false, erro: "Dê um nome para a campanha (só a clínica vê)." };
  const mensagem = String(input.mensagem ?? "").trim().slice(0, MAX_MENSAGEM);
  if (mensagem.length < 10) return { ok: false, erro: "Escreva a mensagem (pelo menos 10 letras)." };
  // "Só portal": custo zero; quem não tem o portal fica de fora (nem WhatsApp, nem clique).
  const so_portal = input.so_portal === true;
  const usar_portal = so_portal || input.usar_portal !== false;
  const usar_whatsapp = !so_portal && input.usar_whatsapp === true;
  return { ok: true, campanha: { nome, mensagem, filtro: normalizarFiltro(input.filtro || {}), usar_portal, usar_whatsapp, so_portal } };
}

/**
 * Canal de uma paciente. Portal primeiro (grátis); WhatsApp oficial só com modelo
 * aprovado, fora do silêncio e com telefone; senão, a recepção manda no clique.
 */
export function canalDaPaciente({ usarPortal = true, temPortal = false, usarWhatsapp = false, whatsappOk = false, emSilencio = false, telefoneOk = false, soPortal = false } = {}) {
  if ((usarPortal || soPortal) && temPortal) return { canal: "portal", motivo: null };
  if (soPortal) return { canal: "fora", motivo: "sem_portal" };
  if (usarWhatsapp && whatsappOk && telefoneOk && !emSilencio) return { canal: "whatsapp", motivo: null };
  let motivo = null;
  if (usarWhatsapp && emSilencio) motivo = "silencio";
  else if (usarWhatsapp && !whatsappOk) motivo = "sem_whatsapp_oficial";
  else if (!telefoneOk) motivo = "sem_telefone";
  return { canal: "clique", motivo };
}

/**
 * Divisão da campanha para a prévia: quantas de graça pelo portal, quantas pelo
 * WhatsApp oficial e o custo estimado (pelo custo por mensagem configurado).
 */
export function divisaoCampanha(contagem = {}, custoPorMensagem = CAMPANHAS_CONFIG_PADRAO.custo_whatsapp) {
  const portal = Number(contagem.portal) || 0;
  const whatsapp = Number(contagem.whatsapp) || 0;
  return { portal, whatsapp, clique: Number(contagem.clique) || 0, custo: custoEstimado(whatsapp, custoPorMensagem), economia: custoEstimado(portal, custoPorMensagem) };
}

export function custoEstimado(qtdWhatsapp, custoPorMensagem = CAMPANHAS_CONFIG_PADRAO.custo_whatsapp) {
  return arred((Number(qtdWhatsapp) || 0) * (Number(custoPorMensagem) || 0));
}

export function normalizarConfigCampanhas(input = {}) {
  const lim = Math.round(Number(input.limite_diario));
  const custo = Number(String(input.custo_whatsapp ?? "").replace(",", "."));
  return {
    limite_diario: Number.isFinite(lim) && lim > 0 ? Math.min(lim, 1000) : CAMPANHAS_CONFIG_PADRAO.limite_diario,
    custo_whatsapp: Number.isFinite(custo) && custo >= 0 ? Math.min(Math.round(custo * 10000) / 10000, 10) : CAMPANHAS_CONFIG_PADRAO.custo_whatsapp,
  };
}

/** Quantas mensagens de WhatsApp ainda cabem hoje. */
export function cabemHoje(usadasHoje, limiteDiario) {
  return Math.max(0, (Number(limiteDiario) || CAMPANHAS_CONFIG_PADRAO.limite_diario) - (Number(usadasHoje) || 0));
}

/** Início do dia em Brasília, em ISO (para contar o limite diário). */
export function inicioDoDiaBrasilia(agora = new Date()) {
  const local = new Date(new Date(agora).getTime() - 3 * 3600000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 3)).toISOString();
}

/** A paciente pediu para sair? (botão do modelo ou resposta com a palavra). */
export function pedeSair(texto) {
  const s = String(texto || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, "");
  // "cancelar" fica de fora: no robô quase sempre é sobre o horário.
  return /^(sair|parar|stop|descadastrar|nao quero (mais )?receber( novidades)?)$/.test(s);
}

/**
 * Resultado: enviadas, entregues (quando o WhatsApp informa), lidas e quantas
 * pacientes marcaram horário em até 14 dias depois do envio.
 * @param envios  [{ client_id, status, canal, enviada_em, entregue_em, lida_em }]
 * @param agenda  [{ client_id|cliente_id, created_at, cancelled_at, item_type }]
 */
export function resultadoCampanha(envios = [], agenda = [], dias = DIAS_RESULTADO) {
  const enviadas = envios.filter((e) => ["enviada", "entregue", "lida"].includes(e.status));
  const entregues = envios.filter((e) => e.entregue_em || e.status === "entregue" || e.status === "lida");
  const lidas = envios.filter((e) => e.lida_em || e.status === "lida");
  const porCliente = new Map();
  for (const a of agenda) {
    const c = clienteDe(a);
    if (!c || a.cancelled_at || a.item_type === "event" || !a.created_at) continue;
    if (!porCliente.has(c)) porCliente.set(c, []);
    porCliente.get(c).push(Date.parse(a.created_at));
  }
  let agendaram = 0;
  for (const e of enviadas) {
    const ini = Date.parse(e.enviada_em);
    if (!Number.isFinite(ini)) continue;
    const fim = ini + dias * 86400000;
    if ((porCliente.get(e.client_id) || []).some((t) => t >= ini && t <= fim)) agendaram++;
  }
  return {
    total: envios.length,
    enviadas: enviadas.length,
    entregues: entregues.length,
    lidas: lidas.length,
    pendentes: envios.filter((e) => e.status === "pendente").length,
    falharam: envios.filter((e) => e.status === "falhou").length,
    porCanal: {
      portal: envios.filter((e) => e.canal === "portal").length,
      whatsapp: envios.filter((e) => e.canal === "whatsapp").length,
      clique: envios.filter((e) => e.canal === "clique").length,
    },
    agendaram,
    taxaAgendamento: enviadas.length ? Math.round((agendaram / enviadas.length) * 1000) / 10 : null,
  };
}

/** Situação de entrega que a Meta manda no aviso (statuses). */
export function statusDaMeta(s) {
  const st = String(s?.status || "").toLowerCase();
  if (st === "delivered") return "entregue";
  if (st === "read") return "lida";
  if (st === "failed") return "falhou";
  if (st === "sent") return "enviada";
  return null;
}
