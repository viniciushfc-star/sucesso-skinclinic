/**
 * Estúdio de injetáveis — lógica pura (sem DOM), testável em Node.
 *
 * Trabalha sobre a foto do paciente com os 478 pontos do rosto detectados no
 * navegador (MediaPipe Face Landmarker). Coordenadas sempre normalizadas à foto
 * (0..1). Cada marcação guarda uma âncora em 3 pontos do rosto, então reaparece
 * no lugar certo na foto do retorno.
 *
 * Trajetos arteriais, forames e músculos são ESTIMATIVAS a partir da superfície
 * do rosto: a anatomia varia de pessoa para pessoa. Nada aqui substitui o
 * conhecimento do profissional. Sem dose sugerida: quem define a dose é quem aplica.
 */

export const ESTUDIO_VERSAO = 1;

/** Distância interpupilar média adulta, usada só para converter em mm aproximados. */
export const DIP_MEDIA_MM = 63;

export const VISTAS_ESTUDIO = [
  { id: "frontal", label: "Frontal", yaw: 0.5, tol: 0.07 },
  { id: "obliqua_dir", label: "45° direita", yaw: 0.3, tol: 0.1 },
  { id: "obliqua_esq", label: "45° esquerda", yaw: 0.7, tol: 0.1 },
  { id: "perfil_dir", label: "Perfil direito", yaw: null, tol: null },
  { id: "perfil_esq", label: "Perfil esquerdo", yaw: null, tol: null },
];

export const PRODUTOS_ESTUDIO = [
  {
    id: "toxina",
    produto: "botox",
    label: "Toxina botulínica",
    cor: "#0f5c62",
    unidade: "U",
    passo: 1,
    profundidades: ["Intramuscular", "Intradérmica", "Subcutânea"],
  },
  {
    id: "preenchimento",
    produto: "preenchimento",
    label: "Ácido hialurônico",
    cor: "#7c3aed",
    unidade: "ml",
    passo: 0.1,
    profundidades: ["Supraperiosteal", "Subcutâneo profundo", "Subcutâneo superficial", "Intradérmico"],
  },
  {
    id: "bioestimulador",
    produto: "bioestimulador",
    label: "Bioestimulador",
    cor: "#0369a1",
    unidade: "ml",
    passo: 0.1,
    profundidades: ["Subcutâneo", "Supraperiosteal"],
  },
  {
    id: "enzima",
    produto: "outro",
    label: "Hialuronidase / enzimas",
    cor: "#0f766e",
    unidade: "U",
    passo: 1,
    profundidades: ["Subcutânea", "Intradérmica"],
  },
];

export const TECNICAS = ["Agulha", "Cânula"];
export const APLICACOES = ["Bolus", "Retroinjeção linear", "Leque", "Microgotas"];
export const TIPOS_MARCA = ["ponto", "vetor", "area"];

export function produtoEstudio(id) {
  return PRODUTOS_ESTUDIO.find((p) => p.id === id) || PRODUTOS_ESTUDIO[0];
}

/* ---------- geometria básica ---------- */

const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const add = (a, v, k = 1) => ({ x: a.x + v.x * k, y: a.y + v.y * k });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });

/** Distância em pixels da foto (aspect = largura/altura). */
export function distPx(a, b, w = 1, h = 1) {
  return Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);
}

function distPontoSegmento(p, a, b, w, h) {
  const P = { x: p.x * w, y: p.y * h };
  const A = { x: a.x * w, y: a.y * h };
  const B = { x: b.x * w, y: b.y * h };
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const L2 = dx * dx + dy * dy;
  let t = L2 ? ((P.x - A.x) * dx + (P.y - A.y) * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy));
}

export function distPontoPolilinha(p, pts, w = 1, h = 1) {
  if (!pts?.length) return Infinity;
  if (pts.length === 1) return distPx(p, pts[0], w, h);
  let m = Infinity;
  for (let i = 0; i < pts.length - 1; i++) m = Math.min(m, distPontoSegmento(p, pts[i], pts[i + 1], w, h));
  return m;
}

/* ---------- pontos do rosto (MediaPipe) ---------- */

/** Lados do rosto: D = direito da pessoa (lado esquerdo da foto frontal). */
const LADOS = {
  D: { eyeO: 33, eyeI: 133, browI: 107, browIM: 66, browM: 105, browO: 70, ala: 129, com: 61, jawA: 172, jawL: 136, jawC: 150, cheek: 205, zyg: 116, lid: 145, side: 234, temple: 54 },
  E: { eyeO: 263, eyeI: 362, browI: 336, browIM: 296, browM: 334, browO: 300, ala: 358, com: 291, jawA: 397, jawL: 365, jawC: 379, cheek: 425, zyg: 345, lid: 374, side: 454, temple: 284 },
};

const MEIO = { topo: 10, glabela: 9, nasion: 168, dorso: 6, ponta: 4, pontaNariz: 1, subnasal: 2, labioSup: 0, labioSupInt: 13, labioInfInt: 14, labioInf: 17, mento: 152 };

const TESTA_TOPO = [54, 103, 67, 109, 10, 338, 297, 332, 284];
const SOBRANCELHA_D = [70, 63, 105, 66, 107];
const SOBRANCELHA_E = [300, 293, 334, 296, 336];

export function landmarksValidos(lm) {
  return Array.isArray(lm) && lm.length >= 468 && lm.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

/** Compacta [{x,y}] → [x0,y0,x1,y1…] com 4 casas (≈ 0,1 px numa foto de 1600 px). */
export function compactarLandmarks(lm) {
  if (!landmarksValidos(lm)) return null;
  const out = [];
  for (const p of lm.slice(0, 478)) out.push(Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4);
  return out;
}

export function expandirLandmarks(flat) {
  if (Array.isArray(flat) && flat.length && typeof flat[0] === "object") return landmarksValidos(flat) ? flat : null;
  if (!Array.isArray(flat) || flat.length < 936) return null;
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: Number(flat[i]), y: Number(flat[i + 1]) });
  return landmarksValidos(out) ? out : null;
}

function centroOlho(lm, lado) {
  const s = LADOS[lado];
  return lerp(lm[s.eyeO], lm[s.eyeI], 0.5);
}

/** Pose aproximada: giro (yaw 0..1, 0,5 = de frente) e inclinação em graus. */
export function poseDoRosto(lm, w = 1, h = 1) {
  if (!landmarksValidos(lm)) return null;
  const esq = lm[LADOS.D.side];
  const dir = lm[LADOS.E.side];
  const nariz = lm[MEIO.pontaNariz];
  const largura = dir.x - esq.x;
  const yaw = largura ? (nariz.x - esq.x) / largura : 0.5;
  const oD = centroOlho(lm, "D");
  const oE = centroOlho(lm, "E");
  const roll = (Math.atan2((oE.y - oD.y) * h, (oE.x - oD.x) * w) * 180) / Math.PI;
  return { yaw, roll };
}

/** Diz ao profissional como ajustar a pose para a vista escolhida. */
export function orientacaoPose(pose, vistaId) {
  const v = VISTAS_ESTUDIO.find((x) => x.id === vistaId);
  if (!pose) return { ok: false, texto: "Rosto não encontrado. Centralize o rosto na moldura." };
  if (Math.abs(pose.roll) > 4) return { ok: false, texto: pose.roll > 0 ? "Incline a cabeça um pouco para a direita da tela." : "Incline a cabeça um pouco para a esquerda da tela." };
  if (!v || v.yaw == null) return { ok: true, texto: "Perfil: alinhe orelha e nariz na horizontal." };
  const d = pose.yaw - v.yaw;
  if (Math.abs(d) <= v.tol) return { ok: true, texto: "Posição boa. Pode tirar a foto." };
  return { ok: false, texto: d > 0 ? "Gire o rosto um pouco para a esquerda da tela." : "Gire o rosto um pouco para a direita da tela." };
}

/** mm por pixel da foto, a partir da distância entre os olhos (aproximado). */
export function mmPorPx(lm, w, h) {
  if (!landmarksValidos(lm)) return null;
  const d = distPx(centroOlho(lm, "D"), centroOlho(lm, "E"), w, h);
  return d > 0 ? DIP_MEDIA_MM / d : null;
}

/* ---------- âncora: a marcação acompanha o rosto ---------- */

/**
 * Prende o ponto p a três pontos do rosto (coordenadas afins s,t).
 * Funciona dentro ou fora do triângulo; usa os vizinhos mais próximos.
 */
export function ancorar(p, lm, w = 1, h = 1) {
  if (!landmarksValidos(lm) || !p) return null;
  const ordem = lm
    .slice(0, 468)
    .map((q, i) => ({ i, d: distPx(p, q, w, h) }))
    .sort((a, b) => a.d - b.d);
  const a = ordem[0].i;
  const b = ordem[1].i;
  const A = lm[a];
  const B = lm[b];
  const minArea = 1e-7;
  for (let k = 2; k < Math.min(ordem.length, 40); k++) {
    const c = ordem[k].i;
    const C = lm[c];
    const det = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
    if (Math.abs(det) < minArea) continue;
    const px = p.x - A.x;
    const py = p.y - A.y;
    const s = (px * (C.y - A.y) - (C.x - A.x) * py) / det;
    const t = ((B.x - A.x) * py - px * (B.y - A.y)) / det;
    return { i: [a, b, c], st: [Math.round(s * 1e5) / 1e5, Math.round(t * 1e5) / 1e5] };
  }
  return null;
}

export function reprojetar(anc, lm) {
  if (!anc || !Array.isArray(anc.i) || anc.i.length !== 3 || !landmarksValidos(lm)) return null;
  const [A, B, C] = anc.i.map((i) => lm[i]);
  if (!A || !B || !C) return null;
  const [s, t] = anc.st;
  return { x: A.x + s * (B.x - A.x) + t * (C.x - A.x), y: A.y + s * (B.y - A.y) + t * (C.y - A.y) };
}

/** Pontos de uma marcação na foto atual: usa a âncora se houver rosto detectado. */
export function pontosDaMarca(marca, lm) {
  return (marca?.pts || []).map((q) => (lm && q.anc ? reprojetar(q.anc, lm) || q : q));
}

/* ---------- anatomia estimada ---------- */

function ladoPontos(lm, s) {
  const P = (i) => lm[i];
  const up = sub(P(MEIO.topo), P(MEIO.nasion));
  const arterias = [
    {
      id: "facial",
      label: "A. facial / angular",
      pts: [
        lerp(P(s.jawL), P(s.jawA), 0.35),
        lerp(P(s.com), P(s.side), 0.16),
        lerp(lerp(P(s.com), P(s.ala), 0.5), P(s.cheek), 0.25),
        lerp(P(s.ala), P(s.cheek), 0.12),
        lerp(P(s.ala), P(s.eyeI), 0.5),
        lerp(P(s.eyeI), P(MEIO.nasion), 0.35),
      ],
    },
    { id: "supratroclear", label: "A. supratroclear", pts: [lerp(P(s.browI), P(MEIO.nasion), 0.35), add(lerp(P(s.browI), P(MEIO.nasion), 0.35), up, 0.85)] },
    { id: "supraorbital", label: "A. supraorbital", pts: [lerp(P(s.browM), P(s.lid), 0.15), add(lerp(P(s.browM), P(s.lid), 0.15), up, 0.8)] },
    { id: "temporal", label: "A. temporal superficial (ramo frontal)", pts: [lerp(P(s.side), P(s.temple), 0.25), lerp(P(s.temple), P(s.browO), 0.35)] },
  ];
  const forames = [
    { id: "infraorbital", label: "Forame infraorbital", c: { x: P(s.lid).x, y: lerp(P(s.lid), P(s.ala), 0.45).y }, rMm: 4 },
    { id: "mentual", label: "Forame mentual", c: lerp(lerp(P(s.com), P(MEIO.labioInf), 0.12), P(s.jawC), 0.5), rMm: 4 },
  ];
  return { arterias, forames };
}

/** Trajetos arteriais e forames ESTIMADOS a partir do rosto detectado. */
export function zonasDeRisco(lm) {
  if (!landmarksValidos(lm)) return [];
  const out = [];
  for (const lado of ["D", "E"]) {
    const { arterias, forames } = ladoPontos(lm, LADOS[lado]);
    arterias.forEach((a) => out.push({ tipo: "arteria", lado, ...a }));
    forames.forEach((f) => out.push({ tipo: "forame", lado, ...f }));
  }
  const P = (i) => lm[i];
  out.push({ tipo: "arteria", lado: "M", id: "labial_sup", label: "A. labial superior", pts: [P(LADOS.D.com), lerp(P(MEIO.labioSup), P(MEIO.labioSupInt), 0.5), P(LADOS.E.com)] });
  out.push({ tipo: "arteria", lado: "M", id: "labial_inf", label: "A. labial inferior", pts: [P(LADOS.D.com), lerp(P(MEIO.labioInf), P(MEIO.labioInfInt), 0.5), P(LADOS.E.com)] });
  out.push({ tipo: "arteria", lado: "M", id: "dorsal_nasal", label: "A. dorsal do nariz (dorso nasal)", pts: [P(MEIO.nasion), P(MEIO.dorso), P(MEIO.ponta)] });
  return out;
}

function elipse(c, rx, ry, rot) {
  return { forma: "elipse", c, rx, ry, rot };
}

/** Músculos-alvo da toxina, ESTIMADOS (camada de apoio, não é dissecção). */
export function musculosEstimados(lm, w = 1, h = 1) {
  if (!landmarksValidos(lm)) return [];
  const P = (i) => lm[i];
  const out = [];
  const topo = TESTA_TOPO.map((i) => lerp(P(i), P(MEIO.glabela), 0.12));
  // contorno: topo da testa (direita→esquerda da foto), desce pela sobrancelha esquerda
  // (externa→interna) e volta pela direita (interna→externa).
  const sobE = SOBRANCELHA_E.map((i) => lerp(P(i), P(MEIO.topo), 0.14));
  const sobD = SOBRANCELHA_D.slice().reverse().map((i) => lerp(P(i), P(MEIO.topo), 0.14));
  out.push({ id: "frontal", label: "Frontal", forma: "poligono", pts: [...topo, ...sobE, ...sobD] });
  const dEyes = distPx(P(LADOS.D.browI), P(LADOS.E.browI), w, h);
  out.push({ id: "procero", label: "Prócero", ...elipse(lerp(P(MEIO.glabela), P(MEIO.nasion), 0.55), dEyes * 0.2, distPx(P(MEIO.glabela), P(MEIO.dorso), w, h) * 0.55, 0) });
  for (const lado of ["D", "E"]) {
    const s = LADOS[lado];
    const ang = (a, b) => (Math.atan2((b.y - a.y) * h, (b.x - a.x) * w) * 180) / Math.PI;
    const olhoLarg = distPx(P(s.eyeO), P(s.eyeI), w, h);
    const corrC = lerp(lerp(P(s.browI), P(s.browM), 0.4), P(MEIO.topo), 0.04);
    out.push({ id: "corrugador_" + lado, label: "Corrugador", ...elipse(corrC, distPx(P(s.browI), P(s.browM), w, h) * 0.55, olhoLarg * 0.18, ang(P(s.browI), P(s.browM))) });
    const lat = add(P(s.eyeO), sub(P(s.eyeO), P(s.eyeI)), 0.42);
    out.push({ id: "orbicular_" + lado, label: "Orbicular dos olhos (lateral)", ...elipse(lat, olhoLarg * 0.3, olhoLarg * 0.62, 0) });
    out.push({ id: "nasal_" + lado, label: "Nasal", ...elipse(lerp(P(MEIO.dorso), P(s.ala), 0.38), olhoLarg * 0.16, olhoLarg * 0.3, ang(P(MEIO.dorso), P(s.ala)) - 90) });
    const daoA = P(s.com);
    const daoB = P(s.jawC);
    out.push({ id: "dao_" + lado, label: "Depressor do ângulo da boca", ...elipse(lerp(daoA, daoB, 0.55), distPx(daoA, daoB, w, h) * 0.17, distPx(daoA, daoB, w, h) * 0.42, ang(daoA, daoB) - 90) });
    out.push({
      id: "masseter_" + lado,
      label: "Masseter",
      forma: "poligono",
      pts: [lerp(P(s.side), P(s.cheek), 0.1), lerp(P(s.side), P(s.cheek), 0.48), lerp(P(s.jawL), P(s.cheek), 0.2), lerp(P(s.jawA), P(s.jawL), 0.35), lerp(P(s.jawA), P(s.side), 0.15)],
    });
  }
  const mA = lerp(P(MEIO.labioInf), P(MEIO.mento), 0.6);
  out.push({ id: "mentual", label: "Mentual", ...elipse(mA, distPx(P(LADOS.D.com), P(LADOS.E.com), w, h) * 0.3, distPx(P(MEIO.labioInf), P(MEIO.mento), w, h) * 0.3, 0) });
  return out;
}

/* ---------- regiões (nome da área para o cliente e o prontuário) ---------- */

const REGIOES = [
  { id: "testa", label: "Testa", c: (P) => lerp(P(MEIO.topo), P(MEIO.glabela), 0.5) },
  { id: "glabela", label: "Glabela (entre as sobrancelhas)", c: (P) => P(MEIO.glabela) },
  { id: "pes_galinha_D", label: "Pés de galinha", c: (P) => add(P(33), sub(P(33), P(133)), 0.45) },
  { id: "pes_galinha_E", label: "Pés de galinha", c: (P) => add(P(263), sub(P(263), P(362)), 0.45) },
  { id: "olheira_D", label: "Olheira", c: (P) => lerp(P(145), P(129), 0.3) },
  { id: "olheira_E", label: "Olheira", c: (P) => lerp(P(374), P(358), 0.3) },
  { id: "malar_D", label: "Malar (maçã do rosto)", c: (P) => P(116) },
  { id: "malar_E", label: "Malar (maçã do rosto)", c: (P) => P(345) },
  { id: "nariz", label: "Nariz", c: (P) => lerp(P(6), P(1), 0.5) },
  { id: "sulco_D", label: "Sulco nasogeniano", c: (P) => lerp(P(129), P(61), 0.55) },
  { id: "sulco_E", label: "Sulco nasogeniano", c: (P) => lerp(P(358), P(291), 0.55) },
  { id: "labios", label: "Lábios", c: (P) => lerp(P(13), P(14), 0.5) },
  { id: "marionete_D", label: "Linha de marionete", c: (P) => lerp(P(61), P(150), 0.5) },
  { id: "marionete_E", label: "Linha de marionete", c: (P) => lerp(P(291), P(379), 0.5) },
  { id: "mento", label: "Mento (queixo)", c: (P) => lerp(P(17), P(152), 0.6) },
  { id: "mandibula_D", label: "Mandíbula", c: (P) => lerp(P(172), P(136), 0.5) },
  { id: "mandibula_E", label: "Mandíbula", c: (P) => lerp(P(397), P(365), 0.5) },
  { id: "temporal_D", label: "Têmpora", c: (P) => lerp(P(54), P(234), 0.4) },
  { id: "temporal_E", label: "Têmpora", c: (P) => lerp(P(284), P(454), 0.4) },
];

export function regiaoDoPonto(p, lm, w = 1, h = 1) {
  if (!landmarksValidos(lm) || !p) return null;
  const P = (i) => lm[i];
  let best = null;
  for (const r of REGIOES) {
    const d = distPx(p, r.c(P), w, h);
    if (!best || d < best.d) best = { d, r };
  }
  return best ? best.r.label : null;
}

/* ---------- risco por marcação ---------- */

/**
 * Distância (mm aproximados) de cada ponto da marcação ao trajeto estimado mais
 * próximo. nivel: "alto" (< 3 mm), "atencao" (< 8 mm) ou null.
 */
export function riscoDaMarca(marca, lm, w, h) {
  if (!landmarksValidos(lm) || !marca) return null;
  const k = mmPorPx(lm, w, h);
  if (!k) return null;
  const pts = pontosDaMarca(marca, lm);
  let pior = null;
  for (const z of zonasDeRisco(lm)) {
    for (const p of pts) {
      let mm;
      if (z.tipo === "arteria") mm = distPontoPolilinha(p, z.pts, w, h) * k;
      else mm = Math.max(0, distPx(p, z.c, w, h) * k - z.rMm);
      if (!pior || mm < pior.mm) pior = { mm, zona: z };
    }
  }
  if (!pior) return null;
  const nivel = pior.mm < 3 ? "alto" : pior.mm < 8 ? "atencao" : null;
  return { nivel, mm: Math.round(pior.mm * 10) / 10, label: pior.zona.label };
}

/* ---------- medidas de análise facial ---------- */

/**
 * Linhas e proporções para a análise (vista frontal).
 * Terço superior medido do topo detectado (não da linha do cabelo).
 */
export function analiseFacial(lm, w, h) {
  if (!landmarksValidos(lm)) return null;
  const P = (i) => lm[i];
  const k = mmPorPx(lm, w, h) || 0;
  const mm = (a, b) => Math.round(distPx(a, b, w, h) * k);
  const oD = centroOlho(lm, "D");
  const oE = centroOlho(lm, "E");
  const estomio = lerp(P(MEIO.labioSupInt), P(MEIO.labioInfInt), 0.5);
  const medio = Math.abs(P(MEIO.subnasal).y - P(MEIO.glabela).y) * h;
  const inferior = Math.abs(P(MEIO.mento).y - P(MEIO.subnasal).y) * h;
  const labSup = distPx(P(MEIO.labioSup), estomio, w, h);
  const labInf = distPx(estomio, P(MEIO.labioInf), w, h);
  const subEst = distPx(P(MEIO.subnasal), estomio, w, h);
  const estMento = distPx(estomio, P(MEIO.mento), w, h);
  const meioX = (p) => p.x - lerp(P(MEIO.topo), P(MEIO.mento), (p.y - P(MEIO.topo).y) / ((P(MEIO.mento).y - P(MEIO.topo).y) || 1)).x;
  const sim = (iD, iE) => {
    const a = Math.abs(meioX(P(iD))) * w;
    const b = Math.abs(meioX(P(iE))) * w;
    const m = Math.max(a, b) || 1;
    return Math.round((Math.abs(a - b) / m) * 100);
  };
  return {
    inclinacaoOlhos: Math.round(((Math.atan2((oE.y - oD.y) * h, (oE.x - oD.x) * w) * 180) / Math.PI) * 10) / 10,
    tercoMedioInferior: inferior ? Math.round((medio / inferior) * 100) / 100 : null,
    labioSupInf: labSup ? Math.round((labInf / labSup) * 100) / 100 : null,
    subnasalEstomioMento: subEst ? Math.round((estMento / subEst) * 100) / 100 : null,
    larguraBocaMm: k ? mm(P(LADOS.D.com), P(LADOS.E.com)) : null,
    assimetria: { olhos: sim(33, 263), boca: sim(61, 291), mandibula: sim(172, 397) },
    linhas: {
      media: [P(MEIO.topo), P(MEIO.mento)],
      olhos: [oD, oE],
      tercos: [P(MEIO.glabela).y, P(MEIO.subnasal).y, P(MEIO.mento).y],
      estomio: estomio.y,
    },
  };
}

/* ---------- alinhar a foto anterior pela posição dos olhos ---------- */

/** Transformação (escala+rotação+translação) que leva os olhos de B aos de A, em px. */
export function alinhamentoPorOlhos(lmA, dimA, lmB, dimB) {
  if (!landmarksValidos(lmA) || !landmarksValidos(lmB)) return null;
  const px = (p, d) => ({ x: p.x * d.w, y: p.y * d.h });
  const a1 = px(centroOlho(lmA, "D"), dimA);
  const a2 = px(centroOlho(lmA, "E"), dimA);
  const b1 = px(centroOlho(lmB, "D"), dimB);
  const b2 = px(centroOlho(lmB, "E"), dimB);
  const va = sub(a2, a1);
  const vb = sub(b2, b1);
  const lb = Math.hypot(vb.x, vb.y);
  if (!lb) return null;
  const s = Math.hypot(va.x, va.y) / lb;
  const r = Math.atan2(va.y, va.x) - Math.atan2(vb.y, vb.x);
  const a = s * Math.cos(r);
  const b = s * Math.sin(r);
  return { a, b, c: -b, d: a, e: a1.x - (a * b1.x - b * b1.y), f: a1.y - (b * b1.x + a * b1.y) };
}

/* ---------- totais, checklist, protocolo ---------- */

export function formatarDose(v, unidade) {
  if (v == null || v === "" || !Number.isFinite(Number(v))) return "—";
  const n = Number(v);
  const cent = Math.round(n * 100);
  const txt = unidade === "U" ? String(Math.round(n * 10) / 10).replace(".", ",") : (cent / 100).toFixed(cent % 10 ? 2 : 1).replace(".", ",");
  return `${txt} ${unidade}`;
}

/** Soma por produto (e por nome comercial + lote) só das marcações não canceladas. */
export function totaisDoPlano(marcas = []) {
  const porProduto = new Map();
  for (const m of marcas) {
    if (!m || m.status === "cancelado") continue;
    const p = produtoEstudio(m.camada);
    const cur = porProduto.get(p.id) || { id: p.id, label: p.label, cor: p.cor, unidade: p.unidade, marcas: 0, total: 0, semDose: 0, lotes: new Map() };
    cur.marcas += 1;
    const d = Number(m.dose);
    if (m.dose == null || m.dose === "" || !Number.isFinite(d)) cur.semDose += 1;
    else cur.total += d;
    const chave = [m.nome_produto || "", m.lote || ""].join("|");
    if (chave !== "|") {
      const l = cur.lotes.get(chave) || { nome: m.nome_produto || "", lote: m.lote || "", total: 0 };
      if (Number.isFinite(d)) l.total += d;
      cur.lotes.set(chave, l);
    }
    porProduto.set(p.id, cur);
  }
  return [...porProduto.values()].map((x) => ({ ...x, total: Math.round(x.total * 100) / 100, lotes: [...x.lotes.values()] }));
}

export function checklistPadrao({ temPreenchimento = false } = {}) {
  const base = [
    { id: "termo", texto: "Termo de consentimento assinado" },
    { id: "fotos", texto: "Fotos padronizadas do antes tiradas" },
    { id: "produto", texto: "Produto, lote e validade conferidos" },
    { id: "assepsia", texto: "Maquiagem removida e assepsia feita" },
  ];
  if (temPreenchimento) base.push({ id: "emergencia", texto: "Hialuronidase e kit de intercorrência à mão" });
  return base;
}

export const PROTOCOLO_OCLUSAO = [
  "Pare a injeção imediatamente.",
  "Observe a pele: palidez, aspecto manchado (livedo), dor fora do esperado ou enchimento capilar lento.",
  "Se foi ácido hialurônico: aplique hialuronidase na área afetada e ao redor, na dose do protocolo da clínica, e reavalie a perfusão a cada hora.",
  "Massageie e aqueça a área com compressa morna.",
  "Alteração visual, dor no olho ou perda de visão é emergência: acione o serviço de emergência e oftalmologia agora.",
  "Registre horário, ponto, produto, lote e cada conduta tomada.",
];

/* ---------- serialização para a ficha ---------- */

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 1e4) / 1e4);
const txt = (v, max = 120) => (v == null ? null : String(v).trim().slice(0, max) || null);

function limparPonto(q) {
  const x = num(q?.x);
  const y = num(q?.y);
  if (x == null || y == null) return null;
  const out = { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  if (q.anc && Array.isArray(q.anc.i) && q.anc.i.length === 3 && Array.isArray(q.anc.st)) {
    out.anc = { i: q.anc.i.map((i) => Math.max(0, Math.min(477, Math.round(Number(i) || 0)))), st: q.anc.st.slice(0, 2).map((v) => num(v) ?? 0) };
  }
  return out;
}

export function limparMarca(m) {
  if (!m || !TIPOS_MARCA.includes(m.tipo)) return null;
  const pts = (m.pts || []).map(limparPonto).filter(Boolean).slice(0, 200);
  const minimo = m.tipo === "ponto" ? 1 : m.tipo === "vetor" ? 2 : 3;
  if (pts.length < minimo) return null;
  const prod = produtoEstudio(m.camada);
  return {
    id: txt(m.id, 40) || Math.random().toString(36).slice(2, 10),
    tipo: m.tipo,
    vista: VISTAS_ESTUDIO.some((v) => v.id === m.vista) ? m.vista : "frontal",
    camada: prod.id,
    produto: prod.produto,
    unidade: prod.unidade,
    dose: num(m.dose),
    profundidade: txt(m.profundidade, 40),
    tecnica: TECNICAS.includes(m.tecnica) ? m.tecnica : null,
    aplicacao: APLICACOES.includes(m.aplicacao) ? m.aplicacao : null,
    nome_produto: txt(m.nome_produto, 80),
    lote: txt(m.lote, 40),
    regiao: txt(m.regiao, 60),
    obs: txt(m.obs, 300),
    status: ["planejado", "aplicado", "cancelado"].includes(m.status) ? m.status : "planejado",
    pts: m.tipo === "ponto" ? pts.slice(0, 1) : m.tipo === "vetor" ? pts.slice(0, 2) : pts,
  };
}

/** Plano pronto para gravar em ficha.planejamento_foto (JSON limpo). */
export function serializarPlano(plano = {}) {
  const vistas = {};
  for (const v of VISTAS_ESTUDIO) {
    const x = plano.vistas?.[v.id];
    if (!x?.foto_path) continue;
    vistas[v.id] = {
      foto_path: String(x.foto_path).slice(0, 300),
      w: Math.round(Number(x.w) || 0),
      h: Math.round(Number(x.h) || 0),
      lm: Array.isArray(x.lm) && typeof x.lm[0] === "number" ? x.lm : compactarLandmarks(x.lm),
      tirada_em: txt(x.tirada_em, 40),
    };
  }
  const checklist = {};
  for (const [k, v] of Object.entries(plano.checklist || {})) if (v === true && /^[a-z_]{1,20}$/.test(k)) checklist[k] = true;
  return {
    versao: ESTUDIO_VERSAO,
    vistas,
    marcas: (plano.marcas || []).map(limparMarca).filter(Boolean).slice(0, 400),
    checklist,
    intercorrencias: (plano.intercorrencias || []).slice(0, 20).map((i) => ({
      inicio: txt(i.inicio, 40),
      marca_id: txt(i.marca_id, 40),
      passos: (i.passos || []).filter((n) => Number.isInteger(n) && n >= 0 && n < PROTOCOLO_OCLUSAO.length),
      obs: txt(i.obs, 500),
    })),
    atualizado_em: txt(plano.atualizado_em, 40) || new Date().toISOString(),
  };
}

export function planoTemConteudo(plano) {
  return !!plano && (Object.keys(plano.vistas || {}).length > 0 || (plano.marcas || []).length > 0);
}

/** Uma linha para a ficha: "12 marcações · Toxina botulínica 24 U · Ácido hialurônico 1,0 ml". */
export function resumoDoPlano(plano) {
  if (!planoTemConteudo(plano)) return "";
  const n = (plano.marcas || []).filter((m) => m.status !== "cancelado").length;
  const fotos = Object.keys(plano.vistas || {}).length;
  const partes = [`${fotos} foto${fotos === 1 ? "" : "s"}`, `${n} marcaç${n === 1 ? "ão" : "ões"}`];
  for (const t of totaisDoPlano(plano.marcas)) {
    if (t.semDose === t.marcas) partes.push(`${t.label} sem dose definida`);
    else partes.push(`${t.label} ${formatarDose(t.total, t.unidade)}${t.semDose ? ` (+${t.semDose} sem dose)` : ""}`);
  }
  return partes.join(" · ");
}
