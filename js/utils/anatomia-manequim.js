/**
 * Manequim feminino clínico em A-pose, com biquíni para marcar áreas íntimas.
 * Espaço canônico: pés em y=0, altura 1.7 após normalizar.
 */

import * as THREE from "three";
import { ANATOMIA_MODELO } from "./anatomia-modelo.js";

const SKIN = 0xe7c4ad;
const SKIN_WARM = 0xdeb39a;
const LIP = 0xc48b8a;
const HAIR = 0x3c2c26;
const BROW = 0x2c221c;
const BIKINI = 0xc4a07a;

function skinMat(color = SKIN, rough = 0.46) {
  const m = new THREE.MeshPhysicalMaterial({
    color,
    roughness: rough,
    metalness: 0,
    sheen: 0.35,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color(0xf3d5c4),
  });
  return m;
}

function clothMat() {
  return new THREE.MeshStandardMaterial({ color: BIKINI, roughness: 0.72, metalness: 0.02 });
}

function mesh(geo, material, name, regiao) {
  const m = new THREE.Mesh(geo, material);
  m.name = name;
  m.userData.regiao = regiao;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export const MARCOS_ROSTO = [
  { id: "fronte", label: "Fronte", dx: 0, dy: 0.05, dz: 0.1 },
  { id: "glabela", label: "Glabela", dx: 0, dy: 0.018, dz: 0.112 },
  { id: "malar_d", label: "Malar dir.", dx: 0.048, dy: -0.018, dz: 0.09 },
  { id: "malar_e", label: "Malar esq.", dx: -0.048, dy: -0.018, dz: 0.09 },
  { id: "labio", label: "Lábios", dx: 0, dy: -0.052, dz: 0.1 },
  { id: "mento", label: "Mento", dx: 0, dy: -0.088, dz: 0.082 },
];

/** Silhueta feminina: quadril largo, cintura estreita, tórax. */
function perfilTronco() {
  return [
    new THREE.Vector2(0.09, 0.48),
    new THREE.Vector2(0.125, 0.52),
    new THREE.Vector2(0.138, 0.55),
    new THREE.Vector2(0.12, 0.6),
    new THREE.Vector2(0.092, 0.66),
    new THREE.Vector2(0.1, 0.72),
    new THREE.Vector2(0.118, 0.78),
    new THREE.Vector2(0.112, 0.84),
    new THREE.Vector2(0.078, 0.9),
    new THREE.Vector2(0.05, 0.94),
  ];
}

function perfilCoxa() {
  return [
    new THREE.Vector2(0.072, 0),
    new THREE.Vector2(0.09, 0.06),
    new THREE.Vector2(0.088, 0.14),
    new THREE.Vector2(0.07, 0.24),
    new THREE.Vector2(0.055, 0.3),
  ];
}

function perfilPerna() {
  return [
    new THREE.Vector2(0.048, 0),
    new THREE.Vector2(0.052, 0.08),
    new THREE.Vector2(0.046, 0.18),
    new THREE.Vector2(0.038, 0.28),
    new THREE.Vector2(0.032, 0.32),
  ];
}

export function criarManequimClinico() {
  const root = new THREE.Group();
  root.name = "manequim-clinico";
  const meshes = [];
  const skin = skinMat();
  const skin2 = skinMat(SKIN_WARM, 0.5);
  const lip = skinMat(LIP, 0.4);
  const hair = new THREE.MeshStandardMaterial({ color: HAIR, roughness: 0.78, metalness: 0 });
  const brow = new THREE.MeshStandardMaterial({ color: BROW, roughness: 0.7, metalness: 0 });
  const cloth = clothMat();

  function add(m, parent = root) {
    parent.add(m);
    if (m.isMesh) meshes.push(m);
    return m;
  }

  add(mesh(new THREE.LatheGeometry(perfilTronco(), 48), skin, "tronco", "abdomen"));

  const colo = mesh(new THREE.SphereGeometry(0.11, 24, 16, 0, Math.PI * 2, 0, 1.05), skin2, "colo", "colo");
  colo.position.set(0, 0.88, 0.035);
  colo.scale.set(1.05, 0.42, 0.72);
  add(colo);

  const bustoL = mesh(new THREE.SphereGeometry(0.068, 22, 18), skin, "busto_l", "busto");
  bustoL.position.set(-0.052, 0.765, 0.072);
  bustoL.scale.set(1.05, 0.88, 0.95);
  add(bustoL);
  const bustoR = mesh(new THREE.SphereGeometry(0.068, 22, 18), skin, "busto_r", "busto");
  bustoR.position.set(0.052, 0.765, 0.072);
  bustoR.scale.set(1.05, 0.88, 0.95);
  add(bustoR);

  const costas = mesh(new THREE.SphereGeometry(0.13, 22, 16), skin2, "costas", "costas");
  costas.position.set(0, 0.74, -0.035);
  costas.scale.set(0.78, 1.12, 0.48);
  add(costas);

  const glL = mesh(new THREE.SphereGeometry(0.07, 20, 16), skin2, "gluteo_l", "gluteos");
  glL.position.set(-0.05, 0.532, -0.055);
  glL.scale.set(1.02, 0.9, 1);
  add(glL);
  const glR = mesh(new THREE.SphereGeometry(0.07, 20, 16), skin2, "gluteo_r", "gluteos");
  glR.position.set(0.05, 0.532, -0.055);
  glR.scale.set(1.02, 0.9, 1);
  add(glR);

  const faixa = mesh(new THREE.CylinderGeometry(0.135, 0.145, 0.11, 32), cloth, "biquini_calca", "gluteos");
  faixa.position.set(0, 0.54, 0.008);
  faixa.scale.set(1, 1, 0.95);
  add(faixa);
  const recorte = mesh(new THREE.SphereGeometry(0.075, 16, 12), cloth, "biquini_frente", "gluteos");
  recorte.position.set(0, 0.538, 0.068);
  recorte.scale.set(0.9, 0.78, 0.5);
  add(recorte);
  const cobGlL = mesh(new THREE.SphereGeometry(0.078, 18, 14), cloth, "biquini_gluteo_l", "gluteos");
  cobGlL.position.set(-0.05, 0.532, -0.06);
  cobGlL.scale.set(1.12, 0.92, 0.78);
  add(cobGlL);
  const cobGlR = mesh(new THREE.SphereGeometry(0.078, 18, 14), cloth, "biquini_gluteo_r", "gluteos");
  cobGlR.position.set(0.05, 0.532, -0.06);
  cobGlR.scale.set(1.12, 0.92, 0.78);
  add(cobGlR);

  const cupL = mesh(new THREE.SphereGeometry(0.072, 18, 14, 0, Math.PI * 2, 0, 1.6), cloth, "biquini_cup_l", "busto");
  cupL.position.set(-0.052, 0.768, 0.078);
  cupL.scale.set(1.08, 0.82, 0.85);
  add(cupL);
  const cupR = mesh(new THREE.SphereGeometry(0.072, 18, 14, 0, Math.PI * 2, 0, 1.6), cloth, "biquini_cup_r", "busto");
  cupR.position.set(0.052, 0.768, 0.078);
  cupR.scale.set(1.08, 0.82, 0.85);
  add(cupR);
  const faixaTop = mesh(new THREE.TorusGeometry(0.118, 0.012, 10, 28, Math.PI * 1.15), cloth, "biquini_faixa", "busto");
  faixaTop.position.set(0, 0.8, 0.02);
  faixaTop.rotation.x = Math.PI / 2;
  faixaTop.rotation.z = 0.08;
  add(faixaTop);
  const alcaL = mesh(new THREE.TorusGeometry(0.07, 0.008, 8, 16, Math.PI * 0.9), cloth, "biquini_alca_l", "busto");
  alcaL.position.set(-0.05, 0.86, 0.02);
  alcaL.rotation.set(0.4, 0, 0.9);
  add(alcaL);
  const alcaR = mesh(new THREE.TorusGeometry(0.07, 0.008, 8, 16, Math.PI * 0.9), cloth, "biquini_alca_r", "busto");
  alcaR.position.set(0.05, 0.86, 0.02);
  alcaR.rotation.set(0.4, 0, -0.9);
  add(alcaR);

  function perna(side, nomeCoxa, nomePerna, nomePe) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.058, 0.5, 0.01);
    hip.rotation.z = side * 0.04;
    root.add(hip);
    const coxa = mesh(new THREE.LatheGeometry(perfilCoxa(), 28), skin, nomeCoxa, "coxas");
    coxa.position.y = -0.3;
    add(coxa, hip);
    const joelho = new THREE.Group();
    joelho.position.y = -0.3;
    hip.add(joelho);
    const canela = mesh(new THREE.LatheGeometry(perfilPerna(), 24), skin, nomePerna, "pernas");
    canela.position.y = -0.32;
    add(canela, joelho);
    const pe = mesh(new THREE.SphereGeometry(0.042, 14, 12), skin2, nomePe, "pernas");
    pe.position.set(0, -0.335, 0.04);
    pe.scale.set(0.85, 0.48, 1.45);
    add(pe, joelho);
  }
  perna(-1, "coxa_l", "perna_l", "pe_l");
  perna(1, "coxa_r", "perna_r", "pe_r");

  function braco(side, nomeBraco, nomeAnte, nomeMao) {
    const sh = new THREE.Group();
    sh.position.set(side * 0.14, 0.87, 0.015);
    sh.rotation.z = side * 0.38;
    root.add(sh);
    const ombro = mesh(new THREE.SphereGeometry(0.042, 14, 12), skin, side < 0 ? "ombro_l" : "ombro_r", "bracos");
    add(ombro, sh);
    const upper = mesh(new THREE.CapsuleGeometry(0.038, 0.2, 6, 16), skin, nomeBraco, "bracos");
    upper.position.y = -0.13;
    add(upper, sh);
    const el = new THREE.Group();
    el.position.y = -0.26;
    el.rotation.z = side * 0.08;
    sh.add(el);
    const fore = mesh(new THREE.CapsuleGeometry(0.03, 0.18, 5, 14), skin, nomeAnte, "bracos");
    fore.position.y = -0.12;
    add(fore, el);
    const mao = mesh(new THREE.SphereGeometry(0.03, 12, 10), skin2, nomeMao, "bracos");
    mao.position.y = -0.24;
    mao.scale.set(0.8, 1.05, 0.65);
    add(mao, el);
  }
  braco(-1, "braco_l", "antebraco_l", "mao_l");
  braco(1, "braco_r", "antebraco_r", "mao_r");

  const pescoco = mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.11, 18), skin, "pescoco", "pescoco");
  pescoco.position.set(0, 0.99, 0.02);
  add(pescoco);

  const cabeca = mesh(new THREE.SphereGeometry(0.118, 36, 28), skin, "cabeca", "rosto");
  cabeca.position.set(0, 1.155, 0.025);
  cabeca.scale.set(0.88, 1.14, 0.92);
  add(cabeca);
  const queixo = mesh(new THREE.SphereGeometry(0.04, 14, 12), skin2, "mento", "rosto");
  queixo.position.set(0, 1.055, 0.07);
  queixo.scale.set(0.9, 0.7, 0.85);
  add(queixo);
  const nariz = mesh(new THREE.SphereGeometry(0.018, 12, 10), skin2, "nariz", "rosto");
  nariz.position.set(0, 1.135, 0.128);
  nariz.scale.set(0.65, 1.25, 1.15);
  add(nariz);
  const labios = mesh(new THREE.SphereGeometry(0.022, 12, 8), lip, "labios", "rosto");
  labios.position.set(0, 1.078, 0.118);
  labios.scale.set(1.35, 0.45, 0.7);
  add(labios);
  const olhoL = mesh(new THREE.SphereGeometry(0.016, 10, 8), skin2, "olho_l", "rosto");
  olhoL.position.set(-0.034, 1.168, 0.102);
  olhoL.scale.set(1.35, 0.38, 0.55);
  add(olhoL);
  const olhoR = mesh(new THREE.SphereGeometry(0.016, 10, 8), skin2, "olho_r", "rosto");
  olhoR.position.set(0.034, 1.168, 0.102);
  olhoR.scale.set(1.35, 0.38, 0.55);
  add(olhoR);
  const sbL = mesh(new THREE.BoxGeometry(0.036, 0.004, 0.006), brow, "sobrancelha_l", "rosto");
  sbL.position.set(-0.034, 1.188, 0.108);
  sbL.rotation.z = 0.12;
  add(sbL);
  const sbR = mesh(new THREE.BoxGeometry(0.036, 0.004, 0.006), brow, "sobrancelha_r", "rosto");
  sbR.position.set(0.034, 1.188, 0.108);
  sbR.rotation.z = -0.12;
  add(sbR);
  const orelhaL = mesh(new THREE.SphereGeometry(0.024, 12, 10), skin2, "orelha_l", "rosto");
  orelhaL.position.set(-0.098, 1.15, 0.012);
  orelhaL.scale.set(0.5, 1.05, 0.7);
  add(orelhaL);
  const orelhaR = mesh(new THREE.SphereGeometry(0.024, 12, 10), skin2, "orelha_r", "rosto");
  orelhaR.position.set(0.098, 1.15, 0.012);
  orelhaR.scale.set(0.5, 1.05, 0.7);
  add(orelhaR);
  const cabelo = mesh(new THREE.SphereGeometry(0.13, 28, 20, 0, Math.PI * 2, 0, 2.05), hair, "cabelo", "rosto");
  cabelo.position.set(0, 1.175, -0.005);
  cabelo.scale.set(0.98, 0.88, 1.02);
  add(cabelo);
  const coque = mesh(new THREE.SphereGeometry(0.048, 14, 12), hair, "coque", "rosto");
  coque.position.set(0, 1.26, -0.02);
  add(coque);

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const s = ANATOMIA_MODELO.altura / Math.max(1e-6, box.max.y - box.min.y);
  root.scale.setScalar(s);
  root.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(root);
  root.position.x -= (box2.min.x + box2.max.x) / 2;
  root.position.z -= (box2.min.z + box2.max.z) / 2;
  root.position.y -= box2.min.y;
  root.updateMatrixWorld(true);
  return { root, meshes };
}

export function malhasDaRegiao(meshes, regionId) {
  if (!regionId || regionId === "corpo") return meshes.filter((m) => !m.userData.biquini);
  if (regionId === "flancos") {
    return meshes.filter((m) => m.userData.regiao === "abdomen" || m.name === "tronco" || m.userData.regiao === "busto");
  }
  return meshes.filter((m) => m.userData.regiao === regionId);
}

function bonePorNome(root, name) {
  let found = null;
  root.traverse((o) => {
    if (o.isBone && o.name === name) found = o;
    if (o.isSkinnedMesh) {
      const b = o.skeleton?.getBoneByName?.(name);
      if (b) found = b;
    }
  });
  return found;
}

function worldBone(root, name) {
  const b = bonePorNome(root, name);
  if (!b) return null;
  const v = new THREE.Vector3();
  b.getWorldPosition(v);
  return v;
}

/** A-pose aberta parece boneca; desce os braços e abre um pouco as pálpebras. */
export function poseManequimClinico(root) {
  const l = bonePorNome(root, "upperarm01.L");
  const r = bonePorNome(root, "upperarm01.R");
  const l2 = bonePorNome(root, "lowerarm01.L");
  const r2 = bonePorNome(root, "lowerarm01.R");
  if (l) l.rotation.z += 0.34;
  if (r) r.rotation.z -= 0.34;
  if (l2) l2.rotation.z += 0.08;
  if (r2) r2.rotation.z -= 0.08;
  ["orbicularis03.L", "orbicularis03.R"].forEach((n) => {
    const b = bonePorNome(root, n);
    if (b) b.rotation.x -= 0.55;
  });
  ["oculi01.L", "oculi01.R"].forEach((n) => {
    const b = bonePorNome(root, n);
    if (b) b.rotation.x -= 0.22;
  });
  const jaw = bonePorNome(root, "jaw");
  if (jaw) jaw.rotation.x += 0.04;
  ["oris01", "oris02"].forEach((n) => {
    const b = bonePorNome(root, n);
    if (b) b.rotation.x -= 0.06;
  });
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (o.isSkinnedMesh) o.skeleton?.update();
  });
}

export function esconderMalhaBaixa(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    const n = String(o.name || "").toLowerCase();
    if (n.includes("high-poly") || n.includes("highpoly")) o.visible = false;
  });
}

function verticeMundo(mesh, i, target) {
  return target.fromBufferAttribute(mesh.geometry.attributes.position, i).applyMatrix4(mesh.matrixWorld);
}

function pintarVertice(pos, h, bones) {
  const skin = new THREE.Color(0xf3d4c0);
  const cloth = new THREE.Color(0x6e5348);
  const lip = new THREE.Color(0xc47a7c);
  const brow = new THREE.Color(0x3a2a22);
  const jawShade = new THREE.Color(0xe2c0ab);
  const malar = new THREE.Color(0xebc4b4);
  const c = skin.clone();
  const { breastL, breastR, jaw, oris } = bones;
  const yN = pos.y / h;
  const rTorso = Math.hypot(pos.x, pos.z);
  const torso = Math.abs(pos.x) < 0.145 && rTorso < 0.17;

  if (torso && yN > 0.635 && yN < 0.705 && pos.z > -0.02) {
    const cups = Math.abs(pos.x) > 0.028;
    if (cups) c.lerp(cloth, 0.92);
    else if (Math.abs(pos.y / h - 0.67) < 0.018) c.lerp(cloth, 0.8);
  }
  if (breastL && breastR && breastL.y > h * 0.5) {
    const dCup = Math.min(pos.distanceTo(breastL), pos.distanceTo(breastR));
    if (dCup < 0.072 && pos.z > breastL.z - 0.02) c.lerp(cloth, Math.max(0, 1 - dCup / 0.072));
  }
  if (torso && yN > 0.505 && yN < 0.555) {
    const frente = pos.z > 0.02 && Math.abs(pos.x) < 0.055;
    const tira = Math.abs(pos.x) < 0.028;
    if (frente || tira) c.lerp(cloth, 0.9);
  }

  if (jaw && pos.y < jaw.y + 0.012 && pos.y > jaw.y - 0.045 && pos.z > 0.02 && Math.abs(pos.x) < 0.07) {
    c.lerp(jawShade, 0.35);
  }
  if (yN > 0.868 && yN < 0.9 && Math.abs(pos.x) > 0.03 && Math.abs(pos.x) < 0.08 && pos.z > 0.05) {
    c.lerp(malar, 0.28);
  }
  const lipY = oris ? oris.y : h * 0.867;
  if (Math.abs(pos.y - lipY) < 0.012 && Math.abs(pos.x) < 0.03 && pos.z > 0.06) c.lerp(lip, 0.82);
  if (yN > 0.894 && yN < 0.908 && Math.abs(pos.x) > 0.02 && Math.abs(pos.x) < 0.058 && pos.z > 0.055) {
    c.lerp(brow, 0.75);
  }
  return c;
}

function acessorio(m) {
  m.userData.biquini = true;
  m.raycast = () => {};
  m.castShadow = true;
  return m;
}

function montarOlho(root, bone, side) {
  if (!bone) return;
  const local = bone.clone();
  root.worldToLocal(local);
  const g = new THREE.Group();
  g.name = "olho_" + side;
  g.position.copy(local);
  g.position.z += 0.026;
  g.position.y += 0.002;
  g.scale.setScalar(1.12);
  const sclera = mesh(
    new THREE.SphereGeometry(0.0135, 20, 16),
    new THREE.MeshPhysicalMaterial({ color: 0xf4f1ea, roughness: 0.22, metalness: 0, sheen: 0.4, sheenColor: new THREE.Color(0xffffff) }),
    "sclera_" + side,
    "rosto"
  );
  const iris = mesh(
    new THREE.SphereGeometry(0.0072, 18, 14),
    new THREE.MeshStandardMaterial({ color: 0x5b3d2e, roughness: 0.35 }),
    "iris_" + side,
    "rosto"
  );
  iris.position.z = 0.008;
  iris.scale.set(1, 1, 0.55);
  const pupil = mesh(
    new THREE.SphereGeometry(0.0032, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0x140e0c, roughness: 0.2 }),
    "pupila_" + side,
    "rosto"
  );
  pupil.position.z = 0.012;
  const brilho = mesh(
    new THREE.SphereGeometry(0.0018, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
    "brilho_" + side,
    "rosto"
  );
  brilho.position.set(0.003, 0.003, 0.014);
  [sclera, iris, pupil, brilho].forEach((p) => {
    acessorio(p);
    g.add(p);
  });
  root.add(g);
}

function montarCabelo(root, h, head) {
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0x2c1c16,
    roughness: 0.62,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const y = h * 0.91;
  const perfil = [
    new THREE.Vector2(0.012, 0.09),
    new THREE.Vector2(0.092, 0.068),
    new THREE.Vector2(0.118, 0.02),
    new THREE.Vector2(0.12, -0.025),
    new THREE.Vector2(0.108, -0.072),
    new THREE.Vector2(0.072, -0.112),
    new THREE.Vector2(0.02, -0.122),
  ];
  const cap = mesh(new THREE.LatheGeometry(perfil, 36), hairMat, "cabelo_bob", "rosto");
  cap.position.set(0, y + 0.008, -0.028);
  cap.scale.set(1.02, 0.96, 0.82);
  acessorio(cap);
  root.add(cap);
}

/**
 * Biquíni, cabelo e traços do rosto pintados na malha (acompanham o giro 360°).
 * Espaço já normalizado: pés y=0, altura bodyH.
 */
export function vestirBiquini(root, meshes, bodyH) {
  const h = bodyH || ANATOMIA_MODELO.altura;
  root.updateMatrixWorld(true);
  const bones = {
    breastL: worldBone(root, "breast.L"),
    breastR: worldBone(root, "breast.R"),
    pelvisL: worldBone(root, "pelvis.L"),
    pelvisR: worldBone(root, "pelvis.R"),
    head: worldBone(root, "head"),
    eyeL: worldBone(root, "eye.L"),
    eyeR: worldBone(root, "eye.R"),
    jaw: worldBone(root, "jaw"),
    oris: worldBone(root, "oris05") || worldBone(root, "oris01"),
  };
  const pos = new THREE.Vector3();
  meshes.forEach((m) => {
    if (!m.isMesh || m.userData.biquini || !m.geometry?.attributes?.position) return;
    m.updateWorldMatrix(true, false);
    const attr = m.geometry.attributes.position;
    const colors = new Float32Array(attr.count * 3);
    for (let i = 0; i < attr.count; i++) {
      verticeMundo(m, i, pos);
      const col = pintarVertice(pos, h, bones);
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    m.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    m.userData.coresBase = colors.slice();
    if (m.material) {
      m.material.vertexColors = true;
      m.material.needsUpdate = true;
    }
  });
  montarOlho(root, bones.eyeL, "l");
  montarOlho(root, bones.eyeR, "r");
  montarCabelo(root, h, bones.head);
}

/** Atenua o corpo fora da faixa da área escolhida, sem recortar a malha. */
export function focarFaixa(meshes, bodyH, y0, y1) {
  const h = bodyH || ANATOMIA_MODELO.altura;
  const paper = new THREE.Color(0xeee6dc);
  const pos = new THREE.Vector3();
  const full = !(y0 > 0.001 || y1 < 0.999);
  meshes.forEach((m) => {
    const col = m.geometry?.attributes?.color;
    const base = m.userData.coresBase;
    if (!col || !base || !m.geometry?.attributes?.position) return;
    const attr = m.geometry.attributes.position;
    m.updateWorldMatrix(true, false);
    for (let i = 0; i < attr.count; i++) {
      const br = base[i * 3];
      const bg = base[i * 3 + 1];
      const bb = base[i * 3 + 2];
      if (full) {
        col.setXYZ(i, br, bg, bb);
        continue;
      }
      verticeMundo(m, i, pos);
      const yN = pos.y / h;
      let k = 1;
      if (yN < y0) k = Math.max(0.32, 1 - (y0 - yN) / 0.07);
      if (yN > y1) k = Math.min(k, Math.max(0.32, 1 - (yN - y1) / 0.07));
      col.setXYZ(i, br * k + paper.r * (1 - k), bg * k + paper.g * (1 - k), bb * k + paper.b * (1 - k));
    }
    col.needsUpdate = true;
  });
}
