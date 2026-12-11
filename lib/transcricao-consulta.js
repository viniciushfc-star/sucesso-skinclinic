/**
 * Transcrição da consulta por IA (servidor).
 *
 * 1) consentimento: a paciente aceita ou recusa; fica registrado (quando, quem gravou, versão do texto).
 * 2) transcrever: só com consentimento aceito, plano Com IA e uso do mês disponível.
 *    O áudio só passa pela memória e é apagado logo depois (LGPD). Guarda transcrição + rascunho.
 * 3) aprovar: a profissional revisa; só aí entra no prontuário (client_events),
 *    marcado "Rascunho de IA revisado por <nome>". Sem aprovação nada vai para o prontuário.
 * 4) descartar: apaga transcrição e rascunho.
 */

import { askAI, COMPLEXITY, transcreverAudio } from "../ai/core/index.js";
import { lerAssinaturaClinica } from "./api-auth.js";
import { PLANOS, situacaoAssinatura } from "../js/core/planos-skinclinic.js";
import {
  FEATURE_TRANSCRICAO,
  VERSAO_CONSENTIMENTO_GRAVACAO,
  audioCabe,
  instrucaoRascunho,
  minutosMaximos,
  normalizarConsentimento,
  normalizarRascunho,
  payloadEvolucaoProntuario,
  rascunhoTemConteudo,
} from "../js/utils/transcricao-consulta.js";

const TABELA = "consulta_transcricoes";
const COLUNAS =
  "id, org_id, client_id, agenda_id, status, consentimento, consentimento_em, consentimento_versao, gravado_por, gravado_por_nome, idioma, duracao_seg, transcricao, rascunho, texto_aprovado, aprovado_por, aprovado_por_nome, aprovado_em, client_event_id, audio_guardado, created_at";

/** Feature registrada para o áudio: não conta como uso separado (uma gravação = um uso). */
export const FEATURE_AUDIO = `${FEATURE_TRANSCRICAO}-audio`;

export class TranscricaoErro extends Error {
  constructor(status, message, motivo = null) {
    super(message);
    this.status = status;
    this.motivo = motivo;
  }
}

const IA_PADRAO = { transcrever: transcreverAudio, perguntar: askAI };

function inicioDoMes(agora = new Date()) {
  const d = new Date(agora);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01T00:00:00.000Z`;
}

/** Nome da profissional para a marca do prontuário. */
export async function nomeDaPessoa(admin, user) {
  if (!user) return "";
  try {
    const { data } = await admin.from("profiles").select("nome").eq("id", user.id).maybeSingle();
    if (data?.nome && String(data.nome).trim()) return String(data.nome).trim();
  } catch (_) {
    /* sem tabela: usa o cadastro do login */
  }
  const meta = user.user_metadata || {};
  return String(meta.nome || meta.full_name || meta.name || user.email || "").trim();
}

async function idiomaDaClinica(admin, orgId) {
  try {
    const { data } = await admin.from("organizations").select("idioma").eq("id", orgId).maybeSingle();
    return data?.idioma || "pt-BR";
  } catch (_) {
    return "pt-BR";
  }
}

/** Usos de IA da clínica no mês (uma linha de custo = um uso; o áudio da gravação não conta à parte). */
export async function usosIaNoMes(admin, orgId, agora = new Date()) {
  const { data, error } = await admin
    .from("ai_usage_events")
    .select("feature, created_at")
    .eq("org_id", orgId)
    .gte("created_at", inicioDoMes(agora));
  if (error || !data) return 0;
  return data.filter((r) => r.feature !== FEATURE_AUDIO).length;
}

/** Limite de usos de IA do plano da clínica (sem assinatura registrada: o do plano Com IA). */
export async function limiteIaDoPlano(admin, orgId, agora = new Date()) {
  let row = null;
  try {
    row = await lerAssinaturaClinica(admin, orgId);
  } catch (_) {
    row = null;
  }
  const sit = situacaoAssinatura(row, new Date(agora).toISOString());
  if (!sit.ia) return 0;
  return Number(sit.plano?.limites?.ia_mes ?? PLANOS.ia.limites.ia_mes) || 0;
}

async function lerLinha(admin, orgId, id) {
  if (!id) throw new TranscricaoErro(400, "Gravação não informada.");
  const { data, error } = await admin.from(TABELA).select(COLUNAS).eq("id", id).eq("org_id", orgId).maybeSingle();
  if (error) throw new TranscricaoErro(500, "Não foi possível ler a gravação agora.");
  if (!data) throw new TranscricaoErro(404, "Gravação não encontrada.");
  return data;
}

/** Passo 1: a paciente aceita ou recusa. Fica registrado nos dois casos. */
export async function registrarConsentimento(admin, { orgId, user, nome, clientId, agendaId = null, resposta }) {
  const consentimento = normalizarConsentimento(resposta);
  if (!consentimento) throw new TranscricaoErro(400, "Marque se a paciente concorda ou recusa a gravação.");
  if (!clientId) throw new TranscricaoErro(400, "Paciente não informada.");
  const { data: cli } = await admin.from("clients").select("id").eq("id", clientId).eq("org_id", orgId).maybeSingle();
  if (!cli) throw new TranscricaoErro(404, "Paciente não encontrada nesta clínica.");
  const agora = new Date().toISOString();
  const { data, error } = await admin
    .from(TABELA)
    .insert({
      org_id: orgId,
      client_id: clientId,
      agenda_id: agendaId || null,
      status: consentimento === "aceito" ? "consentida" : "recusada",
      consentimento,
      consentimento_em: agora,
      consentimento_versao: VERSAO_CONSENTIMENTO_GRAVACAO,
      gravado_por: user?.id || null,
      gravado_por_nome: nome || null,
      audio_guardado: false,
    })
    .select("id, status, consentimento, consentimento_em")
    .single();
  if (error || !data) throw new TranscricaoErro(500, "Não foi possível registrar o consentimento agora.");
  return data;
}

/**
 * Passo 2: transcreve e monta o rascunho. O áudio é zerado na memória no fim, dando certo ou não.
 */
export async function transcreverConsulta(admin, { orgId, user, id, audio, mime, duracaoSeg, minutosMax, ia = IA_PADRAO, agora = new Date() }) {
  try {
    const linha = await lerLinha(admin, orgId, id);
    if (linha.consentimento !== "aceito") throw new TranscricaoErro(403, "A paciente recusou a gravação. Nada foi enviado para a IA.", "recusado");
    if (linha.status !== "consentida") throw new TranscricaoErro(409, "Esta gravação já foi transcrita.", "repetida");
    if (!audio || !audioCabe(audio.length)) {
      throw new TranscricaoErro(413, "Áudio vazio ou grande demais. Grave em partes menores.", "tamanho");
    }
    const maxSeg = minutosMaximos(minutosMax) * 60;
    const dur = Math.min(Math.max(1, Math.round(Number(duracaoSeg) || 0)), maxSeg + 30);

    const limite = await limiteIaDoPlano(admin, orgId, agora);
    if (limite <= 0) throw new TranscricaoErro(403, "A transcrição da consulta faz parte do plano Com IA.", "plano");
    const usados = await usosIaNoMes(admin, orgId, agora);
    if (usados >= limite) {
      throw new TranscricaoErro(429, `A clínica já usou os ${limite} usos de IA deste mês.`, "limite");
    }

    const idioma = linha.idioma || (await idiomaDaClinica(admin, orgId));
    const { text } = await ia.transcrever({
      audio,
      mime,
      duracaoSeg: dur,
      idioma,
      userId: user?.id,
      orgId,
      feature: FEATURE_AUDIO,
    });
    const transcricao = String(text || "").trim();
    if (!transcricao) throw new TranscricaoErro(422, "Não deu para entender a conversa. Tente gravar de novo, mais perto da paciente.", "vazio");

    let bruto = {};
    try {
      const r = await ia.perguntar({
        userId: user?.id,
        orgId,
        feature: FEATURE_TRANSCRICAO,
        question: `Transcrição da consulta:\n---\n${transcricao.slice(0, 30000)}\n---`,
        complexity: COMPLEXITY.MEDIUM,
        checks: {},
        outputType: "analysis",
        systemInstruction: instrucaoRascunho(idioma),
        skipCache: true,
        cacheTtlMs: 0,
        extraCreateOptions: { response_format: { type: "json_object" }, max_tokens: 900, temperature: 0 },
      });
      bruto = r?.content || {};
    } catch (e) {
      // Sem rascunho a profissional ainda tem a transcrição e preenche à mão.
      console.warn("[transcricao-consulta] rascunho", e?.message || e);
      bruto = {};
    }
    const rascunho = normalizarRascunho(bruto, transcricao);

    const { error } = await admin
      .from(TABELA)
      .update({ status: "transcrita", transcricao, rascunho, duracao_seg: dur, idioma, audio_guardado: false, updated_at: new Date().toISOString() })
      .eq("id", linha.id)
      .eq("org_id", orgId);
    if (error) throw new TranscricaoErro(500, "Transcrição feita, mas não foi possível guardar. Tente de novo.");
    return { id: linha.id, transcricao, rascunho, duracao_seg: dur };
  } finally {
    // LGPD: o áudio não fica guardado em lugar nenhum. Zera o que estava na memória.
    if (audio && typeof audio.fill === "function") audio.fill(0);
  }
}

/** Passo 3: a profissional aprova o texto revisado. Só aqui algo entra no prontuário. */
export async function aprovarTranscricao(admin, { orgId, user, nome, id, campos }) {
  const linha = await lerLinha(admin, orgId, id);
  if (linha.status !== "transcrita") {
    throw new TranscricaoErro(409, linha.status === "aprovada" ? "Esta evolução já está no prontuário." : "Não há rascunho para aprovar.", linha.status);
  }
  if (!rascunhoTemConteudo(campos)) throw new TranscricaoErro(400, "Preencha pelo menos um campo antes de aprovar.");
  const ev = payloadEvolucaoProntuario({
    campos,
    transcricaoId: linha.id,
    agendaId: linha.agenda_id,
    revisadoPor: user?.id,
    revisadoPorNome: nome,
  });
  if (!ev) throw new TranscricaoErro(400, "Preencha pelo menos um campo antes de aprovar.");
  const { data: evento, error: errEv } = await admin
    .from("client_events")
    .insert({ org_id: orgId, client_id: linha.client_id, created_by_user_id: user?.id || null, created_by_client: false, ...ev })
    .select("id")
    .single();
  if (errEv || !evento) throw new TranscricaoErro(500, "Não foi possível salvar no prontuário agora.");
  const agora = new Date().toISOString();
  await admin
    .from(TABELA)
    .update({
      status: "aprovada",
      texto_aprovado: ev.description,
      aprovado_por: user?.id || null,
      aprovado_por_nome: nome || null,
      aprovado_em: agora,
      client_event_id: evento.id,
      updated_at: agora,
    })
    .eq("id", linha.id)
    .eq("org_id", orgId);
  return { id: linha.id, client_event_id: evento.id, texto: ev.description, marca: ev.metadata.marca };
}

/** Passo 4 (opcional): descarta o rascunho. Apaga transcrição e rascunho. */
export async function descartarTranscricao(admin, { orgId, id }) {
  const linha = await lerLinha(admin, orgId, id);
  if (linha.status === "aprovada") throw new TranscricaoErro(409, "Esta evolução já está no prontuário.");
  await admin
    .from(TABELA)
    .update({ status: "descartada", transcricao: null, rascunho: null, updated_at: new Date().toISOString() })
    .eq("id", linha.id)
    .eq("org_id", orgId);
  return { id: linha.id, status: "descartada" };
}

/** Rascunhos da paciente esperando revisão (para não perder se a tela fechar). */
export async function pendentesDaPaciente(admin, { orgId, clientId }) {
  if (!clientId) return [];
  const { data } = await admin
    .from(TABELA)
    .select("id, agenda_id, status, transcricao, rascunho, duracao_seg, created_at")
    .eq("org_id", orgId)
    .eq("client_id", clientId)
    .eq("status", "transcrita")
    .order("created_at", { ascending: false })
    .limit(5);
  return data || [];
}
