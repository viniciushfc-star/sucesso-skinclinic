/**
 * Economia no WhatsApp oficial — regras puras (sem banco).
 *
 * A Meta cobra por mensagem que a clínica inicia no Brasil (marketing mais caro,
 * utilidade mais barata). Duas formas de não pagar:
 *  1. Aviso do portal no celular da paciente (Web Push): grátis, qualquer país.
 *  2. Janela de 24 horas: até 24h depois que a paciente escreveu para a clínica,
 *     a resposta é texto normal e não é cobrada.
 * Ordem de cada aviso: portal → WhatsApp grátis (janela aberta) → modelo pago.
 * Os valores em R$ são estimativas pelo custo por mensagem que a clínica configura.
 */

import { prazoBr } from "./sinal-agendamento.js";

export const JANELA_HORAS = 24;
/** Folga para não mandar texto livre com a janela quase fechando (a Meta recusaria). */
export const FOLGA_JANELA_MIN = 30;

export const CANAIS = Object.freeze({
  portal: "portal",
  janela: "whatsapp_janela",
  modelo: "whatsapp_modelo",
  nenhum: "nenhum",
});

const arred = (v) => Math.round(Number(v || 0) * 100) / 100;

/** A paciente escreveu há menos de 24h (com folga)? */
export function janelaAberta(ultimaMsgPacienteEm, agora = new Date()) {
  if (!ultimaMsgPacienteEm) return false;
  const t = Date.parse(ultimaMsgPacienteEm);
  if (!Number.isFinite(t)) return false;
  const passou = new Date(agora).getTime() - t;
  return passou >= 0 && passou < (JANELA_HORAS * 60 - FOLGA_JANELA_MIN) * 60000;
}

/**
 * Formas do mesmo celular brasileiro como a Meta pode mandar (com e sem o 9).
 * Ex.: 5511988887777 ↔ 551188887777.
 */
export function variantesTelefone(tel) {
  const d = String(tel || "").replace(/\D/g, "");
  if (!d) return [];
  const br = d.length === 10 || d.length === 11 ? `55${d}` : d;
  const out = new Set([br]);
  if (br.startsWith("55") && br.length === 13 && br[4] === "9") out.add(br.slice(0, 4) + br.slice(5));
  if (br.startsWith("55") && br.length === 12 && /[6-9]/.test(br[4])) out.add(br.slice(0, 4) + "9" + br.slice(4));
  return [...out];
}

/**
 * Por onde vai um aviso de utilidade (lembrete, confirmação, cobrança, pesquisa).
 * @param o.portalChegou   o aviso do portal chegou em pelo menos um aparelho
 * @param o.whatsappOk     a clínica tem WhatsApp oficial conectado e ativo (só Brasil)
 * @param o.telefoneOk     a paciente tem celular válido
 * @param o.emSilencio     a clínica pediu silêncio no WhatsApp desta paciente
 * @param o.janelaAberta   a paciente escreveu há menos de 24h
 * @param o.modeloAprovado o modelo de utilidade deste aviso está aprovado pela Meta
 * @param o.dentroDoLimite ainda cabe no limite mensal do plano (só conta mensagem paga)
 * @returns {{ canal: string, gratis: boolean, motivo: string|null }}
 */
export function escolherCanal({ portalChegou = false, whatsappOk = false, telefoneOk = false, emSilencio = false, janelaAberta: janela = false, modeloAprovado = false, dentroDoLimite = true } = {}) {
  if (portalChegou) return { canal: CANAIS.portal, gratis: true, motivo: null };
  if (!whatsappOk) return { canal: CANAIS.nenhum, gratis: false, motivo: "sem_conexao" };
  if (!telefoneOk) return { canal: CANAIS.nenhum, gratis: false, motivo: "sem_telefone" };
  if (emSilencio) return { canal: CANAIS.nenhum, gratis: false, motivo: "silencio_humano" };
  if (janela) return { canal: CANAIS.janela, gratis: true, motivo: null };
  if (!modeloAprovado) return { canal: CANAIS.nenhum, gratis: false, motivo: "modelo_nao_aprovado" };
  if (!dentroDoLimite) return { canal: CANAIS.nenhum, gratis: false, motivo: "limite_mensal" };
  return { canal: CANAIS.modelo, gratis: false, motivo: null };
}

/** Junta partes de texto numa mensagem só (ignora as vazias e repetidas). */
export function juntarMensagens(partes = []) {
  const vistas = new Set();
  const out = [];
  for (const p of partes) {
    const txt = String(p ?? "").trim();
    if (!txt || vistas.has(txt)) continue;
    vistas.add(txt);
    out.push(txt);
  }
  return out.join("\n\n");
}

const MAX_PREPARO = 600;

/** Orientações de preparo, limpas e curtas. */
export function textoPreparo(preparo, procedimento = "") {
  const txt = String(preparo || "").replace(/\r/g, "").trim().slice(0, MAX_PREPARO);
  if (!txt) return "";
  return `${procedimento ? `Preparo para ${procedimento}:` : "Preparo:"}\n${txt}`;
}

/** Sinal ainda em aberto do horário, com o Pix para copiar. */
export function textoSinalPendente({ valor, copiaECola, prazo } = {}) {
  if (!copiaECola) return "";
  const v = Number(valor) > 0 ? ` de R$ ${Number(valor).toFixed(2).replace(".", ",")}` : "";
  const quando = prazoBr(prazo);
  const ate = quando ? ` até ${quando}` : "";
  return `Falta o sinal${v}${ate}. Pix Copia e Cola:\n${copiaECola}`;
}

/** Convite curto para receber os avisos de graça pelo portal. */
export function conviteAvisosPortal(baseUrl) {
  const base = String(baseUrl || "").replace(/\/$/, "");
  return base ? `Receba os avisos de graça pelo app: ${base}/portal.html?avisos=1` : "";
}

/**
 * Lembrete em texto normal (dentro da janela de 24h): lembrete + sinal + preparo
 * numa mensagem só, com o link de confirmação e o convite do portal.
 */
export function textoLembreteJanela({ tipo, nome, clinica, data, hora, linkConfirmar = "", sinal = null, preparo = "", procedimento = "", baseUrl = "", temPortal = false } = {}) {
  const primeiro = String(nome || "").trim().split(/\s+/)[0];
  const quando = tipo === "vespera" ? `amanhã${data ? `, ${data}` : ""}, às ${hora}` : `hoje, às ${hora}`;
  const abre = `Olá${primeiro ? `, ${primeiro}` : ""}! Lembrete${clinica ? ` da ${clinica}` : ""}: seu horário é ${quando}.`;
  return juntarMensagens([
    linkConfirmar ? `${abre}\nConfirme sua presença: ${linkConfirmar}` : abre,
    sinal ? textoSinalPendente(sinal) : "",
    textoPreparo(preparo, procedimento),
    temPortal ? "" : conviteAvisosPortal(baseUrl),
  ]);
}

/** Corpo do texto livre da Cloud API (só vale com a janela aberta). */
export function corpoTextoLivre(para, texto) {
  return { messaging_product: "whatsapp", to: para, type: "text", text: { preview_url: true, body: String(texto || "").slice(0, 4000) } };
}

/** Linha para envios_canal. */
export function registroEnvio({ orgId, clientId = null, agendaId = null, tipo, canal }) {
  return { org_id: orgId, client_id: clientId, agenda_id: agendaId, tipo, canal, gratis: canal === CANAIS.portal || canal === CANAIS.janela };
}

/**
 * Cartão "Economia no WhatsApp" do mês.
 * @param o.envios          [{ canal, gratis, tipo }] do mês
 * @param o.pacientesPortal quantas pacientes têm os avisos do portal ligados
 * @param o.custoPorMensagem custo estimado configurado em Campanhas
 */
export function resumoEconomia({ envios = [], pacientesPortal = 0, custoPorMensagem = 0 } = {}) {
  const pelo_portal = envios.filter((e) => e.canal === CANAIS.portal).length;
  const janela_gratis = envios.filter((e) => e.canal === CANAIS.janela).length;
  const pagas = envios.filter((e) => e.canal === CANAIS.modelo).length;
  const custo = Number(custoPorMensagem) || 0;
  return {
    pacientes_portal: Number(pacientesPortal) || 0,
    pelo_portal,
    janela_gratis,
    pagas,
    economia_estimada: arred((pelo_portal + janela_gratis) * custo),
    gasto_estimado: arred(pagas * custo),
    custo_por_mensagem: custo,
  };
}
