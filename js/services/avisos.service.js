/**
 * Grava avisos só com org_id. Dedupa não lida pelo título. Sem push, sem WhatsApp.
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { getTodayLocal } from "./metrics.service.js";
import { listWaitlist } from "./waitlist.service.js";
import {
  TITULO_AVISO,
  recusarAvisoSemOrg,
  deveCriarAviso,
  decisaoAvisoPreCadastro,
  avisoReenvioCadastro,
  mensagemAviso,
  destinoAviso,
  rotaDoAviso,
} from "../utils/avisos-clinica.js";

async function jaExisteNaoLida(titulo) {
  const { data, error } = await withOrg(
    supabase.from("notificacoes").select("id").eq("lida", false).eq("titulo", titulo).limit(1)
  );
  if (error) return true;
  return !!(data && data.length);
}

async function inserirAviso(tipo, qtd) {
  const orgId = getActiveOrg();
  if (recusarAvisoSemOrg(orgId)) return false;
  const titulo = TITULO_AVISO[tipo];
  const mensagem = mensagemAviso(tipo, qtd);
  if (!titulo || !mensagem) return false;
  const existe = await jaExisteNaoLida(titulo);
  if (!deveCriarAviso({ qtd, jaExisteNaoLida: existe })) return false;
  return gravarAviso(orgId, titulo, mensagem);
}

async function gravarAviso(orgId, titulo, mensagem) {
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) return false;
  const { error } = await supabase.from("notificacoes").insert({
    org_id: orgId,
    user_id: user.id,
    titulo,
    mensagem,
  });
  return !error;
}

export async function avisarSemResponsavel(qtd) {
  return inserirAviso("sem_responsavel", qtd);
}

const chavePreCadastro = (orgId) => `sc_aviso_pre_cadastro:${orgId}`;

/**
 * Cadastro novo pelo link → aviso no sino. Só avisa quando chegou gente nova
 * desde o último aviso deste aparelho; quem já foi avisado não é repetido.
 */
export async function avisarPreCadastros() {
  const orgId = getActiveOrg();
  if (recusarAvisoSemOrg(orgId)) return false;
  const { count, error } = await withOrg(
    supabase.from("clients").select("id", { count: "exact", head: true }).eq("state", "pre_cadastro").eq("cadastro_origem", "link")
  );
  if (error) return false;
  const qtd = count || 0;
  let ultimaQtd = 0;
  try {
    ultimaQtd = Number(localStorage.getItem(chavePreCadastro(orgId))) || 0;
  } catch (_) {}
  const titulo = TITULO_AVISO.pre_cadastro;
  const existe = qtd > ultimaQtd ? await jaExisteNaoLida(titulo) : false;
  const { criar, guardar } = decisaoAvisoPreCadastro({ qtd, ultimaQtd, jaExisteNaoLida: existe });
  const criado = criar ? await gravarAviso(orgId, titulo, mensagemAviso("pre_cadastro", qtd)) : false;
  if (guardar != null && (!criar || criado)) {
    try {
      localStorage.setItem(chavePreCadastro(orgId), String(guardar));
    } catch (_) {}
  }
  return criado;
}

const chaveReenvio = (orgId) => `sc_aviso_reenvio_cadastro:${orgId}`;

/**
 * Paciente que já existe preencheu o link de novo → aviso no sino.
 * Olha só reenvios mais novos que o último aviso deste aparelho (ou dos últimos 7 dias).
 */
export async function avisarReenvioCadastro() {
  const orgId = getActiveOrg();
  if (recusarAvisoSemOrg(orgId)) return false;
  let desde = "";
  try {
    desde = localStorage.getItem(chaveReenvio(orgId)) || "";
  } catch (_) {}
  if (!desde) desde = new Date(Date.now() - 7 * 86400000).toISOString();
  const { data, error } = await withOrg(
    supabase
      .from("clients")
      .select("name, cadastro_link_reenviado_em")
      .gt("cadastro_link_reenviado_em", desde)
      .order("cadastro_link_reenviado_em", { ascending: false })
      .limit(20)
  );
  if (error) return false; // coluna ainda não criada: sem aviso, sem erro
  const aviso = avisoReenvioCadastro(data || []);
  if (!aviso) return false;
  const titulo = TITULO_AVISO.reenvio_cadastro;
  if (await jaExisteNaoLida(titulo)) return false;
  const criado = await gravarAviso(orgId, titulo, aviso.mensagem);
  if (criado) {
    try {
      localStorage.setItem(chaveReenvio(orgId), aviso.ate);
    } catch (_) {}
  }
  return criado;
}

/**
 * Toque no aviso do sino: devolve para onde ir (ficha ou lista filtrada). null = aviso sem destino.
 * Prefere os cadastros que ninguém abriu ainda.
 */
export async function rotaParaAviso(titulo) {
  const destino = destinoAviso(titulo);
  if (!destino || recusarAvisoSemOrg(getActiveOrg())) return null;
  let fichas = [];
  if (destino === "reenvio_cadastro") {
    const { data } = await withOrg(
      supabase
        .from("clients")
        .select("id")
        .not("cadastro_link_reenviado_em", "is", null)
        .order("cadastro_link_reenviado_em", { ascending: false })
        .limit(1)
    );
    fichas = data || [];
  } else {
    const base = () =>
      supabase.from("clients").select("id").eq("state", "pre_cadastro").eq("cadastro_origem", "link").order("created_at", { ascending: false }).limit(2);
    const novos = await withOrg(base().is("cadastro_visto_em", null));
    // Coluna ainda não criada ou todos já abertos: usa os pré-cadastros que existem.
    fichas = novos.data?.length ? novos.data : (await withOrg(base())).data || [];
  }
  return rotaDoAviso(destino, fichas);
}

/** Os dois avisos do link de cadastro (ficha nova e reenvio). true = criou algum. */
export async function avisarLinkCadastro() {
  const novo = await avisarPreCadastros().catch(() => false);
  const reenvio = await avisarReenvioCadastro().catch(() => false);
  return novo || reenvio;
}

export async function sincronizarAvisosClinica() {
  const orgId = getActiveOrg();
  if (recusarAvisoSemOrg(orgId)) return { criados: 0 };
  let criados = 0;
  try {
    const today = getTodayLocal();
    const endDate = new Date(`${today}T12:00:00`);
    endDate.setDate(endDate.getDate() + 7);
    const end = endDate.toISOString().slice(0, 10);
    const { data: items } = await withOrg(
      supabase.from("agenda").select("id").gte("data", today).lte("data", end).is("user_id", null)
    );
    if (await avisarSemResponsavel((items || []).length)) criados += 1;
  } catch (e) {
    console.warn("[AVISOS] sem responsável", e?.message || e);
  }
  try {
    const espera = await listWaitlist("aberta").catch(() => []);
    if (await inserirAviso("espera", (espera || []).length)) criados += 1;
  } catch (e) {
    console.warn("[AVISOS] espera", e?.message || e);
  }
  try {
    if (await avisarPreCadastros()) criados += 1;
  } catch (e) {
    console.warn("[AVISOS] pré-cadastro", e?.message || e);
  }
  try {
    if (await avisarReenvioCadastro()) criados += 1;
  } catch (e) {
    console.warn("[AVISOS] reenvio de cadastro", e?.message || e);
  }
  return { criados };
}
