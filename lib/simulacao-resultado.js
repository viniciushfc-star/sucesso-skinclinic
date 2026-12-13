/**
 * Simulação de resultado sobre a foto da paciente (servidor).
 *
 * 1) consentir: a paciente aceita ou recusa o uso de IA na foto (CFM 2.454/2026). Fica registrado.
 * 2) gerar: só com aceite, plano Com IA e uso do mês disponível. Vai à IA só o recorte da área;
 *    a resposta volta para a tela e NÃO é guardada. Registra quem gerou, quando, modelo e custo.
 * 3) salvar (opcional): a imagem, já com o aviso "Simulação ilustrativa — não é promessa de resultado",
 *    vai para o Storage com o prefixo da clínica e fica só no prontuário, marcada como simulação.
 *    Não entra nas fotos de evolução, na montagem antes/depois nem em download (CFM 2.336/2023).
 */

import { simularImagem, usosIaNoMes, limiteIaDoPlano } from "../ai/core/index.js";
import {
  AVISO_SIMULACAO,
  FEATURE_SIMULACAO,
  IMAGEM_SALVA_MAX_BYTES,
  RECORTE_MAX_BYTES,
  VERSAO_CONSENTIMENTO_SIMULACAO,
  caminhoSimulacao,
  lerImagemDataUrl,
  normalizarPedido,
  podeSimularFoto,
  promptSimulacao,
} from "../js/utils/simulacao-resultado.js";

export const TABELA_SIMULACAO = "simulacoes_resultado";
export const BUCKET_SIMULACAO = "client-photos";
const URL_ASSINADA_SEG = 3600;
/** O aceite vale para a consulta: novas variações dentro de 3 horas usam o mesmo aceite. */
const ACEITE_VALE_MS = 3 * 60 * 60 * 1000;

const COLUNAS =
  "id, org_id, client_id, foto_id, angulo, tipo, intensidade, status, consentimento, consentimento_em, consentimento_versao, consentimento_ref, gerado_por, gerado_por_nome, gerado_em, modelo, custo_usd, imagem_path, aviso_gravado, salvo_por, salvo_por_nome, salvo_em, created_at";

export class SimulacaoErro extends Error {
  constructor(status, message, motivo = null) {
    super(message);
    this.status = status;
    this.motivo = motivo;
  }
}

const IA_PADRAO = { simular: simularImagem };

async function lerLinha(admin, orgId, id) {
  if (!id) throw new SimulacaoErro(400, "Simulação não informada.");
  const { data, error } = await admin.from(TABELA_SIMULACAO).select(COLUNAS).eq("id", id).eq("org_id", orgId).maybeSingle();
  if (error) throw new SimulacaoErro(500, "Não foi possível ler a simulação agora.");
  if (!data) throw new SimulacaoErro(404, "Simulação não encontrada.");
  return data;
}

/** Passo 1: a paciente aceita ou recusa. Fica registrado nos dois casos. */
export async function registrarConsentimentoSimulacao(admin, { orgId, user, nome, clientId, fotoId, resposta }) {
  const consentimento = resposta === "aceito" ? "aceito" : resposta === "recusado" ? "recusado" : null;
  if (!consentimento) throw new SimulacaoErro(400, "Marque se a paciente concorda ou recusa o uso de IA na foto.");
  if (!clientId) throw new SimulacaoErro(400, "Paciente não informada.");
  const { data: cli } = await admin.from("clients").select("id").eq("id", clientId).eq("org_id", orgId).maybeSingle();
  if (!cli) throw new SimulacaoErro(404, "Paciente não encontrada nesta clínica.");
  const { data: foto } = await admin
    .from("client_evolution_photos")
    .select("id, client_id, angulo, photo_url")
    .eq("id", fotoId || "")
    .eq("org_id", orgId)
    .maybeSingle();
  if (!foto || foto.client_id !== clientId) throw new SimulacaoErro(404, "Foto não encontrada no prontuário desta paciente.");
  if (!podeSimularFoto(foto)) throw new SimulacaoErro(400, "Use uma foto padronizada de frente, 45° ou perfil.");
  const agora = new Date().toISOString();
  const { data, error } = await admin
    .from(TABELA_SIMULACAO)
    .insert({
      org_id: orgId,
      client_id: clientId,
      foto_id: foto.id,
      angulo: foto.angulo,
      status: consentimento === "aceito" ? "consentida" : "recusada",
      consentimento,
      consentimento_em: agora,
      consentimento_versao: VERSAO_CONSENTIMENTO_SIMULACAO,
      gerado_por: user?.id || null,
      gerado_por_nome: nome || null,
    })
    .select("id, status, consentimento, consentimento_em")
    .single();
  if (error || !data) throw new SimulacaoErro(500, "Não foi possível registrar o aceite agora.");
  return data;
}

/**
 * Passo 2: gera a simulação. Devolve a imagem para a tela; não guarda nada da imagem.
 * Nova variação na mesma consulta = registro novo ligado ao mesmo aceite (consentimento_ref).
 */
export async function gerarSimulacao(admin, { orgId, user, nome, id, tipo, intensidade, recorte, ia = IA_PADRAO, agora = new Date() }) {
  let buffer = null;
  try {
    const linha = await lerLinha(admin, orgId, id);
    if (linha.consentimento !== "aceito") {
      throw new SimulacaoErro(403, "A paciente recusou o uso de IA na foto. Nada foi enviado.", "recusado");
    }
    const pedido = normalizarPedido({ tipo, intensidade, angulo: linha.angulo });
    if (!pedido.ok) throw new SimulacaoErro(400, pedido.erro);
    const img = lerImagemDataUrl(recorte, RECORTE_MAX_BYTES);
    if (!img.ok) throw new SimulacaoErro(413, "Recorte inválido ou grande demais. Escolha uma área menor.", "tamanho");
    buffer = img.buffer;

    let alvo = linha;
    if (linha.status !== "consentida") {
      const desde = new Date(agora).getTime() - new Date(linha.consentimento_em).getTime();
      if (!(desde >= 0 && desde <= ACEITE_VALE_MS)) {
        throw new SimulacaoErro(409, "O aceite desta consulta venceu. Peça o aceite da paciente de novo.", "aceite_vencido");
      }
      const { data: nova, error } = await admin
        .from(TABELA_SIMULACAO)
        .insert({
          org_id: orgId,
          client_id: linha.client_id,
          foto_id: linha.foto_id,
          angulo: linha.angulo,
          status: "consentida",
          consentimento: "aceito",
          consentimento_em: linha.consentimento_em,
          consentimento_versao: linha.consentimento_versao,
          consentimento_ref: linha.consentimento_ref || linha.id,
          gerado_por: user?.id || null,
          gerado_por_nome: nome || null,
        })
        .select(COLUNAS)
        .single();
      if (error || !nova) throw new SimulacaoErro(500, "Não foi possível registrar a simulação agora.");
      alvo = nova;
    }

    const limite = await limiteIaDoPlano(admin, orgId, agora);
    if (limite <= 0) throw new SimulacaoErro(403, "A simulação de resultado faz parte do plano Com IA.", "plano");
    const usados = await usosIaNoMes(admin, orgId, agora);
    if (usados >= limite) throw new SimulacaoErro(429, `A clínica já usou os ${limite} usos de IA deste mês.`, "limite");

    const r = await ia.simular({
      imagem: buffer,
      mime: img.mime,
      prompt: promptSimulacao(pedido),
      userId: user?.id,
      orgId,
      feature: FEATURE_SIMULACAO,
    });
    if (!r?.b64) throw new SimulacaoErro(502, "A IA não devolveu a imagem. Tente de novo.", "vazio");

    const geradoEm = new Date().toISOString();
    await admin
      .from(TABELA_SIMULACAO)
      .update({
        status: "gerada",
        tipo: pedido.tipo,
        intensidade: pedido.intensidade,
        gerado_por: user?.id || null,
        gerado_por_nome: nome || null,
        gerado_em: geradoEm,
        modelo: r.model || null,
        custo_usd: Number(r.costUsd) || 0,
        updated_at: geradoEm,
      })
      .eq("id", alvo.id)
      .eq("org_id", orgId);
    return {
      id: alvo.id,
      imagem: `data:image/jpeg;base64,${r.b64}`,
      tipo: pedido.tipo,
      intensidade: pedido.intensidade,
      gerado_em: geradoEm,
      gerado_por_nome: nome || null,
      aviso: AVISO_SIMULACAO,
    };
  } finally {
    // LGPD: o recorte não fica guardado. Zera o que estava na memória.
    if (buffer && typeof buffer.fill === "function") buffer.fill(0);
  }
}

/** Passo 3 (opcional): guarda no prontuário, marcada como simulação, com o aviso gravado na imagem. */
export async function salvarSimulacao(admin, { orgId, user, nome, id, imagem, avisoGravado }) {
  const linha = await lerLinha(admin, orgId, id);
  if (linha.status === "salva") throw new SimulacaoErro(409, "Esta simulação já está no prontuário.");
  if (linha.status !== "gerada") throw new SimulacaoErro(409, "Gere a simulação antes de salvar.");
  if (!String(avisoGravado || "").trim()) {
    throw new SimulacaoErro(400, "A imagem salva precisa ter o aviso de simulação.");
  }
  const img = lerImagemDataUrl(imagem, IMAGEM_SALVA_MAX_BYTES);
  if (!img.ok || img.mime !== "image/jpeg") throw new SimulacaoErro(413, "Imagem inválida ou grande demais.", "tamanho");
  const path = caminhoSimulacao(orgId, linha.client_id, linha.id);
  if (!path) throw new SimulacaoErro(400, "Não foi possível montar o endereço da imagem.");
  const { error: errUp } = await admin.storage.from(BUCKET_SIMULACAO).upload(path, img.buffer, { contentType: "image/jpeg", upsert: false });
  if (errUp) throw new SimulacaoErro(500, "Não foi possível guardar a imagem agora.");
  const agora = new Date().toISOString();
  await admin
    .from(TABELA_SIMULACAO)
    .update({
      status: "salva",
      imagem_path: path,
      aviso_gravado: String(avisoGravado).slice(0, 200),
      salvo_por: user?.id || null,
      salvo_por_nome: nome || null,
      salvo_em: agora,
      updated_at: agora,
    })
    .eq("id", linha.id)
    .eq("org_id", orgId);
  return { id: linha.id, status: "salva", salvo_em: agora };
}

/** Simulações salvas da paciente, com URL assinada (expira em 1 hora). */
export async function simulacoesSalvas(admin, { orgId, clientId }) {
  if (!clientId) return [];
  const { data } = await admin
    .from(TABELA_SIMULACAO)
    .select(COLUNAS)
    .eq("org_id", orgId)
    .eq("client_id", clientId)
    .eq("status", "salva")
    .order("salvo_em", { ascending: false })
    .limit(30);
  const linhas = data || [];
  const prefixo = `${orgId}/`;
  return Promise.all(
    linhas.map(async (r) => {
      let url = null;
      if (r.imagem_path && String(r.imagem_path).startsWith(prefixo)) {
        try {
          const { data: s } = await admin.storage.from(BUCKET_SIMULACAO).createSignedUrl(r.imagem_path, URL_ASSINADA_SEG);
          url = s?.signedUrl || null;
        } catch (_) {
          url = null;
        }
      }
      return {
        id: r.id,
        foto_id: r.foto_id,
        angulo: r.angulo,
        tipo: r.tipo,
        intensidade: r.intensidade,
        gerado_por_nome: r.gerado_por_nome,
        gerado_em: r.gerado_em,
        salvo_em: r.salvo_em,
        aviso_gravado: r.aviso_gravado,
        url,
      };
    })
  );
}
