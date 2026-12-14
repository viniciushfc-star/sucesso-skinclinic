/**
 * Fotos padronizadas — telas da equipe (ficha da paciente).
 *   htmlSelectAngulo(id, valor)            select de ângulos por região (rosto / corpo)
 *   abrirCameraGuiada(ctx)                 câmera com a foto anterior transparente por cima
 *   abrirCameraGuiadaPaciente(id, opts)    a mesma câmera, já carregando as fotos da paciente
 *                                          (anamnese e painel do horário da agenda usam esta)
 *   htmlComparacaoDeslizante(a, d)         antes/depois com controle deslizante
 *   ligarComparacaoDeslizante(raiz)        liga o controle
 *   abrirMontagem(ctx)                     montagem com logo, datas e sessões, para baixar
 *   montarConsentimentoImagemFicha(el, c)  autorização de uso da imagem (separada do prontuário)
 *
 * Regras: o app não aplica filtro nem retoque (a foto gravada é a câmera pura);
 * divulgação só com autorização; sem ela, só uso interno com marca d'água.
 */
import { avisoConfiguracao, mensagemDeErro } from "../core/errors.js";
import { openModal, closeModal, confirmar } from "../ui/modal.js";
import { toast, toastErro } from "../ui/toast.js";
import { t } from "../i18n/index.js";
import { recursoDisponivel } from "../core/regiao.js";
import { startCameraCapture } from "../utils/camera.js";
import { criarQuadroAssinatura } from "../ui/quadro-assinatura.js";
import { hashContrato, nomeCompletoValido } from "../utils/contrato.js";
import { data as fmtData, dataHora as fmtDataHora } from "../utils/formato.js";
import {
  ANGULOS,
  REGIOES_ANGULO,
  DICA_LUZ,
  NIVEIS_IMAGEM,
  AVISO_CFM_DIVULGACAO,
  fotoGuia,
  opacidadeGuia,
  posicaoDeslizante,
  rotuloAngulo,
  rotuloNivel,
  consentimentoAtual,
  podeDivulgar,
  regrasMontagem,
  contarSessoes,
  legendaMontagem,
  temPromessaDeResultado,
  nomeArquivoMontagem,
  faixaOlhos,
  textoConsentimentoImagem,
  linhaHistoricoImagem,
  procedimentoIdPorNome,
  tipoFotoValido,
} from "../utils/fotos-padronizadas.js";
import { listEvolutionPhotosByClient, addEvolutionPhoto } from "../services/evolution-photos.service.js";
import { listProcedures } from "../services/procedimentos.service.js";
import { listarConsentimentosImagem, registrarConsentimentoImagem, SQL_FOTOS_PADRONIZADAS } from "../services/consentimento-imagem.service.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataBr = (iso) => {
  try {
    return fmtData(new Date(`${String(iso || "").slice(0, 10)}T12:00:00`));
  } catch (_) {
    return String(iso || "").slice(0, 10).split("-").reverse().join("/");
  }
};
const hojeLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* =========================================================
   Ângulos
========================================================= */

export function htmlSelectAngulo(id, valor = "") {
  const grupos = REGIOES_ANGULO.map(
    (r) =>
      `<optgroup label="${esc(t(r.rotulo))}">${ANGULOS.filter((a) => a.regiao === r.chave)
        .map((a) => `<option value="${esc(a.chave)}"${a.chave === valor ? " selected" : ""}>${esc(t(a.rotulo))}</option>`)
        .join("")}</optgroup>`
  ).join("");
  return `<select id="${esc(id)}"><option value="">${esc(t("— Sem ângulo —"))}</option>${grupos}</select>`;
}

export function rotuloAnguloTela(chave) {
  const r = rotuloAngulo(chave);
  return r ? t(r) : "";
}

/* =========================================================
   Câmera guiada (foto anterior transparente por cima)
========================================================= */

/**
 * @param {{ clientId: string, photos: object[], procedures: object[], addPhoto: Function, onSalvo: Function,
 *   tipo?: "antes"|"depois", procedureId?: string|null }} ctx  tipo e procedimento já escolhidos (opcional)
 */
export function abrirCameraGuiada({ clientId, photos = [], procedures = [], addPhoto, onSalvo, tipo: tipoInicial = "antes", procedureId: procInicial = null }) {
  const tipoSel = tipoFotoValido(tipoInicial);
  let pararCamera = null;
  let blob = null;
  const parar = () => {
    try {
      pararCamera?.();
    } catch (_) {}
    pararCamera = null;
  };
  openModal(
    t("Foto guiada"),
    `
    <p class="client-hint">${esc(t("A foto anterior do mesmo ângulo aparece transparente sobre a câmera. Alinhe o rosto (ou a região) com ela antes de bater."))}</p>
    <div class="camera-guiada-campos">
      <label>${esc(t("Ângulo"))}</label>
      ${htmlSelectAngulo("guiadaAngulo", "frente")}
      <label>${esc(t("Tipo"))}</label>
      <select id="guiadaTipo">
        <option value="antes"${tipoSel === "antes" ? " selected" : ""}>${esc(t("Antes"))}</option>
        <option value="depois"${tipoSel === "depois" ? " selected" : ""}>${esc(t("Depois"))}</option>
      </select>
      <label>${esc(t("Procedimento (mesmo no antes e no depois)"))}</label>
      <select id="guiadaProcedimento">
        <option value="">${esc(t("— Nenhum —"))}</option>
        ${(procedures || []).map((p) => `<option value="${esc(p.id)}"${procInicial && p.id === procInicial ? " selected" : ""}>${esc(p.name)}</option>`).join("")}
      </select>
      <label>${esc(t("Data da foto"))}</label>
      <input type="date" id="guiadaData" value="${hojeLocal()}">
    </div>
    <p class="camera-guiada-dica-topo">${esc(t(DICA_LUZ))}</p>
    <div id="guiadaPreview" class="clientes-foto-preview camera-guiada-preview"></div>
    `,
    async () => {
      if (!blob) {
        toast(t("Bata a foto antes de salvar."));
        return;
      }
      const angulo = document.getElementById("guiadaAngulo")?.value || null;
      const tipo = document.getElementById("guiadaTipo")?.value || "antes";
      const proc = document.getElementById("guiadaProcedimento")?.value || null;
      const data = document.getElementById("guiadaData")?.value || hojeLocal();
      const btn = document.querySelector("#modal form button[type='submit'], .modal-card button[type='submit']");
      if (btn) btn.disabled = true;
      try {
        const file = new File([blob], `guiada-${Date.now()}.jpg`, { type: "image/jpeg" });
        await addPhoto(clientId, data, tipo, file, proc, null, { angulo });
        parar();
        closeModal();
        toast(t("Foto gravada com o ângulo. Ela vira a guia da próxima sessão."));
        await onSalvo?.();
      } catch (err) {
        toastErro(err, t("Erro ao adicionar foto."));
      }
      if (btn) btn.disabled = false;
    },
    parar,
    { submitLabel: t("Salvar foto"), cardClass: "modal-card--compare" }
  );

  const montar = () => {
    parar();
    blob = null;
    const angulo = document.getElementById("guiadaAngulo")?.value || "";
    const proc = document.getElementById("guiadaProcedimento")?.value || null;
    const guia = fotoGuia(photos, { angulo, procedureId: proc });
    pararCamera = startCameraCapture(
      "guiadaPreview",
      (b) => {
        blob = b;
      },
      (msg) => toast(t(msg)),
      {
        facing: "environment",
        guiaUrl: guia?.photo_url || null,
        opacidade: opacidadeGuia(0.4),
        grade: true,
        dica: guia ? `${t("Guia")}: ${dataBr(guia.taken_at)} · ${rotuloAnguloTela(angulo)}` : "",
        textos: {
          opacidade: t("Transparência da foto anterior"),
          semGuia: t("Primeira foto deste ângulo: ela vira a guia das próximas."),
          grade: t("Grade de linhas"),
        },
      }
    );
  };
  document.getElementById("guiadaAngulo")?.addEventListener("change", montar);
  document.getElementById("guiadaProcedimento")?.addEventListener("change", montar);
  montar();
}

/**
 * A mesma câmera guiada da ficha, para quem não tem as fotos da paciente à mão
 * (anamnese, painel do horário da agenda). A foto vai para "Antes e depois" da paciente,
 * no nível prontuário: divulgar continua dependendo da autorização de uso da imagem.
 * @param {string} clientId
 * @param {{ tipo?: "antes"|"depois", procedimento?: string, procedureId?: string|null, onSalvo?: Function }} [opts]
 */
export async function abrirCameraGuiadaPaciente(clientId, { tipo = "antes", procedimento = "", procedureId = null, onSalvo } = {}) {
  if (!clientId) {
    toast(t("Escolha a paciente antes de tirar a foto."));
    return;
  }
  const [photos, lista] = await Promise.all([
    listEvolutionPhotosByClient(clientId).catch(() => []),
    listProcedures().catch(() => []),
  ]);
  const procedures = (lista || []).map((p) => ({ id: p.id, name: p.name || p.nome || "" }));
  abrirCameraGuiada({
    clientId,
    photos: photos || [],
    procedures,
    addPhoto: addEvolutionPhoto,
    tipo,
    procedureId: procedureId || procedimentoIdPorNome(procedures, procedimento),
    onSalvo,
  });
}

/* =========================================================
   Comparação com controle deslizante
========================================================= */

/**
 * @param {object} antes  { photo_url, taken_at }
 * @param {object} depois { photo_url, taken_at }
 * @param {{ rotuloAntes?: string, rotuloDepois?: string, dica?: string, extra?: string, classe?: string }} [opts]
 *   rótulos prontos (sem data) e HTML extra por cima das fotos (ex.: aviso fixo da simulação)
 */
export function htmlComparacaoDeslizante(antes, depois, opts = {}) {
  if (!antes?.photo_url || !depois?.photo_url) return "";
  const rotA = opts.rotuloAntes ?? `${t("Antes")} · ${dataBr(antes.taken_at)}`;
  const rotD = opts.rotuloDepois ?? `${t("Depois")} · ${dataBr(depois.taken_at)}`;
  const dica = opts.dica ?? t("Arraste para comparar antes e depois");
  return `
    <div class="comparar-deslizante${opts.classe ? ` ${esc(opts.classe)}` : ""}" data-pos="50">
      <img class="comparar-deslizante-depois" src="${esc(depois.photo_url)}" alt="${esc(rotD)}" draggable="false">
      <div class="comparar-deslizante-antes-wrap" style="clip-path: inset(0 50% 0 0)">
        <img class="comparar-deslizante-antes" src="${esc(antes.photo_url)}" alt="${esc(rotA)}" draggable="false">
      </div>
      <div class="comparar-deslizante-linha" style="left:50%"></div>
      <span class="comparar-deslizante-rotulo comparar-deslizante-rotulo--antes">${esc(rotA)}</span>
      <span class="comparar-deslizante-rotulo comparar-deslizante-rotulo--depois">${esc(rotD)}</span>
      ${opts.extra || ""}
    </div>
    <input type="range" class="comparar-deslizante-controle" min="0" max="100" value="50" aria-label="${esc(dica)}">
    <p class="client-hint">${esc(dica)}</p>`;
}

export function ligarComparacaoDeslizante(raiz) {
  const caixa = raiz?.querySelector(".comparar-deslizante");
  const controle = raiz?.querySelector(".comparar-deslizante-controle");
  if (!caixa || !controle) return;
  const aplicar = (v) => {
    const p = posicaoDeslizante(v);
    caixa.dataset.pos = String(p);
    const wrap = caixa.querySelector(".comparar-deslizante-antes-wrap");
    const linha = caixa.querySelector(".comparar-deslizante-linha");
    if (wrap) wrap.style.clipPath = `inset(0 ${100 - p}% 0 0)`;
    if (linha) linha.style.left = `${p}%`;
  };
  controle.addEventListener("input", () => aplicar(controle.value));
  // Arrastar direto na foto (dedo ou mouse).
  let arrastando = false;
  const mover = (e) => {
    const r = caixa.getBoundingClientRect();
    if (!r.width) return;
    const v = ((e.clientX - r.left) / r.width) * 100;
    controle.value = String(posicaoDeslizante(v));
    aplicar(controle.value);
  };
  caixa.addEventListener("pointerdown", (e) => {
    arrastando = true;
    caixa.setPointerCapture?.(e.pointerId);
    mover(e);
  });
  caixa.addEventListener("pointermove", (e) => arrastando && mover(e));
  caixa.addEventListener("pointerup", () => (arrastando = false));
  caixa.addEventListener("pointercancel", () => (arrastando = false));
}

/* =========================================================
   Montagem (logo, datas, sessões) para baixar
========================================================= */

export async function carregarImagem(url) {
  if (!url) return null;
  try {
    // Baixa como arquivo para o canvas poder exportar (imagem de outro endereço).
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) return null;
    const b = await res.blob();
    const objUrl = URL.createObjectURL(b);
    const img = new Image();
    img.decoding = "async";
    await new Promise((ok, erro) => {
      img.onload = ok;
      img.onerror = erro;
      img.src = objUrl;
    });
    return img;
  } catch (_) {
    return null;
  }
}

/** Desenha a imagem cobrindo o quadro (corta as sobras, sem esticar nem mudar cor). */
function desenharCobrindo(ctx, img, x, y, w, h) {
  const r = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / r;
  const sh = h / r;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = (img.naturalHeight - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function quebrarLinhas(ctx, texto, largura) {
  const palavras = String(texto || "").split(/\s+/);
  const linhas = [];
  let atual = "";
  for (const p of palavras) {
    const teste = atual ? `${atual} ${p}` : p;
    if (ctx.measureText(teste).width > largura && atual) {
      linhas.push(atual);
      atual = p;
    } else atual = teste;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

/**
 * Gera a montagem num canvas. Sem filtro: só posiciona as fotos e escreve os textos.
 * @returns {Promise<HTMLCanvasElement|null>}
 */
export async function desenharMontagem({ antes, depois, logoUrl, clinica, legenda, regras, posicaoOlhos }) {
  const [imgA, imgD, logo] = await Promise.all([carregarImagem(antes?.photo_url), carregarImagem(depois?.photo_url), carregarImagem(logoUrl)]);
  if (!imgA || !imgD) return null;
  const L = 1600;
  const pad = 32;
  const fotoW = (L - pad * 3) / 2;
  const fotoH = Math.round(fotoW * 1.25); // 4:5, o formato mais usado em redes
  const topo = 120;
  const avisoTxt = regras.avisoCfm ? t(AVISO_CFM_DIVULGACAO) : "";
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  ctx.font = "26px system-ui, sans-serif";
  const linhasAviso = avisoTxt ? quebrarLinhas(ctx, avisoTxt, L - pad * 2) : [];
  const rodape = 110 + linhasAviso.length * 34;
  canvas.width = L;
  canvas.height = topo + fotoH + rodape;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Topo: logo e nome da clínica
  let xNome = pad;
  if (logo) {
    const lh = 80;
    const lw = Math.min(240, (logo.naturalWidth / logo.naturalHeight) * lh);
    ctx.drawImage(logo, pad, (topo - lh) / 2, lw, lh);
    xNome = pad + lw + 20;
  }
  ctx.fillStyle = "#1c1917";
  ctx.font = "600 36px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(String(clinica || ""), xNome, topo / 2);

  // Fotos
  const y = topo;
  const xA = pad;
  const xD = pad * 2 + fotoW;
  desenharCobrindo(ctx, imgA, xA, y, fotoW, fotoH);
  desenharCobrindo(ctx, imgD, xD, y, fotoW, fotoH);

  // Olhos cobertos (divulgação sem rosto): mesma faixa nas duas fotos.
  if (regras.cobrirOlhos) {
    const f = faixaOlhos(posicaoOlhos);
    ctx.fillStyle = "#000000";
    for (const x of [xA, xD]) ctx.fillRect(x, y + fotoH * f.y, fotoW, fotoH * f.altura);
  }

  // Rótulos Antes / Depois com a data
  ctx.font = "600 30px system-ui, sans-serif";
  ctx.textBaseline = "top";
  const rotulo = (txt, x) => {
    const w = ctx.measureText(txt).width + 28;
    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.fillRect(x + 16, y + 16, w, 46);
    ctx.fillStyle = "#1c1917";
    ctx.fillText(txt, x + 30, y + 24);
  };
  rotulo(`${t("Antes")} · ${dataBr(antes.taken_at)}`, xA);
  rotulo(`${t("Depois")} · ${dataBr(depois.taken_at)}`, xD);

  // Rodapé: legenda (procedimento, datas, sessões) e aviso do CFM
  let yR = y + fotoH + 30;
  ctx.fillStyle = "#1c1917";
  ctx.font = "500 30px system-ui, sans-serif";
  ctx.fillText(legenda || "", pad, yR);
  yR += 50;
  ctx.fillStyle = "#57534e";
  ctx.font = "26px system-ui, sans-serif";
  for (const linha of linhasAviso) {
    ctx.fillText(linha, pad, yR);
    yR += 34;
  }

  // Marca d'água de uso interno
  if (regras.marcaDagua) {
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = "#b91c1c";
    ctx.font = "800 96px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.translate(canvas.width / 2, topo + fotoH / 2);
    ctx.rotate(-Math.PI / 9);
    const marca = t(regras.marcaDagua);
    for (const dy of [-fotoH / 3, 0, fotoH / 3]) ctx.fillText(marca, 0, dy);
    ctx.restore();
  }
  return canvas;
}

/**
 * @param {{ par: object, client: object, procMap: object, aplicados: object[], perfilClinica?: object }} ctx
 */
export async function abrirMontagem({ par, client, procMap = {}, aplicados = [], perfilClinica = null }) {
  if (!par?.antes || !par?.depois) {
    toast(t("Escolha um par de antes e depois."));
    return;
  }
  let historico = [];
  try {
    ({ historico } = await listarConsentimentosImagem(client?.id));
  } catch (_) {}
  const { nivel } = consentimentoAtual(historico);
  const cfm = recursoDisponivel("cfm");
  const procId = par.antes.procedure_id || par.depois.procedure_id;
  let procedimento = procId ? procMap[procId] || "" : "";
  if (temPromessaDeResultado(procedimento)) procedimento = "";
  const sessoes = contarSessoes(par, aplicados);
  let perfil = perfilClinica;
  if (!perfil) {
    try {
      const { getOrganizationProfile } = await import("../services/organization-profile.service.js");
      perfil = await getOrganizationProfile();
    } catch (_) {
      perfil = null;
    }
  }

  const divulgar = podeDivulgar(nivel);
  openModal(
    t("Montagem antes e depois"),
    `
    <p class="client-hint">${esc(t("Autorização de imagem"))}: <strong>${esc(t(rotuloNivel(nivel)))}</strong></p>
    <fieldset class="montagem-finalidade">
      <label><input type="radio" name="montagemFinalidade" value="interno" checked> ${esc(t("Uso interno (marca d'água \"uso interno\")"))}</label>
      <label><input type="radio" name="montagemFinalidade" value="divulgacao" ${divulgar ? "" : "disabled"}> ${esc(t("Divulgação (redes, site)"))}</label>
    </fieldset>
    ${divulgar ? "" : `<p class="form-warning">${esc(t("Sem autorização de divulgação. Baixe só para uso interno ou peça a autorização da paciente."))}</p>`}
    <label>${esc(t("Número de sessões"))}</label>
    <input type="number" id="montagemSessoes" min="1" max="99" value="${sessoes}">
    <div id="montagemOlhosWrap" hidden>
      <label>${esc(t("Altura da faixa nos olhos"))}</label>
      <input type="range" id="montagemOlhos" min="0.15" max="0.7" step="0.01" value="0.38">
    </div>
    ${cfm ? `<p class="montagem-aviso-cfm" id="montagemAvisoCfm" hidden>${esc(t(AVISO_CFM_DIVULGACAO))}</p>` : ""}
    <p class="client-hint">${esc(t("O app não aplica filtro nem retoque: as fotos saem como foram tiradas."))}</p>
    <div id="montagemPreview" class="montagem-preview" aria-live="polite"><p class="client-hint">${esc(t("Montando…"))}</p></div>
    `,
    () => baixar(),
    null,
    { submitLabel: t("Baixar imagem"), cardClass: "modal-card--compare" }
  );

  let canvasAtual = null;
  let finalidadeAtual = "interno";
  const finalidade = () => document.querySelector('input[name="montagemFinalidade"]:checked')?.value || "interno";

  async function redesenhar() {
    const f = finalidade();
    const regras = regrasMontagem({ finalidade: f, nivel, pais: cfm ? "BR" : "XX" });
    const olhosWrap = document.getElementById("montagemOlhosWrap");
    if (olhosWrap) olhosWrap.hidden = !regras.cobrirOlhos;
    const aviso = document.getElementById("montagemAvisoCfm");
    if (aviso) aviso.hidden = !(f === "divulgacao" && regras.avisoCfm);
    const legenda = legendaMontagem({
      procedimento,
      antes: par.antes,
      depois: par.depois,
      sessoes: Number(document.getElementById("montagemSessoes")?.value) || sessoes,
      fmtData: dataBr,
      tr: t,
    });
    const preview = document.getElementById("montagemPreview");
    const canvas = await desenharMontagem({
      antes: par.antes,
      depois: par.depois,
      logoUrl: perfil?.logo_url || "",
      clinica: perfil?.name || "",
      legenda,
      regras: regras.permitido ? regras : regrasMontagem({ finalidade: "interno" }),
      posicaoOlhos: Number(document.getElementById("montagemOlhos")?.value) || 0.38,
    });
    if (!preview) return;
    if (!canvas) {
      canvasAtual = null;
      preview.innerHTML = `<p class="form-warning">${esc(t("Não foi possível carregar as fotos para montar. Tente de novo."))}</p>`;
      return;
    }
    canvasAtual = canvas;
    finalidadeAtual = regras.permitido ? f : "interno";
    canvas.className = "montagem-canvas";
    preview.innerHTML = "";
    preview.appendChild(canvas);
  }

  function baixar() {
    if (!canvasAtual) {
      toast(t("Espere a montagem aparecer."));
      return;
    }
    // Confere de novo na hora de baixar.
    if (finalidadeAtual === "divulgacao" && !podeDivulgar(nivel)) {
      toast(t("Sem autorização de divulgação. Baixe só para uso interno ou peça a autorização da paciente."));
      return;
    }
    canvasAtual.toBlob(
      (b) => {
        if (!b) return toast(t("Não foi possível gerar a imagem."));
        const a = document.createElement("a");
        a.href = URL.createObjectURL(b);
        a.download = nomeArquivoMontagem({ finalidade: finalidadeAtual, depois: par.depois });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        import("../services/audit.service.js")
          .then((m) => m.audit?.({ action: "fotos.montagem_baixada", tableName: "client_evolution_photos", recordId: par.depois.id, metadata: { finalidade: finalidadeAtual, nivel } }))
          .catch(() => {});
        toast(finalidadeAtual === "divulgacao" ? t("Montagem baixada para divulgação.") : t("Montagem baixada para uso interno."));
      },
      "image/jpeg",
      0.92
    );
  }

  document.querySelectorAll('input[name="montagemFinalidade"]').forEach((r) => r.addEventListener("change", redesenhar));
  document.getElementById("montagemSessoes")?.addEventListener("change", redesenhar);
  document.getElementById("montagemOlhos")?.addEventListener("change", redesenhar);
  redesenhar();
}

/* =========================================================
   Autorização de uso da imagem (ficha)
========================================================= */

export async function montarConsentimentoImagemFicha(el, client, { canEdit = false } = {}) {
  if (!el || !client?.id) return;
  el.innerHTML = `<p class="client-hint">${esc(t("Carregando…"))}</p>`;
  let r;
  try {
    r = await listarConsentimentosImagem(client.id);
  } catch (err) {
    el.innerHTML = `<p class="client-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const { nivel, registro } = consentimentoAtual(r.historico);
  const lgpd = recursoDisponivel("lgpd");
  el.innerHTML = `
    <div class="imagem-consent">
      <h4 class="cliente-evolucao-title">${esc(t("Uso da imagem"))}</h4>
      <p class="client-hint">${esc(t("Autorização separada do prontuário. Sem autorização, as fotos ficam só no prontuário."))}${lgpd ? ` ${esc(t("(LGPD)"))}` : ""}</p>
      ${r.semTabela ? `<p class="form-warning">${esc(t(avisoConfiguracao(`Autorização de imagem: falta ${SQL_FOTOS_PADRONIZADAS}`)))}</p>` : ""}
      <p class="imagem-consent-atual imagem-consent-atual--${esc(nivel)}"><strong>${esc(t(rotuloNivel(nivel)))}</strong>${registro ? ` · ${esc(dataBr(registro.created_at))}` : ""}</p>
      ${canEdit && !r.semTabela ? `<div class="imagem-consent-acoes">
        <button type="button" class="btn-secondary btn-sm" id="btnImagemAutorizar">${esc(t("Registrar autorização"))}</button>
        ${nivel !== "prontuario" ? `<button type="button" class="btn-secondary btn-sm" id="btnImagemRevogar">${esc(t("Revogar"))}</button>` : ""}
      </div>` : ""}
      <p class="client-hint">${esc(t("A paciente também pode autorizar ou revogar pelo portal."))}</p>
      ${r.historico.length ? `<details class="imagem-consent-historico"><summary>${esc(t("Histórico"))} (${r.historico.length})</summary>
        <ul>${r.historico.map((h) => `<li>${esc(linhaHistoricoImagem(h, (iso) => fmtDataHora(new Date(iso)), t))}</li>`).join("")}</ul>
      </details>` : ""}
    </div>`;
  const recarregar = () => montarConsentimentoImagemFicha(el, client, { canEdit });
  el.querySelector("#btnImagemAutorizar")?.addEventListener("click", () => abrirAutorizacaoImagem(client, recarregar));
  el.querySelector("#btnImagemRevogar")?.addEventListener("click", async () => {
    if (!await confirmar(t("Revogar a autorização de imagem? As fotos voltam a ficar só no prontuário."))) return;
    try {
      await registrarConsentimentoImagem({ clientId: client.id, nivel: "prontuario", assinadoNome: "" });
      toast(t("Autorização revogada. As fotos ficam só no prontuário."));
      recarregar();
    } catch (err) {
      toastErro(err, t("Não foi possível concluir agora."));
    }
  });
}

/** Paciente assina na clínica (tablet): escolhe a opção, lê o texto, escreve o nome e assina. */
function abrirAutorizacaoImagem(client, aoSalvar) {
  let quadro = null;
  openModal(
    t("Autorização de uso da imagem"),
    `
    <p class="client-hint">${esc(t("Entregue o aparelho à paciente para ela escolher, ler e assinar."))}</p>
    <fieldset class="imagem-consent-niveis">
      ${NIVEIS_IMAGEM.filter((n) => n.chave !== "prontuario")
        .map((n, i) => `<label class="imagem-consent-nivel"><input type="radio" name="imagemNivel" value="${esc(n.chave)}" ${i === 0 ? "checked" : ""}>
          <strong>${esc(t(n.rotulo))}</strong><span>${esc(t(n.texto))}</span></label>`)
        .join("")}
    </fieldset>
    <p class="client-hint">${esc(t("Pode mudar ou revogar a qualquer momento, pelo portal ou na clínica."))}</p>
    <label for="imagemNome">${esc(t("Nome completo da paciente"))}</label>
    <input type="text" id="imagemNome" value="${esc(client?.name || "")}" autocomplete="off">
    <label>${esc(t("Assinatura"))}</label>
    <div class="portal-assinatura-quadro">
      <canvas id="imagemQuadro" aria-label="${esc(t("Quadro para desenhar a assinatura"))}"></canvas>
      <button type="button" class="btn-secondary btn-sm" id="imagemLimpar">${esc(t("Limpar"))}</button>
    </div>
    `,
    async () => {
      const nivel = document.querySelector('input[name="imagemNivel"]:checked')?.value;
      const nome = document.getElementById("imagemNome")?.value?.trim() || "";
      if (!nomeCompletoValido(nome)) return toast(t("Escreva o nome completo (nome e sobrenome)."));
      if (!quadro?.temTraco()) return toast(t("Peça para a paciente assinar no quadro."));
      try {
        const texto = textoConsentimentoImagem(nivel, { nome });
        const textoHash = await hashContrato(texto);
        await registrarConsentimentoImagem({ clientId: client.id, nivel, assinadoNome: nome, assinaturaImg: quadro.imagem(), textoHash });
        quadro?.destruir?.();
        closeModal();
        toast(t("Autorização registrada."));
        aoSalvar?.();
      } catch (err) {
        toastErro(err, t("Não foi possível concluir agora."));
      }
    },
    () => quadro?.destruir?.(),
    { submitLabel: t("Registrar autorização") }
  );
  const canvas = document.getElementById("imagemQuadro");
  if (canvas) {
    quadro = criarQuadroAssinatura(canvas);
    document.getElementById("imagemLimpar")?.addEventListener("click", quadro.limpar);
  }
}
