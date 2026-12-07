/**
 * Lote 123 — link de cadastro: a paciente preenche os próprios dados,
 * a ficha entra como Pré-cadastro e a clínica aprova.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMO_CONHECEU,
  VERSAO_TERMO_CADASTRO,
  cpfValido,
  linkCadastro,
  normalizarCadastro,
  textoWhatsCadastro,
} from "../js/utils/cadastro-publico.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const HOJE = "2026-12-06";
const base = { nome: "Ana Souza", telefone: "(11) 91234-5678", aceite: true };

describe("Cadastro pelo link — regras do formulário", () => {
  it("aceita o mínimo (nome, WhatsApp e aceite) e limpa os dados", () => {
    const r = normalizarCadastro({ ...base, email: " Ana@Mail.COM ", estado: "sp", cep: "01310-100" }, HOJE);
    assert.equal(r.ok, true);
    assert.equal(r.dados.telefone, "11912345678");
    assert.equal(r.dados.email, "ana@mail.com");
    assert.equal(r.dados.estado, "SP");
    assert.equal(r.dados.cep, "01310100");
    assert.equal(r.dados.cpf, null);
    assert.equal(r.dados.termo_versao, VERSAO_TERMO_CADASTRO);
  });

  it("sem aceite da LGPD não envia", () => {
    const r = normalizarCadastro({ ...base, aceite: false }, HOJE);
    assert.equal(r.ok, false);
    assert.ok(r.erros.aceite);
    assert.equal(normalizarCadastro({ ...base, aceite: "on" }, HOJE).ok, false, "só true conta");
  });

  it("pede nome e sobrenome e WhatsApp com DDD", () => {
    assert.ok(normalizarCadastro({ ...base, nome: "Ana" }, HOJE).erros.nome);
    assert.ok(normalizarCadastro({ ...base, telefone: "91234-5678" }, HOJE).erros.telefone);
  });

  it("confere CPF, e-mail, CEP, estado e nascimento quando preenchidos", () => {
    assert.equal(cpfValido("529.982.247-25"), true);
    assert.equal(cpfValido("111.111.111-11"), false);
    assert.equal(cpfValido("529.982.247-24"), false);
    const r = normalizarCadastro(
      { ...base, cpf: "12345678900", email: "ana@", cep: "123", estado: "XX", nascimento: "2030-01-01" },
      HOJE
    );
    assert.deepEqual(Object.keys(r.erros).sort(), ["cep", "cpf", "email", "estado", "nascimento"]);
    assert.ok(normalizarCadastro({ ...base, nascimento: "2001-02-30" }, HOJE).erros.nascimento, "data que não existe");
    assert.equal(normalizarCadastro({ ...base, nascimento: "1990-05-10" }, HOJE).dados.nascimento, "1990-05-10");
  });

  it("'como conheceu' só aceita as opções da lista", () => {
    assert.equal(normalizarCadastro({ ...base, como_conheceu: "instagram" }, HOJE).dados.como_conheceu, "instagram");
    assert.equal(normalizarCadastro({ ...base, como_conheceu: "<script>" }, HOJE).dados.como_conheceu, null);
    assert.ok(COMO_CONHECEU.length >= 4);
  });

  it("link e texto do WhatsApp", () => {
    const url = linkCadastro("https://app.exemplo.com/", "abc-123");
    assert.equal(url, "https://app.exemplo.com/cadastro.html?org=abc-123");
    assert.match(textoWhatsCadastro(url, "Clínica Bela"), /na Clínica Bela.*cadastro\.html\?org=abc-123/);
    assert.doesNotMatch(textoWhatsCadastro(url, ""), / na /);
  });
});

describe("Cadastro pelo link — banco", () => {
  const sql = src("supabase/supabase-cadastro-link-colar.sql");
  const mig = src("supabase/migrations/20261206100000_cadastro_link.sql");

  it("função pública segura: SECURITY DEFINER, search_path fixo, só anon/authenticated executam", () => {
    assert.match(sql, /FUNCTION public\.create_public_pre_cadastro\(p_org_id uuid, p_dados jsonb\)/);
    assert.match(sql, /SECURITY DEFINER\s+SET search_path = public/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.create_public_pre_cadastro\(uuid, jsonb\) FROM public;/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.create_public_pre_cadastro\(uuid, jsonb\) TO anon, authenticated;/);
  });

  it("exige aceite, entra como pré-cadastro e guarda o termo", () => {
    assert.match(sql, /\(p_dados->>'aceite'\)::boolean, false\) IS NOT TRUE/);
    assert.match(sql, /'pre_cadastro', now\(\)/);
    assert.match(sql, /consent_terms_version, cadastro_origem/);
  });

  it("não mexe em ficha existente e responde igual (não revela quem é paciente)", () => {
    const bloco = sql.slice(sql.indexOf("Já é paciente"), sql.indexOf("INSERT INTO public.clients"));
    assert.match(bloco, /IF v_existe IS NOT NULL THEN\s+RETURN 'ok';/);
    assert.doesNotMatch(sql, /UPDATE public\.clients/);
    assert.equal((sql.match(/RETURN 'ok';/g) || []).length, 2);
  });

  it("limite diário por clínica contra abuso do link", () => {
    assert.match(sql, /cadastro_origem = 'link' AND created_at > now\(\) - interval '1 day'/);
    assert.match(sql, /v_hoje >= 100/);
  });

  it("migration igual ao script colar", () => {
    assert.ok(mig.includes(sql), "conteúdo do colar dentro da migration");
    assert.match(src("supabase/migrations/README.md"), /20261206100000_cadastro_link\.sql/);
  });
});

describe("Cadastro pelo link — telas e rotas", () => {
  it("página pública escapa o que vem do banco e usa a regra compartilhada", () => {
    const js = src("js/public/cadastro.js");
    assert.match(js, /normalizarCadastro\(input\)/);
    assert.match(js, /rpc\("create_public_pre_cadastro", \{ p_org_id: orgId, p_dados: dados \}\)/);
    assert.match(js, /\$\{esc\(nomeClinica\)\}/);
    assert.doesNotMatch(js, /\$\{clinica\.name\}/);
    assert.match(src("cadastro.html"), /<meta name="robots" content="noindex"/);
  });

  it("rotas /cadastro no servidor e no serve.json", () => {
    assert.match(src("server.js"), /app\.get\("\/cadastro", /);
    assert.match(src("server.js"), /app\.get\("\/cadastro\.html", /);
    assert.match(src("serve.json"), /"source": "\/cadastro", "destination": "\/cadastro\.html"/);
  });

  it("Empresa mostra o link com copiar e WhatsApp", () => {
    const html = src("dashboard.html");
    for (const id of ["empresaLinkCadastro", "empresaBtnCopiarCadastro", "empresaBtnWhatsCadastro"]) assert.ok(html.includes(`id="${id}"`), id);
    assert.match(src("js/views/empresa.views.js"), /linkCadastro\(window\.location\.origin, orgIdForLink\)/);
  });

  it("Pacientes avisa pré-cadastros e a ficha tem Aprovar cadastro", () => {
    assert.ok(src("dashboard.html").includes('id="clientesPreCadastroAviso"'));
    assert.match(src("js/views/clientes.views.js"), /renderAvisoPreCadastro\(!rawSearch && !state && !relacaoFiltro\)/);
    const perfil = src("js/views/cliente-perfil.views.js");
    assert.match(perfil, /=== "pre_cadastro" && canEdit \?[\s\S]{0,120}btn-state" data-state="em_acompanhamento"[^>]*>Aprovar cadastro</);
  });
});

describe("Cadastro pelo link — aviso no sino", async () => {
  const { TITULO_AVISO, INTERVALO_PRE_CADASTRO_MS, decisaoAvisoPreCadastro, mensagemAviso } = await import("../js/utils/avisos-clinica.js");

  it("avisa quando chega cadastro novo e não repete o mesmo aviso", () => {
    assert.deepEqual(decisaoAvisoPreCadastro({ qtd: 1, ultimaQtd: 0 }), { criar: true, guardar: 1 });
    assert.deepEqual(decisaoAvisoPreCadastro({ qtd: 1, ultimaQtd: 1 }), { criar: false, guardar: null }, "já avisado");
    assert.deepEqual(decisaoAvisoPreCadastro({ qtd: 3, ultimaQtd: 1 }), { criar: true, guardar: 3 }, "chegou mais gente");
    assert.deepEqual(decisaoAvisoPreCadastro({ qtd: 0, ultimaQtd: 0 }), { criar: false, guardar: null });
  });

  it("aviso ainda não lido segura o próximo; aprovar baixa a contagem lembrada", () => {
    assert.deepEqual(decisaoAvisoPreCadastro({ qtd: 2, ultimaQtd: 1, jaExisteNaoLida: true }), { criar: false, guardar: null });
    assert.deepEqual(decisaoAvisoPreCadastro({ qtd: 0, ultimaQtd: 2 }), { criar: false, guardar: 0 });
    assert.deepEqual(decisaoAvisoPreCadastro({ qtd: 1, ultimaQtd: 0 }), { criar: true, guardar: 1 }, "depois de aprovar, o próximo avisa de novo");
  });

  it("texto diz o que fazer", () => {
    assert.match(TITULO_AVISO.pre_cadastro, /cadastro pelo link/i);
    assert.match(mensagemAviso("pre_cadastro", 2), /^2 pré-cadastro\(s\).*Pacientes.*aprove/);
  });

  it("serviço conta só os do link e o app confere com a aba aberta", () => {
    const svc = src("js/services/avisos.service.js");
    assert.match(svc, /\.eq\("state", "pre_cadastro"\)\.eq\("cadastro_origem", "link"\)/);
    assert.match(svc, /if \(await avisarPreCadastros\(\)\) criados \+= 1;/);
    const spa = src("js/core/spa.js");
    assert.match(spa, /if \(document\.hidden\) return;[\s\S]{0,160}avisarLinkCadastro\(\)/);
    assert.match(spa, /\}, INTERVALO_PRE_CADASTRO_MS\);/);
    assert.ok(INTERVALO_PRE_CADASTRO_MS >= 60_000, "não consulta o banco toda hora");
  });
});

describe("Cadastro pelo link — quem já é paciente preenche de novo", async () => {
  const { TITULO_AVISO, avisoReenvioCadastro } = await import("../js/utils/avisos-clinica.js");
  const sql = src("supabase/supabase-cadastro-link-reenvio-colar.sql");

  it("banco só marca a data do reenvio; nenhum dado da ficha muda", () => {
    const updates = sql.match(/UPDATE public\.clients[\s\S]*?;/g) || [];
    assert.equal(updates.length, 1);
    assert.match(updates[0], /^UPDATE public\.clients\s+SET cadastro_link_reenviado_em = now\(\)\s+WHERE id = v_existe/);
    assert.doesNotMatch(updates[0], /name|phone|email|cpf|endereco|birth_date/);
    assert.match(updates[0], /interval '1 day'/, "no máximo um aviso por dia por ficha");
  });

  it("perguntas do atendimento (queixa, resultado, músicas) vão para as observações", async () => {
    const { normalizarCadastro } = await import("../js/utils/cadastro-publico.js");
    const r = normalizarCadastro({ nome: "Ana Souza", telefone: "11912345678", aceite: true, queixa: "  melasma ", resultado_esperado: "x".repeat(400), musicas: "" });
    assert.equal(r.ok, true, "os três campos são opcionais");
    assert.equal(r.dados.queixa, "melasma");
    assert.equal(r.dados.resultado_esperado.length, 300);
    assert.equal(r.dados.musicas, null);
    const pagina = src("js/public/cadastro.js");
    for (const c of ["queixa", "resultado_esperado", "musicas"]) {
      assert.ok(pagina.includes(`campo("${c}"`), `página pergunta ${c}`);
      assert.ok(sql.includes(`left(nullif(trim(p_dados->>'${c}'), ''), `), `banco guarda ${c} com limite`);
    }
  });

  it("resposta continua igual para quem preenche e a função segue protegida", () => {
    assert.equal((sql.match(/RETURN 'ok';/g) || []).length, 2);
    assert.match(sql, /SECURITY DEFINER\s+SET search_path = public/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.create_public_pre_cadastro\(uuid, jsonb\) TO anon, authenticated;/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS cadastro_link_reenviado_em timestamptz/);
    assert.ok(src("supabase/migrations/20261206110000_cadastro_link_reenvio.sql").includes(sql));
    assert.match(src("supabase/migrations/README.md"), /20261206110000_cadastro_link_reenvio\.sql/);
  });

  it("aviso diz quem foi e que a ficha não mudou", () => {
    assert.equal(avisoReenvioCadastro([]), null);
    const um = avisoReenvioCadastro([{ name: "Ana Souza", cadastro_link_reenviado_em: "2026-12-06T10:00:00Z" }]);
    assert.match(um.mensagem, /^Ana Souza já é paciente e preencheu o link.*não foi alterada/);
    assert.equal(um.ate, "2026-12-06T10:00:00Z");
    const tres = avisoReenvioCadastro([
      { name: "Bia Lima", cadastro_link_reenviado_em: "2026-12-06T12:00:00Z" },
      { name: "Ana Souza", cadastro_link_reenviado_em: "2026-12-06T10:00:00Z" },
      { name: "Carla Dias", cadastro_link_reenviado_em: "2026-12-05T09:00:00Z" },
    ]);
    assert.match(tres.mensagem, /^Bia Lima e mais 2 já são pacientes e preencheram/);
    assert.equal(tres.ate, "2026-12-06T12:00:00Z", "guarda o reenvio mais recente para não repetir");
    assert.match(TITULO_AVISO.reenvio_cadastro, /de novo/);
  });

  it("serviço olha só reenvios novos e não quebra sem a coluna", () => {
    const svc = src("js/services/avisos.service.js");
    assert.match(svc, /\.gt\("cadastro_link_reenviado_em", desde\)/);
    assert.match(svc, /if \(error\) return false; \/\/ coluna ainda não criada/);
    assert.match(svc, /if \(await avisarReenvioCadastro\(\)\) criados \+= 1;/);
  });
});
