/**
 * Clube de assinatura da paciente (servidor).
 * Planos, adesão (Pix Automático do Asaas, ou assinatura comum com Pix/boleto),
 * mensalidades vindas do aviso do Asaas, créditos/desconto na baixa e cancelamento.
 * Regra do produto: avisa a clínica e não age sozinho. Atraso não bloqueia nada.
 */
import { provedor, provedorAtivo } from "./pagamento-provedor.js";
import { contaDaClinica } from "./conta-pagamento.js";
import { garantirEventosWebhook } from "./asaas.js";
import {
  MODOS,
  assinaturaViva,
  beneficioNaBaixa,
  brl,
  canceladaPorMotivo,
  mesDe,
  metricasClube,
  normalizarPlano,
  saldoCreditos,
  statusPorEvento,
} from "../js/utils/clube-assinatura.js";

export const SQL_CLUBE = "supabase/supabase-clube-assinatura-colar.sql";

const semSql = (error) => /clube_|assinatura_id|schema cache|does not exist|42P01|PGRST205|column/i.test(`${error?.code || ""} ${error?.message || ""}`);
const baseUrl = () => (process.env.BASE_URL || "https://skinclinic-one.vercel.app").replace(/\/$/, "");
const so = (s) => String(s || "").replace(/\D/g, "");

const CAMPOS_ASSINATURA =
  "id, org_id, plano_id, client_id, status, modo, valor_mensal, origem, provedor, provedor_autorizacao_id, provedor_assinatura_id, copia_e_cola, qr_base64, link_pagamento, inicio, ultimo_pagamento_em, cancelada_em, cancelada_por, created_at";

async function avisar(admin, orgId, titulo, mensagem) {
  try {
    await admin.from("notificacoes").insert({ org_id: orgId, user_id: null, titulo, mensagem });
  } catch (e) {
    console.warn("[clube] aviso", e?.message || e);
  }
}

async function nomePaciente(admin, clientId) {
  const { data } = await admin.from("clients").select("name").eq("id", clientId).maybeSingle();
  return data?.name || "Paciente";
}

/* ---------- Planos ---------- */

export async function listarPlanos(admin, orgId, { soAtivos = false } = {}) {
  let q = admin.from("clube_planos").select("*").eq("org_id", orgId);
  if (soAtivos) q = q.eq("ativo", true);
  const { data, error } = await q.order("valor_mensal", { ascending: true });
  if (error) return { ok: false, motivo: semSql(error) ? "falta_sql" : "erro", planos: [] };
  return { ok: true, planos: data || [] };
}

/** Cria ou altera um plano. Mudar o valor não muda quem já assina (vale para novas adesões). */
export async function salvarPlano(admin, orgId, dados = {}) {
  const n = normalizarPlano(dados);
  if (!n.ok) return { ok: false, motivo: "invalido", erro: n.erro };
  const row = { ...n.plano, org_id: orgId, updated_at: new Date().toISOString() };
  const r = dados.id
    ? await admin.from("clube_planos").update(row).eq("id", String(dados.id)).eq("org_id", orgId).select("*").single()
    : await admin.from("clube_planos").insert(row).select("*").single();
  if (r.error) return { ok: false, motivo: semSql(r.error) ? "falta_sql" : "erro" };
  if (!r.data) return { ok: false, motivo: "plano_nao_encontrado" };
  return { ok: true, plano: r.data };
}

/* ---------- Adesão ---------- */

/** Assinatura que ainda vale para a paciente (a mais recente), ou null. */
export async function assinaturaDaPaciente(admin, orgId, clientId) {
  const { data, error } = await admin.from("clube_assinaturas").select(CAMPOS_ASSINATURA).eq("org_id", orgId).eq("client_id", clientId).order("created_at", { ascending: false });
  if (error) return null;
  return (data || []).find(assinaturaViva) || null;
}

/**
 * Assina a paciente num plano. A cobrança cai na conta Asaas da clínica (CPF obrigatório).
 * origem: "recepcao" | "portal". modo: "pix_automatico" (padrão) | "assinatura".
 * @returns {Promise<{ ok: boolean, motivo?: string, assinatura?: object, teste?: boolean }>}
 */
export async function assinar(admin, { orgId, planoId, clientId, origem = "recepcao", modo = "pix_automatico", userId = null, agora = new Date() }) {
  const nomeProv = provedorAtivo();
  if (!nomeProv) return { ok: false, motivo: "pix_desligado" };
  const prov = provedor(nomeProv);
  if (!prov.criarAssinatura) return { ok: false, motivo: "pix_desligado" };
  if (!MODOS.includes(modo)) modo = "pix_automatico";

  const { data: plano, error: pErr } = await admin.from("clube_planos").select("*").eq("id", planoId).eq("org_id", orgId).maybeSingle();
  if (pErr) return { ok: false, motivo: semSql(pErr) ? "falta_sql" : "erro" };
  if (!plano) return { ok: false, motivo: "plano_nao_encontrado" };
  if (!plano.ativo) return { ok: false, motivo: "plano_inativo" };

  const { data: cl } = await admin.from("clients").select("id, name, cpf, email").eq("id", clientId).eq("org_id", orgId).maybeSingle();
  if (!cl) return { ok: false, motivo: "paciente_nao_encontrada" };

  const ja = await assinaturaDaPaciente(admin, orgId, clientId);
  if (ja?.status === "pendente" && ja.plano_id === plano.id) return { ok: true, assinatura: ja, ja_existia: true, teste: nomeProv === "simulado" || !!prov.teste };
  if (ja) return { ok: false, motivo: "ja_assina", assinatura: ja };

  let conta = null;
  if (prov.precisaConta) {
    conta = await contaDaClinica(admin, orgId);
    if (!conta) return { ok: false, motivo: "sem_conta" };
  }
  if (![11, 14].includes(so(cl.cpf).length)) return { ok: false, motivo: "sem_cpf" };

  // Cria a linha antes: o id vira a referência no Asaas.
  const valor = Number(plano.valor_mensal);
  const ins = await admin
    .from("clube_assinaturas")
    .insert({ org_id: orgId, plano_id: plano.id, client_id: cl.id, status: "pendente", modo, valor_mensal: valor, origem, provedor: nomeProv, inicio: String(new Date(agora).toISOString()).slice(0, 10), criado_por: userId })
    .select("id")
    .single();
  if (ins.error) return { ok: false, motivo: semSql(ins.error) ? "falta_sql" : "erro" };
  const assinaturaId = ins.data.id;

  if (conta && nomeProv === "asaas") {
    await garantirEventosWebhook(conta.api_key, baseUrl()).catch((e) => console.warn("[clube] aviso do Asaas", e?.message || e));
  }

  let r;
  try {
    r = await prov.criarAssinatura({
      modo,
      conta,
      cliente: { id: cl.id, nome: cl.name, cpf: cl.cpf, email: cl.email },
      valor,
      descricao: plano.nome,
      referencia: assinaturaId,
      inicio: String(new Date(agora).toISOString()).slice(0, 10),
    });
  } catch (e) {
    await admin.from("clube_assinaturas").update({ status: "recusada", motivo_cancelamento: String(e?.message || "").slice(0, 300) }).eq("id", assinaturaId);
    return { ok: false, motivo: "provedor_recusou", erro: e?.message || "" };
  }

  const dados = {
    provedor_cliente_id: r.cliente_ref || null,
    provedor_autorizacao_id: r.autorizacao_ref || null,
    provedor_assinatura_id: r.assinatura_ref || null,
    copia_e_cola: r.copia_e_cola || null,
    qr_base64: r.qr_base64 || null,
    link_pagamento: r.link || null,
    updated_at: new Date().toISOString(),
  };
  const { data: assinatura } = await admin.from("clube_assinaturas").update(dados).eq("id", assinaturaId).select(CAMPOS_ASSINATURA).single();
  await avisar(
    admin,
    orgId,
    "Nova adesão ao clube",
    `${cl.name || "Uma paciente"} pediu para assinar ${plano.nome} (${brl(valor)}/mês)${origem === "portal" ? " pelo portal" : ""}. Falta ${modo === "pix_automatico" ? "autorizar o Pix Automático no banco" : "pagar a primeira mensalidade"}.`
  );
  return { ok: true, assinatura: assinatura || { id: assinaturaId, ...dados, status: "pendente", modo, valor_mensal: valor }, teste: nomeProv === "simulado" || !!prov.teste };
}

/* ---------- Cancelamento ---------- */

/**
 * Cancela as próximas mensalidades. por: "clinica" | "paciente".
 * Créditos do mês já pago seguem valendo até a virada do mês (a clínica decide se usa).
 */
export async function cancelar(admin, { orgId, assinaturaId, por = "clinica", motivo = null, clientId = null }) {
  let q = admin.from("clube_assinaturas").select("*").eq("id", assinaturaId).eq("org_id", orgId);
  if (clientId) q = q.eq("client_id", clientId);
  const { data: a, error } = await q.maybeSingle();
  if (error) return { ok: false, motivo: semSql(error) ? "falta_sql" : "erro" };
  if (!a) return { ok: false, motivo: "assinatura_nao_encontrada" };
  if (a.status === "cancelada" || a.status === "recusada") return { ok: true, ja_cancelada: true };

  const prov = provedor(a.provedor);
  if (prov?.cancelarAssinatura && (a.provedor_autorizacao_id || a.provedor_assinatura_id)) {
    const conta = prov.precisaConta ? await contaDaClinica(admin, orgId) : null;
    if (prov.precisaConta && !conta) return { ok: false, motivo: "sem_conta" };
    const r = await prov.cancelarAssinatura({ conta, autorizacao_ref: a.provedor_autorizacao_id, assinatura_ref: a.provedor_assinatura_id });
    if (!r.ok) return { ok: false, motivo: "provedor_recusou", erro: r.erro };
  }
  const agora = new Date().toISOString();
  await admin
    .from("clube_assinaturas")
    .update({ status: "cancelada", cancelada_em: agora, cancelada_por: por, motivo_cancelamento: motivo ? String(motivo).slice(0, 300) : null, updated_at: agora })
    .eq("id", a.id);
  if (por === "paciente") {
    await avisar(admin, orgId, "Assinatura cancelada pela paciente", `${await nomePaciente(admin, a.client_id)} cancelou o clube pelo portal. As próximas mensalidades não serão cobradas.`);
  }
  return { ok: true };
}

/* ---------- Avisos do Asaas ---------- */

async function acharAssinatura(admin, { autorizacao_ref, assinatura_ref, cliente_ref, valor }) {
  if (assinatura_ref) {
    const { data } = await admin.from("clube_assinaturas").select("*").eq("provedor_assinatura_id", assinatura_ref).maybeSingle();
    if (data) return data;
  }
  if (autorizacao_ref) {
    const { data } = await admin.from("clube_assinaturas").select("*").eq("provedor_autorizacao_id", autorizacao_ref).maybeSingle();
    if (data) return data;
  }
  // 1ª mensalidade do Pix Automático pode chegar sem o número da assinatura:
  // só aceita se houver UMA adesão pendente desse cliente no mesmo valor.
  if (cliente_ref && valor) {
    const { data } = await admin.from("clube_assinaturas").select("*").eq("provedor_cliente_id", cliente_ref).eq("status", "pendente");
    const mesmas = (data || []).filter((a) => Math.abs(Number(a.valor_mensal) - Number(valor)) < 0.01);
    if (mesmas.length === 1) return mesmas[0];
  }
  return null;
}

/**
 * Autorização do Pix Automático mudou (ativada, cancelada no banco, vencida, recusada)
 * ou o banco recusou o débito do mês. Atualiza e avisa a clínica.
 */
export async function avisoAutorizacao(admin, { ref, evento, motivo = null, assinatura_ref = null }) {
  const novo = statusPorEvento(evento);
  if (!novo || !ref) return { ok: true, ignorado: true };
  const a = await acharAssinatura(admin, { autorizacao_ref: ref });
  if (!a) return { ok: true, ignorado: true };
  if (a.status === "cancelada" || a.status === "recusada") return { ok: true, ja_encerrada: true };
  if (a.status === novo) return { ok: true, igual: true };

  const nome = await nomePaciente(admin, a.client_id);
  const agora = new Date().toISOString();
  const marca = { status: novo, updated_at: agora };
  if (assinatura_ref && !a.provedor_assinatura_id) marca.provedor_assinatura_id = assinatura_ref;

  if (novo === "ativa") {
    await admin.from("clube_assinaturas").update({ ...marca, copia_e_cola: null, qr_base64: null }).eq("id", a.id);
    await avisar(admin, a.org_id, "Nova assinante do clube", `${nome} autorizou o Pix Automático. A assinatura está ativa e as próximas mensalidades saem sozinhas.`);
  } else if (novo === "cancelada") {
    const por = evento.endsWith("EXPIRED") ? "banco" : canceladaPorMotivo(motivo);
    await admin.from("clube_assinaturas").update({ ...marca, cancelada_em: agora, cancelada_por: por, motivo_cancelamento: motivo }).eq("id", a.id);
    await avisar(admin, a.org_id, "Assinatura do clube encerrada", `${nome}: ${por === "paciente" ? "a paciente cancelou o Pix Automático no app do banco" : "o banco encerrou o Pix Automático"}. As próximas mensalidades não serão cobradas.`);
  } else if (novo === "recusada") {
    if (a.status !== "pendente") return { ok: true, ignorado: true };
    await admin.from("clube_assinaturas").update(marca).eq("id", a.id);
    await avisar(admin, a.org_id, "Pix Automático não autorizado", `${nome} não concluiu a autorização do clube no banco. Se quiser, gere uma nova adesão na ficha.`);
  } else if (novo === "atrasada") {
    return mensalidadeAtrasada(admin, a);
  }
  return { ok: true, status: novo };
}

/** Mensalidade não paga: marca "em atraso" e avisa a clínica uma vez. Não bloqueia nem cancela. */
export async function mensalidadeAtrasada(admin, a) {
  if (!a || !["ativa", "pendente"].includes(a.status) || (a.status === "pendente" && !a.ultimo_pagamento_em)) return { ok: true, ignorado: true };
  await admin.from("clube_assinaturas").update({ status: "atrasada", atraso_avisado_em: new Date().toISOString() }).eq("id", a.id);
  await avisar(
    admin,
    a.org_id,
    "Mensalidade do clube em atraso",
    `${await nomePaciente(admin, a.client_id)} está com a mensalidade de ${brl(a.valor_mensal)} em atraso. Nada foi bloqueado nem cancelado: a clínica decide se conversa, espera ou cancela.`
  );
  return { ok: true, status: "atrasada" };
}

/** Aviso de cobrança vencida do Asaas (PAYMENT_OVERDUE). */
export async function avisoAtraso(admin, aviso) {
  const a = await acharAssinatura(admin, { autorizacao_ref: aviso.autorizacao_ref, assinatura_ref: aviso.assinatura_ref });
  if (!a) return { ok: true, ignorado: true };
  return mensalidadeAtrasada(admin, a);
}

/**
 * Mensalidade paga que não nasceu no app (o Asaas cria as recorrentes):
 * acha a assinatura e cria a cobrança tipo "clube", uma só por pagamento.
 * Depois disso o webhook dá a baixa normal (darBaixaPix), sem duplicar.
 * @returns {Promise<{ ok: boolean, cobranca?: object, erro?: string }>}
 */
export async function cobrancaDaMensalidade(admin, { provedor: nomeProv, aviso }) {
  const a = await acharAssinatura(admin, { autorizacao_ref: aviso.autorizacao_ref, assinatura_ref: aviso.assinatura_ref, cliente_ref: aviso.cliente_ref, valor: aviso.valor_pago });
  if (!a) return { ok: false, erro: "nao_e_clube" };
  const { data: plano } = await admin.from("clube_planos").select("nome").eq("id", a.plano_id).maybeSingle();
  const row = {
    org_id: a.org_id,
    client_id: a.client_id,
    agenda_id: null,
    valor: Number(aviso.valor_pago) || Number(a.valor_mensal),
    metodo: aviso.forma === "boleto" ? "boleto" : "pix",
    parcelas: 1,
    descricao: `${plano?.nome || "Clube"} ${mesDe(aviso.pago_em || new Date())}`,
    tipo: "clube",
    assinatura_id: a.id,
    status: "aguardando_pagamento",
    provedor: nomeProv,
    provedor_ref: aviso.ref,
  };
  const ins = await admin.from("cobrancas_app").insert(row).select("*").single();
  if (!ins.error) return { ok: true, cobranca: ins.data };
  if (String(ins.error.code) === "23505") {
    const { data } = await admin.from("cobrancas_app").select("*").eq("provedor", nomeProv).eq("provedor_ref", aviso.ref).maybeSingle();
    if (data) return { ok: true, cobranca: data };
  }
  return { ok: false, erro: semSql(ins.error) ? "falta_sql" : ins.error.message };
}

/** Chamado pela baixa do Pix quando a cobrança é mensalidade do clube. */
export async function mensalidadePaga(admin, cob) {
  if (cob?.tipo !== "clube" || !cob.assinatura_id) return false;
  const { data: a } = await admin.from("clube_assinaturas").select("*").eq("id", cob.assinatura_id).maybeSingle();
  if (!a) return false;
  const marca = { ultimo_pagamento_em: new Date().toISOString(), atraso_avisado_em: null, updated_at: new Date().toISOString() };
  if (a.status === "atrasada") marca.status = "ativa";
  // Assinatura comum: pagar a 1ª já ativa. Pix Automático espera o banco confirmar a autorização.
  if (a.status === "pendente" && a.modo === "assinatura") marca.status = "ativa";
  await admin.from("clube_assinaturas").update(marca).eq("id", a.id);
  if (marca.status === "ativa" && a.status === "pendente") {
    await avisar(admin, a.org_id, "Nova assinante do clube", `${await nomePaciente(admin, a.client_id)} pagou a primeira mensalidade. A assinatura está ativa.`);
  }
  return true;
}

/**
 * Rede de segurança (rodada diária): assinatura ativa sem mensalidade paga há mais de 35 dias
 * vira "em atraso" e a clínica é avisada. Não bloqueia nem cancela.
 */
export async function conferirMensalidadesAtrasadas(admin, { agora = new Date() } = {}) {
  const limite = new Date(new Date(agora).getTime() - 35 * 86400000).toISOString();
  const { data, error } = await admin.from("clube_assinaturas").select("*").eq("status", "ativa").lt("ultimo_pagamento_em", limite).limit(500);
  if (error) return { ok: false, atrasadas: 0 };
  let n = 0;
  for (const a of data || []) {
    const r = await mensalidadeAtrasada(admin, a);
    if (r.status === "atrasada") n++;
  }
  return { ok: true, atrasadas: n };
}

/* ---------- Benefícios na baixa ---------- */

async function dadosDoSaldo(admin, a) {
  const [{ data: plano }, { data: usos }, { data: pagas }] = await Promise.all([
    admin.from("clube_planos").select("*").eq("id", a.plano_id).maybeSingle(),
    admin.from("clube_usos").select("tipo, procedure_id, quantidade, mes, agenda_id").eq("assinatura_id", a.id),
    admin.from("cobrancas_app").select("id").eq("assinatura_id", a.id).eq("status", "pago"),
  ]);
  return { plano, usos: usos || [], mesesPagos: (pagas || []).length };
}

/** O que mostrar na baixa: crédito do mês e/ou desconto. null = não é assinante. */
export async function beneficioDaPaciente(admin, { orgId, clientId, procedureId = null, valor = 0, agendaId = null, agora = new Date() }) {
  const a = await assinaturaDaPaciente(admin, orgId, clientId);
  if (!a) return null;
  const { plano, usos, mesesPagos } = await dadosDoSaldo(admin, a);
  const b = beneficioNaBaixa({ assinatura: a, plano, usos, mesesPagos, procedureId, valor, mes: mesDe(agora) });
  if (!b) return null;
  b.ja_usado = agendaId ? usos.some((u) => u.agenda_id === agendaId) : false;
  return b;
}

/** Saldo completo (ficha e portal). */
export async function resumoAssinatura(admin, a, { agora = new Date() } = {}) {
  if (!a) return null;
  const { plano, usos, mesesPagos } = await dadosDoSaldo(admin, a);
  return { ...a, plano: plano || null, creditos: plano ? saldoCreditos({ plano, usos, mesesPagos, mes: mesDe(agora) }) : [], meses_pagos: mesesPagos };
}

/**
 * Registra o uso na baixa. tipo "credito" (gasta 1 sessão do mês) ou "desconto".
 * Mesmo atendimento não gasta duas vezes (índice único).
 */
export async function registrarUso(admin, { orgId, clientId, agendaId = null, procedureId = null, tipo, valorDesconto = 0, userId = null, agora = new Date() }) {
  const b = await beneficioDaPaciente(admin, { orgId, clientId, procedureId, agendaId, agora });
  if (!b) return { ok: false, motivo: "nao_assinante" };
  if (tipo !== "credito" && tipo !== "desconto") return { ok: false, motivo: "invalido" };
  if (b.ja_usado) return { ok: true, ja_usado: true };
  if (tipo === "credito" && !(b.credito?.disponivel > 0)) return { ok: false, motivo: "sem_credito" };
  const { error } = await admin.from("clube_usos").insert({
    org_id: orgId,
    assinatura_id: b.assinatura_id,
    client_id: clientId,
    agenda_id: agendaId,
    procedure_id: procedureId,
    tipo,
    quantidade: 1,
    valor_desconto: Math.max(0, Math.round(Number(valorDesconto) * 100) / 100 || 0),
    mes: mesDe(agora),
    criado_por: userId,
  });
  if (error) {
    if (String(error.code) === "23505") return { ok: true, ja_usado: true };
    return { ok: false, motivo: semSql(error) ? "falta_sql" : "erro" };
  }
  return { ok: true };
}

/* ---------- Painel ---------- */

export async function painel(admin, orgId, { agora = new Date() } = {}) {
  const [planos, ass, cobs] = await Promise.all([
    listarPlanos(admin, orgId),
    admin.from("clube_assinaturas").select(CAMPOS_ASSINATURA).eq("org_id", orgId).order("created_at", { ascending: false }).limit(1000),
    admin.from("cobrancas_app").select("id, assinatura_id, valor, valor_pago, status, pago_em, created_at").eq("org_id", orgId).eq("tipo", "clube").limit(5000),
  ]);
  if (!planos.ok) return { ok: false, motivo: planos.motivo };
  const assinaturas = ass.data || [];
  const ids = [...new Set(assinaturas.map((a) => a.client_id))];
  const nomes = {};
  if (ids.length) {
    const { data } = await admin.from("clients").select("id, name").in("id", ids);
    for (const c of data || []) nomes[c.id] = c.name;
  }
  return {
    ok: true,
    planos: planos.planos,
    assinaturas: assinaturas.map((a) => ({ ...a, paciente: nomes[a.client_id] || "Paciente", qr_base64: undefined })),
    metricas: metricasClube({ assinaturas, cobrancas: cobs.data || [], agora }),
  };
}

export async function historico(admin, orgId, assinaturaId) {
  const { data } = await admin
    .from("cobrancas_app")
    .select("id, valor, valor_pago, status, pago_em, descricao, created_at, metodo")
    .eq("org_id", orgId)
    .eq("assinatura_id", assinaturaId)
    .order("created_at", { ascending: false })
    .limit(60);
  return data || [];
}

/** Frase para a tela quando algo não saiu. */
export function mensagemClube(motivo) {
  return (
    {
      pix_desligado: "A cobrança por Pix ainda não está ligada.",
      falta_sql: `Falta o SQL do clube. Cole ${SQL_CLUBE} no Supabase.`,
      plano_nao_encontrado: "Plano não encontrado.",
      plano_inativo: "Este plano está desativado.",
      paciente_nao_encontrada: "Paciente não encontrada nesta clínica.",
      ja_assina: "Esta paciente já tem uma assinatura do clube. Cancele a atual antes de trocar de plano.",
      sem_conta: "Conecte a conta Asaas da clínica em Configurações › Empresa › Recebimentos.",
      sem_cpf: "Falta o CPF da paciente: o Asaas pede o CPF de quem paga.",
      provedor_recusou: "O Asaas recusou o pedido. Tente de novo em instantes.",
      assinatura_nao_encontrada: "Assinatura não encontrada.",
      nao_assinante: "A paciente não tem assinatura ativa.",
      sem_credito: "Não há crédito disponível deste procedimento.",
      invalido: "Dados inválidos.",
    }[motivo] || "Não foi possível concluir agora."
  );
}
