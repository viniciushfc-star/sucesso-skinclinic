/**
 * Lote 105 — clínica bem avisada e ficha boa no celular.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAttentionInsights } from "../js/services/intelligence.service.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 105 avisos da clínica e ficha no celular", () => {
  it("Hoje avisa contrato assinado e contrato parado", () => {
    const um = buildAttentionInsights({ contratosAssinados: [{ nome: "Maria Silva" }] });
    assert.equal(um.length, 1);
    assert.equal(um[0].title, "Contrato assinado: Maria");
    assert.equal(um[0].view, "clientes");

    const parados = buildAttentionInsights({
      contratosAguardando: [{ nome: "Ana Souza" }, { nome: "Bia Lima" }, { nome: "Carla" }, { nome: "Duda" }],
    });
    assert.equal(parados[0].title, "4 contratos sem assinatura há 3 dias ou mais");
    assert.match(parados[0].causa, /Ana, Bia, Carla e mais 1/);

    assert.equal(buildAttentionInsights({}).length, 0, "sem contrato, sem aviso");
  });

  it("aviso de análise pendente continua (status pendente agora conta)", () => {
    const a = buildAttentionInsights({ analisesPendentes: 2 });
    assert.equal(a[0].view, "analise-pele");
    assert.match(src("js/services/analise-pele.service.js"), /\["pending_validation", "pendente"\]/);
  });

  it("cockpit busca o resumo de contratos sem derrubar o Hoje", () => {
    const c = src("js/services/cockpit.service.js");
    assert.match(c, /soft\(\(\) => resumoContratosHoje\(\)\)/);
    assert.match(c, /analisesPendentes: analisesN,\s*kpis:/);
    assert.match(src("js/services/contratos.service.js"), /export async function resumoContratosHoje/);
  });

  it("menu tem Análises de pele com número de pendentes", () => {
    const html = src("dashboard.html");
    assert.match(html, /data-view="analise-pele"[^>]*>.*Análises de pele.*id="menuBadgeAnalises"/);
    assert.match(src("js/views/dashboard.views.js"), /menuBadgeAnalises/);
  });

  it("ficha no celular esconde ações extras atrás do ⋯ Mais", () => {
    const ficha = src("js/views/cliente-perfil.views.js");
    assert.match(ficha, /id="btnMaisAcoesCliente"[^>]*aria-controls="clienteAcoesMais"/);
    assert.match(ficha, /class="cliente-perfil-actions-more" id="clienteAcoesMais"/);
    const css = src("js/css/style.css");
    assert.match(css, /@media \(max-width: 720px\) \{[\s\S]*\.cliente-perfil-actions-more \{ display: none; \}[\s\S]*\.cliente-perfil-actions-more\.aberto/);
  });
});
