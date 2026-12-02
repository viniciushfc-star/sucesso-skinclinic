/**
 * Lote 111 — portal: ficha à distância em etapas (Sim/Não com um toque) e
 * análise de pele com etapas visíveis, dicas de foto, foto reduzida e aviso de qualidade.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PORTAL_FICHA_CAMPOS, etapasDaFichaPortal } from "../js/constants/anamnese-portal-ficha.js";
import { DICAS_FOTO_PELE, avisosFotoPele, brilhoMedio, dimensoesReduzidas } from "../js/utils/foto-pele.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 111 ficha do portal em etapas", () => {
  it("toda pergunta entra em alguma etapa, sem repetir, e etapas são curtas", () => {
    for (const slug of Object.keys(PORTAL_FICHA_CAMPOS)) {
      const etapas = etapasDaFichaPortal(slug);
      const chaves = etapas.flatMap((e) => e.campos.map((c) => c.key));
      assert.deepEqual([...chaves].sort(), PORTAL_FICHA_CAMPOS[slug].map((c) => c.key).sort(), slug);
      assert.equal(new Set(chaves).size, chaves.length, `${slug}: sem repetição`);
      for (const e of etapas) assert.ok(e.campos.length <= 7, `${slug}/${e.titulo}: no máximo 7 perguntas`);
    }
  });

  it("segurança fica junta (gestação, medicação, isotretinoína) e queixa vem primeiro", () => {
    const [primeira, saude] = etapasDaFichaPortal("rosto_pele");
    assert.equal(primeira.campos[0].key, "queixa_principal");
    for (const k of ["gestante", "medicacao_habitual", "isotretinoina", "anticoagulante"]) {
      assert.ok(saude.campos.some((c) => c.key === k), k);
    }
  });

  it("tela: escolhe a área, barra de etapas, Sim/Não em botões ligado uma vez, envia na última", () => {
    const v = src("js/Client/anamnese.client.js");
    assert.match(v, /portal-area-btn/);
    assert.match(v, /Etapa \$\{n\} de \$\{total\}/);
    assert.match(v, /data-sn-valor="sim"/);
    assert.match(v, /if \(!app\._snLigado\)/);
    assert.match(v, /i < total - 1[\s\S]*btnEnviarAnamnesePortal/);
    assert.match(v, /const btn = ev\.currentTarget;/, "botão guardado antes do await");
    // Complemento só vai junto quando a resposta é Sim.
    assert.match(v, /c\.type === "sim_nao_complement" && val === "sim"/);
  });
});

describe("Lote 111 fotos da análise de pele", () => {
  it("reduz para no máximo 1600 px mantendo a proporção; não aumenta foto pequena", () => {
    assert.deepEqual(dimensoesReduzidas(4000, 3000), { largura: 1600, altura: 1200 });
    assert.deepEqual(dimensoesReduzidas(3024, 4032), { largura: 1200, altura: 1600 });
    assert.deepEqual(dimensoesReduzidas(800, 600), { largura: 800, altura: 600 });
  });

  it("brilho e avisos: escura, clara demais, pequena; foto boa sem aviso", () => {
    assert.equal(Math.round(brilhoMedio(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]))), 128);
    assert.match(avisosFotoPele({ largura: 1600, altura: 1200, brilho: 40 })[0], /escura/);
    assert.match(avisosFotoPele({ largura: 1600, altura: 1200, brilho: 240 })[0], /clara demais/);
    assert.match(avisosFotoPele({ largura: 400, altura: 300, brilho: 128 })[0], /pequena/);
    assert.deepEqual(avisosFotoPele({ largura: 1600, altura: 1200, brilho: 130 }), []);
    assert.equal(DICAS_FOTO_PELE.length, 4);
  });

  it("tela: etapa 1, 2 e 3 visíveis, dicas antes das fotos, foto preparada antes de guardar", () => {
    const v = src("js/Client/analise-pele.client.js");
    for (const n of [1, 2, 3]) assert.ok(v.includes(`\${progresso(${n})}`), `etapa ${n}`);
    assert.match(v, /analise-pele-dicas/);
    assert.match(v, /const \{ dataUrl, avisos \} = await prepararFoto\(f\);/);
    assert.match(v, /canvas\.toDataURL\("image\/jpeg", QUALIDADE_JPEG\)/);
    assert.ok(!v.includes("reader.readAsDataURL(f)"), "não manda a foto original");
  });
});
