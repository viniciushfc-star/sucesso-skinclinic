/**
 * Jornada do tratamento (lote 163): alertas da paciente, faltas e histórico da agenda.
 * Alerta é prontuário: só se anota e se encerra (o banco recusa reescrever ou apagar).
 * Precisa de supabase/supabase-jornada-tratamento-colar.sql; sem ele, lê vazio e avisa ao gravar.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg, getOrgMembers } from "../core/org.js";
import { audit } from "./audit.service.js";
import { consumirSessao } from "./pacotes.service.js";

export const SQL_JORNADA = "supabase-jornada-tratamento-colar.sql";
export const SQL_JORNADA_SESSOES = "supabase-jornada-sessoes-colar.sql";

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

export function faltaSqlJornada(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  return code === "42P01" || code === "PGRST205" || code === "42703" || code === "PGRST204"
    || /paciente_alertas|sessao_assinaturas|faltou_em|parametros_sessao|schema cache|does not exist/i.test(msg);
}

function erroSql(error, script = SQL_JORNADA) {
  if (faltaSqlJornada(error)) {
    const e = new Error(script === SQL_JORNADA_SESSOES
      ? `Falta rodar ${script} no Supabase para gravar a assinatura da sessão.`
      : `Falta rodar ${script} no Supabase para gravar alertas e faltas.`);
    e.code = "SQL_AUSENTE";
    return e;
  }
  return error;
}

export async function meuNome() {
  const { data } = await supabase.auth.getUser();
  const uid = data?.user?.id;
  if (!uid) return { uid: null, nome: null };
  const membros = await getOrgMembers().catch(() => []);
  const m = (membros || []).find((x) => x.user_id === uid);
  return { uid, nome: m?.display_name || data.user.email || null };
}

/** Todos os alertas da paciente (abertos e encerrados), mais novos primeiro. */
export async function listAlertasCliente(clientId) {
  if (!clientId) return [];
  getOrgOrThrow();
  const { data, error } = await withOrg(
    supabase
      .from("paciente_alertas")
      .select("id, client_id, tipo, gravidade, texto, agenda_id, criado_por, criado_por_nome, criado_em, encerrado_em, encerrado_por_nome, encerrado_motivo")
      .eq("client_id", clientId)
      .order("criado_em", { ascending: false })
  );
  if (error) {
    if (faltaSqlJornada(error)) return [];
    throw error;
  }
  return data ?? [];
}

/** Anota um alerta novo (quem anotou e quando ficam gravados pelo banco). */
export async function criarAlerta({ clientId, tipo = "aviso", gravidade = "atencao", texto, agendaId = null, protocoloAplicadoId = null }) {
  const orgId = getOrgOrThrow();
  const t = String(texto || "").replace(/\s+/g, " ").trim().slice(0, 1000);
  if (!clientId) throw new Error("Paciente não informada.");
  if (t.length < 2) throw new Error("Escreva o alerta.");
  const { nome } = await meuNome();
  const { data, error } = await supabase
    .from("paciente_alertas")
    .insert({
      org_id: orgId,
      client_id: clientId,
      tipo: tipo === "intercorrencia" ? "intercorrencia" : "aviso",
      gravidade: gravidade === "alta" ? "alta" : "atencao",
      texto: t,
      agenda_id: agendaId || null,
      protocolo_aplicado_id: protocoloAplicadoId || null,
      criado_por_nome: nome,
    })
    .select("id")
    .single();
  if (error) throw erroSql(error);
  await audit({
    action: "paciente_alerta.create",
    tableName: "paciente_alertas",
    recordId: data.id,
    permissionUsed: "clientes:view",
    metadata: { client_id: clientId, tipo, gravidade },
  }).catch(() => {});
  return data;
}

/** Vários alertas de uma vez: entram todos ou nenhum. */
export async function criarAlertas(clientId, alertas) {
  const orgId = getOrgOrThrow();
  const { nome } = await meuNome();
  const { data, error } = await supabase
    .from("paciente_alertas")
    .insert(alertas.map((a) => ({ org_id: orgId, client_id: clientId, tipo: a.tipo, gravidade: a.gravidade, texto: a.texto, criado_por_nome: nome })))
    .select("id");
  if (error) throw erroSql(error);
  await Promise.all(data.map((d) => audit({ action: "paciente_alerta.create", tableName: "paciente_alertas", recordId: d.id, permissionUsed: "clientes:view", metadata: { client_id: clientId, origem: "ficha_antiga" } }).catch(() => {})));
}

/** Encerra um alerta (o texto fica no histórico). Motivo é obrigatório. */
export async function encerrarAlerta(alertaId, motivo) {
  const orgId = getOrgOrThrow();
  const m = String(motivo || "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (m.length < 2) throw new Error("Diga por que o alerta não vale mais.");
  const { nome } = await meuNome();
  const { error } = await supabase
    .from("paciente_alertas")
    .update({ encerrado_em: new Date().toISOString(), encerrado_motivo: m, encerrado_por_nome: nome })
    .eq("id", alertaId)
    .eq("org_id", orgId)
    .is("encerrado_em", null);
  if (error) throw erroSql(error);
  await audit({
    action: "paciente_alerta.encerrar",
    tableName: "paciente_alertas",
    recordId: alertaId,
    permissionUsed: "clientes:view",
    metadata: { motivo: m },
  }).catch(() => {});
}

/** Horários da paciente, inclusive cancelados e faltas (para contar a jornada). */
export async function listAgendaJornada(clientId) {
  if (!clientId) return [];
  getOrgOrThrow();
  const cols = "id, data, hora, procedimento, procedure_id, plano_id, item_type, cancelled_at, arrived_at, started_at, atendido_em, baixa_em";
  let res = await withOrg(
    supabase.from("agenda").select(`${cols}, faltou_em`).eq("cliente_id", clientId).order("data", { ascending: false }).limit(500)
  );
  if (res.error && faltaSqlJornada(res.error)) {
    res = await withOrg(
      supabase.from("agenda").select("id, data, hora, procedimento, procedure_id, item_type, cancelled_at").eq("cliente_id", clientId).order("data", { ascending: false }).limit(500)
    );
  }
  if (res.error) return [];
  return res.data ?? [];
}

/** Sessões já descontadas de cada pacote (ligadas ao horário). */
export async function listConsumosPacotes(packageIds = []) {
  const ids = [...new Set((packageIds || []).filter(Boolean))];
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from("package_consumptions")
    .select("id, package_id, agenda_id, created_at")
    .in("package_id", ids)
    .order("created_at", { ascending: true });
  if (error) return [];
  return data ?? [];
}

/** Parâmetros das sessões (protocolos aplicados com parametros_sessao). */
export async function listParametrosSessoes(clientId) {
  if (!clientId) return [];
  const orgId = getOrgOrThrow();
  const q = (cols) => supabase
    .from("protocolos_aplicados")
    .select(cols)
    .eq("org_id", orgId)
    .eq("client_id", clientId)
    .order("aplicado_em", { ascending: false });
  let res = await q("id, agenda_id, aplicado_em, descricao, parametros_sessao");
  if (res.error && faltaSqlJornada(res.error)) res = await q("id, agenda_id, aplicado_em, descricao");
  if (res.error) return [];
  return res.data ?? [];
}

/** Marca "Não compareceu" no horário (fica quem marcou e quando). */
export async function marcarNaoCompareceu(agendaId) {
  const orgId = getOrgOrThrow();
  const { uid } = await meuNome();
  const { error } = await supabase
    .from("agenda")
    .update({ faltou_em: new Date().toISOString(), faltou_por: uid })
    .eq("id", agendaId)
    .eq("org_id", orgId)
    .is("faltou_em", null);
  if (error) throw erroSql(error);
  await audit({
    action: "agenda.nao_compareceu",
    tableName: "agenda",
    recordId: agendaId,
    permissionUsed: "agenda:manage",
    metadata: {},
  }).catch(() => {});
}

/** Assinaturas das sessões da paciente (sem a imagem, que só carrega ao abrir). */
export async function listAssinaturasSessoes(clientId) {
  if (!clientId) return [];
  getOrgOrThrow();
  const colunas = "id, package_id, consumo_id, agenda_id, sessao_n, data_sessao, area_tratada, nome_assinante, assinado_em, registrado_por_nome";
  const ler = (cols) => withOrg(
    supabase.from("sessao_assinaturas").select(cols).eq("client_id", clientId).order("assinado_em", { ascending: true })
  );
  let { data, error } = await ler(`${colunas}, restaurado_em`);
  if (error?.code === "42703") ({ data, error } = await ler(colunas)); // banco sem a restauração
  if (error) return [];
  return data ?? [];
}

/** Imagem de uma assinatura (para ver ou imprimir). */
export async function lerImagemAssinatura(id) {
  if (!id) return "";
  const { data, error } = await withOrg(
    supabase.from("sessao_assinaturas").select("assinatura_img").eq("id", id).maybeSingle()
  );
  if (error) return "";
  const img = String(data?.assinatura_img || "");
  return img.startsWith("data:image/png;base64,") ? img : "";
}

/**
 * Grava a assinatura da paciente numa sessão (controle de sessões do termo).
 * O banco recusa uma segunda assinatura para a mesma sessão e não deixa alterar.
 */
export async function assinarSessao({ clientId, packageId, consumoId = null, agendaId = null, sessaoN = null, dataSessao = null, areaTratada = "", nome, imagem }) {
  const orgId = getOrgOrThrow();
  const n = String(nome || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!clientId) throw new Error("Paciente não informada.");
  if (n.length < 3) throw new Error("Escreva o nome de quem assina.");
  if (!String(imagem || "").startsWith("data:image/png;base64,")) throw new Error("Peça a assinatura no quadro.");
  const { nome: quem } = await meuNome();
  const { data, error } = await supabase
    .from("sessao_assinaturas")
    .insert({
      org_id: orgId,
      client_id: clientId,
      package_id: packageId || null,
      consumo_id: consumoId || null,
      agenda_id: agendaId || null,
      sessao_n: Number.isFinite(Number(sessaoN)) ? Number(sessaoN) : null,
      data_sessao: /^\d{4}-\d{2}-\d{2}/.test(String(dataSessao || "")) ? String(dataSessao).slice(0, 10) : null,
      area_tratada: String(areaTratada || "").replace(/\s+/g, " ").trim().slice(0, 300) || null,
      nome_assinante: n,
      assinatura_img: imagem,
      registrado_por_nome: quem,
    })
    .select("id")
    .single();
  if (error) {
    if (String(error.code) === "23505") throw new Error("Esta sessão já foi assinada.");
    throw erroSql(error, SQL_JORNADA_SESSOES);
  }
  await audit({
    action: "sessao.assinatura",
    tableName: "sessao_assinaturas",
    recordId: data.id,
    permissionUsed: "clientes:view",
    metadata: { client_id: clientId, package_id: packageId || null, sessao_n: sessaoN },
  }).catch(() => {});
  return data;
}

/**
 * Desconta do pacote uma falta (não compareceu ou desmarcou com menos de 24 h).
 * Só quando a clínica decide; o motivo fica na auditoria. Não desconta duas vezes o mesmo horário.
 */
export async function descontarFaltaDoPacote({ packageId, agendaId, motivo }) {
  getOrgOrThrow();
  const m = String(motivo || "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (!packageId || !agendaId) throw new Error("Escolha o pacote e o horário da falta.");
  if (m.length < 2) throw new Error("Diga por que a falta será descontada.");
  const r = await consumirSessao(packageId, agendaId);
  if (r?.already) throw new Error("Esta falta já foi descontada do pacote.");
  await audit({
    action: "pacote.desconto_falta",
    tableName: "client_packages",
    recordId: packageId,
    permissionUsed: "agenda:manage",
    metadata: { agenda_id: agendaId, motivo: m },
  }).catch(() => {});
  return r;
}
