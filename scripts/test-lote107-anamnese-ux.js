/**
 * Lote 107 — anamnese: Sim/Não com um toque, perguntas de segurança, alertas,
 * gestação só para quem pode gestar e cópia da última ficha.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGUA_OPCOES,
  PERGUNTAS_SEGURANCA,
  alertasContraindicacao,
  camposParaSexo,
  ehMasculino,
  respostasParaCopiar,
} from "../js/utils/anamnese-ficha.js";
import { PORTAL_FICHA_CAMPOS } from "../js/constants/anamnese-portal-ficha.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 107 anamnese UX", () => {
  it("água: faixas que não se sobrepõem; respostas antigas continuam legíveis", () => {
    const ativas = AGUA_OPCOES.filter((o) => !o.legado).map((o) => o.value);
    assert.deepEqual(ativas, ["menos_1l", "1_2l", "mais_2l"]);
    for (const antigo of ["2_4_copos", "3_5_copos", "5_7_copos", "menos_2l"]) {
      assert.ok(AGUA_OPCOES.some((o) => o.value === antigo && o.legado), antigo);
    }
    assert.match(src("js/views/anamnese.views.js"), /o\.legado \? " hidden" : ""/);
  });

  it("alertas: gestante + injetável é alto; isotretinoína alto; vários avisos em ordem", () => {
    const inj = alertasContraindicacao({ gestante: "sim", anticoagulante: "sim" }, { area: "rosto_injetaveis" });
    assert.equal(inj[0].nivel, "alto");
    assert.match(inj[0].texto, /toxina, preenchimento/);
    assert.equal(inj[1].chave, "anticoagulante");

    const pele = alertasContraindicacao({ gestante: "sim" }, { area: "rosto_pele" });
    assert.match(pele[0].texto, /ácidos e peelings/);

    assert.equal(alertasContraindicacao({ isotretinoina: "sim" })[0].nivel, "alto");
    assert.equal(alertasContraindicacao({ marca_passo: "sim" })[0].chave, "marca_passo");
    assert.deepEqual(alertasContraindicacao({ gestante: "nao", herpes: "" }), []);
  });

  it("gestação some só para sexo masculino", () => {
    const campos = [{ key: "gestante" }, { key: "dum" }, { key: "fumante" }, { key: "amamentando" }];
    assert.deepEqual(camposParaSexo(campos, "Masculino").map((c) => c.key), ["fumante"]);
    assert.equal(camposParaSexo(campos, "feminino").length, 4);
    assert.equal(camposParaSexo(campos, "").length, 4, "sem sexo no cadastro, mostra tudo");
    assert.equal(ehMasculino("M"), true);
    assert.equal(ehMasculino("F"), false);
  });

  it("copiar da última ficha leva respostas, não os pontos do mapa nem a data da menstruação", () => {
    const c = respostasParaCopiar({ fumante: "nao", alergias_cremes: "sim", alergias_cremes_complement: "lidocaína", dum: "01/11/2026", pontos_aplicacao: [{ x: 1 }], vazio: "  " });
    assert.deepEqual(c, { fumante: "nao", alergias_cremes: "sim", alergias_cremes_complement: "lidocaína" });
  });

  it("ficha da clínica: Sim/Não em botões sobre o mesmo campo, perguntas novas nas três áreas", () => {
    const v = src("js/views/anamnese.views.js");
    assert.match(v, /function htmlSimNao\(id, key\)[\s\S]*data-ficha-key="\$\{key\}" class="anamnese-sn-select"/);
    assert.match(v, /if \(raiz\._snLigado\) return;/, "clique ligado uma vez só");
    assert.match(v, /camposParaSexo\(FICHA_CAMPOS\[slug\]/);
    assert.match(v, /alertasContraindicacao\(getFichaFromForm/);
    assert.match(v, /btnCopiarUltimaFicha/);
    for (const k of ["isotretinoina", "anticoagulante", "herpes", "autoimune", "queloide", "amamentando", "alergia_anestesico"]) {
      assert.ok(PERGUNTAS_SEGURANCA[k], k);
    }
    const inj = v.slice(v.indexOf("rosto_injetaveis: ["), v.indexOf("corporal: ["));
    assert.match(inj, /PS\.alergia_anestesico/);
    assert.match(inj, /key: "gestante"/);
    const corp = v.slice(v.indexOf("corporal: ["));
    assert.match(corp, /key: "marca_passo"/);
  });

  it("portal também pergunta o que é de segurança", () => {
    const keys = PORTAL_FICHA_CAMPOS.rosto_pele.map((c) => c.key);
    for (const k of ["isotretinoina", "anticoagulante", "herpes", "queloide", "amamentando"]) assert.ok(keys.includes(k), k);
    assert.ok(PORTAL_FICHA_CAMPOS.corporal.some((c) => c.key === "marca_passo"));
  });
});
