/**
 * Lote 125 — estúdio de injetáveis sobre a foto do paciente: âncoras no rosto,
 * zonas de risco estimadas, medidas, totais, serialização e ligação na anamnese.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  alinhamentoPorOlhos,
  analiseFacial,
  ancorar,
  compactarLandmarks,
  expandirLandmarks,
  formatarDose,
  limparMarca,
  mmPorPx,
  musculosEstimados,
  orientacaoPose,
  poseDoRosto,
  regiaoDoPonto,
  reprojetar,
  resumoDoPlano,
  riscoDaMarca,
  serializarPlano,
  totaisDoPlano,
  zonasDeRisco,
} from "../js/utils/estudio-injetaveis.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

/** Rosto sintético: 478 pontos; os usados pelo estúdio ficam em posições plausíveis. */
function rosto({ dx = 0, dy = 0, k = 1 } = {}) {
  const base = {
    10: [0.5, 0.12], 9: [0.5, 0.32], 168: [0.5, 0.36], 6: [0.5, 0.42], 4: [0.5, 0.55], 1: [0.5, 0.56], 2: [0.5, 0.6],
    0: [0.5, 0.64], 13: [0.5, 0.66], 14: [0.5, 0.68], 17: [0.5, 0.72], 152: [0.5, 0.88],
    33: [0.33, 0.38], 133: [0.43, 0.38], 263: [0.67, 0.38], 362: [0.57, 0.38], 145: [0.38, 0.4], 374: [0.62, 0.4],
    107: [0.45, 0.31], 66: [0.41, 0.3], 105: [0.38, 0.3], 63: [0.35, 0.3], 70: [0.31, 0.31],
    336: [0.55, 0.31], 296: [0.59, 0.3], 334: [0.62, 0.3], 293: [0.65, 0.3], 300: [0.69, 0.31],
    129: [0.45, 0.55], 358: [0.55, 0.55], 61: [0.42, 0.67], 291: [0.58, 0.67],
    172: [0.28, 0.74], 397: [0.72, 0.74], 136: [0.32, 0.8], 365: [0.68, 0.8], 150: [0.36, 0.84], 379: [0.64, 0.84],
    205: [0.36, 0.58], 425: [0.64, 0.58], 116: [0.3, 0.48], 345: [0.7, 0.48], 234: [0.24, 0.48], 454: [0.76, 0.48],
    54: [0.3, 0.18], 284: [0.7, 0.18], 103: [0.36, 0.15], 67: [0.42, 0.13], 109: [0.46, 0.12], 338: [0.54, 0.12], 297: [0.58, 0.13], 332: [0.64, 0.15],
  };
  const out = [];
  for (let i = 0; i < 478; i++) {
    const b = base[i] || [0.3 + ((i * 37) % 400) / 1000, 0.2 + ((i * 53) % 600) / 1000];
    out.push({ x: 0.5 + (b[0] - 0.5) * k + dx, y: 0.5 + (b[1] - 0.5) * k + dy });
  }
  return out;
}

describe("Estúdio de injetáveis — rosto e âncoras", () => {
  it("a marcação acompanha o rosto em outra foto (âncora em 3 pontos)", () => {
    const a = rosto();
    const p = { x: 0.47, y: 0.33 };
    const anc = ancorar(p, a, 1000, 1250);
    assert.ok(anc && anc.i.length === 3);
    const mesma = reprojetar(anc, a);
    assert.ok(Math.abs(mesma.x - p.x) < 1e-4 && Math.abs(mesma.y - p.y) < 1e-4);
    const b = rosto({ dx: 0.05, dy: -0.03, k: 1.1 });
    const q = reprojetar(anc, b);
    const esperado = { x: 0.5 + (p.x - 0.5) * 1.1 + 0.05, y: 0.5 + (p.y - 0.5) * 1.1 - 0.03 };
    assert.ok(Math.abs(q.x - esperado.x) < 1e-3 && Math.abs(q.y - esperado.y) < 1e-3);
  });

  it("compacta e expande os 478 pontos sem perder precisão útil", () => {
    const a = rosto();
    const flat = compactarLandmarks(a);
    assert.equal(flat.length, 956);
    const back = expandirLandmarks(flat);
    assert.ok(Math.abs(back[33].x - a[33].x) < 1e-4);
    assert.equal(expandirLandmarks([1, 2, 3]), null);
  });

  it("guia de pose pede ajuste quando a cabeça está inclinada ou girada", () => {
    const a = rosto();
    const pose = poseDoRosto(a, 1000, 1250);
    assert.ok(Math.abs(pose.yaw - 0.5) < 0.02 && Math.abs(pose.roll) < 0.5);
    assert.equal(orientacaoPose(pose, "frontal").ok, true);
    assert.equal(orientacaoPose(pose, "obliqua_dir").ok, false);
    assert.equal(orientacaoPose({ yaw: 0.5, roll: 8 }, "frontal").ok, false);
    assert.equal(orientacaoPose(null, "frontal").ok, false);
  });

  it("converte em mm pela distância entre os olhos (≈ 63 mm)", () => {
    const k = mmPorPx(rosto(), 1000, 1250);
    // centros dos olhos em x = 0,38 e 0,62 → 240 px numa foto de 1000 px
    assert.ok(Math.abs(k * 240 - 63) < 0.5);
  });
});

describe("Estúdio de injetáveis — anatomia estimada e risco", () => {
  it("monta artérias, forames e músculos dos dois lados", () => {
    const z = zonasDeRisco(rosto());
    for (const id of ["facial", "supratroclear", "supraorbital", "infraorbital", "mentual", "labial_sup", "labial_inf", "dorsal_nasal"]) {
      assert.ok(z.some((x) => x.id === id), id);
    }
    assert.equal(z.filter((x) => x.id === "facial").length, 2);
    const m = musculosEstimados(rosto(), 1000, 1250).map((x) => x.id);
    for (const id of ["frontal", "procero", "corrugador_D", "corrugador_E", "orbicular_D", "dao_E", "masseter_D", "mentual"]) assert.ok(m.includes(id), id);
    assert.deepEqual(zonasDeRisco(null), []);
  });

  it("alerta ponto em cima do trajeto estimado e não alerta longe dele", () => {
    const a = rosto();
    const z = zonasDeRisco(a).find((x) => x.id === "supratroclear" && x.lado === "D");
    const sobre = { tipo: "ponto", pts: [{ ...z.pts[0] }] };
    const r1 = riscoDaMarca(sobre, a, 1000, 1250);
    assert.equal(r1.nivel, "alto");
    assert.match(r1.label, /supratroclear/);
    const longe = { tipo: "ponto", pts: [{ x: 0.3, y: 0.48 }] };
    const r2 = riscoDaMarca(longe, a, 1000, 1250);
    assert.notEqual(r2.nivel, "alto");
  });

  it("dá nome à região do ponto", () => {
    const a = rosto();
    assert.match(regiaoDoPonto({ x: 0.5, y: 0.32 }, a, 1000, 1250), /Glabela/);
    assert.match(regiaoDoPonto({ x: 0.5, y: 0.67 }, a, 1000, 1250), /Lábios/);
    assert.equal(regiaoDoPonto({ x: 0.5, y: 0.5 }, null), null);
  });

  it("medidas frontais e alinhamento da foto anterior pelos olhos", () => {
    const a = rosto();
    const an = analiseFacial(a, 1000, 1250);
    assert.equal(an.inclinacaoOlhos, 0);
    assert.ok(an.tercoMedioInferior > 0 && an.labioSupInf > 0);
    assert.deepEqual(an.assimetria, { olhos: 0, boca: 0, mandibula: 0 });
    const t = alinhamentoPorOlhos(a, { w: 500, h: 625 }, a, { w: 1000, h: 1250 });
    assert.ok(Math.abs(t.a - 0.5) < 1e-9 && Math.abs(t.b) < 1e-9 && Math.abs(t.e) < 1e-9);
  });
});

describe("Estúdio de injetáveis — plano", () => {
  const marcas = [
    { id: "a", tipo: "ponto", vista: "frontal", camada: "toxina", dose: 4, lote: "L1", nome_produto: "Marca X", pts: [{ x: 0.5, y: 0.3 }] },
    { id: "b", tipo: "ponto", vista: "frontal", camada: "toxina", dose: 6, pts: [{ x: 0.5, y: 0.2 }] },
    { id: "c", tipo: "vetor", vista: "frontal", camada: "preenchimento", dose: 0.3, pts: [{ x: 0.4, y: 0.6 }, { x: 0.45, y: 0.65 }] },
    { id: "d", tipo: "area", vista: "frontal", camada: "preenchimento", dose: null, pts: [{ x: 0.3, y: 0.5 }, { x: 0.35, y: 0.5 }, { x: 0.33, y: 0.55 }] },
    { id: "e", tipo: "ponto", vista: "frontal", camada: "toxina", dose: 10, status: "cancelado", pts: [{ x: 0.5, y: 0.1 }] },
  ];

  it("soma por produto, separa lote e conta marcações sem dose", () => {
    const t = totaisDoPlano(marcas);
    const tox = t.find((x) => x.id === "toxina");
    assert.equal(tox.total, 10);
    assert.equal(tox.marcas, 2);
    assert.deepEqual(tox.lotes, [{ nome: "Marca X", lote: "L1", total: 4 }]);
    const ah = t.find((x) => x.id === "preenchimento");
    assert.equal(ah.total, 0.3);
    assert.equal(ah.semDose, 1);
    assert.equal(formatarDose(0.3, "ml"), "0,3 ml");
    assert.equal(formatarDose(0.25, "ml"), "0,25 ml");
    assert.equal(formatarDose(24, "U"), "24 U");
    assert.equal(formatarDose(null, "U"), "—");
  });

  it("não inventa dose e limpa o que vai para a ficha", () => {
    assert.equal(limparMarca({ tipo: "ponto", camada: "toxina", pts: [{ x: 0.5, y: 0.5 }] }).dose, null);
    assert.equal(limparMarca({ tipo: "vetor", pts: [{ x: 0.5, y: 0.5 }] }), null);
    assert.equal(limparMarca({ tipo: "script", pts: [{ x: 0.5, y: 0.5 }] }), null);
    const m = limparMarca({ tipo: "ponto", camada: "toxina", tecnica: "Faca", status: "x", pts: [{ x: 2, y: -1, anc: { i: [1, 2, 999], st: [0.1, 0.2] } }] });
    assert.equal(m.tecnica, null);
    assert.equal(m.status, "planejado");
    assert.deepEqual([m.pts[0].x, m.pts[0].y], [1, 0]);
    assert.equal(m.pts[0].anc.i[2], 477);
  });

  it("serializa fotos, marcações, checklist e intercorrência", () => {
    const plano = serializarPlano({
      vistas: { frontal: { foto_path: "org/cli/1_inj_frontal.jpg", w: 1000, h: 1250, lm: rosto(), url: "blob:x" }, inventada: { foto_path: "x" } },
      marcas,
      checklist: { termo: true, fotos: false, "<x>": true },
      intercorrencias: [{ inicio: "2026-12-09T10:00:00Z", passos: [0, 1, 99], obs: "ok" }],
    });
    assert.deepEqual(Object.keys(plano.vistas), ["frontal"]);
    assert.equal(plano.vistas.frontal.url, undefined);
    assert.equal(plano.vistas.frontal.lm.length, 956);
    assert.equal(plano.marcas.length, 5);
    assert.deepEqual(plano.checklist, { termo: true });
    assert.deepEqual(plano.intercorrencias[0].passos, [0, 1]);
    assert.match(resumoDoPlano(plano), /1 foto · 4 marcações · Toxina botulínica 10 U · Ácido hialurônico 0,3 ml \(\+1 sem dose\)/);
    assert.equal(resumoDoPlano({}), "");
  });
});

describe("Estúdio de injetáveis — ligação na tela", () => {
  it("anamnese de injetáveis abre o estúdio e grava o plano na ficha", () => {
    const a = src("js/views/anamnese.views.js");
    assert.match(a, /data-abrir-estudio/);
    assert.match(a, /import\("\.\.\/ui\/estudio-injetaveis\.js"\)/);
    assert.match(a, /ficha\.planejamento_foto = estudioPlano/);
    assert.match(a, /data-ver-estudio/);
  });

  it("estúdio roda a detecção no aparelho, com versão fixa, e escapa texto do usuário", () => {
    const f = src("js/utils/face-landmarks.js");
    assert.match(f, /VERSAO = "0\.10\.\d+"/);
    const ui = src("js/ui/estudio-injetaveis.js");
    assert.match(ui, /uploadFotoAnamnese/);
    assert.match(ui, /esc\(m\.nome_produto/);
    assert.match(ui, /esc\(m\.lote/);
    assert.doesNotMatch(ui, /innerHTML\s*=\s*[^;]*\$\{m\.obs/);
    assert.match(ui, /estimativas/);
  });
});
