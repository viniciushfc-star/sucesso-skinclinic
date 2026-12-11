/**
 * Transcrição da consulta (equipe): conversa com /api/transcricao-consulta.
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";

function urlCom(caminho, extra = {}) {
  const q = new URLSearchParams({ org: getActiveOrg() || "", ...extra });
  return `${caminho}?${q.toString()}`;
}

async function ler(res) {
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || "Não foi possível concluir agora.");
    err.motivo = json.motivo || null;
    err.status = res.status;
    throw err;
  }
  return json;
}

/** Tempo máximo da clínica e rascunhos da paciente esperando revisão. */
export async function situacaoTranscricao(clientId) {
  return ler(await apiFetch(urlCom("/api/transcricao-consulta", { client_id: clientId || "" })));
}

export async function transcricaoAcao(acao, corpo = {}) {
  return ler(await apiFetch(urlCom("/api/transcricao-consulta"), { method: "POST", json: { ...corpo, acao } }));
}

/** Envia o áudio cru (Blob). O servidor transcreve e apaga o áudio. */
export async function enviarAudioConsulta({ id, blob, duracaoSeg }) {
  const res = await apiFetch(urlCom("/api/transcricao-consulta-audio", { id, duracao: String(Math.round(duracaoSeg || 0)) }), {
    method: "POST",
    headers: { "Content-Type": blob.type || "audio/webm" },
    body: blob,
  });
  return ler(res);
}
