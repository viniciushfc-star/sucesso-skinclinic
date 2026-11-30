/**
 * Carta clínica estática: foto da mulher + marcações na pele.
 * Usado até o manequim 3D ficar com qualidade clínica.
 */

import {
  ANATOMIA_MODELO,
  ANGULOS_MANEQUIM,
  cartaClinicaSrc,
  mapaLegadoDaRegiao,
  regiaoPorAltura,
  regiaoPorId,
  vistaLegadaDaRegiao,
} from "./anatomia-modelo.js";
import { camadaVisivel, corCamada, legendaDeMarcacao, normalizarMarcacao, statusClinico } from "./anatomia-marcacoes.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function tipoDaFerramenta(tool) {
  if (tool === "area" || tool === "poligono") return "area";
  if (tool === "desenho") return "desenho";
  if (tool === "obs") return "obs";
  return "ponto";
}

function camadaDaFerramenta(tool) {
  if (tool === "mancha") return "mancha";
  if (tool === "acne") return "acne";
  if (tool === "injetavel") return "toxina";
  return "outro";
}

function azDaVista(vista) {
  return vista === "costas" || vista === "esq" ? Math.PI : 0;
}

export function mountMapaAnatomicoEstatico(root, opts = {}) {
  if (!root) return null;
  root._mapaAnatomico?.dispose?.();

  const canEdit = opts.canEdit !== false;
  const statusEl = root.querySelector("[data-mapa-anatomico-status]");
  const stage = root.querySelector(".mapa-anatomico-stage") || root;
  let carta = root.querySelector("[data-mapa-carta]");
  if (!carta) {
    carta = document.createElement("div");
    carta.className = "mapa-anatomico-carta";
    carta.setAttribute("data-mapa-carta", "1");
    stage.appendChild(carta);
  }
  carta.setAttribute("data-mapa-anatomico", "1");

  let img = carta.querySelector("[data-mapa-img]");
  if (!img) {
    img = document.createElement("img");
    img.className = "mapa-anatomico-foto";
    img.setAttribute("data-mapa-img", "1");
    img.alt = "Carta clínica";
    carta.prepend(img);
  }
  let svg = carta.querySelector("[data-mapa-svg]");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "mapa-anatomico-svg");
    svg.setAttribute("data-mapa-svg", "1");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("preserveAspectRatio", "none");
    carta.appendChild(svg);
  }
  let labelsEl = carta.querySelector("[data-mapa-labels]") || root.querySelector("[data-mapa-labels]");
  if (!labelsEl) {
    labelsEl = document.createElement("div");
    labelsEl.className = "mapa-anatomico-labels";
    labelsEl.setAttribute("data-mapa-labels", "1");
    carta.appendChild(labelsEl);
  } else if (labelsEl.parentNode !== carta) {
    carta.appendChild(labelsEl);
  }

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  let disposed = false;
  let spec = regiaoPorId(opts.region || "corpo");
  let vista = opts.vista || vistaLegadaDaRegiao(spec.id);
  let tool = opts.tool || "injetavel";
  let raioBrush = 0.028;
  let camadasOn = opts.camadasOn || {};
  let marks = [];
  let selectedId = null;
  let draft = [];
  let zoom = 1;
  let pointerDown = null;

  function layoutCarta() {
    const nw = img.naturalWidth || 1;
    const nh = img.naturalHeight || 1;
    const sw = Math.max(1, stage.clientWidth);
    const sh = Math.max(1, stage.clientHeight);
    const fit = Math.min(sw / nw, sh / nh);
    const dw = nw * fit;
    const dh = nh * fit;
    carta.style.width = dw + "px";
    carta.style.height = dh + "px";
    carta.style.left = (sw - dw) / 2 + "px";
    carta.style.top = (sh - dh) / 2 + "px";
    const cy = (1 - (spec.y0 + spec.y1) / 2) * 100;
    carta.style.transformOrigin = spec.id === "corpo" ? "50% 50%" : `50% ${cy}%`;
    carta.style.transform = `scale(${zoom})`;
  }

  function mostrarCarta() {
    const src = cartaClinicaSrc(spec.id, vista);
    if (img.getAttribute("src") !== src) img.src = src;
    layoutCarta();
    rebuildMarks();
  }

  function hitFromEvent(e) {
    const box = carta.getBoundingClientRect();
    if (box.width < 8 || box.height < 8) return null;
    const x = ((e.clientX - box.left) / box.width) * 100;
    const y = ((e.clientY - box.top) / box.height) * 100;
    if (x < 0 || x > 100 || y < 0 || y > 100) return null;
    return { x_pct: x, y_pct: y };
  }

  function markFromPct(x_pct, y_pct) {
    const t = 1 - y_pct / 100;
    const az = azDaVista(vista);
    const region =
      spec.id !== "corpo" && spec.id !== "bracos" ? spec.id : regiaoPorAltura(t, az);
    const back = vista === "costas";
    const local_x = (x_pct / 100 - 0.5) * 0.45;
    const local_y = t * ANATOMIA_MODELO.altura;
    const local_z = back ? -0.08 : 0.08;
    return {
      modelo_id: ANATOMIA_MODELO.id,
      modelo_versao: ANATOMIA_MODELO.versao,
      mesh: "carta",
      region,
      mapa: mapaLegadoDaRegiao(region),
      vista: vista === "dir" || vista === "esq" ? "perfil" : vista || vistaLegadaDaRegiao(region),
      local_x,
      local_y,
      local_z,
      nx: 0,
      ny: 0,
      nz: back ? -1 : 1,
      u: x_pct / 100,
      v: 1 - y_pct / 100,
      x_pct,
      y_pct,
    };
  }

  function visibleMarks() {
    return marks.filter((mk) => {
      if (!camadaVisivel(mk, camadasOn)) return false;
      const srcNow = cartaClinicaSrc(spec.id, vista);
      const srcMk = cartaClinicaSrc(mk.region || spec.id, mk.vista || vista);
      return srcNow === srcMk;
    });
  }

  function pctOf(mk, pt) {
    if (pt && pt.x != null && mk.x_pct == null) {
      return { x: (pt.x / 0.45 + 0.5) * 100, y: (1 - pt.y / ANATOMIA_MODELO.altura) * 100 };
    }
    if (pt && pt.x_pct != null) return { x: pt.x_pct, y: pt.y_pct };
    if (mk.x_pct != null && mk.y_pct != null) return { x: mk.x_pct, y: mk.y_pct };
    if (mk.local_x != null && mk.local_y != null) {
      return {
        x: (mk.local_x / 0.45 + 0.5) * 100,
        y: (1 - mk.local_y / ANATOMIA_MODELO.altura) * 100,
      };
    }
    return null;
  }

  function rebuildMarks() {
    const vis = visibleMarks();
    const nodes = [];
    vis.forEach((mk) => {
      const cor = corCamada(mk.camada);
      const r = Math.max(1.1, (mk.raio || 0.028) * 70);
      const pts = mk.path?.length
        ? mk.path.map((p) => pctOf(mk, p)).filter(Boolean)
        : [pctOf(mk)].filter(Boolean);
      if (mk.tipo === "desenho" || mk.tipo === "area" || mk.tipo === "poligono") {
        if (pts.length >= 2) {
          const d = pts.map((p, i) => `${i ? "L" : "M"} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" ");
          const close = mk.tipo === "area" || mk.tipo === "poligono" ? " Z" : "";
          nodes.push(
            `<path d="${d}${close}" fill="${mk.tipo === "desenho" ? "none" : cor}" fill-opacity="${mk.tipo === "desenho" ? 0 : 0.28}" stroke="${cor}" stroke-width="0.7" vector-effect="non-scaling-stroke"/>`
          );
        }
      } else if (mk.camada === "mancha" || mk.tipo === "area") {
        pts.forEach((p) => {
          nodes.push(`<circle cx="${p.x}" cy="${p.y}" r="${r}" fill="${cor}" fill-opacity="0.42"/>`);
        });
      } else if (mk.camada === "acne") {
        pts.forEach((p) => {
          nodes.push(`<circle cx="${p.x}" cy="${p.y}" r="${Math.max(0.7, r * 0.35)}" fill="${cor}"/>`);
        });
      }
    });
    draft.forEach((p) => {
      nodes.push(`<circle cx="${p.x_pct}" cy="${p.y_pct}" r="1.1" fill="#57534e"/>`);
    });
    if (draft.length >= 2) {
      const d = draft.map((p, i) => `${i ? "L" : "M"} ${p.x_pct.toFixed(2)} ${p.y_pct.toFixed(2)}`).join(" ");
      nodes.push(`<path d="${d}" fill="none" stroke="#57534e" stroke-width="0.6" vector-effect="non-scaling-stroke"/>`);
    }
    svg.innerHTML = nodes.join("");

    labelsEl.innerHTML = vis
      .map((mk, i) => {
        const n = i + 1;
        const st = statusClinico(mk);
        const p = pctOf(mk);
        if (!p) return "";
        return `<button type="button" class="mapa-anatomico-pin ${st} ${mk.id === selectedId ? "is-on" : ""}" data-pin="${esc(mk.id)}" style="left:${p.x}%;top:${p.y}%" title="${esc(legendaDeMarcacao(mk, n))}">
          <span class="mapa-anatomico-pin-n">${n}</span>
          <span class="mapa-anatomico-pin-txt">${esc(legendaDeMarcacao(mk))}</span>
        </button>`;
      })
      .join("");
    labelsEl.querySelectorAll("[data-pin]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const mk = api.select(el.getAttribute("data-pin"));
        if (mk) opts.onSelect?.(mk);
      });
    });
  }

  function emitChange() {
    opts.onChange?.(marks.slice());
    rebuildMarks();
  }

  function onPointerDown(e) {
    pointerDown = { x: e.clientX, y: e.clientY };
  }
  function onPointerUp(e) {
    if (!pointerDown || !canEdit || disposed) return;
    const moved = Math.abs(e.clientX - pointerDown.x) + Math.abs(e.clientY - pointerDown.y);
    pointerDown = null;
    if (moved > 8) return;
    const hit = hitFromEvent(e);
    if (!hit) return;
    if (tool === "desenho" || tool === "area" || tool === "poligono") {
      draft.push({ ...hit, ...markFromPct(hit.x_pct, hit.y_pct) });
      rebuildMarks();
      setStatus(draft.length + " no traço · Concluir para fechar a área");
      return;
    }
    const base = markFromPct(hit.x_pct, hit.y_pct);
    const mk = normalizarMarcacao({
      id: "p" + Date.now(),
      tipo: tipoDaFerramenta(tool),
      camada: camadaDaFerramenta(tool),
      produto: tool === "mancha" ? "melasma" : tool === "acne" ? "acne_ativa" : null,
      raio: tool === "mancha" ? raioBrush : tool === "acne" ? Math.min(0.012, raioBrush * 0.35) : 0.01,
      ...base,
      status: "planejado",
      created_at: new Date().toISOString(),
    });
    if (!mk) return;
    marks.push(mk);
    selectedId = mk.id;
    emitChange();
    opts.onSelect?.(mk);
    setStatus(regiaoPorId(mk.region).label + " · " + legendaDeMarcacao(mk));
  }
  function onDblClick(e) {
    e.preventDefault();
    api.finishDraft();
  }

  carta.addEventListener("pointerdown", onPointerDown);
  carta.addEventListener("pointerup", onPointerUp);
  carta.addEventListener("dblclick", onDblClick);
  img.addEventListener("load", layoutCarta);
  const ro = new ResizeObserver(layoutCarta);
  ro.observe(stage);

  const api = {
    getMarks: () => marks.map((m) => ({ ...m })),
    setMarks(list) {
      marks = (Array.isArray(list) ? list : []).map((m, i) => normalizarMarcacao(m, i)).filter(Boolean);
      rebuildMarks();
    },
    select(id) {
      selectedId = id;
      const mk = marks.find((m) => m.id === id);
      if (mk?.region && mk.region !== spec.id) api.focusRegion(mk.region);
      if (mk?.vista && mk.vista !== vista) api.setVista(mk.vista === "perfil" ? "dir" : mk.vista);
      rebuildMarks();
      return mk;
    },
    setTool(id) {
      tool = id || "injetavel";
      draft = [];
      rebuildMarks();
      const nomes = { injetavel: "Injetável", mancha: "Mancha", acne: "Acne", area: "Área", desenho: "Traço", obs: "Nota" };
      const dica =
        tool === "area" || tool === "desenho"
          ? "Clique vários pontos e conclua a área"
          : "Clique na foto para marcar";
      setStatus(spec.label + " · " + (nomes[tool] || tool) + " — " + dica);
    },
    setRaio(v) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) raioBrush = n;
    },
    setCamadas(map) {
      camadasOn = map || {};
      rebuildMarks();
    },
    setVista(id) {
      const ang = ANGULOS_MANEQUIM.find((a) => a.id === id);
      vista = ang?.id || id || "frente";
      mostrarCarta();
      const label = ang?.label || vista;
      setStatus(spec.label + " · " + label);
    },
    focusRegion(id) {
      spec = regiaoPorId(id);
      vista = vistaLegadaDaRegiao(spec.id);
      zoom = spec.id === "corpo" ? 1 : spec.id === "rosto" || spec.id === "pescoco" ? 1 : 1.55;
      mostrarCarta();
      setStatus(spec.label + " · clique na foto para marcar");
      opts.onRegion?.(spec.id);
    },
    restoreOverview() {
      api.focusRegion("corpo");
    },
    dolly(dir) {
      zoom = Math.min(3.2, Math.max(1, zoom * (dir < 0 ? 1.18 : 0.86)));
      layoutCarta();
    },
    finishDraft() {
      if (draft.length < (tool === "desenho" ? 2 : 3)) {
        draft = [];
        rebuildMarks();
        return;
      }
      const last = draft[draft.length - 1];
      const region = spec.id === "corpo" ? regiaoPorAltura(1 - last.y_pct / 100, azDaVista(vista)) : spec.id;
      const mk = normalizarMarcacao({
        id: "p" + Date.now(),
        tipo: tipoDaFerramenta(tool),
        camada: camadaDaFerramenta(tool),
        region,
        mapa: mapaLegadoDaRegiao(region),
        vista,
        modelo_id: ANATOMIA_MODELO.id,
        modelo_versao: ANATOMIA_MODELO.versao,
        local_x: last.local_x,
        local_y: last.local_y,
        local_z: last.local_z,
        x_pct: last.x_pct,
        y_pct: last.y_pct,
        path: draft.map((p) => ({ x: p.local_x, y: p.local_y, z: p.local_z })),
        status: "planejado",
        created_at: new Date().toISOString(),
      });
      draft = [];
      if (mk) {
        marks.push(mk);
        selectedId = mk.id;
        emitChange();
        opts.onSelect?.(mk);
      }
    },
    getRegion: () => spec.id,
    getVista: () => vista,
    modelOk: () => true,
    dispose() {
      if (disposed) return;
      disposed = true;
      ro.disconnect();
      carta.removeEventListener("pointerdown", onPointerDown);
      carta.removeEventListener("pointerup", onPointerUp);
      carta.removeEventListener("dblclick", onDblClick);
      img.removeEventListener("load", layoutCarta);
      root._mapaAnatomico = null;
    },
  };
  root._mapaAnatomico = api;

  if (opts.marks) api.setMarks(opts.marks);
  api.focusRegion(spec.id);
  setStatus("Carta clínica · clique na foto para marcar");
  opts.onReady?.(api);
  return api;
}
