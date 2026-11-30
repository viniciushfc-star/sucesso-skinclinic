/**
 * Normaliza marcações 3D da carta clínica. Sem dosagem inventada.
 * Coordenadas de tela não são a referência persistente.
 */

import {
  ANATOMIA_MODELO,
  ANATOMIA_CAMADAS,
  ANATOMIA_STATUS,
  ANATOMIA_TIPOS,
  CONDICOES_CLINICAS,
  camadaPorProduto,
  mapaLegadoDaRegiao,
  vistaLegadaDaRegiao,
} from "./anatomia-modelo.js";

const TIPOS = new Set(ANATOMIA_TIPOS.map((t) => t.id));
const CAMADAS = new Set(ANATOMIA_CAMADAS.map((c) => c.id));
const STATUS = new Set(ANATOMIA_STATUS.map((s) => s.id));

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s || null;
}

export function statusClinico(mark) {
  const s = mark?.status;
  if (s === "planejado") return "planejado";
  if (s === "cancelado") return "cancelado";
  if (s === "realizado") return "aplicado";
  return "aplicado";
}

export function labelStatus(mark) {
  const s = statusClinico(mark);
  if (s === "planejado") return "Planejado";
  if (s === "cancelado") return "Cancelado";
  return "Realizado";
}

export function labelCamada(id) {
  return ANATOMIA_CAMADAS.find((c) => c.id === id)?.label || "Outro";
}

export function letraCamada(id) {
  return ANATOMIA_CAMADAS.find((c) => c.id === id)?.letra || "O";
}

export function corCamada(id) {
  return ANATOMIA_CAMADAS.find((c) => c.id === id)?.cor || "#57534e";
}

function labelProdutoOuCondicao(id) {
  const prodLabels = {
    botox: "Toxina",
    preenchimento: "Preenchimento",
    bioestimulador: "Bioestimulador",
    outro: "Outro",
  };
  if (prodLabels[id]) return prodLabels[id];
  return CONDICOES_CLINICAS.find((c) => c.id === id)?.label || null;
}

/** Texto da legenda no ponto: o que foi (ou será) feito naquela área. */
export function legendaDeMarcacao(mark, n = null) {
  const nome =
    mark?.nome ||
    labelProdutoOuCondicao(mark?.produto) ||
    (mark?.camada && mark.camada !== "outro" ? labelCamada(mark.camada) : null) ||
    (mark?.produto ? String(mark.produto) : null);
  const qty =
    mark?.quantidade != null && Number(mark.quantidade) !== 0
      ? `${mark.quantidade}${mark.unidade ? " " + mark.unidade : ""}`
      : null;
  const st = labelStatus(mark);
  const parts = [n != null ? String(n) : null, nome, qty, st].filter(Boolean);
  if (!nome && !qty) {
    return (n != null ? n + " · " : "") + "Sem produto · " + st;
  }
  return parts.join(" · ");
}

/** Linhas extras da ficha do ponto (técnica, observação). */
export function detalheLegenda(mark) {
  const bits = [];
  if (mark?.tecnica) bits.push(mark.tecnica);
  if (mark?.observacao) bits.push(mark.observacao);
  return bits.join(" · ");
}

export function normalizarMarcacao(raw, i = 0) {
  const p = raw && typeof raw === "object" ? raw : {};
  const region = str(p.region) || str(p.mapa) || "corpo";
  const tipo = TIPOS.has(p.tipo) ? p.tipo : "ponto";
  const camada = CAMADAS.has(p.camada) ? p.camada : camadaPorProduto(p.produto);
  const localX = num(p.local_x ?? p.local?.x ?? p.x);
  const localY = num(p.local_y ?? p.local?.y ?? p.y);
  const localZ = num(p.local_z ?? p.local?.z ?? p.z);
  const path = Array.isArray(p.path)
    ? p.path
        .map((pt) => ({
          x: num(pt.x ?? pt[0]),
          y: num(pt.y ?? pt[1]),
          z: num(pt.z ?? pt[2]),
        }))
        .filter((pt) => pt.x != null && pt.y != null && pt.z != null)
    : [];
  const xPct = num(p.x_pct);
  const yPct = num(p.y_pct);
  const u = num(p.u ?? p.uv?.x ?? p.uv_u);
  const v = num(p.v ?? p.uv?.y ?? p.uv_v);
  const temLocal = localX != null && localY != null && localZ != null;
  const temPct = xPct != null && yPct != null;
  const temUv = u != null && v != null;
  if (!temLocal && !temPct && !temUv && path.length < 2) return null;
  return {
    id: p.id != null ? String(p.id) : "p" + (i + 1),
    modelo_id: str(p.modelo_id) || ANATOMIA_MODELO.id,
    modelo_versao: str(p.modelo_versao) || ANATOMIA_MODELO.versao,
    mesh: str(p.mesh),
    region,
    mapa: str(p.mapa) || mapaLegadoDaRegiao(region),
    vista: str(p.vista) || vistaLegadaDaRegiao(region),
    tipo,
    camada,
    categoria: str(p.categoria) || camada,
    nome: str(p.nome),
    local_x: localX,
    local_y: localY,
    local_z: localZ,
    nx: num(p.nx ?? p.normal?.x),
    ny: num(p.ny ?? p.normal?.y),
    nz: num(p.nz ?? p.normal?.z),
    u,
    v,
    raio: num(p.raio),
    path,
    x_pct: xPct,
    y_pct: yPct,
    produto: str(p.produto),
    quantidade: num(p.quantidade),
    unidade: str(p.unidade),
    tecnica: str(p.tecnica),
    observacao: str(p.observacao ?? p.nota),
    status: statusClinico(p),
    profissional_id: str(p.profissional_id),
    created_at: str(p.created_at),
    visivel: p.visivel === false ? false : true,
  };
}

export function serializarMarcacao(p) {
  const n = normalizarMarcacao(p);
  if (!n) return null;
  const row = {
    id: n.id,
    modelo_id: n.modelo_id,
    modelo_versao: n.modelo_versao,
    mesh: n.mesh,
    region: n.region,
    mapa: n.mapa,
    vista: n.vista,
    tipo: n.tipo,
    camada: n.camada,
    categoria: n.categoria,
    nome: n.nome,
    local_x: n.local_x,
    local_y: n.local_y,
    local_z: n.local_z,
    nx: n.nx,
    ny: n.ny,
    nz: n.nz,
    u: n.u,
    v: n.v,
    raio: n.raio,
    x_pct: n.x_pct,
    y_pct: n.y_pct,
    produto: n.produto,
    quantidade: n.quantidade,
    unidade: n.unidade,
    tecnica: n.tecnica,
    observacao: n.observacao,
    x: n.local_x,
    y: n.local_y,
    z: n.local_z,
    nota: n.observacao,
    status: n.status,
    profissional_id: n.profissional_id,
    created_at: n.created_at,
  };
  if (n.path.length) row.path = n.path;
  return row;
}

export function serializarMarcacoes(list) {
  return (Array.isArray(list) ? list : []).map(serializarMarcacao).filter(Boolean);
}

/**
 * Envelope do prontuário visual 3D (guia de anamnese).
 * Mesh canônica da clínica — sem litros, circunferência ou desvio inventados.
 */
export function montarProntuarioVisual3d({ clientId, marks, metricas } = {}) {
  const marcacoes = serializarMarcacoes(marks).map((m) => ({
    x: m.local_x,
    y: m.local_y,
    z: m.local_z,
    nota: m.observacao || m.nome || null,
    region: m.region,
    camada: m.camada,
    produto: m.produto,
    quantidade: m.quantidade,
    unidade: m.unidade,
    status: m.status,
  }));
  const out = {
    paciente_id: clientId ? String(clientId) : null,
    avatar_url_mesh: ANATOMIA_MODELO.src,
    modelo_id: ANATOMIA_MODELO.id,
    modelo_versao: ANATOMIA_MODELO.versao,
    marcacoes_clinicas: marcacoes,
  };
  if (metricas && typeof metricas === "object") {
    const limpa = {};
    for (const [k, v] of Object.entries(metricas)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const inner = {};
        for (const [ik, iv] of Object.entries(v)) {
          const n = Number(iv);
          if (Number.isFinite(n)) inner[ik] = n;
        }
        if (Object.keys(inner).length) limpa[k] = inner;
      } else {
        const n = Number(v);
        if (Number.isFinite(n)) limpa[k] = n;
      }
    }
    if (Object.keys(limpa).length) out.metricas = limpa;
  }
  return out;
}

export function pctDeLocal(local, bbox) {
  if (!local || !bbox) return { x_pct: 50, y_pct: 50 };
  const sizeX = Math.max(1e-6, bbox.max.x - bbox.min.x);
  const sizeY = Math.max(1e-6, bbox.max.y - bbox.min.y);
  const x = ((local.x - bbox.min.x) / sizeX) * 100;
  const y = (1 - (local.y - bbox.min.y) / sizeY) * 100;
  return {
    x_pct: Math.min(100, Math.max(0, x)),
    y_pct: Math.min(100, Math.max(0, y)),
  };
}

export function camadaVisivel(mark, camadasOn) {
  if (mark?.visivel === false) return false;
  if (!camadasOn) return true;
  return camadasOn[mark.camada] !== false;
}
