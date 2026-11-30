/**
 * Manequim clínico canônico: malha GLB, órbita 360°, marcações coladas na pele.
 * A câmera gira; o mapa (UV + local na malha) não deforma.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  ANATOMIA_MODELO,
  ANGULOS_MANEQUIM,
  CORPO_VISTAS,
  ROSTO_VISTAS,
  mapaLegadoDaRegiao,
  regiaoPorAltura,
  regiaoPorId,
  regioesToolbarHtml,
  vistaLegadaDaRegiao,
} from "./anatomia-modelo.js";
import { criarManequimClinico, esconderMalhaBaixa, focarFaixa, MARCOS_ROSTO, poseManequimClinico, vestirBiquini } from "./anatomia-manequim.js";
import { camadaVisivel, corCamada, legendaDeMarcacao, letraCamada, normalizarMarcacao, statusClinico } from "./anatomia-marcacoes.js";

function hexToInt(hex) {
  const n = Number.parseInt(String(hex || "").replace("#", ""), 16);
  return Number.isFinite(n) ? n : 0x0f5c62;
}

function lookOf(mk) {
  const camada = mk.camada || "outro";
  const color = hexToInt(corCamada(camada));
  if (camada === "mancha") return { kind: "mancha", color, r: mk.raio || 0.028 };
  if (camada === "acne") return { kind: "acne", color, r: mk.raio || 0.007 };
  if (camada === "flacidez" || camada === "celulite" || camada === "gordura" || mk.tipo === "area" || mk.tipo === "poligono") {
    return { kind: "area", color, r: mk.raio || 0.03 };
  }
  return { kind: "ponto", color, r: mk.raio || 0.01 };
}

export async function mountMapaAnatomico3d(root, opts = {}) {
  if (!root) return null;
  root._mapaAnatomico?.dispose();

  const canEdit = opts.canEdit !== false;
  const statusEl = root.querySelector("[data-mapa-anatomico-status]");
  const labelsEl = root.querySelector("[data-mapa-labels]");
  const canvas = root.querySelector("canvas") || Object.assign(document.createElement("canvas"), { className: "mapa-anatomico-canvas" });
  if (!canvas.parentNode) (root.querySelector(".mapa-anatomico-stage") || root).prepend(canvas);
  canvas.setAttribute("data-mapa-anatomico", "1");
  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
  } catch (err) {
    setStatus("WebGL indisponível. Use a carta 2D.");
    opts.onError?.(err);
    return null;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setClearColor(0xf3eee7, 1);
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3eee7);
  scene.add(new THREE.HemisphereLight(0xfff4ea, 0xb7a090, 0.92));
  const key = new THREE.DirectionalLight(0xfff6ee, 1.35);
  key.position.set(0.9, 2.2, 2.1);
  key.castShadow = true;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xd7e0ea, 0.42);
  fill.position.set(-1.6, 0.9, 0.4);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xf7ece3, 0.4);
  rim.position.set(0.15, 1.4, -2.1);
  scene.add(rim);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(1.35, 48),
    new THREE.MeshStandardMaterial({ color: 0xe2d8cc, roughness: 1 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 30);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = Math.PI * 0.82;
  controls.minAzimuthAngle = -Infinity;
  controls.maxAzimuthAngle = Infinity;
  if (THREE.TOUCH) controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY };

  const group = new THREE.Group();
  scene.add(group);
  const marksRoot = new THREE.Group();
  group.add(marksRoot);
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, 0.2, 32, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x0f5c62, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false })
  );
  band.visible = false;
  band.material.opacity = 0.06;
  group.add(band);
  const marcosRoot = new THREE.Group();
  marcosRoot.visible = false;
  group.add(marcosRoot);

  let disposed = false;
  let needsRender = true;
  let raf = 0;
  let modelOk = false;
  let bodyMeshes = [];
  let bbox = new THREE.Box3();
  let bodyH = ANATOMIA_MODELO.altura;
  let spec = regiaoPorId(opts.region || "corpo");
  let tool = opts.tool || "injetavel";
  let raioBrush = 0.028;
  let camadasOn = opts.camadasOn || {};
  let marks = [];
  let selectedId = null;
  let draft = [];
  let pointerDown = null;
  let camTween = null;

  const invalidate = () => {
    needsRender = true;
  };
  controls.addEventListener("change", invalidate);

  function resize() {
    const host = canvas.parentElement || root;
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    invalidate();
  }

  function yWorld(t) {
    return bbox.min.y + Math.max(0, Math.min(1, t)) * bodyH;
  }

  function boxDaRegiao(region) {
    const full = new THREE.Box3();
    bodyMeshes.forEach((m) => {
      if (!m.userData.biquini && m.visible) full.expandByObject(m);
    });
    if (region.id === "corpo" || full.isEmpty()) return full;
    const box = full.clone();
    box.min.y = yWorld(region.y0);
    box.max.y = yWorld(region.y1);
    const cx = (full.min.x + full.max.x) / 2;
    const cz = (full.min.z + full.max.z) / 2;
    const halfW =
      region.id === "bracos" ? Math.max(0.42, (full.max.x - full.min.x) * 0.48) :
      region.id === "rosto" || region.id === "pescoco" ? 0.12 :
      0.18;
    const halfZ = region.id === "rosto" ? 0.14 : 0.16;
    box.min.x = cx - halfW;
    box.max.x = cx + halfW;
    box.min.z = cz - halfZ;
    box.max.z = cz + halfZ;
    return box;
  }

  function lockDistFor(region, box) {
    const size = box.getSize(new THREE.Vector3());
    const fov = (camera.fov * Math.PI) / 180;
    const fitH = size.y / (2 * Math.tan(fov / 2));
    const fitW = size.x / (2 * Math.tan(fov / 2) * Math.max(0.35, camera.aspect));
    const pad = region.id === "corpo" ? 1.18 : 1.32;
    const fitted = Math.max(fitH, fitW) * pad;
    return Math.max(fitted, region.id === "corpo" ? 2.6 : 0.42);
  }

  function applyCam(target, dist, az) {
    controls.minDistance = Math.max(0.28, dist * 0.42);
    controls.maxDistance = 5.2;
    controls.minAzimuthAngle = -Infinity;
    controls.maxAzimuthAngle = Infinity;
    controls.target.copy(target);
    camera.position.set(target.x + Math.sin(az) * dist, target.y + dist * 0.06, target.z + Math.cos(az) * dist);
    camera.lookAt(target);
    controls.update();
    invalidate();
  }

  function paintMarcos(show) {
    while (marcosRoot.children.length) {
      const ch = marcosRoot.children[0];
      marcosRoot.remove(ch);
      ch.geometry?.dispose?.();
      ch.material?.dispose?.();
    }
    marcosRoot.visible = !!show;
    if (!show) return;
    const head = bodyMeshes.find((m) => m.name === "cabeca");
    const origin = new THREE.Vector3();
    if (head) {
      head.getWorldPosition(origin);
      group.worldToLocal(origin);
    }
    MARCOS_ROSTO.forEach((m) => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.007, 0.01, 16),
        new THREE.MeshBasicMaterial({ color: 0x0f5c62, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.position.set(origin.x + m.dx, origin.y + m.dy, origin.z + m.dz);
      ring.lookAt(ring.position.x, ring.position.y, ring.position.z + 1);
      marcosRoot.add(ring);
    });
  }

  function enquadrar(region, { animate = true } = {}) {
    spec = region;
    const box = boxDaRegiao(region);
    const target = box.getCenter(new THREE.Vector3());
    const dist = lockDistFor(region, box);
    const az = Number.isFinite(region.az) ? region.az : 0;
    band.visible = false;
    paintMarcos(false);
    floor.position.y = bbox.min.y;
    if (!animate || !modelOk) {
      applyCam(target, dist, az);
      return;
    }
    const fromPos = camera.position.clone();
    const fromT = controls.target.clone();
    const toPos = new THREE.Vector3(target.x + Math.sin(az) * dist, target.y + dist * 0.06, target.z + Math.cos(az) * dist);
    camTween = { t0: performance.now(), ms: 480, fromPos, fromT, toPos, toT: target.clone(), dist, az };
  }

  function tickTween(now) {
    if (!camTween) return false;
    const k = Math.min(1, (now - camTween.t0) / camTween.ms);
    const e = 1 - (1 - k) * (1 - k);
    camera.position.lerpVectors(camTween.fromPos, camTween.toPos, e);
    controls.target.lerpVectors(camTween.fromT, camTween.toT, e);
    camera.lookAt(controls.target);
    controls.update();
    if (k >= 1) {
      applyCam(camTween.toT, camTween.dist, camTween.az);
      camTween = null;
    }
    return true;
  }

  function localToWorld(local) {
    return group.localToWorld(new THREE.Vector3(local.x, local.y, local.z));
  }

  function clearMarksGfx() {
    while (marksRoot.children.length) {
      const ch = marksRoot.children[0];
      marksRoot.remove(ch);
      ch.geometry?.dispose?.();
      ch.material?.dispose?.();
      ch.children?.forEach((c) => {
        c.geometry?.dispose?.();
        c.material?.dispose?.();
      });
    }
  }

  function orientOnSkin(mesh, pt, nrm) {
    const pos = localToWorld(pt);
    mesh.position.copy(pos);
    const n = nrm && nrm.x != null ? new THREE.Vector3(nrm.x, nrm.y, nrm.z).normalize() : new THREE.Vector3(0, 0, 1);
    const worldN = group.localToWorld(n.clone()).sub(group.getWorldPosition(new THREE.Vector3())).normalize();
    mesh.lookAt(pos.clone().add(worldN));
  }

  function addStain(pt, look, nrm) {
    const geo = new THREE.CircleGeometry(look.r, 22);
    const mat = new THREE.MeshBasicMaterial({
      color: look.color,
      transparent: true,
      opacity: look.kind === "mancha" ? 0.55 : 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    orientOnSkin(m, pt, nrm);
    m.translateZ(0.004);
    marksRoot.add(m);
  }

  function addAcne(pt, look, nrm) {
    const n = 3;
    for (let i = 0; i < n; i++) {
      const d = new THREE.Mesh(
        new THREE.SphereGeometry(look.r * (i === 0 ? 1 : 0.7), 10, 10),
        new THREE.MeshBasicMaterial({ color: look.color })
      );
      const ox = (i - 1) * look.r * 1.6;
      const oz = i === 2 ? look.r : 0;
      d.position.copy(localToWorld({ x: pt.x + ox, y: pt.y, z: pt.z + oz }));
      marksRoot.add(d);
    }
  }

  function addPinDot(pt, look) {
    const d = new THREE.Mesh(
      new THREE.SphereGeometry(look.r, 14, 14),
      new THREE.MeshBasicMaterial({ color: look.color })
    );
    d.position.copy(localToWorld(pt));
    marksRoot.add(d);
  }

  function visibleMarks() {
    return marks.filter((mk) => camadaVisivel(mk, camadasOn));
  }

  function rebuildMarks() {
    clearMarksGfx();
    visibleMarks().forEach((mk) => {
      const look = lookOf(mk);
      const nrm = mk.nx != null ? { x: mk.nx, y: mk.ny, z: mk.nz } : null;
      const pts = mk.path?.length ? mk.path : mk.local_x != null ? [{ x: mk.local_x, y: mk.local_y, z: mk.local_z }] : [];
      if (look.kind === "mancha" || look.kind === "area") {
        pts.forEach((pt) => addStain(pt, look, nrm));
      } else if (look.kind === "acne") {
        pts.forEach((pt) => addAcne(pt, look, nrm));
      } else {
        pts.forEach((pt) => addPinDot(pt, look));
      }
      if (pts.length >= 2) {
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts.map(localToWorld)),
          new THREE.LineBasicMaterial({ color: look.color, transparent: true, opacity: 0.9 })
        );
        marksRoot.add(line);
      }
    });
    draft.forEach((pt) => addPinDot(pt, { color: 0x57534e, r: 0.008 }));
    paintLabels();
    invalidate();
  }

  function paintLabels() {
    if (!labelsEl) return;
    const vis = visibleMarks();
    labelsEl.innerHTML = vis
      .map((mk, i) => {
        const n = i + 1;
        const st = statusClinico(mk);
        return `<button type="button" class="mapa-anatomico-pin ${st} ${mk.id === selectedId ? "is-on" : ""}" data-pin="${mk.id}" hidden title="${legendaDeMarcacao(mk, n)}">
          <span class="mapa-anatomico-pin-n">${n}</span>
          <span class="mapa-anatomico-pin-txt">${legendaDeMarcacao(mk)}</span>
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
    placeLabels();
  }

  function placeLabels() {
    if (!labelsEl) return;
    const box = canvas.getBoundingClientRect();
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    visibleMarks().forEach((mk) => {
      const el = labelsEl.querySelector(`[data-pin="${mk.id}"]`);
      if (!el) return;
      const local = mk.path?.[0] || { x: mk.local_x, y: mk.local_y, z: mk.local_z };
      if (local.x == null) {
        el.hidden = true;
        return;
      }
      const world = localToWorld(local);
      if (mk.nx != null) {
        const n = group.localToWorld(new THREE.Vector3(mk.nx, mk.ny, mk.nz)).sub(group.getWorldPosition(new THREE.Vector3())).normalize();
        if (n.dot(camDir) > -0.05) {
          el.hidden = true;
          return;
        }
      }
      const v = world.project(camera);
      if (v.z > 1 || v.x < -1.15 || v.x > 1.15 || v.y < -1.15 || v.y > 1.15) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.style.left = (v.x * 0.5 + 0.5) * box.width + "px";
      el.style.top = (-v.y * 0.5 + 0.5) * box.height + "px";
    });
  }

  function hitFromEvent(e) {
    if (!bodyMeshes.length) return null;
    const box = canvas.getBoundingClientRect();
    const ptr = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ptr, camera);
    return ray.intersectObjects(bodyMeshes, true)[0] || null;
  }

  function markFromHit(hit) {
    const local = group.worldToLocal(hit.point.clone());
    const nWorld = hit.face?.normal ? hit.object.localToWorld(hit.face.normal.clone()).sub(hit.object.getWorldPosition(new THREE.Vector3())).normalize() : new THREE.Vector3(0, 0, 1);
    const nLocal = group.worldToLocal(nWorld.clone().add(hit.point)).sub(local).normalize();
    const t = bodyH ? (local.y - bbox.min.y) / bodyH : 0.5;
    const az = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
    const fromMesh = hit.object?.userData?.regiao;
    const region =
      spec.id !== "corpo" && spec.id !== "bracos"
        ? spec.id
        : fromMesh && fromMesh !== "abdomen" && fromMesh !== "corpo"
          ? fromMesh
          : regiaoPorAltura(t, az);
    const uv = hit.uv;
    return {
      modelo_id: ANATOMIA_MODELO.id,
      modelo_versao: ANATOMIA_MODELO.versao,
      mesh: hit.object.name || "body",
      region,
      mapa: mapaLegadoDaRegiao(region),
      vista: vistaLegadaDaRegiao(region),
      local_x: local.x,
      local_y: local.y,
      local_z: local.z,
      nx: nLocal.x,
      ny: nLocal.y,
      nz: nLocal.z,
      u: uv ? uv.x : null,
      v: uv ? uv.y : null,
      x_pct: uv ? uv.x * 100 : 50,
      y_pct: uv ? (1 - uv.y) * 100 : (1 - t) * 100,
    };
  }

  function tipoDaFerramenta() {
    if (tool === "area" || tool === "poligono") return "area";
    if (tool === "desenho") return "desenho";
    if (tool === "obs") return "obs";
    return "ponto";
  }

  function camadaDaFerramenta() {
    if (tool === "mancha") return "mancha";
    if (tool === "acne") return "acne";
    if (tool === "injetavel") return "toxina";
    return "outro";
  }

  function emitChange() {
    opts.onChange?.(marks.slice());
    rebuildMarks();
  }

  function onPointerDown(e) {
    pointerDown = { x: e.clientX, y: e.clientY };
  }
  function onPointerUp(e) {
    if (!pointerDown || !canEdit || !modelOk) return;
    const moved = Math.abs(e.clientX - pointerDown.x) + Math.abs(e.clientY - pointerDown.y);
    pointerDown = null;
    if (moved > 8) return;
    const hit = hitFromEvent(e);
    if (!hit) return;
    const local = group.worldToLocal(hit.point.clone());
    if (tool === "desenho" || tool === "area" || tool === "poligono") {
      draft.push({ x: local.x, y: local.y, z: local.z });
      rebuildMarks();
      setStatus(draft.length + " no traço · Concluir para fechar a área");
      return;
    }
    const base = markFromHit(hit);
    const mk = normalizarMarcacao({
      id: "p" + Date.now(),
      tipo: tipoDaFerramenta(),
      camada: camadaDaFerramenta(),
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

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("dblclick", onDblClick);
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement || root);

  function tick() {
    if (disposed) return;
    if (!root.isConnected) {
      api.dispose();
      return;
    }
    raf = requestAnimationFrame(tick);
    const now = performance.now();
    const tweening = tickTween(now);
    const damp = controls.update();
    if (damp || tweening) needsRender = true;
    if (!needsRender) return;
    needsRender = false;
    renderer.render(scene, camera);
    placeLabels();
  }

  function tintRegiao(id) {
    const region = regiaoPorId(id);
    focarFaixa(bodyMeshes, bodyH, region.y0, region.y1);
    invalidate();
  }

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
          : "Clique na pele para marcar";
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
      const ang = ANGULOS_MANEQUIM.find((a) => a.id === id) || ANGULOS_MANEQUIM[0];
      const t = controls.target.clone();
      const dist = camera.position.distanceTo(t);
      applyCam(t, dist, ang.az);
      setStatus(spec.label + " · " + ang.label);
    },
    focusRegion(id) {
      spec = regiaoPorId(id);
      tintRegiao(spec.id);
      enquadrar(spec, { animate: true });
      setStatus(spec.id === "corpo" ? spec.label + " · arraste para girar 360°" : spec.label + " · arraste para girar esta área");
      opts.onRegion?.(spec.id);
    },
    restoreOverview() {
      api.focusRegion("corpo");
    },
    dolly(dir) {
      const v = camera.position.clone().sub(controls.target);
      v.setLength(Math.min(controls.maxDistance, Math.max(controls.minDistance, v.length() * (dir < 0 ? 0.86 : 1.16))));
      camera.position.copy(controls.target).add(v);
      controls.update();
      invalidate();
    },
    finishDraft() {
      if (draft.length < (tool === "desenho" ? 2 : 3)) {
        draft = [];
        rebuildMarks();
        return;
      }
      const last = draft[draft.length - 1];
      const t = bodyH ? (last.y - bbox.min.y) / bodyH : 0.5;
      const az = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
      const region = spec.id === "corpo" ? regiaoPorAltura(t, az) : spec.id;
      const mk = normalizarMarcacao({
        id: "p" + Date.now(),
        tipo: tipoDaFerramenta(),
        camada: camadaDaFerramenta(),
        region,
        mapa: mapaLegadoDaRegiao(region),
        vista: vistaLegadaDaRegiao(region),
        modelo_id: ANATOMIA_MODELO.id,
        modelo_versao: ANATOMIA_MODELO.versao,
        local_x: last.x,
        local_y: last.y,
        local_z: last.z,
        path: draft,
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
    getVista: () => {
      const az = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
      const hit = ANGULOS_MANEQUIM.reduce((best, a) => {
        const d = Math.abs(Math.atan2(Math.sin(az - a.az), Math.cos(az - a.az)));
        return d < best.d ? { d, id: a.id } : best;
      }, { d: 99, id: "frente" });
      return hit.id;
    },
    modelOk: () => modelOk,
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.removeEventListener("change", invalidate);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("dblclick", onDblClick);
      controls.dispose();
      clearMarksGfx();
      renderer.dispose();
      renderer.forceContextLoss?.();
      root._mapaAnatomico = null;
    },
  };
  root._mapaAnatomico = api;

  setStatus("Carregando o manequim…");
  resize();
  raf = requestAnimationFrame(tick);

  function skinMat() {
    return new THREE.MeshPhysicalMaterial({
      color: 0xf6dcc8,
      roughness: 0.46,
      metalness: 0,
      sheen: 0.5,
      sheenRoughness: 0.48,
      sheenColor: new THREE.Color(0xffe8d8),
    });
  }

  function normalizeRoot(rootObj) {
    rootObj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rootObj);
    const size = box.getSize(new THREE.Vector3());
    const s = ANATOMIA_MODELO.altura / Math.max(1e-6, size.y);
    rootObj.scale.multiplyScalar(s);
    rootObj.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(rootObj);
    rootObj.position.x -= (box2.min.x + box2.max.x) / 2;
    rootObj.position.z -= (box2.min.z + box2.max.z) / 2;
    rootObj.position.y -= box2.min.y;
    rootObj.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(rootObj);
  }

  try {
    let rootObj;
    try {
      const gltf = await new GLTFLoader().loadAsync(ANATOMIA_MODELO.src);
      rootObj = gltf.scene;
      esconderMalhaBaixa(rootObj);
      poseManequimClinico(rootObj);
      const skin = skinMat();
      rootObj.traverse((o) => {
        if (!o.isMesh || !o.visible) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.material = skin.clone();
        o.frustumCulled = false;
        o.userData.regiao = "corpo";
        bodyMeshes.push(o);
      });
    } catch (glbErr) {
      console.warn("[MAPA ANATOMICO] GLB, usando manequim de reserva", glbErr);
      const man = criarManequimClinico();
      rootObj = man.root;
      bodyMeshes = man.meshes;
    }
    if (disposed) return null;
    group.add(rootObj);
    bbox = normalizeRoot(rootObj);
    bodyH = Math.max(1e-6, bbox.max.y - bbox.min.y);
    vestirBiquini(rootObj, bodyMeshes, bodyH);
    floor.position.y = bbox.min.y;
    modelOk = true;
    api.focusRegion(opts.region || "corpo");
    if (opts.marks) api.setMarks(opts.marks);
    setStatus("Corpo · arraste para girar 360°");
    opts.onReady?.(api);
  } catch (err) {
    console.warn("[MAPA ANATOMICO]", err);
    setStatus("O manequim 3D não carregou. A carta 2D permanece disponível.");
    opts.onError?.(err);
  }

  return api;
}

export { letraCamada, ANGULOS_MANEQUIM, CORPO_VISTAS, ROSTO_VISTAS, regioesToolbarHtml };
