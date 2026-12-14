/**
 * Avaliações no Google e indicação com recompensa (servidor, com a chave de serviço).
 *
 *  - Depois da baixa: agenda a pesquisa (se a clínica ligou e a paciente não foi
 *    perguntada nos últimos X dias) e converte a indicação da amiga no 1º atendimento.
 *  - Robô diário (lembretes-auto): manda a pesquisa pelo aviso do portal (sem custo)
 *    e, se não chegou, pelo WhatsApp oficial da clínica (modelo aprovado), respeitando
 *    o silêncio do WhatsApp. Sem canal: a clínica vê no painel e manda no clique.
 *  - Nota 1 a 3: pede comentário e cria aviso interno. Nada é escondido da paciente.
 *  - Recompensa só por indicação convertida, nunca pela nota (CFM 2.336/2023).
 */
import { randomBytes } from "node:crypto";
import {
  CONFIG_PADRAO,
  aplicarCreditosNaBaixa,
  avisoPesquisa,
  codigoIndicacaoValido,
  creditosDaConversao,
  destinoDaNota,
  gerarCodigoIndicacao,
  linkGoogleValido,
  linkPesquisa,
  metricasAvaliacoes,
  normalizarConfig,
  normalizarResposta,
  painelIndicacoes,
  podePedirAvaliacao,
  primeiroNome,
  quandoEnviar,
  resumoCreditos,
  saldoDepoisDoUso,
  textoRecompensa,
  tokenValido,
} from "../js/utils/avaliacoes-indicacao.js";
import { estaEmSilencio, mapaSilencioPorCliente, SILENCIO_EVENT_TYPE } from "../js/utils/whatsapp-regua.js";
import { PREFIXO_LEAD_ORIGEM, LEAD_EVENT_TYPE } from "../js/utils/crm-origem.js";

const faltaSql = (error) => /avaliacao_indicacao_config|pesquisas_satisfacao|indicacoes|creditos_paciente|creditos_usos|indicacao_codigo|schema cache|does not exist/i.test(String(error?.message || error || ""));

export function mensagemAvaliacoes(motivo) {
  return (
    {
      falta_sql: "Falta rodar supabase-avaliacoes-indicacao-colar.sql no Supabase.",
      link_google: "Use o link de avaliação do seu Perfil da Empresa no Google (começa com https://g.page/ ou https://search.google.com/…).",
      nao_encontrada: "Não encontrei esta pesquisa.",
      ja_respondida: "Esta pesquisa já foi respondida. Obrigada!",
      pedido_recente: "Esta paciente já recebeu um pedido de avaliação há pouco tempo.",
      sem_cliente: "Atendimento sem paciente.",
      indicacao_desligada: "A indicação com recompensa está desligada nesta clínica.",
    }[motivo] || "Não foi possível concluir agora."
  );
}

export function novoToken() {
  return randomBytes(18).toString("base64url");
}

function fmtMoeda(v, { moeda = "BRL", idioma = "pt-BR" } = {}) {
  try {
    return Number(v || 0).toLocaleString(idioma === "pt-BR" ? "pt-BR" : idioma === "es" ? "es-MX" : "en-US", { style: "currency", currency: moeda || "BRL" });
  } catch (_) {
    return `${moeda} ${Number(v || 0).toFixed(2)}`;
  }
}

async function avisarClinica(admin, orgId, titulo, mensagem) {
  try {
    await admin.from("notificacoes").insert({ org_id: orgId, user_id: null, titulo, mensagem });
  } catch (_) {}
}

/* =========================================================
   Configuração
========================================================= */

export async function lerConfig(admin, orgId) {
  const { data: org } = await admin.from("organizations").select("*").eq("id", orgId).maybeSingle();
  const { data, error } = await admin.from("avaliacao_indicacao_config").select("*").eq("org_id", orgId).maybeSingle();
  if (error && faltaSql(error)) return { ok: false, motivo: "falta_sql" };
  const config = { ...CONFIG_PADRAO, ...(data || {}) };
  return {
    ok: true,
    config,
    google_review_url: String(org?.google_review_url || "").trim(),
    clinica: org?.name || "",
    moeda: org?.moeda || "BRL",
    idioma: org?.idioma || "pt-BR",
  };
}

export async function salvarConfig(admin, orgId, input = {}) {
  const n = normalizarConfig(input);
  if (!n.ok) return { ok: false, erro: n.erro };
  const url = input.google_review_url == null ? null : String(input.google_review_url).trim();
  if (url && !linkGoogleValido(url)) return { ok: false, motivo: "link_google" };
  const { error } = await admin.from("avaliacao_indicacao_config").upsert({ org_id: orgId, ...n.config, updated_at: new Date().toISOString() }, { onConflict: "org_id" });
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  if (url !== null) await admin.from("organizations").update({ google_review_url: url || null }).eq("id", orgId);
  return { ok: true, config: n.config };
}

/* =========================================================
   Depois da baixa
========================================================= */

async function pesquisasDaPaciente(admin, orgId, clientId) {
  const { data, error } = await admin.from("pesquisas_satisfacao").select("id, status, created_at, agenda_id").eq("org_id", orgId).eq("client_id", clientId);
  if (error) throw error;
  return data || [];
}

/** Agenda a pesquisa de um atendimento. Não envia nada aqui. */
export async function agendarPesquisa(admin, { orgId, clientId, agendaId, config, agora = new Date() }) {
  if (!config?.pesquisa_ativa) return { agendada: false, motivo: "desligada" };
  const anteriores = await pesquisasDaPaciente(admin, orgId, clientId);
  if (agendaId && anteriores.some((p) => p.agenda_id === agendaId)) return { agendada: false, motivo: "ja_existe" };
  const pode = podePedirAvaliacao(anteriores, { intervaloDias: config.pesquisa_intervalo_dias, agora });
  if (!pode.pode) return { agendada: false, motivo: pode.motivo };
  const row = {
    org_id: orgId,
    client_id: clientId,
    agenda_id: agendaId || null,
    token: novoToken(),
    status: "agendada",
    enviar_apos: quandoEnviar(agora, config.pesquisa_horas_apos),
  };
  const { error } = await admin.from("pesquisas_satisfacao").insert(row);
  if (error) return { agendada: false, motivo: /duplicate|unique/i.test(error.message) ? "ja_existe" : "erro" };
  return { agendada: true, enviar_apos: row.enviar_apos };
}

/** Amiga indicada fez o 1º atendimento com baixa: indicação convertida e créditos criados. */
export async function converterIndicacao(admin, { orgId, clientId, agendaId, config, agora = new Date() }) {
  const { data: ind, error } = await admin.from("indicacoes").select("*").eq("org_id", orgId).eq("indicada_client_id", clientId).maybeSingle();
  if (error || !ind || ind.status !== "cadastrada") return { convertida: false };
  const { error: eUp } = await admin
    .from("indicacoes")
    .update({ status: "convertida", convertida_em: new Date(agora).toISOString(), agenda_id: agendaId || null })
    .eq("id", ind.id)
    .eq("status", "cadastrada");
  if (eUp) return { convertida: false };
  const creditos = creditosDaConversao(config, { indicadorId: ind.indicador_client_id, indicadaId: clientId, indicacaoId: ind.id });
  const criados = [];
  for (const c of creditos) {
    const { error: eC } = await admin.from("creditos_paciente").insert({ org_id: orgId, status: "aberto", ...c });
    if (!eC) criados.push(c);
  }
  const ids = [ind.indicador_client_id, clientId];
  const { data: cls } = await admin.from("clients").select("id, name").in("id", ids);
  const nome = (id) => (cls || []).find((c) => c.id === id)?.name || "Paciente";
  const fmt = (v) => fmtMoeda(v, config);
  const doIndicador = criados.find((c) => c.motivo === "indicou");
  await avisarClinica(
    admin,
    orgId,
    "Indicação convertida",
    `${nome(clientId)} (indicada por ${nome(ind.indicador_client_id)}) fez o primeiro atendimento.` +
      (doIndicador ? ` ${nome(ind.indicador_client_id)} ganhou ${textoRecompensa(doIndicador.tipo, doIndicador.valor, fmt)}, que aparece na ficha e é usado na próxima baixa.` : ""),
  );
  return { convertida: true, creditos: criados, indicador_client_id: ind.indicador_client_id };
}

/**
 * Chamado pela tela logo depois da baixa.
 * @returns {{ ok, pesquisa, indicacao }}
 */
export async function aposBaixa(admin, { orgId, clientId, agendaId, agora = new Date(), enviarPush = null, baseUrl = "" }) {
  if (!clientId) return { ok: false, motivo: "sem_cliente" };
  const c = await lerConfig(admin, orgId);
  if (!c.ok) return c;
  const cfg = { ...c.config, moeda: c.moeda, idioma: c.idioma };
  let pesquisa = { agendada: false };
  let indicacao = { convertida: false };
  try {
    pesquisa = await agendarPesquisa(admin, { orgId, clientId, agendaId, config: cfg, agora });
  } catch (e) {
    if (faltaSql(e)) return { ok: false, motivo: "falta_sql" };
  }
  try {
    indicacao = await converterIndicacao(admin, { orgId, clientId, agendaId, config: cfg, agora });
  } catch (_) {}
  if (indicacao.convertida && enviarPush) {
    const meu = indicacao.creditos.find((x) => x.motivo === "indicou");
    if (meu) {
      try {
        await enviarPush(admin, {
          orgId,
          clientId: indicacao.indicador_client_id,
          aviso: { title: c.clinica || "Sua clínica", body: `Sua indicação fez o primeiro atendimento. Você ganhou ${textoRecompensa(meu.tipo, meu.valor, (v) => fmtMoeda(v, cfg))}. Obrigada!`, url: `${String(baseUrl || "").replace(/\/$/, "")}/portal.html#indicacao`, tag: "indicacao" },
        });
      } catch (_) {}
    }
  }
  // Fim do atendimento: bom momento para convidar a ligar os avisos do portal (grátis).
  let avisos_portal = null;
  try {
    const { data: aparelhos, error: eAp } = await admin.from("portal_push_inscricoes").select("id").eq("org_id", orgId).eq("client_id", clientId).limit(1);
    if (!eAp) avisos_portal = (aparelhos || []).length > 0;
  } catch (_) {}
  return { ok: true, pesquisa, indicacao: { convertida: indicacao.convertida, creditos: indicacao.creditos?.length || 0 }, avisos_portal };
}

/**
 * Recepção pede a avaliação no clique (botão da agenda). Cria a pesquisa já como
 * "enviada" pelo canal "clique" e devolve o link. Pedido recente só passa com forcar.
 */
export async function pesquisaNoClique(admin, { orgId, clientId, agendaId, forcar = false, baseUrl, agora = new Date() }) {
  if (!clientId) return { ok: false, motivo: "sem_cliente" };
  const c = await lerConfig(admin, orgId);
  if (!c.ok) return c;
  let anteriores;
  try {
    anteriores = await pesquisasDaPaciente(admin, orgId, clientId);
  } catch (e) {
    return faltaSql(e) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: e.message };
  }
  const desta = agendaId ? anteriores.find((p) => p.agenda_id === agendaId) : null;
  if (desta) {
    const { data } = await admin.from("pesquisas_satisfacao").select("*").eq("id", desta.id).maybeSingle();
    if (data && data.status === "agendada") {
      await admin.from("pesquisas_satisfacao").update({ status: "enviada", canal: "clique", enviada_em: new Date(agora).toISOString() }).eq("id", data.id);
    }
    return { ok: true, url: linkPesquisa(baseUrl, data?.token), clinica: c.clinica, reaproveitada: true };
  }
  const pode = podePedirAvaliacao(anteriores, { intervaloDias: c.config.pesquisa_intervalo_dias, agora });
  if (!pode.pode && !forcar) return { ok: false, motivo: "pedido_recente", ultima: pode.ultima };
  const row = { org_id: orgId, client_id: clientId, agenda_id: agendaId || null, token: novoToken(), status: "enviada", canal: "clique", enviar_apos: new Date(agora).toISOString(), enviada_em: new Date(agora).toISOString() };
  const { error } = await admin.from("pesquisas_satisfacao").insert(row);
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  return { ok: true, url: linkPesquisa(baseUrl, row.token), clinica: c.clinica };
}

/* =========================================================
   Robô diário: envia as pesquisas que chegaram na hora
========================================================= */

/**
 * @param deps.enviarPush   (admin, { orgId, clientId, aviso }) → { enviados }
 * @param deps.conexaoDaClinica (orgId) → conexão do WhatsApp com { usadas } ou null
 * @param deps.enviarWhats  ({ conexao, para, nome, clinica, token }) → { sent }
 * @param deps.janelaAberta ({ orgId, telefone }) → a paciente escreveu há menos de 24h (texto grátis)
 * @param deps.enviarWhatsTexto ({ conexao, para, texto }) → { sent }   texto normal, só com a janela aberta
 * @param deps.registrar    ({ orgId, clientId, tipo, canal }) → registro grátis/pago (cartão de economia)
 */
export async function enviarPesquisasPendentes(admin, { agora = new Date(), baseUrl = "", enviarPush, conexaoDaClinica = async () => null, enviarWhats = null, decisaoWhats = null, janelaAberta = null, enviarWhatsTexto = null, registrar = null } = {}) {
  const { data, error } = await admin
    .from("pesquisas_satisfacao")
    .select("id, org_id, client_id, token, status, enviar_apos")
    .eq("status", "agendada")
    .lte("enviar_apos", new Date(agora).toISOString())
    .limit(300);
  if (error) return { ok: false, enviadas: 0, sem_canal: 0, erro: error.message };
  const hoje = new Date(agora).toISOString().slice(0, 10);
  let enviadas = 0;
  let semCanal = 0;
  const orgs = new Map();
  for (const p of data || []) {
    if (!orgs.has(p.org_id)) orgs.set(p.org_id, await lerConfig(admin, p.org_id));
    const cfg = orgs.get(p.org_id);
    if (!cfg.ok || !cfg.config.pesquisa_ativa) {
      await admin.from("pesquisas_satisfacao").update({ status: "cancelada" }).eq("id", p.id).eq("status", "agendada");
      continue;
    }
    const { data: cli } = await admin.from("clients").select("id, name, phone").eq("id", p.client_id).eq("org_id", p.org_id).maybeSingle();
    if (!cli) {
      await admin.from("pesquisas_satisfacao").update({ status: "cancelada" }).eq("id", p.id);
      continue;
    }
    let canal = null;
    try {
      const r = enviarPush ? await enviarPush(admin, { orgId: p.org_id, clientId: cli.id, aviso: avisoPesquisa({ clinica: cfg.clinica, token: p.token, baseUrl }) }) : { enviados: 0 };
      if (r?.enviados > 0) canal = "push";
    } catch (_) {}
    if (canal && registrar) await registrar({ orgId: p.org_id, clientId: cli.id, tipo: "pesquisa", canal: "portal" });
    if (!canal && enviarWhats) {
      const conexao = await conexaoDaClinica(p.org_id);
      const tel = String(cli.phone || "").replace(/\D/g, "");
      const para = tel.length === 10 || tel.length === 11 ? `55${tel}` : tel;
      if (conexao && para.length >= 12) {
        const { data: evs } = await admin
          .from("client_events")
          .select("client_id, event_type, description, created_at")
          .eq("org_id", p.org_id)
          .eq("client_id", cli.id)
          .eq("event_type", SILENCIO_EVENT_TYPE)
          .order("created_at", { ascending: true })
          .limit(50);
        const emSilencio = estaEmSilencio(mapaSilencioPorCliente(evs || [], hoje), cli.id);
        const dec = decisaoWhats ? decisaoWhats({ conexao, tipo: "pesquisa", usadasNoMes: conexao.usadas, emSilencio, telefone: para }) : { enviar: !emSilencio };
        // Paciente escreveu há menos de 24h: texto normal, de graça (vale até sem o modelo aprovado).
        const janela = !emSilencio && conexao.ativo && enviarWhatsTexto && janelaAberta ? await janelaAberta({ orgId: p.org_id, telefone: para }) : false;
        if (janela) {
          const base = String(baseUrl || "").replace(/\/$/, "");
          const texto = `Olá, ${primeiroNome(cli.name)}! Obrigada pela visita à ${cfg.clinica}. Como foi seu atendimento? Dê sua nota de 1 a 5: ${base}/avaliacao.html?t=${encodeURIComponent(p.token)}`;
          const r = await enviarWhatsTexto({ conexao, para, texto });
          if (r?.sent) {
            canal = "whatsapp";
            if (registrar) await registrar({ orgId: p.org_id, clientId: cli.id, tipo: "pesquisa", canal: "whatsapp_janela" });
          }
        } else if (dec.enviar) {
          const r = await enviarWhats({ conexao, para, nome: primeiroNome(cli.name), clinica: cfg.clinica, token: p.token });
          if (r?.sent) {
            canal = "whatsapp";
            conexao.usadas = (conexao.usadas || 0) + 1;
            if (registrar) await registrar({ orgId: p.org_id, clientId: cli.id, tipo: "pesquisa", canal: "whatsapp_modelo" });
          }
        }
      }
    }
    if (canal) {
      enviadas++;
      await admin.from("pesquisas_satisfacao").update({ status: "enviada", canal, enviada_em: new Date(agora).toISOString() }).eq("id", p.id);
    } else {
      semCanal++;
      await admin.from("pesquisas_satisfacao").update({ status: "sem_canal" }).eq("id", p.id);
    }
  }
  return { ok: true, enviadas, sem_canal: semCanal };
}

/* =========================================================
   Página pública da pesquisa (avaliacao.html?t=…)
========================================================= */

async function pesquisaDoToken(admin, token) {
  if (!tokenValido(token)) return null;
  const { data } = await admin.from("pesquisas_satisfacao").select("*").eq("token", token).maybeSingle();
  return data || null;
}

/** O que a página mostra. Nada da ficha além do primeiro nome. */
export async function verPesquisa(admin, token) {
  const p = await pesquisaDoToken(admin, token);
  if (!p || p.status === "cancelada") return { ok: false, motivo: "nao_encontrada" };
  const c = await lerConfig(admin, p.org_id);
  const { data: org } = await admin.from("organizations").select("name, logo_url").eq("id", p.org_id).maybeSingle();
  const { data: cli } = await admin.from("clients").select("name").eq("id", p.client_id).maybeSingle();
  return {
    ok: true,
    clinica: org?.name || "",
    logo_url: org?.logo_url || null,
    nome: primeiroNome(cli?.name),
    idioma: c.idioma || "pt-BR",
    respondida: !!p.respondida_em,
    nota: p.nota || null,
    google_url: c.google_review_url && linkGoogleValido(c.google_review_url) ? c.google_review_url : null,
  };
}

export async function responderPesquisa(admin, token, input = {}, { agora = new Date() } = {}) {
  const p = await pesquisaDoToken(admin, token);
  if (!p || p.status === "cancelada") return { ok: false, motivo: "nao_encontrada" };
  const r = normalizarResposta(input);
  if (!r.ok) return { ok: false, erro: r.erro };
  const destino = destinoDaNota(r.nota);
  const primeira = !p.respondida_em;
  // Pode corrigir a nota ou mandar o comentário depois; a reclamação abre uma vez só.
  const upd = { nota: r.nota, comentario: r.comentario ?? p.comentario ?? null, status: "respondida", respondida_em: p.respondida_em || new Date(agora).toISOString() };
  if (destino.reclamacao && !p.reclamacao_status) upd.reclamacao_status = "aberta";
  await admin.from("pesquisas_satisfacao").update(upd).eq("id", p.id);
  const avisar = destino.reclamacao && (upd.reclamacao_status === "aberta" || (r.comentario && r.comentario !== p.comentario));
  if (avisar) {
    const { data: cli } = await admin.from("clients").select("name").eq("id", p.client_id).maybeSingle();
    await avisarClinica(
      admin,
      p.org_id,
      "Paciente insatisfeita",
      `${cli?.name || "Uma paciente"} deu nota ${r.nota} de 5 ao atendimento${r.comentario ? `: "${r.comentario.slice(0, 200)}"` : "."} Fale com ela e marque como resolvida em Configurações › Empresa › Avaliações e indicações.`,
    );
  }
  const c = await lerConfig(admin, p.org_id);
  return { ok: true, primeira, destino, google_url: c.google_review_url && linkGoogleValido(c.google_review_url) ? c.google_review_url : null };
}

export async function marcarIdaAoGoogle(admin, token, { agora = new Date() } = {}) {
  const p = await pesquisaDoToken(admin, token);
  if (!p) return { ok: false, motivo: "nao_encontrada" };
  if (!p.clicou_google_em) await admin.from("pesquisas_satisfacao").update({ clicou_google_em: new Date(agora).toISOString() }).eq("id", p.id);
  const c = await lerConfig(admin, p.org_id);
  return { ok: true, google_url: linkGoogleValido(c.google_review_url) ? c.google_review_url : null };
}

/* =========================================================
   Indicação
========================================================= */

/** Código da paciente (cria na primeira vez). */
export async function codigoDaPaciente(admin, orgId, clientId, { rnd = Math.random } = {}) {
  const { data: cli, error } = await admin.from("clients").select("id, indicacao_codigo").eq("id", clientId).eq("org_id", orgId).maybeSingle();
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  if (!cli) return { ok: false, motivo: "sem_cliente" };
  if (cli.indicacao_codigo) return { ok: true, codigo: cli.indicacao_codigo };
  for (let i = 0; i < 5; i++) {
    const codigo = gerarCodigoIndicacao(rnd);
    const { error: e } = await admin.from("clients").update({ indicacao_codigo: codigo }).eq("id", clientId).eq("org_id", orgId);
    if (!e) return { ok: true, codigo };
  }
  return { ok: false, erro: "Não consegui criar o código agora." };
}

async function indicadorPorCodigo(admin, orgId, codigo) {
  if (!codigoIndicacaoValido(codigo)) return null;
  const { data } = await admin.from("clients").select("id, name").eq("org_id", orgId).eq("indicacao_codigo", String(codigo).toUpperCase()).maybeSingle();
  return data || null;
}

/** Para a página de cadastro: quem indicou (primeiro nome) e o que a amiga ganha. */
export async function verIndicacaoPublica(admin, { orgId, codigo }) {
  const c = await lerConfig(admin, orgId);
  if (!c.ok || !c.config.indicacao_ativa) return { ok: false };
  const ind = await indicadorPorCodigo(admin, orgId, codigo);
  if (!ind) return { ok: false };
  return {
    ok: true,
    indicada_por: primeiroNome(ind.name),
    beneficio_amiga: textoRecompensa(c.config.amiga_tipo, c.config.amiga_valor, (v) => fmtMoeda(v, c)),
  };
}

/**
 * Depois do cadastro pelo link com código: liga a ficha nova a quem indicou.
 * Só vale para cadastro NOVO (criado pelo link nos últimos 30 minutos) e de outra pessoa.
 * Responde igual em qualquer caso, para não revelar quem já é paciente.
 */
export async function registrarIndicacaoCadastro(admin, { orgId, codigo, telefone, email, agora = new Date() }) {
  const c = await lerConfig(admin, orgId);
  if (!c.ok || !c.config.indicacao_ativa) return { ok: true, registrada: false };
  const indicador = await indicadorPorCodigo(admin, orgId, codigo);
  if (!indicador) return { ok: true, registrada: false };
  const tel = String(telefone || "").replace(/\D/g, "");
  const mail = String(email || "").trim().toLowerCase();
  if (tel.length < 10 && !mail) return { ok: true, registrada: false };
  const desde = new Date(new Date(agora).getTime() - 30 * 60000).toISOString();
  const { data: novas } = await admin
    .from("clients")
    .select("id, name, phone, email, created_at, cadastro_origem")
    .eq("org_id", orgId)
    .eq("cadastro_origem", "link")
    .gte("created_at", desde)
    .limit(50);
  const nova = (novas || []).find((x) => {
    const t = String(x.phone || "").replace(/\D/g, "");
    return (tel.length >= 10 && t === tel) || (mail && String(x.email || "").toLowerCase() === mail);
  });
  if (!nova || nova.id === indicador.id) return { ok: true, registrada: false };
  const { error } = await admin.from("indicacoes").insert({ org_id: orgId, indicador_client_id: indicador.id, indicada_client_id: nova.id, codigo: String(codigo).toUpperCase(), status: "cadastrada" });
  if (error) return { ok: true, registrada: false };
  try {
    await admin.from("client_events").insert({
      org_id: orgId,
      client_id: nova.id,
      event_type: LEAD_EVENT_TYPE,
      description: `${PREFIXO_LEAD_ORIGEM}indicacao`,
      is_critical: false,
      created_by_client: true,
      metadata: { indicada_por: indicador.id, indicada_por_nome: indicador.name || "" },
    });
  } catch (_) {}
  await avisarClinica(admin, orgId, "Nova indicação", `${nova.name || "Uma paciente nova"} fez o cadastro pelo link de indicação de ${indicador.name || "uma paciente"}. A recompensa vale quando ela fizer o primeiro atendimento.`);
  return { ok: true, registrada: true };
}

/** Portal: código, link, recompensa e créditos da paciente. */
export async function indicacaoDaPaciente(admin, { orgId, clientId }) {
  const c = await lerConfig(admin, orgId);
  if (!c.ok) return c;
  const fmt = (v) => fmtMoeda(v, c);
  const [{ data: inds }, { data: creditos }] = await Promise.all([
    admin.from("indicacoes").select("id, indicada_client_id, status, created_at").eq("org_id", orgId).eq("indicador_client_id", clientId),
    admin.from("creditos_paciente").select("id, tipo, valor, saldo, status, motivo, created_at").eq("org_id", orgId).eq("client_id", clientId),
  ]);
  const ids = (inds || []).map((i) => i.indicada_client_id);
  const { data: cls } = ids.length ? await admin.from("clients").select("id, name").in("id", ids) : { data: [] };
  const res = resumoCreditos(creditos || []);
  const base = {
    ok: true,
    ativa: !!c.config.indicacao_ativa,
    clinica: c.clinica,
    moeda: c.moeda,
    recompensa: textoRecompensa(c.config.indicador_tipo, c.config.indicador_valor, fmt),
    beneficio_amiga: textoRecompensa(c.config.amiga_tipo, c.config.amiga_valor, fmt),
    creditos: { valor: res.valor, percentual: res.percentual, texto_valor: res.valor > 0 ? fmt(res.valor) : "" },
    indicacoes: (inds || []).map((i) => ({ nome: primeiroNome((cls || []).find((x) => x.id === i.indicada_client_id)?.name), status: i.status, created_at: i.created_at })),
  };
  if (!c.config.indicacao_ativa) return base;
  const cod = await codigoDaPaciente(admin, orgId, clientId);
  return { ...base, codigo: cod.ok ? cod.codigo : null };
}

/* =========================================================
   Créditos na ficha e na baixa
========================================================= */

export async function creditosDaPaciente(admin, orgId, clientId) {
  const { data, error } = await admin.from("creditos_paciente").select("id, tipo, valor, saldo, status, motivo, created_at").eq("org_id", orgId).eq("client_id", clientId);
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  return { ok: true, creditos: data || [], resumo: resumoCreditos(data || []) };
}

/** Ficha: créditos, quem indicou a paciente e quantas ela indicou. */
export async function fichaIndicacao(admin, orgId, clientId) {
  const cr = await creditosDaPaciente(admin, orgId, clientId);
  if (!cr.ok) return cr;
  const [{ data: veio }, { data: indicou }] = await Promise.all([
    admin.from("indicacoes").select("indicador_client_id, status").eq("org_id", orgId).eq("indicada_client_id", clientId).maybeSingle(),
    admin.from("indicacoes").select("id, status").eq("org_id", orgId).eq("indicador_client_id", clientId),
  ]);
  let indicadaPor = null;
  if (veio?.indicador_client_id) {
    const { data: q } = await admin.from("clients").select("id, name").eq("id", veio.indicador_client_id).maybeSingle();
    indicadaPor = q ? { id: q.id, nome: q.name || "Paciente", status: veio.status } : null;
  }
  return {
    ok: true,
    resumo: cr.resumo,
    indicada_por: indicadaPor,
    indicou: (indicou || []).filter((i) => i.status !== "cancelada").length,
    convertidas: (indicou || []).filter((i) => i.status === "convertida").length,
  };
}

/**
 * Usa os créditos na baixa. O servidor recalcula (não confia no valor da tela).
 * A mesma baixa não gasta duas vezes (creditos_usos único por crédito + atendimento).
 */
export async function usarCreditos(admin, { orgId, clientId, agendaId, valor, userId = null }) {
  const cr = await creditosDaPaciente(admin, orgId, clientId);
  if (!cr.ok) return cr;
  if (agendaId) {
    const ids = cr.creditos.map((c) => c.id);
    if (ids.length) {
      const { data: ja } = await admin.from("creditos_usos").select("id, valor_desconto").in("credito_id", ids).eq("agenda_id", agendaId);
      if ((ja || []).length) return { ok: true, ja_usado: true, desconto: (ja || []).reduce((s, u) => s + Number(u.valor_desconto || 0), 0) };
    }
  }
  const calc = aplicarCreditosNaBaixa(valor, cr.creditos);
  let desconto = 0;
  for (const u of calc.usos) {
    const credito = cr.creditos.find((c) => c.id === u.credito_id);
    const { error } = await admin.from("creditos_usos").insert({ org_id: orgId, credito_id: u.credito_id, client_id: clientId, agenda_id: agendaId || null, valor_desconto: u.valor_desconto, criado_por: userId });
    if (error) continue;
    const novo = saldoDepoisDoUso(credito, u.valor_desconto);
    await admin.from("creditos_paciente").update({ ...novo, updated_at: new Date().toISOString() }).eq("id", u.credito_id);
    desconto += u.valor_desconto;
  }
  return { ok: true, desconto: Math.round(desconto * 100) / 100, valor: calc.valor };
}

/* =========================================================
   Painel da clínica
========================================================= */

export async function painel(admin, orgId, { agora = new Date(), dias = 365 } = {}) {
  const c = await lerConfig(admin, orgId);
  if (!c.ok) return c;
  const desde = new Date(new Date(agora).getTime() - dias * 86400000).toISOString();
  const [{ data: pesq, error: e1 }, { data: inds, error: e2 }, { data: creditos, error: e3 }] = await Promise.all([
    admin.from("pesquisas_satisfacao").select("id, client_id, status, nota, comentario, respondida_em, clicou_google_em, reclamacao_status, reclamacao_nota, created_at, canal, token").eq("org_id", orgId).gte("created_at", desde),
    admin.from("indicacoes").select("id, indicador_client_id, indicada_client_id, status, created_at, convertida_em").eq("org_id", orgId),
    admin.from("creditos_paciente").select("id, client_id, tipo, valor, saldo, status, motivo").eq("org_id", orgId),
  ]);
  const erro = e1 || e2 || e3;
  if (erro) return faltaSql(erro) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: erro.message };
  const ids = new Set();
  (pesq || []).filter((p) => p.reclamacao_status === "aberta" || p.status === "sem_canal").forEach((p) => ids.add(p.client_id));
  (inds || []).forEach((i) => { ids.add(i.indicador_client_id); ids.add(i.indicada_client_id); });
  (creditos || []).filter((x) => x.status === "aberto").forEach((x) => ids.add(x.client_id));
  const lista = [...ids];
  const { data: cls } = lista.length ? await admin.from("clients").select("id, name, phone").in("id", lista) : { data: [] };
  const nomes = Object.fromEntries((cls || []).map((x) => [x.id, x.name || "Paciente"]));
  const fones = Object.fromEntries((cls || []).map((x) => [x.id, x.phone || ""]));
  const ind = painelIndicacoes({ indicacoes: inds || [], creditos: creditos || [], nomes });
  const porPaciente = new Map();
  for (const x of (creditos || []).filter((k) => k.status === "aberto" && Number(k.saldo) > 0)) {
    const cur = porPaciente.get(x.client_id) || { client_id: x.client_id, nome: nomes[x.client_id] || "Paciente", valor: 0, percentual: 0 };
    if (x.tipo === "valor") cur.valor = Math.round((cur.valor + Number(x.saldo)) * 100) / 100;
    else cur.percentual = Math.max(cur.percentual, Number(x.saldo));
    porPaciente.set(x.client_id, cur);
  }
  return {
    ok: true,
    config: c.config,
    google_review_url: c.google_review_url,
    avaliacoes: metricasAvaliacoes(pesq || []),
    reclamacoes: (pesq || [])
      .filter((p) => p.reclamacao_status === "aberta")
      .sort((a, b) => String(b.respondida_em || "").localeCompare(String(a.respondida_em || "")))
      .map((p) => ({ id: p.id, client_id: p.client_id, nome: nomes[p.client_id] || "Paciente", nota: p.nota, comentario: p.comentario, respondida_em: p.respondida_em })),
    sem_canal: (pesq || [])
      .filter((p) => p.status === "sem_canal")
      .slice(0, 30)
      .map((p) => ({ id: p.id, client_id: p.client_id, nome: nomes[p.client_id] || "Paciente", telefone: fones[p.client_id] || "", token: p.token })),
    indicacoes: ind,
    creditos_abertos: [...porPaciente.values()].sort((a, b) => b.valor - a.valor).slice(0, 30),
  };
}

export async function resolverReclamacao(admin, { orgId, pesquisaId, userId, nota }) {
  const { error } = await admin
    .from("pesquisas_satisfacao")
    .update({ reclamacao_status: "resolvida", reclamacao_resolvida_em: new Date().toISOString(), reclamacao_resolvida_por: userId || null, reclamacao_nota: String(nota || "").slice(0, 500) || null })
    .eq("id", pesquisaId)
    .eq("org_id", orgId)
    .eq("reclamacao_status", "aberta");
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  return { ok: true };
}

/** Pesquisa que ficou sem canal: a recepção manda no clique. Marca como enviada. */
export async function marcarEnviadaNoClique(admin, { orgId, pesquisaId, agora = new Date() }) {
  await admin.from("pesquisas_satisfacao").update({ status: "enviada", canal: "clique", enviada_em: new Date(agora).toISOString() }).eq("id", pesquisaId).eq("org_id", orgId).eq("status", "sem_canal");
  return { ok: true };
}
