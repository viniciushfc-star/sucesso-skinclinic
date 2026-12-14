/**
 * Campanhas de mensagem para grupos de pacientes (servidor, com a chave de serviço).
 *  1. previa: monta o grupo pelos filtros e mostra quem recebe e por qual canal. Não envia.
 *  2. confirmar: a clínica confirma a lista (pode tirar pessoas). Só então sai:
 *     - aviso do portal para quem tem o portal (grátis, qualquer país);
 *     - WhatsApp oficial da clínica com modelo de marketing aprovado (só Brasil),
 *       respeitando o silêncio e o limite por dia; o que passar do limite sai no dia seguinte;
 *     - o resto vira a lista "mandar no clique" (um a um, pelo WhatsApp da recepção).
 *  3. Resultado: enviadas, entregues (aviso da Meta) e quantas marcaram horário em 14 dias.
 * Quem pediu para não receber fica de fora; ninguém recebe a mesma campanha duas vezes.
 */
import { canonicalPhoneDigits } from "./phone-match.js";
import { registrarEnvio } from "./whatsapp-economia.js";
import { estaEmSilencio, mapaSilencioPorCliente, SILENCIO_EVENT_TYPE } from "../js/utils/whatsapp-regua.js";
import { LEAD_EVENT_TYPE, mapaOrigemPorCliente } from "../js/utils/crm-origem.js";
import {
  CAMPANHAS_CONFIG_PADRAO,
  cabemHoje,
  canalDaPaciente,
  custoEstimado,
  filtrarPublico,
  inicioDoDiaBrasilia,
  montarMensagem,
  normalizarCampanha,
  normalizarConfigCampanhas,
  primeiroNome,
  resultadoCampanha,
  divisaoCampanha,
  statusDaMeta,
  textoParaModelo,
} from "../js/utils/campanhas.js";

const faltaSql = (error) => /campanhas|campanha_envios|campanhas_optout|schema cache|does not exist/i.test(String(error?.message || error || ""));

export function mensagemCampanhas(motivo) {
  return (
    {
      falta_sql: "Falta rodar supabase-vale-presente-campanhas-colar.sql no Supabase.",
      lista_vazia: "Ninguém ficou na lista. Mude os filtros ou marque pelo menos uma pessoa.",
      nao_encontrada: "Campanha não encontrada.",
      ja_concluida: "Esta campanha já terminou.",
    }[motivo] || "Não foi possível concluir agora."
  );
}

const dia = (d) => new Date(d).toISOString().slice(0, 10);

/** Busca em lotes de ids (o filtro "in" tem limite de tamanho). */
async function porLotes(ids, fn, tam = 200) {
  const out = [];
  for (let i = 0; i < ids.length; i += tam) {
    const { data } = await fn(ids.slice(i, i + tam));
    out.push(...(data || []));
  }
  return out;
}

export async function lerConfigCampanhas(admin, orgId) {
  const { data, error } = await admin.from("campanhas_config").select("*").eq("org_id", orgId).maybeSingle();
  if (error && faltaSql(error)) return { ok: false, motivo: "falta_sql" };
  return { ok: true, config: { ...CAMPANHAS_CONFIG_PADRAO, ...(data || {}) } };
}

export async function salvarConfigCampanhas(admin, orgId, input = {}) {
  const config = normalizarConfigCampanhas(input);
  const { error } = await admin.from("campanhas_config").upsert({ org_id: orgId, ...config, updated_at: new Date().toISOString() }, { onConflict: "org_id" });
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  return { ok: true, config };
}

/* =========================================================
   WhatsApp oficial: pode mandar campanha?
========================================================= */

/** Conexão da clínica com o modelo de campanha aprovado, e só no Brasil (+55). */
export function whatsappDaCampanha(org, conexao) {
  if (String(org?.pais || "BR").toUpperCase() !== "BR") return { ok: false, motivo: "so_brasil" };
  if (!conexao?.ativo || !conexao?.phone_number_id || !conexao?.token_cifrado) return { ok: false, motivo: "sem_conexao" };
  if ((conexao.modelos_status || {}).campanha !== "APPROVED") return { ok: false, motivo: "modelo_nao_aprovado" };
  return { ok: true };
}

async function conexaoWhats(admin, orgId) {
  try {
    const { data } = await admin.from("whatsapp_conexoes").select("*").eq("org_id", orgId).maybeSingle();
    return data || null;
  } catch (_) {
    return null;
  }
}

async function whatsappUsadosHoje(admin, orgId, agora) {
  const { data } = await admin
    .from("campanha_envios")
    .select("id, status, enviada_em")
    .eq("org_id", orgId)
    .eq("canal", "whatsapp")
    .gte("enviada_em", inicioDoDiaBrasilia(agora));
  return (data || []).filter((e) => ["enviada", "entregue", "lida", "falhou"].includes(e.status)).length;
}

/* =========================================================
   1. Prévia
========================================================= */

async function carregarPublico(admin, orgId, filtro, agora) {
  const { data: clientes, error } = await admin.from("clients").select("id, name, phone, birth_date, campanhas_optout").eq("org_id", orgId).limit(20000);
  if (error) return { erro: error };
  let agenda = [];
  if (filtro.sumidas_dias || filtro.procedure_id) {
    const desde = dia(new Date(new Date(agora).getTime() - 3 * 365 * 86400000));
    const { data } = await admin
      .from("agenda")
      .select("*")
      .eq("org_id", orgId)
      .gte("data", desde)
      .limit(50000);
    agenda = data || [];
  }
  let assinantes = new Set();
  if (filtro.clube) {
    const { data } = await admin.from("clube_assinaturas").select("client_id, status").eq("org_id", orgId);
    assinantes = new Set((data || []).filter((a) => a.status === "ativa" || a.status === "atrasada").map((a) => a.client_id));
  }
  let origens = new Map();
  if (filtro.origem) {
    const { data } = await admin.from("client_events").select("client_id, event_type, description, created_at").eq("org_id", orgId).eq("event_type", LEAD_EVENT_TYPE).limit(50000);
    origens = mapaOrigemPorCliente(data || []);
  }
  return { ...filtrarPublico({ clientes: clientes || [], agenda, assinantes, origens, filtro, hoje: agora }) };
}

/**
 * Quem recebe e por qual canal. Não envia nada.
 * @returns {{ ok, pessoas: [{ client_id, nome, canal, motivo, telefone }], contagem, fora, custo_estimado, whatsapp }}
 */
export async function previaCampanha(admin, { orgId, input = {}, agora = new Date() }) {
  const n = normalizarCampanha({ nome: input.nome || "prévia", mensagem: input.mensagem || "..........", filtro: input.filtro, usar_portal: input.usar_portal, usar_whatsapp: input.usar_whatsapp, so_portal: input.so_portal });
  if (!n.ok) return n;
  const camp = n.campanha;
  const pub = await carregarPublico(admin, orgId, camp.filtro, agora);
  if (pub.erro) return faltaSql(pub.erro) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: pub.erro.message };
  const { data: org } = await admin.from("organizations").select("*").eq("id", orgId).maybeSingle();
  const cfg = await lerConfigCampanhas(admin, orgId);
  if (!cfg.ok) return cfg;
  const conexao = camp.usar_whatsapp ? await conexaoWhats(admin, orgId) : null;
  const whats = camp.usar_whatsapp ? whatsappDaCampanha(org, conexao) : { ok: false, motivo: "nao_pedido" };
  const ids = pub.lista.map((c) => c.id);

  const comPortal = new Set(
    camp.usar_portal ? (await porLotes(ids, (lote) => admin.from("portal_push_inscricoes").select("client_id").eq("org_id", orgId).in("client_id", lote))).map((x) => x.client_id) : [],
  );
  let silencio = new Map();
  if (camp.usar_whatsapp) {
    const evs = await porLotes(ids, (lote) =>
      admin.from("client_events").select("client_id, event_type, description, created_at").eq("org_id", orgId).eq("event_type", SILENCIO_EVENT_TYPE).in("client_id", lote).order("created_at", { ascending: true }),
    );
    silencio = mapaSilencioPorCliente(evs, dia(agora));
  }

  // Já recebeu esta campanha (reenvio da mesma): fica de fora.
  let jaReceberam = new Set();
  if (input.campanha_id) {
    const { data } = await admin.from("campanha_envios").select("client_id").eq("campanha_id", input.campanha_id);
    jaReceberam = new Set((data || []).map((e) => e.client_id));
  }

  const pessoas = [];
  let semPortal = 0;
  for (const c of pub.lista) {
    if (jaReceberam.has(c.id)) continue;
    const tel = canonicalPhoneDigits(c.phone);
    const k = canalDaPaciente({
      usarPortal: camp.usar_portal,
      temPortal: comPortal.has(c.id),
      usarWhatsapp: camp.usar_whatsapp,
      whatsappOk: whats.ok,
      emSilencio: estaEmSilencio(silencio, c.id),
      telefoneOk: tel.length >= 12 && tel.length <= 13,
      soPortal: camp.so_portal,
    });
    if (k.canal === "fora") {
      semPortal++;
      continue;
    }
    pessoas.push({ client_id: c.id, nome: c.name || "Paciente", telefone: tel || "", canal: k.canal, motivo: k.motivo });
  }
  pessoas.sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
  const contagem = { portal: 0, whatsapp: 0, clique: 0 };
  pessoas.forEach((p) => contagem[p.canal]++);
  const cabem = cabemHoje(camp.usar_whatsapp && whats.ok ? await whatsappUsadosHoje(admin, orgId, agora) : 0, cfg.config.limite_diario);
  return {
    ok: true,
    total: pessoas.length,
    pessoas,
    contagem,
    fora: { optout: pub.fora.optout, ja_receberam: jaReceberam.size, sem_portal: semPortal },
    so_portal: !!camp.so_portal,
    divisao: divisaoCampanha(contagem, cfg.config.custo_whatsapp),
    whatsapp: { ok: whats.ok, motivo: whats.ok ? null : whats.motivo, cabem_hoje: cabem, limite_diario: cfg.config.limite_diario, custo_por_mensagem: Number(cfg.config.custo_whatsapp) },
    custo_estimado: custoEstimado(contagem.whatsapp, cfg.config.custo_whatsapp),
    exemplo: pessoas.length ? montarMensagem(camp.mensagem, { nome: pessoas[0].nome, clinica: org?.name || "" }) : "",
  };
}

/* =========================================================
   2. Confirmar e enviar
========================================================= */

/**
 * A clínica confirmou a lista. Refaz a prévia no servidor e manda só para quem
 * continua no grupo E foi marcado na tela.
 * @param input.client_ids  ids marcados na prévia (obrigatório: nada sai sem a lista confirmada)
 */
export async function confirmarCampanha(admin, { orgId, input = {}, userId = null, agora = new Date(), deps = {} }) {
  const n = normalizarCampanha(input);
  if (!n.ok) return n;
  const marcados = new Set(Array.isArray(input.client_ids) ? input.client_ids.map(String) : []);
  if (!marcados.size) return { ok: false, motivo: "lista_vazia" };
  const prev = await previaCampanha(admin, { orgId, input: n.campanha, agora });
  if (!prev.ok) return prev;
  const pessoas = prev.pessoas.filter((p) => marcados.has(p.client_id));
  if (!pessoas.length) return { ok: false, motivo: "lista_vazia" };
  const qtdWhats = pessoas.filter((p) => p.canal === "whatsapp").length;
  const linhaCamp = {
    org_id: orgId,
    ...n.campanha,
    status: "enviando",
    total: pessoas.length,
    custo_estimado: custoEstimado(qtdWhats, prev.whatsapp.custo_por_mensagem),
    confirmada_por: userId,
    confirmada_em: new Date(agora).toISOString(),
  };
  let { data: camp, error } = await admin.from("campanhas").insert(linhaCamp).select("*").single();
  if (error && /so_portal/.test(String(error.message || ""))) {
    // Banco sem a coluna nova: a campanha sai igual (a lista já veio sem quem não tem portal).
    const { so_portal: _semColuna, ...semSoPortal } = linhaCamp;
    ({ data: camp, error } = await admin.from("campanhas").insert(semSoPortal).select("*").single());
  }
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  const linhas = pessoas.map((p) => ({ org_id: orgId, campanha_id: camp.id, client_id: p.client_id, canal: p.canal, status: "pendente", motivo: p.motivo }));
  for (let i = 0; i < linhas.length; i += 500) {
    const { error: e } = await admin.from("campanha_envios").insert(linhas.slice(i, i + 500));
    if (e && !/duplicate|unique/i.test(e.message || "")) return { ok: false, erro: e.message };
  }
  const envio = await processarFilaCampanhas(admin, { agora, orgId, campanhaId: camp.id, baseUrl: deps.baseUrl || "", deps });
  return { ok: true, campanha_id: camp.id, total: pessoas.length, contagem: { portal: 0, whatsapp: 0, clique: 0, ...contar(pessoas) }, envio };
}

function contar(pessoas) {
  const c = {};
  for (const p of pessoas) c[p.canal] = (c[p.canal] || 0) + 1;
  return c;
}

/**
 * Manda o que está pendente (portal e WhatsApp oficial). Usado logo depois de confirmar
 * e pelo robô diário (lembretes-auto), que continua o que passou do limite do dia.
 * @param deps.enviarPush   (admin, { orgId, clientId, aviso }) → { enviados }
 * @param deps.enviarWhats  ({ conexao, corpo }) → { sent, id }
 */
export async function processarFilaCampanhas(admin, { agora = new Date(), orgId = null, campanhaId = null, baseUrl = "", deps = {} } = {}) {
  let q = admin.from("campanha_envios").select("id, org_id, campanha_id, client_id, canal, status").eq("status", "pendente").in("canal", ["portal", "whatsapp"]);
  if (orgId) q = q.eq("org_id", orgId);
  if (campanhaId) q = q.eq("campanha_id", campanhaId);
  const { data: fila, error } = await q.limit(3000);
  if (error) return { ok: false, portal: 0, whatsapp: 0, adiadas: 0, erro: error.message };
  const res = { ok: true, portal: 0, whatsapp: 0, adiadas: 0, falharam: 0, viraram_clique: 0 };
  if (!(fila || []).length) return res;

  const camps = new Map();
  const orgs = new Map();
  const ctx = async (oid) => {
    if (orgs.has(oid)) return orgs.get(oid);
    const { data: org } = await admin.from("organizations").select("*").eq("id", oid).maybeSingle();
    const cfg = await lerConfigCampanhas(admin, oid);
    const conexao = await conexaoWhats(admin, oid);
    const usadas = await whatsappUsadosHoje(admin, oid, agora);
    const c = { org, config: cfg.ok ? cfg.config : CAMPANHAS_CONFIG_PADRAO, conexao, whats: whatsappDaCampanha(org, conexao), cabem: 0 };
    c.cabem = cabemHoje(usadas, c.config.limite_diario);
    orgs.set(oid, c);
    return c;
  };
  const agoraIso = new Date(agora).toISOString();
  const ids = [...new Set(fila.map((e) => e.client_id))];
  const clientes = new Map((await porLotes(ids, (lote) => admin.from("clients").select("id, name, phone, campanhas_optout").in("id", lote))).map((c) => [c.id, c]));

  for (const e of fila) {
    if (!camps.has(e.campanha_id)) {
      const { data } = await admin.from("campanhas").select("*").eq("id", e.campanha_id).maybeSingle();
      camps.set(e.campanha_id, data || null);
    }
    const camp = camps.get(e.campanha_id);
    if (!camp || camp.status === "cancelada") continue;
    const cli = clientes.get(e.client_id);
    if (!cli || cli.campanhas_optout) {
      await admin.from("campanha_envios").update({ status: "pulada", motivo: "optout" }).eq("id", e.id).eq("status", "pendente");
      continue;
    }
    const c = await ctx(e.org_id);
    const msg = montarMensagem(camp.mensagem, { nome: cli.name, clinica: c.org?.name || "" });

    if (e.canal === "portal") {
      let ok = false;
      try {
        const r = deps.enviarPush
          ? await deps.enviarPush(admin, { orgId: e.org_id, clientId: cli.id, aviso: { title: c.org?.name || "Sua clínica", body: msg.slice(0, 180), url: `${String(baseUrl || "").replace(/\/$/, "")}/portal.html`, tag: `campanha-${e.campanha_id}` } })
          : { enviados: 0 };
        ok = (r?.enviados || 0) > 0;
      } catch (_) {}
      if (ok) {
        res.portal++;
        await admin.from("campanha_envios").update({ status: "enviada", enviada_em: agoraIso }).eq("id", e.id).eq("status", "pendente");
        await registrarEnvio(admin, { orgId: e.org_id, clientId: cli.id, tipo: "campanha", canal: "portal" });
      } else if (camp.so_portal) {
        // Só portal: não passa para o clique nem para o WhatsApp.
        await admin.from("campanha_envios").update({ status: "pulada", motivo: "portal_sem_aviso" }).eq("id", e.id).eq("status", "pendente");
      } else {
        // O aviso não chegou (portal desinstalado): passa para a lista do clique.
        res.viraram_clique++;
        await admin.from("campanha_envios").update({ canal: "clique", motivo: "portal_sem_aviso" }).eq("id", e.id).eq("status", "pendente");
      }
      continue;
    }

    // WhatsApp oficial
    if (!c.whats.ok || !deps.enviarWhats) {
      res.viraram_clique++;
      await admin.from("campanha_envios").update({ canal: "clique", motivo: c.whats.motivo || "sem_whatsapp_oficial" }).eq("id", e.id).eq("status", "pendente");
      continue;
    }
    if (c.cabem <= 0) {
      res.adiadas++;
      continue; // fica pendente: sai amanhã, pelo robô diário
    }
    const para = canonicalPhoneDigits(cli.phone);
    let r = null;
    try {
      const corpo = deps.mensagemCampanha
        ? deps.mensagemCampanha({ para, nome: primeiroNome(cli.name), clinica: c.org?.name || "", texto: textoParaModelo(msg) })
        : { para, nome: primeiroNome(cli.name), clinica: c.org?.name || "", texto: textoParaModelo(msg) };
      r = await deps.enviarWhats({ conexao: c.conexao, corpo });
    } catch (err) {
      r = { sent: false, detail: err?.message || "" };
    }
    c.cabem--;
    if (r?.sent) {
      res.whatsapp++;
      await admin.from("campanha_envios").update({ status: "enviada", enviada_em: agoraIso, meta_id: r.id || null }).eq("id", e.id).eq("status", "pendente");
      await registrarEnvio(admin, { orgId: e.org_id, clientId: cli.id, tipo: "campanha", canal: "whatsapp_modelo" });
    } else {
      res.falharam++;
      await admin.from("campanha_envios").update({ status: "falhou", enviada_em: agoraIso, motivo: String(r?.detail || r?.reason || "whatsapp_erro").slice(0, 200) }).eq("id", e.id).eq("status", "pendente");
    }
  }
  await concluirCampanhasProntas(admin, [...camps.keys()]);
  return res;
}

/** Campanha sem nada pendente no portal/WhatsApp vira "concluída" (o clique pode seguir depois). */
async function concluirCampanhasProntas(admin, ids) {
  for (const id of ids) {
    const { data } = await admin.from("campanha_envios").select("id, canal, status").eq("campanha_id", id).eq("status", "pendente");
    if (!(data || []).some((e) => e.canal !== "clique")) await admin.from("campanhas").update({ status: "concluida", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "enviando");
  }
}

/** A recepção mandou no clique (abriu o WhatsApp dela). */
export async function marcarCliqueEnviado(admin, { orgId, envioId, agora = new Date() }) {
  await admin.from("campanha_envios").update({ status: "enviada", enviada_em: new Date(agora).toISOString() }).eq("id", envioId).eq("org_id", orgId).eq("canal", "clique").eq("status", "pendente");
  return { ok: true };
}

/* =========================================================
   Sair da lista (LGPD)
========================================================= */

export async function marcarOptout(admin, { orgId, clientId, sair = true, agora = new Date() }) {
  const { error } = await admin
    .from("clients")
    .update({ campanhas_optout: !!sair, campanhas_optout_em: sair ? new Date(agora).toISOString() : null })
    .eq("id", clientId)
    .eq("org_id", orgId);
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  if (sair) await admin.from("campanha_envios").update({ status: "pulada", motivo: "optout" }).eq("org_id", orgId).eq("client_id", clientId).eq("status", "pendente");
  return { ok: true, optout: !!sair };
}

/** Resposta "Não quero receber" no WhatsApp: tira a paciente com aquele telefone das campanhas. */
export async function optoutPorTelefone(admin, { orgId, telefone, agora = new Date() }) {
  const alvo = canonicalPhoneDigits(telefone);
  if (alvo.length < 12) return { ok: false, marcadas: 0 };
  const { data } = await admin.from("clients").select("id, phone").eq("org_id", orgId).limit(20000);
  const ids = (data || []).filter((c) => canonicalPhoneDigits(c.phone) === alvo).map((c) => c.id);
  for (const id of ids) await marcarOptout(admin, { orgId, clientId: id, sair: true, agora });
  if (ids.length) {
    try {
      await admin.from("notificacoes").insert({ org_id: orgId, user_id: null, titulo: "Paciente saiu das campanhas", mensagem: "Uma paciente tocou em \"Não quero receber\" no WhatsApp. Ela não recebe mais campanhas; lembretes de horário continuam." });
    } catch (_) {}
  }
  return { ok: true, marcadas: ids.length };
}

/** Aviso de entrega da Meta (statuses): marca entregue, lida ou falhou. */
export async function atualizarStatusMeta(admin, statuses = []) {
  let n = 0;
  for (const s of statuses) {
    const st = statusDaMeta(s);
    if (!st || !s?.id || st === "enviada") continue;
    const quando = s.timestamp ? new Date(Number(s.timestamp) * 1000).toISOString() : new Date().toISOString();
    const upd = st === "entregue" ? { status: "entregue", entregue_em: quando } : st === "lida" ? { status: "lida", lida_em: quando } : { status: "falhou", motivo: String(s.errors?.[0]?.title || "falhou na Meta").slice(0, 200) };
    const { data } = await admin.from("campanha_envios").select("id, status, entregue_em").eq("meta_id", String(s.id)).maybeSingle();
    if (!data) continue;
    if (st === "lida" && !data.entregue_em) upd.entregue_em = quando;
    if (st === "entregue" && data.status === "lida") continue;
    await admin.from("campanha_envios").update(upd).eq("id", data.id);
    n++;
  }
  return n;
}

/* =========================================================
   3. Painel e resultado
========================================================= */

async function agendaDepois(admin, orgId, clientIds, desdeIso) {
  if (!clientIds.length) return [];
  const linhas = await porLotes(clientIds, (lote) =>
    admin.from("agenda").select("*").eq("org_id", orgId).gte("created_at", desdeIso).in("cliente_id", lote),
  );
  return linhas;
}

export async function painelCampanhas(admin, orgId) {
  const cfg = await lerConfigCampanhas(admin, orgId);
  if (!cfg.ok) return cfg;
  const { data: camps, error } = await admin.from("campanhas").select("*").eq("org_id", orgId).order("created_at", { ascending: false }).limit(50);
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  const { data: org } = await admin.from("organizations").select("*").eq("id", orgId).maybeSingle();
  const conexao = await conexaoWhats(admin, orgId);
  const whats = whatsappDaCampanha(org, conexao);
  const lista = [];
  for (const c of camps || []) {
    const { data: envios } = await admin.from("campanha_envios").select("client_id, canal, status, enviada_em, entregue_em, lida_em").eq("campanha_id", c.id);
    const enviadas = (envios || []).filter((e) => e.enviada_em);
    const desde = enviadas.length ? enviadas.map((e) => e.enviada_em).sort()[0] : c.created_at;
    const agenda = await agendaDepois(admin, orgId, [...new Set(enviadas.map((e) => e.client_id))], desde);
    lista.push({ id: c.id, nome: c.nome, status: c.status, created_at: c.created_at, total: c.total, custo_estimado: Number(c.custo_estimado || 0), filtro: c.filtro, resultado: resultadoCampanha(envios || [], agenda) });
  }
  return {
    ok: true,
    config: cfg.config,
    no_brasil: String(org?.pais || "BR").toUpperCase() === "BR",
    clinica: org?.name || "",
    whatsapp: { ok: whats.ok, motivo: whats.ok ? null : whats.motivo },
    campanhas: lista,
  };
}

/** Detalhe: quem está na lista do clique (com a mensagem pronta) e situação de cada envio. */
export async function detalheCampanha(admin, { orgId, campanhaId }) {
  const { data: camp } = await admin.from("campanhas").select("*").eq("id", campanhaId).eq("org_id", orgId).maybeSingle();
  if (!camp) return { ok: false, motivo: "nao_encontrada" };
  const { data: org } = await admin.from("organizations").select("name").eq("id", orgId).maybeSingle();
  const { data: envios } = await admin.from("campanha_envios").select("id, client_id, canal, status, motivo, enviada_em, entregue_em, lida_em").eq("campanha_id", camp.id);
  const ids = [...new Set((envios || []).map((e) => e.client_id))];
  const cls = new Map((await porLotes(ids, (lote) => admin.from("clients").select("id, name, phone, campanhas_optout").in("id", lote))).map((c) => [c.id, c]));
  return {
    ok: true,
    campanha: { id: camp.id, nome: camp.nome, mensagem: camp.mensagem, status: camp.status, created_at: camp.created_at },
    envios: (envios || [])
      .map((e) => {
        const c = cls.get(e.client_id) || {};
        return { ...e, nome: c.name || "Paciente", telefone: canonicalPhoneDigits(c.phone), optout: !!c.campanhas_optout, mensagem: e.canal === "clique" ? montarMensagem(camp.mensagem, { nome: c.name, clinica: org?.name || "" }) : null };
      })
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR")),
  };
}

export async function cancelarCampanha(admin, { orgId, campanhaId }) {
  const { data: camp } = await admin.from("campanhas").select("id, status").eq("id", campanhaId).eq("org_id", orgId).maybeSingle();
  if (!camp) return { ok: false, motivo: "nao_encontrada" };
  await admin.from("campanhas").update({ status: "cancelada", updated_at: new Date().toISOString() }).eq("id", camp.id);
  await admin.from("campanha_envios").update({ status: "pulada", motivo: "cancelada" }).eq("campanha_id", camp.id).eq("status", "pendente");
  return { ok: true };
}

/** A paciente recebe campanhas? (portal e ficha) */
export async function preferenciaCampanhas(admin, { orgId, clientId }) {
  const { data, error } = await admin.from("clients").select("id, campanhas_optout, campanhas_optout_em").eq("id", clientId).eq("org_id", orgId).maybeSingle();
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  if (!data) return { ok: false, motivo: "nao_encontrada" };
  return { ok: true, receber: !data.campanhas_optout, saiu_em: data.campanhas_optout_em || null };
}
