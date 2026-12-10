/**
 * Detecção dos pontos do rosto no próprio navegador (MediaPipe Face Landmarker).
 * A foto NÃO sai do aparelho para esta análise: o modelo é baixado e roda local.
 * Carregado só quando o estúdio de injetáveis abre (versão fixa).
 */

const VERSAO = "0.10.14";
const BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSAO}`;
const MODELO = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const cache = { IMAGE: null, VIDEO: null };

async function criar(runningMode) {
  const vision = await import(/* @vite-ignore */ `${BASE}/vision_bundle.mjs`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  const opts = (delegate) => ({ baseOptions: { modelAssetPath: MODELO, delegate }, runningMode, numFaces: 1 });
  try {
    return await vision.FaceLandmarker.createFromOptions(fileset, opts("GPU"));
  } catch (_) {
    return vision.FaceLandmarker.createFromOptions(fileset, opts("CPU"));
  }
}

function detector(mode) {
  if (!cache[mode]) {
    cache[mode] = criar(mode).catch((e) => {
      cache[mode] = null;
      throw e;
    });
  }
  return cache[mode];
}

/** Começa a baixar o modelo em segundo plano (não trava a tela). */
export function preCarregarRosto() {
  detector("IMAGE").catch(() => {});
}

/** Pontos do rosto numa imagem/canvas: [{x,y}] normalizados ou null. */
export async function detectarRosto(imagem) {
  try {
    const d = await detector("IMAGE");
    const r = d.detect(imagem);
    const lm = r?.faceLandmarks?.[0];
    return lm && lm.length >= 468 ? lm.map((p) => ({ x: p.x, y: p.y })) : null;
  } catch (e) {
    console.warn("[ROSTO] detecção indisponível", e);
    return null;
  }
}

/** Para o guia da câmera: detecção num quadro de vídeo. */
export async function detectarRostoVideo(video, ts) {
  try {
    const d = await detector("VIDEO");
    const r = d.detectForVideo(video, ts);
    const lm = r?.faceLandmarks?.[0];
    return lm && lm.length >= 468 ? lm.map((p) => ({ x: p.x, y: p.y })) : null;
  } catch (_) {
    return null;
  }
}
