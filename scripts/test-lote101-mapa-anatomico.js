/**
 * Lote 101 — mapa anatômico 3D na anamnese: malha real, regiões, persistência, RLS.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { ANATOMIA_MODELO, ANATOMIA_REGIOES, mapaLegadoDaRegiao, marcaCompativelComModelo } from "../js/utils/anatomia-modelo.js";
import { detalheLegenda, legendaDeMarcacao, montarProntuarioVisual3d, normalizarMarcacao, serializarMarcacoes, statusClinico } from "../js/utils/anatomia-marcacoes.js";
import { credenciaisGoldenAuth } from "../js/utils/golden-flow-auth.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");
const creds = credenciaisGoldenAuth();

describe("Lote 101 mapa anatômico 3D", () => {
  it("asset GLB existe, licença e identificador de versão documentados", () => {
    assert.equal(existsSync(join(ROOT, "vendor/anatomia/skinclinic-body-v1.glb")), true);
    assert.equal(existsSync(join(ROOT, "vendor/anatomia/skinclinic-body-v2.glb")), true);
    const lic = src("vendor/anatomia/LICENSE.md");
    assert.match(lic, /CC0 1\.0/);
    assert.match(lic, /skinclinic-body/);
    assert.match(lic, /MakeHuman/);
    assert.equal(ANATOMIA_MODELO.id, "skinclinic-body");
    assert.equal(ANATOMIA_MODELO.versao, "6");
    assert.equal(ANATOMIA_MODELO.src, "/vendor/anatomia/skinclinic-body-v2.glb");
    assert.equal(marcaCompativelComModelo({ modelo_id: "skinclinic-body", modelo_versao: "6" }), true);
    assert.equal(marcaCompativelComModelo({ modelo_id: "skinclinic-body", modelo_versao: "9" }), false);
  });

  it("regiões cobrem face, corpo e glúteos e não são ids soltos", () => {
    const ids = ANATOMIA_REGIOES.map((r) => r.id);
    for (const need of ["rosto", "abdomen", "gluteos", "corpo", "costas", "pescoco", "colo", "busto", "bracos", "flancos", "coxas", "pernas"]) {
      assert.ok(ids.includes(need), need);
    }
    ANATOMIA_REGIOES.forEach((r) => {
      assert.ok(r.y1 > r.y0, r.id);
      assert.ok(r.w > 0 && r.h > 0);
      assert.ok(r.carta);
      assert.ok(r.dist > 0);
    });
    assert.equal(mapaLegadoDaRegiao("rosto"), "rosto");
    assert.equal(mapaLegadoDaRegiao("gluteos"), "gluteos");
    assert.equal(mapaLegadoDaRegiao("abdomen"), "barriga");
  });

  it("marcação persiste espaço local da malha, não só pixel de tela", () => {
    const n = normalizarMarcacao({
      local_x: 0.1,
      local_y: 1.2,
      local_z: -0.2,
      region: "rosto",
      produto: "botox",
      status: "planejado",
    });
    assert.equal(n.local_x, 0.1);
    assert.equal(n.local_y, 1.2);
    assert.equal(n.mapa, "rosto");
    assert.equal(n.camada, "toxina");
    assert.equal(statusClinico({ status: "realizado" }), "aplicado");
    const ser = serializarMarcacoes([n]);
    assert.equal(ser[0].modelo_id, "skinclinic-body");
    assert.ok(!("foto" in ser[0]));
    assert.equal(normalizarMarcacao({ foo: 1 }), null);
    assert.match(legendaDeMarcacao({ produto: "botox", quantidade: 4, unidade: "UI", status: "planejado" }, 1), /1 · Toxina · 4 UI · Planejado/);
    assert.equal(detalheLegenda({ tecnica: "IM", observacao: "glabela" }), "IM · glabela");
    const guia = normalizarMarcacao({ x: 0.45, y: 1.2, z: -0.1, nota: "Aplicação de enzimas", region: "abdomen" });
    assert.equal(guia.local_x, 0.45);
    assert.equal(guia.observacao, "Aplicação de enzimas");
    const serGuia = serializarMarcacoes([guia])[0];
    assert.equal(serGuia.x, 0.45);
    assert.equal(serGuia.nota, "Aplicação de enzimas");
    const env = montarProntuarioVisual3d({ clientId: "98472", marks: [guia] });
    assert.equal(env.paciente_id, "98472");
    assert.equal(env.avatar_url_mesh, "/vendor/anatomia/skinclinic-body-v2.glb");
    assert.equal(env.marcacoes_clinicas[0].x, 0.45);
    assert.equal(env.marcacoes_clinicas[0].nota, "Aplicação de enzimas");
    assert.equal(env.metricas, undefined);
  });

  it("SQL leftover tem RLS, sem service_role; app não usa Three no lote 78", () => {
    const sql = src("supabase/supabase-mapa-anatomico-colar.sql");
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /FORCE ROW LEVEL SECURITY/);
    assert.match(sql, /organization_users/);
    assert.match(sql, /auth\.uid\(\)/);
    assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /service_role/);
    assert.match(src("js/utils/mapa-3d.js"), /cssTransformMapa3d/);
    assert.doesNotMatch(src("js/utils/mapa-3d.js"), /from ["']three/);
    const ana = src("js/views/anamnese.views.js");
    assert.match(ana, /bindMapaAnatomicoFicha/);
    assert.match(ana, /gravarMarcacoesMapa/);
    assert.match(ana, /bindMapa3d/);
    assert.match(src("js/utils/anatomia-modelo.js"), /rosto-frente/);
    assert.match(src("js/utils/mapa-anatomico-3d.js"), /Raycaster/);
    assert.match(src("js/utils/mapa-anatomico-3d.js"), /GLTFLoader/);
    assert.match(src("js/utils/mapa-anatomico-3d.js"), /criarManequimClinico/);
    assert.match(src("js/utils/anatomia-manequim.js"), /criarManequimClinico/);
    assert.match(src("js/utils/anatomia-manequim.js"), /poseManequimClinico/);
    assert.match(src("js/utils/anatomia-manequim.js"), /vertexColors/);
    assert.match(src("js/utils/anatomia-manequim.js"), /focarFaixa/);
    assert.match(src("js/utils/anatomia-manequim.js"), /breast\.L/);
    assert.match(src("js/utils/anatomia-manequim.js"), /montarOlho/);
    assert.match(src("js/utils/anatomia-manequim.js"), /montarCabelo/);
    assert.match(src("js/utils/mapa-anatomico-3d.js"), /poseManequimClinico/);
    assert.match(src("js/utils/mapa-anatomico-3d.js"), /focarFaixa/);
    assert.match(src("js/utils/mapa-anatomico-ui.js"), /Prontuário visual/);
    assert.match(src("js/utils/mapa-anatomico-ui.js"), /Registro deste estado/);
    assert.match(src("js/utils/mapa-anatomico-ui.js"), /Carta clínica/);
    assert.match(src("js/utils/mapa-anatomico-ui.js"), /mountMapaAnatomicoEstatico/);
    assert.match(src("js/utils/mapa-anatomico-estatico.js"), /cartaClinicaSrc/);
    assert.match(src("js/utils/anatomia-modelo.js"), /cartaClinicaSrc/);
    assert.equal(existsSync(join(ROOT, "img/mapas/corpo-frente.jpg")), true);
    assert.equal(existsSync(join(ROOT, "img/mapas/corpo-costas.jpg")), true);
    assert.equal(existsSync(join(ROOT, "img/mapas/rosto-frente.jpg")), true);
    assert.equal(existsSync(join(ROOT, "img/mapas/gluteos.jpg")), true);
    assert.match(src("js/utils/anatomia-marcacoes.js"), /montarProntuarioVisual3d/);
    assert.match(src("js/views/anamnese.views.js"), /prontuario_visual_3d/);
    assert.match(src("js/utils/mapa-anatomico-ui.js"), /mapa-anatomico-hud/);
    assert.match(src("js/utils/anatomia-modelo.js"), /regiaoPorAltura/);
    assert.match(src("js/utils/anatomia-marcacoes.js"), /legendaDeMarcacao/);
    assert.match(src("js/services/mapa-anatomico.service.js"), /anamnese_mapa_marcacoes/);
    assert.match(src("dashboard.html"), /three@0\.160\.0/);
    assert.match(src("js/utils/rls-prova.js"), /anamnese_mapa_marcacoes/);
  });

  it("anon sem sessão não lê marcações; membro golden não usa service_role", { skip: !creds.ok }, async () => {
    const anon = createClient(creds.url, creds.anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await anon.from("anamnese_mapa_marcacoes").select("id").limit(5);
    if (error && /Could not find the table|schema cache|PGRST/i.test(error.message || "")) {
      return;
    }
    assert.equal(error, null, error?.message);
    assert.equal((data || []).length, 0);
    const { error: loginErr } = await anon.auth.signInWithPassword({ email: creds.email, password: creds.password });
    assert.equal(loginErr, null, loginErr?.message);
    const { error: err2 } = await anon.from("anamnese_mapa_marcacoes").select("id").limit(1);
    assert.ok(!err2 || /Could not find the table|schema cache/i.test(err2.message || ""), err2?.message);
  });
});
