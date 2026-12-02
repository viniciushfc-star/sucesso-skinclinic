/**
 * Lote 112 — rotina no portal: a paciente conta como está indo e pede produtos;
 * a clínica vê o recado no Hoje (pele irritada primeiro).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  TIPO_PEDIDO_PRODUTO,
  TIPO_RETORNO_ROTINA,
  agruparRecadosPortal,
  descricaoPedido,
  descricaoRetorno,
  linkWhatsappClinica,
  orientacaoRetorno,
} from "../js/utils/rotina-retorno.js";
import { buildAttentionInsights } from "../js/services/intelligence.service.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Lote 112 retorno e pedido", () => {
  it("textos que a clínica lê", () => {
    assert.equal(descricaoRetorno({ opcao: "bem" }), "Está indo bem.");
    assert.equal(descricaoRetorno({ opcao: "irritou", texto: " ardeu o sérum " }), "Ardeu, coçou ou irritou. ardeu o sérum");
    assert.equal(descricaoRetorno({ opcao: "xx" }), "");
    assert.equal(descricaoPedido({ itens: ["hidratante", " ", "protetor FPS 50"] }), "Quer comprar: hidratante; protetor FPS 50.");
    assert.equal(descricaoPedido({ texto: "protetor com cor" }), "protetor com cor");
    assert.equal(descricaoPedido({}), "");
  });

  it("pele irritada: orienta parar o passo e avisa que a clínica vai responder", () => {
    assert.match(orientacaoRetorno("irritou"), /Pare o passo que irritou/);
    assert.match(orientacaoRetorno("irritou"), /clínica foi avisada/);
  });

  it("WhatsApp da clínica: acrescenta 55, mensagem pronta; telefone ruim não gera link", () => {
    assert.equal(linkWhatsappClinica("(11) 99999-0001", "Oi"), "https://wa.me/5511999990001?text=Oi");
    assert.equal(linkWhatsappClinica("5511999990001"), "https://wa.me/5511999990001");
    assert.equal(linkWhatsappClinica("123"), "");
  });

  it("agrupa recados do portal; só os que vieram da paciente", () => {
    const g = agruparRecadosPortal([
      { created_by_client: true, event_type: TIPO_RETORNO_ROTINA, description: "Ardeu, coçou ou irritou. x", clients: { name: "Ana Silva" } },
      { created_by_client: true, event_type: TIPO_RETORNO_ROTINA, description: "Está indo bem.", clients: { name: "Bia" } },
      { created_by_client: true, event_type: TIPO_PEDIDO_PRODUTO, description: "Quer comprar: hidratante.", clients: { name: "Carla" } },
      { created_by_client: false, event_type: "Mensagem", description: "interno" },
    ]);
    assert.deepEqual(g.irritou.map((x) => x.nome), ["Ana Silva"]);
    assert.deepEqual(g.pedidos.map((x) => x.nome), ["Carla"]);
    assert.deepEqual(g.outros.map((x) => x.nome), ["Bia"]);
  });

  it("Hoje: pele irritada vira alerta urgente com o texto da paciente; pedido vira venda", () => {
    const cards = buildAttentionInsights({
      recadosPortal: {
        irritou: [{ nome: "Ana Silva", texto: "Ardeu, coçou ou irritou. ardeu o sérum" }],
        pedidos: [{ nome: "Carla Souza", texto: "Quer comprar: hidratante." }],
        outros: [],
      },
    });
    const irr = cards.find((c) => /Pele irritou/.test(c.title));
    assert.ok(irr, "alerta da pele irritada");
    assert.match(irr.title, /Ana$/);
    assert.match(irr.causa, /ardeu o sérum/);
    assert.ok(cards.some((c) => /Pedido de produto: Carla/.test(c.title)));
  });

  it("portal e Hoje ligados", () => {
    const v = src("js/Client/skincare-rotina.client.js");
    assert.match(v, /reportClientEvent\(TIPO_RETORNO_ROTINA, descricaoRetorno/);
    assert.match(v, /reportClientEvent\(TIPO_PEDIDO_PRODUTO, descricao\)/);
    assert.match(v, /ligarRetornoEPedido\(\);/);
    const c = src("js/services/cockpit.service.js");
    assert.match(c, /soft\(\(\) => listRecadosPortalRecentes\(72\)\)/);
    assert.match(c, /recadosPortal: agruparRecadosPortal\(recados \|\| \[\]\)/);
    assert.match(src("js/services/client-events.service.js"), /\.eq\("created_by_client", true\)/);
  });
});
