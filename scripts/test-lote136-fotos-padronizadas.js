/**
 * Lote 136 — fotos padronizadas: ângulo, foto-guia ("fantasma"), comparação deslizante,
 * montagem com logo/datas/sessões e autorização de uso da imagem separada do prontuário
 * (LGPD), com as regras de divulgação do CFM 2.336/2023 só no Brasil.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANGULOS,
  anguloValido,
  angulosDaRegiao,
  fotoGuia,
  opacidadeGuia,
  posicaoDeslizante,
  NIVEIS_IMAGEM,
  consentimentoAtual,
  podeDivulgar,
  regrasMontagem,
  contarSessoes,
  legendaMontagem,
  temPromessaDeResultado,
  nomeArquivoMontagem,
  faixaOlhos,
  textoConsentimentoImagem,
  linhaHistoricoImagem,
  MARCA_USO_INTERNO,
} from "../js/utils/fotos-padronizadas.js";
import { chaveParFoto, paresAntesDepois, rotuloParEvolucao } from "../js/utils/antes-depois.js";
import textos from "../js/i18n/textos.js";
import { problemasIdempotencia } from "./lib-sql-idempotente.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 136 fotos padronizadas", () => {
  it("ângulos padrão do rosto e mais por região do corpo", () => {
    const rosto = angulosDaRegiao("rosto").map((a) => a.chave);
    for (const k of ["frente", "45_direita", "45_esquerda", "perfil_direito", "perfil_esquerdo"]) assert.ok(rosto.includes(k), k);
    assert.ok(angulosDaRegiao("corpo").length >= 5);
    assert.equal(new Set(ANGULOS.map((a) => a.chave)).size, ANGULOS.length);
    assert.ok(anguloValido("frente"));
    assert.ok(!anguloValido("diagonal"));
  });

  it("foto-guia: mesma paciente e mesmo ângulo, a mais recente; prefere o mesmo procedimento", () => {
    const fotos = [
      { id: "1", angulo: "frente", taken_at: "2026-01-10", photo_url: "u1", procedure_id: "botox" },
      { id: "2", angulo: "frente", taken_at: "2026-03-10", photo_url: "u2", procedure_id: "peeling" },
      { id: "3", angulo: "45_direita", taken_at: "2026-04-10", photo_url: "u3" },
      { id: "4", taken_at: "2026-05-10", photo_url: "u4" },
    ];
    assert.equal(fotoGuia(fotos, { angulo: "frente" }).id, "2");
    assert.equal(fotoGuia(fotos, { angulo: "frente", procedureId: "botox" }).id, "1");
    assert.equal(fotoGuia(fotos, { angulo: "frente", procedureId: "outro" }).id, "2");
    assert.equal(fotoGuia(fotos, { angulo: "perfil_esquerdo" }), null);
    assert.equal(fotoGuia(fotos, {}), null);
    assert.equal(opacidadeGuia("x"), 0.4);
    assert.equal(opacidadeGuia(5), 0.9);
    assert.equal(opacidadeGuia(0), 0.1);
    assert.equal(posicaoDeslizante(-3), 0);
    assert.equal(posicaoDeslizante(130), 100);
    assert.equal(posicaoDeslizante("nada"), 50);
  });

  it("par antes/depois só junta o mesmo ângulo; fotos antigas sem ângulo continuam iguais", () => {
    assert.equal(chaveParFoto({ procedure_id: "p1" }), "p:p1");
    assert.equal(chaveParFoto({ procedure_id: "p1", angulo: "frente" }), "p:p1|a:frente");
    const { pares } = paresAntesDepois([
      { id: "a1", type: "antes", taken_at: "2026-01-01", procedure_id: "b", angulo: "frente", photo_url: "1" },
      { id: "a2", type: "antes", taken_at: "2026-01-01", procedure_id: "b", angulo: "perfil_direito", photo_url: "2" },
      { id: "d1", type: "depois", taken_at: "2026-02-01", procedure_id: "b", angulo: "perfil_direito", photo_url: "3" },
    ]);
    assert.equal(pares.length, 1);
    assert.equal(pares[0].antes.id, "a2");
    assert.match(rotuloParEvolucao(pares[0], { b: "Botox" }), /Perfil direito/);
  });

  it("autorização de imagem: sem registro = só prontuário; vale o mais recente; revogar volta ao prontuário", () => {
    assert.equal(consentimentoAtual([]).nivel, "prontuario");
    const h = [
      { nivel: "publicar_rosto", acao: "autorizou", created_at: "2026-01-01T10:00:00Z" },
      { nivel: "interno", acao: "autorizou", created_at: "2026-02-01T10:00:00Z" },
    ];
    assert.equal(consentimentoAtual(h).nivel, "interno");
    h.push({ nivel: "prontuario", acao: "revogou", created_at: "2026-03-01T10:00:00Z" });
    assert.equal(consentimentoAtual(h).nivel, "prontuario");
    assert.deepEqual(NIVEIS_IMAGEM.map((n) => n.chave), ["prontuario", "interno", "publicar_rosto", "publicar_sem_rosto"]);
    assert.ok(podeDivulgar("publicar_sem_rosto"));
    assert.ok(!podeDivulgar("interno"));
    const txt = textoConsentimentoImagem("publicar_sem_rosto", { nome: "Ana Souza", clinica: "Clínica X" });
    assert.match(txt, /separada do consentimento do prontuário/);
    assert.match(txt, /revogar/);
    assert.match(txt, /filtro nem retoque/);
    assert.match(linhaHistoricoImagem({ nivel: "interno", acao: "autorizou", origem: "portal", assinado_nome: "Ana Souza", created_at: "2026-02-01T10:00:00Z" }), /Uso interno e educativo · pelo portal · Ana Souza/);
  });

  it("montagem: divulgação exige autorização; sem ela, só uso interno com marca d'água", () => {
    const semAut = regrasMontagem({ finalidade: "divulgacao", nivel: "interno", pais: "BR" });
    assert.equal(semAut.permitido, false);
    const interno = regrasMontagem({ finalidade: "interno", nivel: "prontuario" });
    assert.equal(interno.permitido, true);
    assert.equal(interno.marcaDagua, MARCA_USO_INTERNO);
    const rosto = regrasMontagem({ finalidade: "divulgacao", nivel: "publicar_rosto", pais: "BR" });
    assert.equal(rosto.permitido, true);
    assert.equal(rosto.marcaDagua, null);
    assert.equal(rosto.cobrirOlhos, false);
    assert.equal(rosto.avisoCfm, true);
    const semRosto = regrasMontagem({ finalidade: "divulgacao", nivel: "publicar_sem_rosto", pais: "BR" });
    assert.equal(semRosto.cobrirOlhos, true);
    // Fora do Brasil a regra do CFM não aparece; a autorização continua valendo.
    const fora = regrasMontagem({ finalidade: "divulgacao", nivel: "publicar_rosto", pais: "PT" });
    assert.equal(fora.avisoCfm, false);
    assert.equal(regrasMontagem({ finalidade: "divulgacao", nivel: "interno", pais: "PT" }).permitido, false);
    const f = faixaOlhos(2);
    assert.equal(f.y, 0.7);
  });

  it("legenda só com fatos (procedimento, datas, sessões); sem promessa; arquivo sem o nome", () => {
    const par = { antes: { taken_at: "2026-01-05" }, depois: { taken_at: "2026-03-05" } };
    const aplicados = [{ aplicado_em: "2026-01-05" }, { aplicado_em: "2026-02-05" }, { aplicado_em: "2026-02-05" }, { aplicado_em: "2026-03-05" }, { aplicado_em: "2025-12-01" }];
    assert.equal(contarSessoes(par, aplicados), 2);
    assert.equal(contarSessoes(par, []), 1);
    const leg = legendaMontagem({ procedimento: "Peeling", ...par, sessoes: 3 });
    assert.equal(leg, "Peeling · Antes: 05/01/2026 · Depois: 05/03/2026 · 3 sessões");
    assert.equal(legendaMontagem({ sessoes: 3, tr: (s, v) => (s === "{n} sessões" ? `${v.n} sessions` : s) }), "3 sessions");
    assert.ok(temPromessaDeResultado("Resultado garantido"));
    assert.ok(temPromessaDeResultado("100% sem dor"));
    assert.ok(!temPromessaDeResultado("Peeling químico"));
    assert.equal(nomeArquivoMontagem({ finalidade: "interno", depois: { taken_at: "2026-03-05" } }), "antes-depois-uso-interno-2026-03-05.jpg");
  });

  it("SQL: ângulo na foto, histórico só insere, portal autoriza com assinatura; migration idêntica", () => {
    const colar = ler("supabase/supabase-fotos-padronizadas-colar.sql");
    assert.match(colar, /ADD COLUMN IF NOT EXISTS angulo/);
    assert.match(colar, /CREATE TABLE IF NOT EXISTS public\.consentimentos_imagem/);
    assert.match(colar, /FOR INSERT TO authenticated/);
    assert.doesNotMatch(colar, /FOR UPDATE|FOR DELETE|FOR ALL/);
    assert.match(colar, /set_consentimento_imagem_by_token/);
    assert.match(colar, /Desenhe sua assinatura no quadro/);
    assert.deepEqual(problemasIdempotencia(colar), []);
    const mig = ler("supabase/migrations/20261215100000_fotos_padronizadas.sql").replace(/\r\n/g, "\n");
    assert.equal(mig.split("\n").slice(3).join("\n"), colar.replace(/\r\n/g, "\n"));
  });

  it("telas: câmera guiada com fantasma e grade, deslizante, montagem e autorização no portal", () => {
    const cam = ler("js/utils/camera.js");
    assert.match(cam, /camera-guiada-fantasma/);
    assert.match(cam, /camera-guiada-grade/);
    assert.match(cam, /data-guia="opacidade"/);
    // A foto gravada continua sendo o vídeo puro: o fantasma não entra no canvas.
    assert.match(cam, /ctx\.drawImage\(video, 0, 0\)/);
    assert.doesNotMatch(cam, /ctx\.filter/);
    const v = ler("js/views/fotos-padronizadas.views.js");
    assert.match(v, /export function abrirCameraGuiada/);
    assert.match(v, /export function htmlComparacaoDeslizante/);
    assert.match(v, /export async function abrirMontagem/);
    assert.match(v, /recursoDisponivel\("cfm"\)/);
    assert.match(v, /logo_url/);
    assert.doesNotMatch(v, /ctx\.filter|getImageData|putImageData/);
    const perfil = ler("js/views/cliente-perfil.views.js");
    assert.match(perfil, /btnFotoGuiada/);
    assert.match(perfil, /evolutionPhotoAngulo/);
    assert.match(perfil, /data-modo="deslizar"/);
    assert.match(perfil, /btnMontagemAntesDepois/);
    assert.match(perfil, /clienteImagemConsentBox/);
    assert.match(perfil, /Não publica em rede/);
    const portal = ler("js/Client/portal.js");
    assert.match(portal, /imagem\.client\.js/);
    const img = ler("js/Client/imagem.client.js");
    assert.match(img, /setConsentimentoImagemByToken/);
    assert.match(img, /criarQuadroAssinatura/);
    const svc = ler("js/services/evolution-photos.service.js");
    assert.match(svc, /angulo/);
  });

  it("textos novos traduzidos em espanhol e inglês, sem repetir chave", () => {
    const chaves = textos.map((x) => x[0]);
    assert.equal(new Set(chaves).size, chaves.length);
    const mapa = new Map(textos.map((x) => [x[0], x]));
    for (const k of ["Foto guiada", "Uso da minha imagem", "Divulgação sem o rosto", "Perfil direito", "USO INTERNO", "{n} sessões"]) {
      const linha = mapa.get(k);
      assert.ok(linha, k);
      assert.ok(linha[1] && linha[2], k);
    }
  });
});
