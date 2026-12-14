/**
 * Lote 122 — funil de vendas (leads, etapas, follow-up, perda, relatório)
 * e assinatura de cada clínica (Essencial R$ 98 / Com IA R$ 149, IA travada no servidor).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  followupsDoDia,
  leadsSemFollowup,
  linkWhatsapp,
  mudancaDeEtapa,
  normalizarLead,
  pacienteDoLead,
  proximaEtapa,
  relatorioFunil,
  textoFollowup,
} from "../js/utils/funil-vendas.js";
import { PLANOS, dentroDoLimite, mensagemSemIA, situacaoAssinatura } from "../js/core/planos-skinclinic.js";
import { exigirPlanoComIA, isPermissaoDeIA, limparCacheAssinatura, sendAuthError, ApiAuthError } from "../lib/api-auth.js";
import { camposDefinir, ehAdminPlataforma } from "../routes/assinatura.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

describe("Funil de vendas — regras", () => {
  it("normaliza lead e exige nome e contato", () => {
    assert.throws(() => normalizarLead({ phone: "11999990000" }), /nome/);
    assert.throws(() => normalizarLead({ nome: "Ana" }), /WhatsApp ou e-mail/);
    assert.throws(() => normalizarLead({ nome: "Ana", phone: "9999" }), /DDD/);
    const l = normalizarLead({ nome: " Ana Souza ", phone: "(11) 99999-0000", origem: "INSTAGRAM", etapa: "xyz", valor_estimado: "350", proximo_contato: "2026-12-05" });
    assert.equal(l.nome, "Ana Souza");
    assert.equal(l.phone, "11999990000");
    assert.equal(l.origem, "instagram");
    assert.equal(l.etapa, "novo");
    assert.equal(l.valor_estimado, 350);
    assert.equal(l.proximo_contato, "2026-12-05");
    assert.equal(normalizarLead({ nome: "B", email: "B@X.COM", origem: "tiktok" }).origem, null);
  });

  it("avança etapas na ordem e não avança fechados", () => {
    assert.equal(proximaEtapa("novo"), "contato");
    assert.equal(proximaEtapa("contato"), "avaliacao");
    assert.equal(proximaEtapa("avaliacao"), "proposta");
    assert.equal(proximaEtapa("proposta"), "ganho");
    assert.equal(proximaEtapa("ganho"), null);
    assert.equal(proximaEtapa("perdido"), null);
  });

  it("perdido exige motivo; ganho marca conversão e limpa follow-up", () => {
    const agora = new Date("2026-12-02T15:00:00Z");
    assert.throws(() => mudancaDeEtapa({}, "perdido"), /motivo/);
    const p = mudancaDeEtapa({}, "perdido", { motivo: "preco", agora });
    assert.equal(p.motivo_perda, "preco");
    assert.equal(p.proximo_contato, null);
    const g = mudancaDeEtapa({}, "ganho", { agora });
    assert.equal(g.convertido_em, agora.toISOString());
    assert.equal(g.motivo_perda, null);
    assert.equal(mudancaDeEtapa({ convertido_em: "2026-01-01T00:00:00Z" }, "ganho", { agora }).convertido_em, "2026-01-01T00:00:00Z");
    assert.throws(() => mudancaDeEtapa({}, "xyz"), /desconhecida/);
  });

  it("follow-up do dia: só abertos, atrasados primeiro", () => {
    const leads = [
      { id: "a", etapa: "contato", proximo_contato: "2026-12-02" },
      { id: "b", etapa: "novo", proximo_contato: "2026-11-28" },
      { id: "c", etapa: "ganho", proximo_contato: "2026-11-01" },
      { id: "d", etapa: "proposta", proximo_contato: "2026-12-09" },
      { id: "e", etapa: "avaliacao", proximo_contato: null },
    ];
    const r = followupsDoDia(leads, "2026-12-02");
    assert.deepEqual(r.map((l) => l.id), ["b", "a"]);
    assert.equal(r[0].atrasado, true);
    assert.equal(r[1].atrasado, false);
    assert.deepEqual(leadsSemFollowup(leads).map((l) => l.id), ["e"]);
  });

  it("relatório: conversão sobre fechados, origem, campanha e motivos", () => {
    const leads = [
      { etapa: "ganho", origem: "instagram", campanha: "Black", valor_estimado: 500, created_at: "2026-11-01T10:00:00Z", convertido_em: "2026-11-05T10:00:00Z" },
      { etapa: "perdido", origem: "instagram", campanha: "black", motivo_perda: "preco", created_at: "2026-11-10T10:00:00Z" },
      { etapa: "perdido", origem: "google", motivo_perda: "preco", created_at: "2026-11-12T10:00:00Z" },
      { etapa: "proposta", origem: "indicacao", valor_estimado: 300, created_at: "2026-11-20T10:00:00Z" },
      { etapa: "novo", created_at: "2026-06-01T10:00:00Z" },
    ];
    const r = relatorioFunil(leads, { desde: "2026-10-01" });
    assert.equal(r.total, 4);
    assert.equal(r.ganhos, 1);
    assert.equal(r.perdidos, 2);
    assert.equal(r.conversao, 33.3);
    assert.equal(r.valorGanho, 500);
    assert.equal(r.valorAberto, 300);
    assert.equal(r.diasMedioAteGanho, 4);
    assert.equal(r.porOrigem[0].id, "instagram");
    assert.equal(r.porOrigem[0].conversao, 50);
    assert.equal(r.porCampanha.length, 1, "campanha agrupa sem diferenciar maiúsculas");
    assert.equal(r.porCampanha[0].leads, 2);
    assert.deepEqual(r.motivosPerda[0], { id: "preco", label: "Achou caro", n: 2 });
    assert.equal(relatorioFunil(leads).total, 5);
  });

  it("mensagem e link de WhatsApp prontos para revisar; paciente a partir do lead", () => {
    const t = textoFollowup({ nome: "Ana Souza", clinica: "Clínica Bela", interesse: "botox" });
    assert.match(t, /Oi, Ana!/);
    assert.match(t, /Clínica Bela/);
    assert.match(t, /botox/);
    assert.match(linkWhatsapp("11 99999-0000", "oi"), /^https:\/\/wa\.me\/5511999990000\?text=oi$/);
    assert.equal(linkWhatsapp("123", "x"), "");
    const p = pacienteDoLead({ nome: "Ana", phone: "11999990000", email: null, interesse: "botox" });
    assert.equal(p.name, "Ana");
    assert.equal(p.email, undefined);
    assert.match(p.notes, /funil/);
  });
});

describe("Funil de vendas — tela e banco", () => {
  it("script colar e migration com RLS por clínica", () => {
    const sql = src("supabase/supabase-funil-vendas-colar.sql");
    for (const t of ["leads", "lead_contatos"]) {
      assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${t}`));
      assert.match(sql, new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY`));
    }
    assert.match(sql, /org_ids_of_uid/);
    assert.match(sql, /motivo_perda/);
    assert.match(src("supabase/migrations/README.md"), /20261202200000_funil_vendas\.sql/);
  });

  it("Chamar de volta mostra o funil e não envia sozinho", () => {
    const html = src("dashboard.html");
    for (const id of ["crmFunil", "funilBtnNovo", "funilForm", "funilEtapas", "funilLista", "funilRelatorio", "funilHoje"]) {
      assert.ok(html.includes(`id="${id}"`), `falta #${id}`);
    }
    assert.match(src("js/views/crm.views.js"), /initFunil\(\)/);
    const v = src("js/views/crm-funil.js");
    assert.doesNotMatch(v, /sendWhatsapp\(/, "funil só abre o WhatsApp, não dispara");
    assert.match(v, /converterEmPaciente/);
    assert.match(v, /MOTIVOS_PERDA/);
  });
});

describe("Assinatura da clínica — regras", () => {
  it("planos de referência: Essencial R$ 98 sem IA, Com IA R$ 149", () => {
    assert.equal(PLANOS.essencial.preco, 98);
    assert.equal(PLANOS.essencial.ia, false);
    assert.equal(PLANOS.ia.preco, 149);
    assert.equal(PLANOS.ia.ia, true);
  });

  it("sem linha = piloto com tudo liberado (ninguém perde acesso)", () => {
    const s = situacaoAssinatura(null, "2026-12-02");
    assert.equal(s.status, "piloto");
    assert.equal(s.ia, true);
    assert.equal(s.liberado, true);
  });

  it("Essencial não libera IA; Com IA ativa libera", () => {
    assert.equal(situacaoAssinatura({ plano: "essencial", status: "ativa" }, "2026-12-02").ia, false);
    assert.equal(situacaoAssinatura({ plano: "ia", status: "ativa" }, "2026-12-02").ia, true);
  });

  it("teste grátis conta dias e suspende ao terminar", () => {
    const em = situacaoAssinatura({ plano: "ia", status: "teste", teste_ate: "2026-12-10" }, "2026-12-02");
    assert.equal(em.status, "teste");
    assert.equal(em.diasRestantes, 8);
    assert.equal(em.ia, true);
    const fim = situacaoAssinatura({ plano: "ia", status: "teste", teste_ate: "2026-12-01" }, "2026-12-02");
    assert.equal(fim.status, "suspensa");
    assert.equal(fim.ia, false);
    assert.match(mensagemSemIA(fim), /teste grátis terminou/);
  });

  it("vencimento: tolerância de 7 dias, depois suspende", () => {
    const row = { plano: "ia", status: "ativa", vence_em: "2026-11-30" };
    const atr = situacaoAssinatura(row, "2026-12-02");
    assert.equal(atr.status, "atrasada");
    assert.equal(atr.ia, true);
    assert.equal(atr.diasRestantes, 5);
    const susp = situacaoAssinatura(row, "2026-12-08");
    assert.equal(susp.status, "suspensa");
    assert.equal(susp.ia, false);
    assert.equal(situacaoAssinatura({ plano: "ia", status: "cancelada" }, "2026-12-02").liberado, false);
  });

  it("limites por plano", () => {
    assert.equal(dentroDoLimite(PLANOS.essencial, "membros", 4), true);
    assert.equal(dentroDoLimite(PLANOS.essencial, "membros", 5), false);
    assert.equal(dentroDoLimite(PLANOS.essencial, "ia_mes", 0), false);
    assert.equal(dentroDoLimite(PLANOS.ia, "outra_coisa", 999), true);
  });
});

function adminFalso(row, erro = null) {
  let chamadas = 0;
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => {
      chamadas += 1;
      return { data: row, error: erro };
    },
  };
  return { from: () => q, get chamadas() { return chamadas; } };
}

describe("Assinatura da clínica — trava da IA no servidor", () => {
  it("só permissões ia:* passam pela trava", () => {
    assert.equal(isPermissaoDeIA("ia:assist"), true);
    assert.equal(isPermissaoDeIA("ia:copilot"), true);
    assert.equal(isPermissaoDeIA("dashboard:view"), false);
    assert.equal(isPermissaoDeIA(undefined), false);
  });

  it("Essencial é barrado com mensagem que diz o que fazer", async () => {
    limparCacheAssinatura();
    await assert.rejects(
      exigirPlanoComIA("org-e", { admin: adminFalso({ plano: "essencial", status: "ativa" }), hoje: "2026-12-02" }),
      (e) => e.status === 403 && e.code === "plano" && /Essencial/.test(e.message)
    );
  });

  it("Com IA, piloto e tabela ausente passam", async () => {
    limparCacheAssinatura();
    await exigirPlanoComIA("org-ia", { admin: adminFalso({ plano: "ia", status: "ativa" }), hoje: "2026-12-02" });
    await exigirPlanoComIA("org-piloto", { admin: adminFalso(null), hoje: "2026-12-02" });
    await exigirPlanoComIA("org-sem", { admin: adminFalso(null, { message: 'relation "assinaturas_clinica" does not exist' }) });
  });

  it("guarda em cache por clínica (não consulta o banco a cada pergunta)", async () => {
    limparCacheAssinatura();
    const adm = adminFalso({ plano: "ia", status: "ativa" });
    await exigirPlanoComIA("org-c", { admin: adm, hoje: "2026-12-02" });
    await exigirPlanoComIA("org-c", { admin: adm, hoje: "2026-12-02" });
    assert.equal(adm.chamadas, 1);
  });

  it("403 de plano mostra a mensagem; outros 403 continuam genéricos", () => {
    const res = { s: 0, b: null, status(c) { this.s = c; return this; }, json(b) { this.b = b; return this; } };
    const e = new ApiAuthError(403, "O plano Essencial não inclui IA.");
    e.code = "plano";
    sendAuthError(res, e);
    assert.equal(res.s, 403);
    assert.deepEqual(res.b, { error: "O plano Essencial não inclui IA.", code: "plano" });
    sendAuthError(res, new ApiAuthError(403, "detalhe interno"));
    assert.deepEqual(res.b, { error: "Sem permissão" });
  });

  it("trava aplicada no requireStaffAccess central", () => {
    const a = src("lib/api-auth.js");
    assert.equal((a.match(/if \(isPermissaoDeIA\(permission\)\) await exigirPlanoComIA\(orgId\)/g) || []).length, 2);
  });

  it("análise de pele do portal respeita o plano (Essencial salva sem IA)", async () => {
    process.env.SUPABASE_URL ||= "http://localhost:54321";
    process.env.SUPABASE_SERVICE_KEY ||= "chave-de-teste";
    const { motivoSemIAPlano } = await import("../routes/analise-pele.js");
    limparCacheAssinatura();
    const motivo = await motivoSemIAPlano("org-pele-e", { admin: adminFalso({ plano: "essencial", status: "ativa" }), hoje: "2026-12-02" });
    assert.match(motivo, /Essencial/);
    assert.equal(await motivoSemIAPlano("org-pele-ia", { admin: adminFalso({ plano: "ia", status: "ativa" }), hoje: "2026-12-02" }), "");
    assert.equal(await motivoSemIAPlano("org-pele-piloto", { admin: adminFalso(null), hoje: "2026-12-02" }), "");
    const r = src("routes/analise-pele.js");
    assert.ok(r.indexOf("motivoSemIAPlano(org_id") < r.indexOf("await askAI("), "plano conferido antes da IA");
  });
});

describe("Assinatura da clínica — rota e tela", () => {
  it("só e-mails da equipe SkinClinic definem plano", () => {
    const env = { PLATAFORMA_ADMIN_EMAILS: "Admin@SkinClinic.com, outra@x.com" };
    assert.equal(ehAdminPlataforma("admin@skinclinic.com", env), true);
    assert.equal(ehAdminPlataforma("dona@clinica.com", env), false);
    assert.equal(ehAdminPlataforma("admin@skinclinic.com", {}), false);
  });

  it("valida campos ao definir e preenche fim do teste", () => {
    assert.throws(() => camposDefinir({ plano: "ouro", status: "ativa" }), /Plano/);
    assert.throws(() => camposDefinir({ plano: "ia", status: "xyz" }), /Situação/);
    const c = camposDefinir({ plano: "essencial", status: "teste" }, "2026-12-02");
    assert.equal(c.teste_ate, "2026-12-16");
    assert.equal(c.valor_mensal, null);
    assert.equal(camposDefinir({ plano: "ia", status: "ativa", valor_mensal: "129", vence_em: "2027-01-02" }).valor_mensal, 129);
  });

  it("rota registrada, tabela só gravada pelo servidor e cartão em Empresa", () => {
    const server = src("server.js");
    assert.match(server, /useApi\("get", "\/api\/assinatura"/);
    assert.match(server, /useApi\("post", "\/api\/assinatura"/);
    const sql = src("supabase/supabase-assinaturas-clinica-colar.sql");
    assert.match(sql, /REVOKE INSERT, UPDATE, DELETE ON public\.assinaturas_clinica FROM anon, authenticated/);
    assert.match(src("supabase/migrations/README.md"), /20261202210000_assinaturas_clinica\.sql/);
    assert.ok(src("dashboard.html").includes('id="empresaAssinatura"'));
    assert.match(src("js/views/empresa.views.js"), /montarAssinatura\(/);
    assert.match(src("routes/assinatura.js"), /permission: "team:permissions"|"team:permissions"/);
  });
});
