/**
 * Lote 119 — avisos no celular pelo portal (Web Push): de graça, notificação
 * primeiro e WhatsApp só para quem não ligou os avisos.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { avisoLembrete, enviarParaPaciente, inscricaoValida, vapidConfigurado } from "../lib/portal-push.js";
import { chaveParaBytes, ehIphoneSemInstalar } from "../js/Client/avisos-celular.client.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

function bancoFalso(inscricoes) {
  const st = { inscricoes: inscricoes.map((i) => ({ ...i })), apagados: [], atualizados: [] };
  return {
    st,
    from: () => {
      const f = {};
      const api = {
        select: () => api,
        eq: (k, v) => ((f[k] = v), api),
        then: (ok) => ok({ data: st.inscricoes.filter((i) => i.client_id === f.client_id), error: null }),
        update: (row) => ({ eq: async (_k, id) => (st.atualizados.push({ id, ...row }), { error: null }) }),
        delete: () => ({ eq: async (_k, id) => (st.apagados.push(id), { error: null }) }),
      };
      return api;
    },
  };
}

describe("Lote 119 aviso e inscrição", () => {
  it("só liga com as duas chaves do servidor", () => {
    assert.equal(vapidConfigurado({}), false);
    assert.equal(vapidConfigurado({ VAPID_PUBLIC_KEY: "a" }), false);
    assert.equal(vapidConfigurado({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" }), true);
  });

  it("aviso do lembrete: clínica no título, quando, e toque abre a confirmação", () => {
    const v = avisoLembrete({ tipo: "vespera", clinica: "Clínica Bella", data: "03/12", hora: "14:00", confirmToken: "abc", baseUrl: "https://app.x/" });
    assert.equal(v.title, "Clínica Bella");
    assert.match(v.body, /amanhã, 03\/12, às 14:00/);
    assert.equal(v.url, "https://app.x/portal.html?confirmToken=abc");
    const d = avisoLembrete({ tipo: "dia", clinica: "C", hora: "09:00", baseUrl: "https://app.x" });
    assert.match(d.body, /hoje, às 09:00/);
    assert.equal(d.url, "https://app.x/portal.html");
  });

  it("inscrição só com endereço https e as duas chaves do aparelho", () => {
    assert.ok(inscricaoValida({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "p", auth: "a" } }));
    assert.ok(!inscricaoValida({ endpoint: "http://inseguro", keys: { p256dh: "p", auth: "a" } }));
    assert.ok(!inscricaoValida({ endpoint: "https://x", keys: { p256dh: "p" } }));
    assert.ok(!inscricaoValida(null));
  });

  it("envia para todos os aparelhos; aparelho que sumiu (410) sai da lista", async () => {
    const db = bancoFalso([
      { id: "i1", client_id: "c1", endpoint: "https://a", p256dh: "p", auth: "a", falhas: 0 },
      { id: "i2", client_id: "c1", endpoint: "https://sumiu", p256dh: "p", auth: "a", falhas: 0 },
      { id: "i3", client_id: "outra", endpoint: "https://b", p256dh: "p", auth: "a", falhas: 0 },
    ]);
    const enviados = [];
    const enviar = async (sub, corpo) => {
      if (sub.endpoint === "https://sumiu") throw Object.assign(new Error("Gone"), { statusCode: 410 });
      enviados.push([sub.endpoint, JSON.parse(corpo).title]);
    };
    const r = await enviarParaPaciente(db, { orgId: "o1", clientId: "c1", aviso: { title: "Clínica" }, enviar });
    assert.deepEqual(r, { enviados: 1, removidos: 1 });
    assert.deepEqual(enviados, [["https://a", "Clínica"]]);
    assert.deepEqual(db.st.apagados, ["i2"]);
  });

  it("sem chaves no servidor não tenta enviar", async () => {
    assert.deepEqual(await enviarParaPaciente(bancoFalso([]), { orgId: "o", clientId: "c", aviso: {}, env: {} }), { enviados: 0, removidos: 0 });
  });
});

describe("Lote 119 portal", () => {
  it("iPhone sem instalar recebe o passo a passo; instalado ou Android não", () => {
    const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)" };
    assert.equal(ehIphoneSemInstalar(iphone, { matchMedia: () => ({ matches: false }) }), true);
    assert.equal(ehIphoneSemInstalar(iphone, { matchMedia: () => ({ matches: true }) }), false);
    assert.equal(ehIphoneSemInstalar({ userAgent: "Android" }, { matchMedia: () => ({ matches: false }) }), false);
  });

  it("chave pública vira os bytes que o navegador pede", () => {
    const b = chaveParaBytes("AQIDBA");
    assert.deepEqual([...b], [1, 2, 3, 4]);
  });

  it("service worker mostra o aviso e só abre páginas do próprio app", () => {
    const sw = src("sw.js");
    assert.match(sw, /addEventListener\("push"/);
    assert.match(sw, /showNotification\(titulo/);
    assert.match(sw, /if \(destino\.origin !== self\.location\.origin\) return;/);
    assert.match(sw, /skinclinic-v8/);
  });

  it("portal tem manifesto próprio e o cartão de avisos", () => {
    assert.match(src("portal.html"), /manifest-portal\.json/);
    const m = JSON.parse(src("manifest-portal.json"));
    assert.equal(m.start_url, "/portal.html");
    assert.match(src("js/Client/dashboard.client.js"), /montarAvisosCelular\(document\.getElementById\("portalAvisosCelular"\)\)/);
  });
});

describe("Lote 119 servidor", () => {
  it("rota: paciente vem do link (token), nunca do navegador; tabela só do servidor", () => {
    const r = src("routes/portal-push.js");
    assert.match(r, /rpc\("get_client_session_by_token", \{ p_token: token \}\)/);
    assert.match(r, /client_id: s\.client_id/);
    assert.ok(!/req\.body\?\.client_id/.test(r));
    const sql = src("supabase/supabase-portal-notificacoes-colar.sql");
    assert.match(sql, /REVOKE ALL ON public\.portal_push_inscricoes FROM anon, authenticated;/);
    assert.ok(!/CREATE POLICY/i.test(sql));
  });

  it("lembrete: celular primeiro; WhatsApp só se o aviso não chegou", () => {
    const c = src("routes/lembretes-auto.js");
    assert.ok(c.indexOf("enviarParaPaciente(admin") < c.indexOf("decisaoWhatsappClinica({ conexao"));
    assert.match(c, /const conexao = viaPush \? null : await conexaoDaClinica/);
    assert.match(c, /\} else if \(!viaPush && tel\.length >= 12\) \{/);
    assert.match(src("package.json"), /"web-push"/);
  });
});
