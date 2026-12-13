/**
 * Simulação de resultado sobre a foto da paciente — regras puras (tela, servidor e testes).
 *
 * É ferramenta de conversa na consulta, nunca promessa nem publicidade:
 *  - CFM 2.336/2023: proíbe promessa de resultado. A simulação não vai para a montagem
 *    antes/depois nem para download; fica só no prontuário (marcada) ou é mostrada sem salvar.
 *  - CFM 2.454/2026: a paciente aceita (ou recusa) antes de a IA tocar na foto;
 *    fica registrado quem gerou e quando; a decisão é da profissional.
 *  - LGPD: só o recorte da área vai para a IA, sem nome; o provedor não guarda para treino.
 *  - O aviso "Simulação ilustrativa — não é promessa de resultado" vale em qualquer país.
 */

/** Nome da função de IA (custo e contagem de usos: uma simulação = um uso). */
export const FEATURE_SIMULACAO = "simulacao-resultado";

/** Versão do texto de consentimento (mude quando o texto de avisos-legais.js mudar). */
export const VERSAO_CONSENTIMENTO_SIMULACAO = "ia-simulacao-2026-12";

/** Aviso fixo na tela e gravado em toda imagem salva. */
export const AVISO_SIMULACAO = "Simulação ilustrativa — não é promessa de resultado";

/** Só no Brasil (recursoDisponivel("cfm")). */
export const AVISO_CFM_SIMULACAO =
  "Resolução CFM 2.336/2023: simulação não pode ser usada em divulgação nem como promessa de resultado. " +
  "Resolução CFM 2.454/2026: a IA só entra com o aceite da paciente, e a decisão é da profissional.";

/** Ângulos padronizados de onde se pode simular (frente, 45° e perfil). */
export const ANGULOS_SIMULACAO = Object.freeze(["frente", "45_direita", "45_esquerda", "perfil_direito", "perfil_esquerdo"]);

/**
 * Tipos de simulação. `quadro` é a área sugerida na foto de frente (fração da largura/altura;
 * x,y = centro; lado = fração da menor dimensão). A profissional ajusta antes de gerar.
 */
export const TIPOS_SIMULACAO = Object.freeze([
  {
    chave: "rugas_testa",
    rotulo: "Suavizar rugas da testa",
    pedido: "soften the horizontal forehead lines",
    quadro: { x: 0.5, y: 0.22, lado: 0.55 },
  },
  {
    chave: "rugas_olhos",
    rotulo: "Suavizar rugas dos olhos",
    pedido: "soften the fine lines around the eyes (crow's feet)",
    quadro: { x: 0.5, y: 0.4, lado: 0.6 },
  },
  {
    chave: "olheira",
    rotulo: "Preencher olheira",
    pedido: "reduce the hollowness and shadow of the under-eye area (tear trough)",
    quadro: { x: 0.5, y: 0.44, lado: 0.55 },
  },
  {
    chave: "labios",
    rotulo: "Volume labial leve",
    pedido: "add a slight, natural volume to the lips while keeping their shape",
    quadro: { x: 0.5, y: 0.7, lado: 0.38 },
  },
  {
    chave: "mandibula",
    rotulo: "Contorno de mandíbula",
    pedido: "slightly define the jawline contour",
    quadro: { x: 0.5, y: 0.78, lado: 0.7 },
  },
  {
    chave: "manchas",
    rotulo: "Uniformizar manchas",
    pedido: "even out the dark spots and uneven skin tone",
    quadro: { x: 0.5, y: 0.55, lado: 0.65 },
  },
]);

export const INTENSIDADES_SIMULACAO = Object.freeze([
  { chave: "leve", rotulo: "Leve", pedido: "very subtle" },
  { chave: "moderada", rotulo: "Moderada", pedido: "moderate but natural" },
  { chave: "acentuada", rotulo: "Acentuada", pedido: "clearly visible but still realistic and natural" },
]);

/** Recorte enviado à IA: quadrado, até 1024 px (o lado vira o tamanho pedido). */
export const LADO_RECORTE = 1024;
/** Limites de bytes (já decodificados) para o recorte e a imagem salva. Cabem no envio da Vercel (4,5 MB). */
export const RECORTE_MAX_BYTES = 2_500_000;
export const IMAGEM_SALVA_MAX_BYTES = 3_000_000;
/** Lado maior da imagem salva no prontuário. */
export const LADO_MAX_SALVA = 1600;

export function tipoSimulacao(chave) {
  return TIPOS_SIMULACAO.find((t) => t.chave === chave) || null;
}

export function intensidadeSimulacao(chave) {
  return INTENSIDADES_SIMULACAO.find((i) => i.chave === chave) || null;
}

/** A foto serve para simular? (foto padronizada de frente, 45° ou perfil) */
export function podeSimularFoto(foto) {
  return Boolean(foto && foto.photo_url && ANGULOS_SIMULACAO.includes(String(foto.angulo || "")));
}

export function fotosSimulaveis(fotos = []) {
  return (fotos || []).filter(podeSimularFoto);
}

/**
 * Confere o pedido vindo da tela.
 * @returns {{ ok: true, tipo: string, intensidade: string, angulo: string } | { ok: false, erro: string }}
 */
export function normalizarPedido({ tipo, intensidade, angulo } = {}) {
  if (!tipoSimulacao(tipo)) return { ok: false, erro: "Escolha o que simular." };
  if (!intensidadeSimulacao(intensidade)) return { ok: false, erro: "Escolha a intensidade." };
  if (!ANGULOS_SIMULACAO.includes(String(angulo || ""))) {
    return { ok: false, erro: "Use uma foto padronizada de frente, 45° ou perfil." };
  }
  return { ok: true, tipo, intensidade, angulo };
}

/**
 * Instrução para a edição de imagem. Pede o mínimo: só a mudança escolhida,
 * mantendo a pessoa, a pele, a luz e o enquadramento (nada de filtro de beleza).
 */
export function promptSimulacao({ tipo, intensidade }) {
  const t = tipoSimulacao(tipo);
  const i = intensidadeSimulacao(intensidade);
  if (!t || !i) return "";
  return [
    "This is a close-up crop of a real patient's photo, used only to illustrate a possible aesthetic treatment during a medical consultation.",
    `Make one change only: ${t.pedido}, with a ${i.pedido} intensity.`,
    "Keep everything else exactly the same: identity, skin texture and pores, lighting, colors, hair, background and framing.",
    "Realistic and conservative. No makeup, no beauty filter, no smoothing outside the treated area, no text.",
  ].join(" ");
}

/** Quadro sugerido (em pixels) para o tipo, dentro da foto. Sempre quadrado e dentro da imagem. */
export function quadroSugerido(tipo, largura, altura) {
  const q = tipoSimulacao(tipo)?.quadro || { x: 0.5, y: 0.5, lado: 0.6 };
  return ajustarQuadro({ cx: q.x * largura, cy: q.y * altura, lado: q.lado * Math.min(largura, altura) }, largura, altura);
}

/**
 * Mantém o quadro quadrado e dentro da foto (lado mínimo 64 px).
 * @returns {{ x: number, y: number, lado: number }} canto de cima à esquerda + lado
 */
export function ajustarQuadro({ cx, cy, lado }, largura, altura) {
  const W = Math.max(1, Math.round(Number(largura) || 1));
  const H = Math.max(1, Math.round(Number(altura) || 1));
  const max = Math.min(W, H);
  const l = Math.round(Math.min(max, Math.max(Math.min(64, max), Number(lado) || max / 2)));
  const x = Math.round(Math.min(W - l, Math.max(0, (Number(cx) || W / 2) - l / 2)));
  const y = Math.round(Math.min(H - l, Math.max(0, (Number(cy) || H / 2) - l / 2)));
  return { x, y, lado: l };
}

/** Lê "data:image/jpeg;base64,…" e confere se é JPEG/PNG de verdade e cabe no limite. */
export function lerImagemDataUrl(dataUrl, maxBytes) {
  const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ""));
  if (!m) return { ok: false, erro: "Imagem inválida." };
  const base64 = m[2].replace(/\s+/g, "");
  const bytesAprox = Math.floor((base64.length * 3) / 4);
  if (!bytesAprox || bytesAprox > maxBytes) return { ok: false, erro: "Imagem grande demais." };
  const buf = Buffer.from(base64, "base64");
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (!(jpeg || png)) return { ok: false, erro: "Imagem inválida." };
  return { ok: true, buffer: buf, mime: jpeg ? "image/jpeg" : "image/png" };
}

/** Caminho no Storage: sempre com o prefixo da clínica (as regras do bucket olham o 1º pedaço). */
export function caminhoSimulacao(orgId, clientId, id) {
  const ok = (v) => /^[A-Za-z0-9_-]+$/.test(String(v || ""));
  if (!ok(orgId) || !ok(clientId) || !ok(id)) return null;
  return `${orgId}/${clientId}/simulacao/${id}.jpg`;
}

/** Linha do registro para a tela: "12/12/2026 · Suavizar rugas da testa (leve) · por Dra. Bia". */
export function rotuloSimulacao(r = {}, fmtData = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join("/"), tr = (s) => s) {
  const t = tipoSimulacao(r.tipo);
  const i = intensidadeSimulacao(r.intensidade);
  const oque = t ? `${tr(t.rotulo)}${i ? ` (${tr(i.rotulo).toLowerCase()})` : ""}` : "";
  const quem = r.gerado_por_nome ? `${tr("por")} ${r.gerado_por_nome}` : "";
  return [fmtData(r.gerado_em || r.created_at), oque, quem].filter(Boolean).join(" · ");
}
