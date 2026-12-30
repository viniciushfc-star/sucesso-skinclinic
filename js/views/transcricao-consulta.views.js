/**
 * Gravar consulta (ficha da paciente e atendimento da agenda).
 *
 * consentimento → gravação (pausar/parar, tempo máximo) → transcrição →
 * revisão lado a lado → "Aprovar e salvar no prontuário".
 * Sem aprovação nada vai para o prontuário. O áudio não fica guardado.
 */
import { marcarUso } from "../core/entrada-segura.js";
import { icone } from "../ui/icones.js";
import { openModal, closeModal, confirmar } from "../ui/modal.js";
import { toast, toastErro } from "../ui/toast.js";
import { t } from "../i18n/index.js";
import { AVISO_IA_GRAVACAO_CLINICA, CONSENTIMENTO_IA_GRAVACAO } from "../utils/avisos-legais.js";
import {
  BITRATE_AUDIO,
  CAMPOS_RASCUNHO,
  MINUTOS_PADRAO,
  audioCabe,
  minutosMaximos,
  rascunhoTemConteudo,
} from "../utils/transcricao-consulta.js";
import { enviarAudioConsulta, situacaoTranscricao, transcricaoAcao } from "../services/transcricao-consulta.service.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const mmss = (seg) => {
  const s = Math.max(0, Math.floor(seg));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** O navegador grava áudio? */
export function navegadorGrava() {
  return typeof window !== "undefined" && !!window.MediaRecorder && !!navigator?.mediaDevices?.getUserMedia;
}

function tipoAudio() {
  const MR = window.MediaRecorder;
  for (const tp of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"]) {
    if (MR?.isTypeSupported?.(tp)) return tp;
  }
  return "";
}

/** Botão "Gravar consulta" (HTML). */
export function botaoGravarConsulta(id = "btnGravarConsulta") {
  return `<button type="button" class="btn-secondary btn-gravar-consulta" id="${esc(id)}" title="${esc(t("A IA monta um rascunho da evolução; você revisa e aprova"))}">${icone("microfone")} ${esc(t("Gravar consulta"))}</button>`;
}

/**
 * Abre o fluxo de gravação.
 * @param {{ client: {id:string,name?:string}, agendaId?: string|null, aoSalvar?: Function }} opts
 */
export async function abrirGravacaoConsulta({ client, agendaId = null, aoSalvar } = {}) {
  if (!client?.id) return;
  let minutosMax = MINUTOS_PADRAO;
  let pendentes = [];
  try {
    const s = await situacaoTranscricao(client.id);
    minutosMax = minutosMaximos(s.minutos_max);
    pendentes = s.pendentes || [];
  } catch (e) {
    if (e?.motivo === "plano" || e?.status === 403) {
      toastErro(e, t("A transcrição da consulta faz parte do plano Com IA."));
      return;
    }
  }
  const estado = { client, agendaId, aoSalvar, minutosMax, registro: null, gravador: null };
  telaConsentimento(estado, pendentes);
}

/* ---------- 1. Consentimento ---------- */
function telaConsentimento(estado, pendentes = []) {
  const pend = pendentes[0];
  openModal(
    t("Gravar consulta"),
    `
    <div class="transc">
      ${pend ? `<p class="transc-pendente">${esc(t("Há um rascunho desta paciente esperando revisão."))} <button type="button" class="btn-link" id="transcAbrirPendente">${esc(t("Revisar agora"))}</button></p>` : ""}
      <p class="client-hint">${esc(t("Leia para a paciente antes de gravar:"))}</p>
      <blockquote class="transc-consentimento">${esc(t(CONSENTIMENTO_IA_GRAVACAO))}</blockquote>
      ${navegadorGrava() ? "" : `<p class="transc-erro">${esc(t("Este navegador não grava áudio. Use o Chrome, o Edge ou o Safari atualizado."))}</p>`}
      <p class="client-hint">${esc(t("Tempo máximo: {n} min. O áudio é apagado depois de virar texto.", { n: estado.minutosMax }))}</p>
      <div class="transc-acoes">
        <button type="button" class="btn-primary" id="transcAceita" ${navegadorGrava() ? "" : "disabled"}>${esc(t("Paciente concorda — gravar"))}</button>
        <button type="button" class="btn-secondary" id="transcRecusa">${esc(t("Paciente recusa"))}</button>
      </div>
    </div>`,
    () => {},
    () => pararTudo(estado),
    { hideSubmit: true, cardClass: "modal-card--compare" }
  );
  document.getElementById("transcAbrirPendente")?.addEventListener("click", () => {
    estado.registro = { id: pend.id };
    telaRevisao(estado, pend);
  });
  document.getElementById("transcRecusa")?.addEventListener("click", async () => {
    try {
      await transcricaoAcao("consentir", { client_id: estado.client.id, agenda_id: estado.agendaId, resposta: "recusado" });
      toast(t("Recusa registrada. Nada foi gravado."));
      closeModal();
    } catch (e) {
      toastErro(e);
    }
  });
  document.getElementById("transcAceita")?.addEventListener("click", async (ev) => {
    ev.currentTarget.disabled = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      toast(t("Sem acesso ao microfone. Libere o microfone no navegador e tente de novo."));
      ev.currentTarget.disabled = false;
      return;
    }
    try {
      estado.registro = await transcricaoAcao("consentir", { client_id: estado.client.id, agenda_id: estado.agendaId, resposta: "aceito" });
    } catch (e) {
      stream.getTracks().forEach((tr) => tr.stop());
      toastErro(e);
      ev.currentTarget.disabled = false;
      return;
    }
    telaGravacao(estado, stream);
  });
}

/* ---------- 2. Gravação ---------- */
function pararTudo(estado) {
  const g = estado.gravador;
  if (!g) return;
  clearInterval(g.relogio);
  g.cancelado = true;
  try {
    if (g.rec.state !== "inactive") g.rec.stop();
  } catch (_) {}
  g.stream.getTracks().forEach((tr) => tr.stop());
  g.partes = [];
  estado.gravador = null;
}

function telaGravacao(estado, stream) {
  const mime = tipoAudio();
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: BITRATE_AUDIO });
  const g = { rec, stream, partes: [], segundos: 0, relogio: null, cancelado: false };
  estado.gravador = g;
  const max = estado.minutosMax * 60;

  openModal(
    t("Gravando consulta"),
    `
    <div class="transc transc-gravando">
      <p class="transc-relogio" aria-live="polite"><span class="transc-ponto"></span> <span id="transcTempo">00:00</span> / ${mmss(max)}</p>
      <p class="client-hint">${esc(t("Fale normalmente. Pode pausar quando precisar."))}</p>
      <div class="transc-acoes">
        <button type="button" class="btn-secondary" id="transcPausar">${esc(t("Pausar"))}</button>
        <button type="button" class="btn-primary" id="transcParar">${esc(t("Parar e transcrever"))}</button>
      </div>
    </div>`,
    () => {},
    () => pararTudo(estado),
    { hideSubmit: true }
  );

  rec.ondataavailable = (e) => {
    if (e.data?.size) g.partes.push(e.data);
  };
  rec.onstop = () => {
    clearInterval(g.relogio);
    stream.getTracks().forEach((tr) => tr.stop());
    if (g.cancelado) return;
    const blob = new Blob(g.partes, { type: rec.mimeType || mime || "audio/webm" });
    g.partes = [];
    estado.gravador = null;
    enviar(estado, blob, g.segundos);
  };
  rec.start(1000);
  g.relogio = setInterval(() => {
    marcarUso(); // gravando a consulta: a tela não trava
    if (rec.state !== "recording") return;
    g.segundos += 1;
    const el = document.getElementById("transcTempo");
    if (el) el.textContent = mmss(g.segundos);
    if (g.segundos >= max) {
      toast(t("Tempo máximo atingido. Gravação encerrada."));
      rec.stop();
    }
  }, 1000);

  const btnPausar = document.getElementById("transcPausar");
  btnPausar?.addEventListener("click", () => {
    if (rec.state === "recording") {
      rec.pause();
      btnPausar.textContent = t("Continuar");
    } else if (rec.state === "paused") {
      rec.resume();
      btnPausar.textContent = t("Pausar");
    }
  });
  document.getElementById("transcParar")?.addEventListener("click", (ev) => {
    ev.currentTarget.disabled = true;
    if (rec.state !== "inactive") rec.stop();
  });
}

/* ---------- 3. Envio e transcrição ---------- */
async function enviar(estado, blob, segundos) {
  if (!audioCabe(blob.size)) {
    toast(t("A gravação ficou grande demais para enviar. Grave em partes menores."));
    closeModal();
    return;
  }
  openModal(
    t("Transcrevendo…"),
    `<div class="transc"><p class="client-hint">${esc(t("A IA está transcrevendo e montando o rascunho. Leva alguns segundos."))}</p></div>`,
    () => {},
    null,
    { hideSubmit: true }
  );
  try {
    const r = await enviarAudioConsulta({ id: estado.registro.id, blob, duracaoSeg: segundos });
    telaRevisao(estado, r);
  } catch (e) {
    toastErro(e, t("Não foi possível transcrever agora."));
    closeModal();
  }
}

/* ---------- 4. Revisão lado a lado ---------- */
function telaRevisao(estado, r) {
  const rasc = r.rascunho || {};
  const campos = CAMPOS_RASCUNHO.map(
    ([k, rotulo]) => `
      <label for="transcCampo_${k}">${esc(t(rotulo))}</label>
      <textarea id="transcCampo_${k}" data-campo="${k}" rows="${k === "avaliacao" || k === "procedimento" ? 3 : 2}" placeholder="${esc(t("Não foi dito na consulta"))}">${esc(rasc[k] || "")}</textarea>`
  ).join("");
  openModal(
    t("Revisar rascunho da consulta"),
    `
    <div class="transc transc-revisao">
      <p class="transc-aviso">${esc(t(AVISO_IA_GRAVACAO_CLINICA))}</p>
      <div class="transc-lados">
        <section class="transc-fonte">
          <h4>${esc(t("Transcrição"))}</h4>
          <div class="transc-texto" data-sem-traducao>${esc(r.transcricao || "")}</div>
        </section>
        <section class="transc-rascunho">
          <h4>${esc(t("Rascunho da evolução"))}</h4>
          ${campos}
        </section>
      </div>
      <div class="transc-acoes">
        <button type="button" class="btn-primary" id="transcAprovar">${esc(t("Aprovar e salvar no prontuário"))}</button>
        <button type="button" class="btn-secondary" id="transcDescartar">${esc(t("Descartar rascunho"))}</button>
      </div>
    </div>`,
    () => {},
    null,
    { hideSubmit: true, cardClass: "modal-card--compare" }
  );
  const lerCampos = () =>
    Object.fromEntries([...document.querySelectorAll(".transc-rascunho [data-campo]")].map((el) => [el.dataset.campo, el.value]));

  document.getElementById("transcAprovar")?.addEventListener("click", async (ev) => {
    const valores = lerCampos();
    if (!rascunhoTemConteudo(valores)) {
      toast(t("Preencha pelo menos um campo antes de aprovar."));
      return;
    }
    ev.currentTarget.disabled = true;
    try {
      await transcricaoAcao("aprovar", { id: estado.registro?.id || r.id, campos: valores });
      toast(t("Evolução salva no prontuário."));
      closeModal();
      await estado.aoSalvar?.();
    } catch (e) {
      toastErro(e);
      ev.currentTarget.disabled = false;
    }
  });
  document.getElementById("transcDescartar")?.addEventListener("click", async () => {
    if (!await confirmar(t("Descartar o rascunho? A transcrição também será apagada."))) return;
    try {
      await transcricaoAcao("descartar", { id: estado.registro?.id || r.id });
      toast(t("Rascunho descartado. Nada foi salvo no prontuário."));
      closeModal();
    } catch (e) {
      toastErro(e);
    }
  });
}
