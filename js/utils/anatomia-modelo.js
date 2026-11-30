/**
 * Prontuário visual da anamnese.
 * Default clínico: cartas estáticas em /img/mapas (foto da mulher).
 * O manequim 3D (GLB) permanece para quando a malha estiver pronta.
 * Marcações gravam x_pct/y_pct na carta + x/y/z locais (pés y=0, altura 1.7).
 * Sem litros, circunferência ou desvio postural inventados.
 */

export const ANATOMIA_MODELO = {
  id: "skinclinic-body",
  versao: "6",
  src: "/vendor/anatomia/skinclinic-body-v2.glb",
  licenca: "CC0 1.0 + cartas clínicas /img/mapas",
  formato: "glb",
  altura: 1.7,
};

/** Cartas clínicas estáticas (mapa atual até o 3D estar pronto). */
export const ANATOMIA_CARTAS = {
  rosto_frente: "/img/mapas/rosto-frente.jpg",
  rosto_perfil: "/img/mapas/rosto-perfil.jpg",
  rosto_tq: "/img/mapas/rosto-tres-quartos.jpg",
  corpo_frente: "/img/mapas/corpo-frente.jpg",
  corpo_costas: "/img/mapas/corpo-costas.jpg",
  gluteos: "/img/mapas/gluteos.jpg",
};

export const ANATOMIA_CAMADAS = [
  { id: "toxina", label: "Toxina botulínica", letra: "T", cor: "#0f5c62" },
  { id: "preenchimento", label: "Preenchimento", letra: "P", cor: "#7c3aed" },
  { id: "bioestimulador", label: "Bioestimuladores", letra: "B", cor: "#0369a1" },
  { id: "enzima", label: "Enzimas e outros injetáveis", letra: "E", cor: "#0f766e" },
  { id: "mancha", label: "Manchas / melasma", letra: "M", cor: "#92400e" },
  { id: "acne", label: "Acne", letra: "A", cor: "#b45309" },
  { id: "flacidez", label: "Flacidez", letra: "F", cor: "#6d28d9" },
  { id: "celulite", label: "Celulite", letra: "C", cor: "#be185d" },
  { id: "gordura", label: "Gordura localizada", letra: "G", cor: "#c2410c" },
  { id: "outro", label: "Outras condições / procedimentos", letra: "O", cor: "#57534e" },
];

export const CONDICOES_CLINICAS = [
  { id: "melasma", label: "Melasma", camada: "mancha" },
  { id: "hipercromia", label: "Hipercromia", camada: "mancha" },
  { id: "efelide", label: "Efélides", camada: "mancha" },
  { id: "acne_ativa", label: "Acne ativa", camada: "acne" },
  { id: "cicatriz_acne", label: "Cicatriz de acne", camada: "acne" },
  { id: "flacidez_cutanea", label: "Flacidez", camada: "flacidez" },
  { id: "celulite", label: "Celulite", camada: "celulite" },
  { id: "gordura_local", label: "Gordura localizada", camada: "gordura" },
];

export const ANATOMIA_TIPOS = [
  { id: "ponto", label: "Ponto clínico" },
  { id: "multi", label: "Vários pontos" },
  { id: "area", label: "Área preenchida" },
  { id: "desenho", label: "Desenho livre" },
  { id: "poligono", label: "Polígono" },
  { id: "obs", label: "Observação" },
];

export const ANATOMIA_STATUS = [
  { id: "planejado", label: "Planejado" },
  { id: "aplicado", label: "Realizado" },
  { id: "cancelado", label: "Cancelado" },
];

/**
 * Regiões no espaço canônico do manequim (não recortam foto).
 * dist = distância da câmera ao ampliar; az = azimute inicial em radianos.
 */
export const ANATOMIA_REGIOES = [
  { id: "corpo", label: "Corpo", y0: 0, y1: 1, dist: 3.35, az: 0.12, w: 0.7, h: 1.7, carta: "corpo_frente" },
  { id: "rosto", label: "Rosto", y0: 0.84, y1: 1, dist: 0.62, az: 0.08, w: 0.28, h: 0.28, carta: "rosto_frente" },
  { id: "pescoco", label: "Pescoço", y0: 0.76, y1: 0.86, dist: 0.7, az: 0.1, w: 0.22, h: 0.18, carta: "rosto_frente" },
  { id: "colo", label: "Colo", y0: 0.7, y1: 0.78, dist: 0.85, az: 0.1, w: 0.32, h: 0.16, carta: "corpo_frente" },
  { id: "busto", label: "Busto", y0: 0.62, y1: 0.74, dist: 0.9, az: 0.1, w: 0.36, h: 0.22, carta: "corpo_frente" },
  { id: "bracos", label: "Braços", y0: 0.48, y1: 0.78, dist: 1.35, az: 0.55, w: 1.1, h: 0.5, carta: "corpo_frente" },
  { id: "abdomen", label: "Abdômen", y0: 0.5, y1: 0.64, dist: 0.95, az: 0.08, w: 0.32, h: 0.24, carta: "corpo_frente" },
  { id: "flancos", label: "Flancos", y0: 0.5, y1: 0.64, dist: 1.05, az: 1.15, w: 0.4, h: 0.24, carta: "corpo_frente" },
  { id: "costas", label: "Costas", y0: 0.48, y1: 0.82, dist: 1.45, az: Math.PI, w: 0.4, h: 0.58, carta: "corpo_costas" },
  { id: "gluteos", label: "Glúteos", y0: 0.44, y1: 0.58, dist: 0.95, az: Math.PI, w: 0.36, h: 0.24, carta: "gluteos" },
  { id: "coxas", label: "Coxas", y0: 0.28, y1: 0.48, dist: 1.15, az: 0.2, w: 0.38, h: 0.34, carta: "corpo_costas" },
  { id: "pernas", label: "Pernas", y0: 0.02, y1: 0.32, dist: 1.35, az: 0.1, w: 0.32, h: 0.5, carta: "corpo_frente" },
];

export const ANGULOS_MANEQUIM = [
  { id: "frente", label: "Frente", az: 0 },
  { id: "dir", label: "Direita", az: Math.PI / 2 },
  { id: "costas", label: "Costas", az: Math.PI },
  { id: "esq", label: "Esquerda", az: -Math.PI / 2 },
];

export const ROSTO_VISTAS = [
  { id: "frente", label: "Frente", carta: "rosto_frente" },
  { id: "perfil", label: "Perfil", carta: "rosto_perfil" },
  { id: "tres_quartos", label: "3/4", carta: "rosto_tq" },
];

export const CORPO_VISTAS = [
  { id: "frente", label: "Frente", carta: "corpo_frente" },
  { id: "costas", label: "Costas", carta: "corpo_costas" },
];

export function regiaoPorId(id) {
  return ANATOMIA_REGIOES.find((r) => r.id === id) || ANATOMIA_REGIOES[0];
}

export function mapaLegadoDaRegiao(regionId) {
  const id = String(regionId || "");
  if (id === "rosto" || id === "pescoco" || id === "colo") return "rosto";
  if (id === "gluteos" || id === "coxas") return "gluteos";
  return "barriga";
}

export function vistaLegadaDaRegiao(regionId) {
  const id = String(regionId || "");
  if (id === "costas" || id === "gluteos" || id === "coxas") return "costas";
  if (id === "rosto") return "frente";
  return "frente";
}

export function camadaPorProduto(produtoId) {
  const p = String(produtoId || "");
  if (p === "botox") return "toxina";
  if (p === "preenchimento") return "preenchimento";
  if (p === "bioestimulador") return "bioestimulador";
  const cond = CONDICOES_CLINICAS.find((c) => c.id === p);
  if (cond) return cond.camada;
  return "outro";
}

/** Infere a região canônica pela altura normalizada (0 pés … 1 cabeça) e azimute da câmera. */
export function regiaoPorAltura(t, az = 0) {
  const h = Math.max(0, Math.min(1, Number(t) || 0));
  const back = Math.abs(Math.atan2(Math.sin(az), Math.cos(az))) > Math.PI * 0.6;
  if (h >= 0.84) return "rosto";
  if (h >= 0.76) return "pescoco";
  if (back && h >= 0.48 && h < 0.82) {
    if (h < 0.58) return "gluteos";
    return "costas";
  }
  if (h >= 0.7) return "colo";
  if (h >= 0.62) return "busto";
  if (h >= 0.5) return "abdomen";
  if (h >= 0.28) return "coxas";
  return "pernas";
}

export function marcaCompativelComModelo(mark, modelo = ANATOMIA_MODELO) {
  if (!mark) return false;
  const id = mark.modelo_id || modelo.id;
  const ver = String(mark.modelo_versao || modelo.versao);
  return id === modelo.id && ver === String(modelo.versao);
}

export function regioesToolbarHtml() {
  const grupos = [
    { label: "Visão", ids: ["corpo"] },
    { label: "Cabeça", ids: ["rosto", "pescoco"] },
    { label: "Tronco", ids: ["colo", "busto", "abdomen", "flancos", "costas"] },
    { label: "Inferior", ids: ["gluteos", "coxas", "pernas"] },
    { label: "Membros", ids: ["bracos"] },
  ];
  return grupos
    .map((g) => {
      const btns = g.ids
        .map((id) => {
          const r = ANATOMIA_REGIOES.find((x) => x.id === id);
          if (!r) return "";
          return `<button type="button" class="mapa-anatomico-regiao" data-regiao="${r.id}">${r.label}</button>`;
        })
        .join("");
      return `<div class="mapa-anatomico-grupo"><span>${g.label}</span>${btns}</div>`;
    })
    .join("");
}

/** Foto da carta para a região e a vista atuais. */
export function cartaClinicaSrc(regionId, vistaId) {
  const spec = regiaoPorId(regionId);
  const vista = String(vistaId || "");
  const face = spec.id === "rosto" || spec.id === "pescoco";
  if (face) {
    if (vista === "dir" || vista === "esq" || vista === "perfil") return ANATOMIA_CARTAS.rosto_perfil;
    if (vista === "costas" || vista === "tres_quartos") return ANATOMIA_CARTAS.rosto_tq;
    return ANATOMIA_CARTAS.rosto_frente;
  }
  if (spec.id === "gluteos" || spec.id === "coxas") {
    if (vista === "frente") return ANATOMIA_CARTAS.corpo_frente;
    return ANATOMIA_CARTAS.corpo_costas;
  }
  if (spec.id === "costas" || vista === "costas") return ANATOMIA_CARTAS.corpo_costas;
  if (spec.carta && ANATOMIA_CARTAS[spec.carta]) return ANATOMIA_CARTAS[spec.carta];
  return ANATOMIA_CARTAS.corpo_frente;
}
