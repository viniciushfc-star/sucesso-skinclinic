/**
 * Lote 149 — um lugar só para fotos (relatório de UX, item 22).
 * A Anamnese e o painel do horário da agenda usam a mesma câmera guiada da ficha
 * (lote 136): as fotos caem em "Antes e depois" da paciente (client_evolution_photos).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { procedimentoIdPorNome, tipoFotoValido } from "../js/utils/fotos-padronizadas.js";
import textos from "../js/i18n/textos.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 149 fotos num lugar só", () => {
  it("procedimento pelo nome do horário / anamnese", () => {
    const procs = [
      { id: "p1", name: "Botox" },
      { id: "p2", name: "Botox full face" },
      { id: "p3", nome: "Peeling químico" },
    ];
    assert.equal(procedimentoIdPorNome(procs, "botox"), "p1");
    assert.equal(procedimentoIdPorNome(procs, "Peeling quimico"), "p3");
    assert.equal(procedimentoIdPorNome(procs, "Botox full face — retorno"), "p2");
    assert.equal(procedimentoIdPorNome(procs, "Limpeza de pele"), null);
    assert.equal(procedimentoIdPorNome(procs, ""), null);
    assert.equal(procedimentoIdPorNome(null, "Botox"), null);
    assert.equal(tipoFotoValido("depois"), "depois");
    assert.equal(tipoFotoValido("qualquer"), "antes");
  });

  it("componente comum: câmera guiada que carrega as fotos da paciente e grava em Antes e depois", () => {
    const v = ler("js/views/fotos-padronizadas.views.js");
    assert.match(v, /export async function abrirCameraGuiadaPaciente\(/);
    assert.match(v, /listEvolutionPhotosByClient\(clientId\)/);
    assert.match(v, /addPhoto: addEvolutionPhoto/);
    assert.match(v, /procedimentoIdPorNome\(procedures, procedimento\)/);
    // tipo e procedimento já vêm escolhidos
    assert.match(v, /tipo: tipoInicial = "antes", procedureId: procInicial = null/);
    assert.match(v, /tipoSel === "depois" \? " selected"/);
    // a ficha continua usando a mesma função
    assert.match(ler("js/views/cliente-perfil.views.js"), /abrirCameraGuiada\(\{/);
  });

  it("anamnese: câmera guiada no lugar da câmera solta; arquivos também vão para Antes e depois", () => {
    const a = ler("js/views/anamnese.views.js");
    const dash = ler("dashboard.html");
    assert.match(a, /import \{ abrirCameraGuiadaPaciente \} from "\.\/fotos-padronizadas\.views\.js"/);
    assert.match(a, /abrirCameraGuiadaPaciente\(currentClientId, \{/);
    assert.doesNotMatch(a, /startCameraCapture/);
    assert.doesNotMatch(a, /anamneseCameraPreview/);
    assert.match(a, /copiarParaAntesDepois\(pendingFotos\)/);
    assert.match(a, /await addEvolutionPhoto\(currentClientId/);
    // cópia só depois de a ficha gravar (não duplica quando é igual à última versão)
    assert.ok(a.indexOf("copiarParaAntesDepois(pendingFotos)") > a.indexOf("const registro = await createRegistro("));
    assert.match(dash, /btn-anamnese-camera" data-momento="antes">Tirar foto guiada/);
    assert.match(dash, /btn-anamnese-camera" data-momento="depois">Tirar foto guiada/);
    assert.doesNotMatch(dash, /anamneseFotosAntesCamUser|anamneseFotosDepoisCamEnv/);
    assert.match(dash, /autorização de uso da imagem/);
  });

  it("agenda: botão Tirar foto no painel do horário, ligado à paciente do horário", () => {
    const g = ler("js/views/agenda.views.js");
    assert.match(g, /import \{ abrirCameraGuiada, abrirCameraGuiadaPaciente \} from "\.\/fotos-padronizadas\.views\.js"/);
    assert.match(g, /id="agendaPanelBtnFoto">\$\{icone\("camera"\)\} \$\{escapeHtml\(t\("Tirar foto"\)\)\}/);
    assert.match(g, /clientId && !isEvent && !item\.cancelled_at \? `<button type="button" class="btn-secondary agenda-panel__btn-foto"/);
    const i = g.indexOf('getElementById("agendaPanelBtnFoto")');
    assert.ok(i > 0);
    const bloco = g.slice(i, i + 700);
    assert.match(bloco, /abrirCameraGuiadaPaciente\(clientId, \{/);
    assert.match(bloco, /procedimento: item\.procedimento/);
    assert.match(bloco, /onSalvo: \(\) => openSlotPanel\(id\)/);
  });

  it("textos novos em pt, es e en", () => {
    const mapa = new Map(textos.map((l) => [l[0], l]));
    for (const k of ["Tirar foto", "Tirar foto guiada", "Escolha a paciente antes de tirar a foto.", "Foto gravada em Antes e depois da paciente."]) {
      const l = mapa.get(k);
      assert.ok(l, k);
      assert.equal(l.length, 3, k);
      assert.ok(l[1] && l[2], k);
    }
  });
});
