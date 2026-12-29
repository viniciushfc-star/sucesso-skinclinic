import { supabase } from "../core/supabase.js";

/* =========================
   SESSION
========================= */

/**
 * Valida sessão do cliente via token (RPC — funciona sem login staff).
 * Retorna client_id, org_id, expires_at, registration_completed_at.
 */
export async function initClientSession(token) {
  if (!token) {
    throw new Error("Token inválido");
  }

  const { data, error } = await supabase.rpc("get_client_session_by_token", {
    p_token: token
  });

  if (error || !data || data.length === 0) {
    throw new Error("Sessão inválida ou expirada");
  }

  const row = data[0];
  if (!row.client_id) {
    throw new Error("Sessão inválida ou expirada");
  }

  try {
    await Promise.race([
      supabase.rpc("set_config", {
        key: "app.client_token",
        value: token,
        is_local: true
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("set_config timeout")), 2500)),
    ]);
  } catch (_) {}

  return row;
}

/**
 * Dados do cliente para o portal (completar cadastro).
 */
export async function getClientByToken(token) {
  if (!token) throw new Error("Token inválido");
  const { data, error } = await supabase.rpc("get_client_by_token", { p_token: token });
  if (error) throw error;
  return data?.[0] ?? null;
}

/**
 * Cliente completa o próprio cadastro (nome, contato, termo de consentimento).
 * Auditoria registra "cliente X completou o próprio cadastro" e aceite do termo.
 */
export async function completeRegistration(token, payload) {
  if (!token) throw new Error("Token inválido");
  const { data, error } = await supabase.rpc("client_complete_registration", {
    p_token: token,
    p_name: payload.name || "",
    p_phone: payload.phone || null,
    p_email: payload.email || null,
    p_birth_date: payload.birth_date || null,
    p_sex: payload.sex || null,
    p_notes: null,
    p_cpf: payload.cpf || null,
    p_consent_terms_accepted: payload.consent_terms_accepted === true,
    p_consent_image_use: payload.consent_image_use === true,
    p_consent_terms_version: payload.consent_terms_version || "v1"
  });
  if (error) throw error;
  return data;
}

function msgRpcPortal(err) {
  const m = String(err?.message || err || "");
  if (/nao conferem|não conferem/i.test(m)) return "E-mail ou senha não conferem.";
  if (/mais de uma/i.test(m)) return "Este e-mail está em mais de uma clínica. Use o link que você recebeu.";
  if (/e-mail no cadastro|email no cadastro/i.test(m)) return "Informe um e-mail no cadastro para criar a senha.";
  if (/Senha precisa/i.test(m)) return "Senha precisa ter 8 a 72 caracteres, sem espaço.";
  if (/Sessao invalida|Sessão inválida/i.test(m)) return "Sessão inválida ou expirada. Use o link da clínica.";
  if (/entre de novo com e-mail/i.test(m)) return m;
  if (/does not exist|schema cache|42883/i.test(m)) {
    return "A clínica ainda não ligou o login. Use o link enviado.";
  }
  return m || "Não foi possível entrar.";
}

/** Paciente define senha no portal (RPC). Não usa o Auth da equipe. */
export async function setClientPortalPassword(token, password) {
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { error } = await supabase.rpc("set_client_portal_password", {
    p_token: token,
    p_password: password,
  });
  if (error) throw new Error(msgRpcPortal(error));
}

/**
 * Paciente entra com e-mail e senha. Devolve o mesmo tipo de token do link: { token, varias }.
 * Se a senha confere em mais de uma clínica, devolve { clinicas } (só essas) para ela escolher;
 * a escolha volta aqui em orgId, com a mesma senha.
 */
export async function loginClientPortal(email, password, orgId = null) {
  const { data, error } = await supabase.rpc("login_portal_clinicas", {
    p_email: email,
    p_password: password,
    p_org: orgId,
  });
  if (error?.code === "PGRST202") return loginPortalAntigo(email, password);
  if (error) throw new Error(msgRpcPortal(error));
  if (data?.token) return { token: String(data.token), varias: data.varias === true };
  if (!orgId && data?.clinicas?.length > 1) return { clinicas: data.clinicas };
  throw new Error("E-mail ou senha não conferem.");
}

/** Banco sem supabase-mais-de-uma-clinica-colar.sql: login de antes, uma clínica por senha. */
async function loginPortalAntigo(email, password) {
  const { data, error } = await supabase.rpc("login_client_portal", {
    p_email: email,
    p_password: password,
  });
  if (error) throw new Error(msgRpcPortal(error));
  const token = Array.isArray(data) ? data[0]?.token : data?.token;
  if (!token) throw new Error("E-mail ou senha não conferem.");
  return { token: String(token), varias: false };
}

/** Clínicas em que a senha conferiu neste login: [{ id, nome, logo_url, atual }]. */
export async function minhasClinicasPortal() {
  const { data, error } = await supabase.rpc("minhas_clinicas_portal", { p_token: getToken() });
  if (error) throw new Error(msgRpcPortal(error));
  return data || [];
}

/** Abre a outra clínica: devolve o token novo; o da clínica anterior deixa de valer. */
export async function trocarClinicaPortal(orgId) {
  const { data, error } = await supabase.rpc("trocar_clinica_portal", { p_token: getToken(), p_org: orgId });
  if (error || !data) throw new Error(msgRpcPortal(error));
  return String(data);
}

/**
 * Cliente assina apenas o termo de consentimento (link com ?mode=consent).
 * Exige nome por extenso para respaldo jurídico.
 */
export async function signConsentOnly(token, payload) {
  if (!token) throw new Error("Token inválido");
  const { error } = await supabase.rpc("client_sign_consent_only", {
    p_token: token,
    p_signed_name: payload.signed_name || "",
    p_consent_image_use: payload.consent_image_use === true,
    p_consent_terms_version: payload.consent_terms_version || "v1",
  });
  if (error) throw error;
}

/* =========================
   READ — PRONTUÁRIO
========================= */

/**
 * Retorna registros compartilhados do cliente
 */
export async function getSharedRecords() {
  const { data, error } = await supabase
    .from("client_records")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data;
}

/* =========================
   RELATAR EVENTO (painel do cliente)
========================= */

/**
 * Cliente relata um evento (relato do cliente).
 * Usa token em sessionStorage (client_portal_token).
 */
export async function reportClientEvent(eventType, description) {
  if (!eventType || !eventType.trim()) {
    throw new Error("Tipo do evento é obrigatório");
  }
  const token =
    typeof sessionStorage !== "undefined"
      ? sessionStorage.getItem("client_portal_token")
      : null;
  if (!token) {
    throw new Error("Sessão inválida. Acesse novamente pelo link enviado.");
  }

  const { data, error } = await supabase.rpc("report_client_event", {
    p_token: token,
    p_event_type: eventType.trim(),
    p_description: description ? description.trim() : null,
  });

  if (error) throw error;
  return data;
}

/**
 * Cliente envia mensagem (relato/dúvida) — usa report_client_event com tipo "Mensagem".
 */
export async function sendClientMessage(description) {
  return reportClientEvent("Mensagem", description || "");
}

/* =========================
   READ — PROTOCOLO (FUTURO)
========================= */

/**
 * Retorna dados básicos do protocolo ativo
 * (somente leitura)
 */
export async function getActiveProtocol() {
  const { data, error } = await supabase
    .from("client_protocols")
    .select("*")
    .eq("status", "active")
    .single();

  if (error) throw error;
  return data;
}

/* =========================
   ANÁLISE DE PELE POR IA (MVP)
========================= */

function getToken() {
  return typeof sessionStorage !== "undefined" ? sessionStorage.getItem("client_portal_token") : null;
}

/**
 * Lista análises de pele do cliente (por token).
 */
export async function getAnalisesPeleByToken() {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { getApiBase } = await import("../core/api-base.js");
  const res = await fetch(`${getApiBase()}/api/analise-pele-portal-list`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Erro ao carregar análises.");
  return json.analises ?? [];
}

/**
 * Submete análise de pele: envia para a API (imagens + respostas), que chama IA e salva via RPC.
 */
export async function submitAnalisePele(payload) {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { getApiBase } = await import("../core/api-base.js");
  const res = await fetch(`${getApiBase()}/api/analise-pele`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token,
      consentimento_imagens: payload.consentimento_imagens,
      sou_menor: !!payload.sou_menor,
      menor_responsavel: payload.menor_responsavel || null,
      imagens: payload.imagens || [],
      respostas: payload.respostas || {},
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Erro ao enviar análise.");
  delete json.ia_preliminar;
  delete json.imagens;
  return {
    id: json.id ?? null,
    status: json.status || "aguardando_validacao",
    message: json.message || "Análise registrada. Um profissional fará a validação.",
  };
}

/* =========================
   ROTINA DE SKINCARE (portal — só se clínica liberou)
========================= */

/**
 * Retorna a rotina de skincare do cliente (só se a clínica tiver liberado).
 * @returns {Promise<{ id, conteudo, liberado_em, updated_at } | null>}
 */
export async function getSkincareRotinaByToken() {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("get_skincare_rotina_by_token", { p_token: token });
  if (error) throw error;
  const row = data?.[0] ?? null;
  return row;
}

/* =========================
   ANÁLISE LIBERADA PELA CLÍNICA
========================= */

/** Quantas análises a clínica liberou e ainda não foram enviadas. Erro → 0 (fechado). */
export async function getAnaliseLiberadaByToken() {
  const token = getToken();
  if (!token) return 0;
  const { data, error } = await supabase.rpc("get_analise_liberada_by_token", { p_token: token });
  if (error) return 0;
  return Number(data) || 0;
}

/* =========================
   CLÍNICA (topo do portal)
========================= */

/** Nome, logo e telefone da clínica. Guarda na sessão para não buscar a cada tela. */
export async function getClinicaByToken() {
  const token = getToken();
  if (!token) return null;
  const chave = "portal_clinica_" + token.slice(-12);
  try {
    const salvo = sessionStorage.getItem(chave);
    if (salvo) return JSON.parse(salvo);
  } catch (_) {}
  const { data, error } = await supabase.rpc("get_portal_clinica_by_token", { p_token: token });
  if (error || !data) return null;
  try { sessionStorage.setItem(chave, JSON.stringify(data)); } catch (_) {}
  return data;
}

/* =========================
   CONTRATOS (assinatura pela paciente)
========================= */

/** Mensagem do banco em português vem como está; o resto vira texto simples. */
function erroContrato(error) {
  const msg = String(error?.message || "");
  if (/[áéíóúãõçÁÉÍÓÚ]|Informe|Desenhe|Contrato|contrato|Sessão/.test(msg)) return new Error(msg);
  if (/list_contratos_by_token|get_contrato_by_token|sign_contrato_by_token|schema cache|does not exist/i.test(msg)) {
    return new Error("Contratos ainda não estão disponíveis. Fale com a clínica.");
  }
  return new Error("Não foi possível concluir agora. Tente de novo em instantes.");
}

export async function listContratosByToken() {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("list_contratos_by_token", { p_token: token });
  if (error) throw erroContrato(error);
  return data ?? [];
}

export async function getContratoByToken(id) {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("get_contrato_by_token", { p_token: token, p_contrato_id: id });
  if (error) throw erroContrato(error);
  return data?.[0] ?? null;
}

export async function assinarContratoByToken({ id, nome, assinatura, hash }) {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("sign_contrato_by_token", {
    p_token: token,
    p_contrato_id: id,
    p_nome: nome,
    p_assinatura: assinatura,
    p_hash: hash,
    p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : "",
  });
  if (error) throw erroContrato(error);
  return data;
}

/* =========================
   USO DA IMAGEM (separado do prontuário)
========================= */

function erroImagem(error) {
  const msg = String(error?.message || "");
  if (/[áéíóúãõçÁÉÍÓÚ]|Informe|Desenhe|Escolha|Sessão/.test(msg)) return new Error(msg);
  if (/consentimento_imagem|schema cache|does not exist/i.test(msg)) {
    return new Error("Esta opção ainda não está disponível. Fale com a clínica.");
  }
  return new Error("Não foi possível concluir agora. Tente de novo em instantes.");
}

export async function listConsentimentoImagemByToken() {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("list_consentimento_imagem_by_token", { p_token: token });
  if (error) throw erroImagem(error);
  return data ?? [];
}

export async function setConsentimentoImagemByToken({ nivel, nome, assinatura = null, versao, hash }) {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("set_consentimento_imagem_by_token", {
    p_token: token,
    p_nivel: nivel,
    p_nome: nome,
    p_assinatura: assinatura,
    p_texto_versao: versao,
    p_texto_hash: hash,
    p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : "",
  });
  if (error) throw erroImagem(error);
  return data;
}

/**
 * Confirma horário pelo token do link (enviado por WhatsApp ou e-mail).
 * Não exige sessão do portal; qualquer pessoa com o link pode confirmar.
 * @returns {{ ok: boolean, error?: string }}
 */
export async function submitAnamneseByToken({ funcao_slug, ficha, observacoes }) {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("submit_anamnese_by_token", {
    p_token: token,
    p_funcao_slug: funcao_slug || "rosto_pele",
    p_ficha: ficha || {},
    p_observacoes: observacoes || ""
  });
  if (error) throw error;
  return data;
}

export async function listAnamnesePortalByToken() {
  const token = getToken();
  if (!token) throw new Error("Sessão inválida. Acesse pelo link enviado.");
  const { data, error } = await supabase.rpc("list_anamnese_portal_by_token", { p_token: token });
  if (error) throw error;
  return data ?? [];
}

export async function confirmarHorarioByToken(confirmToken) {
  if (!confirmToken || !String(confirmToken).trim()) {
    return { ok: false, error: "Link inválido." };
  }
  const { data, error } = await supabase.rpc("confirm_appointment_by_token", {
    p_token: String(confirmToken).trim(),
  });
  if (error) {
    console.warn("[PORTAL] confirm_appointment_by_token", error);
    return { ok: false, error: error.message || "Erro ao confirmar." };
  }
  const result = data || {};
  if (result.ok === true) return { ok: true };
  return { ok: false, error: result.error || "Link já utilizado ou inválido." };
}
