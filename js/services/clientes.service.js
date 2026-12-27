import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { getApiBase } from "../core/api-base.js";
import { apiFetch } from "../core/api-fetch.js";
import { getCache, setCache } from "../utils/cache.js";
import { getLimits } from "./limits.service.js";
import { signedStorageUrl, withSignedField, withSignedFields } from "../core/storage-url.js";
import { normalizeRelacaoComercial } from "../utils/cliente-relacao.js";
import { stripUnknownColumn } from "../utils/supabase-unknown-col.js";
import { userFacingError } from "../core/errors.js";
import { getRole } from "./permissions.service.js";

/* =========================
   HELPERS
========================= */

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) {
    throw new Error("Organização ativa não definida");
  }
  return orgId;
}

function getCacheKey(orgId, suffix = "") {
  return `clientes:${orgId}${suffix ? ":" + suffix : ""}`;
}

/** Estados do cliente (máquina de estados) */
export const CLIENT_STATES = {
  pre_cadastro: "Pré-cadastro",
  em_acompanhamento: "Em acompanhamento",
  pausado: "Pausado",
  alta: "Alta",
  arquivado: "Arquivado",
};

export function isCadastroTesteE2e(name) {
  return /^E2E-GF-/i.test(String(name || "").trim());
}

/* =========================
   READ — fonte canônica: clients
========================= */

/**
 * Contador não lê `clients` (o banco recusa). Recebe só nome, contato e CPF.
 * @returns {Promise<Array|null>} null quando quem está logado não é contador
 */
export async function listClientesBasicosContador() {
  if ((await getRole()) !== "contador") return null;
  const { data, error } = await supabase.rpc("clientes_basicos_contador", { p_org_id: getOrgOrThrow() });
  if (error) throw error;
  return (data || []).filter((c) => !isCadastroTesteE2e(c.name));
}

/** Lista para selects (agenda): só `clients`. */
export async function listClientesForSelect() {
  const orgId = getOrgOrThrow();
  const basicos = await listClientesBasicosContador();
  if (basicos) return basicos.map((c) => ({ id: c.id, name: c.name, nome: c.name }));
  let { data, error } = await supabase
    .from("clients")
    .select("id, name, email, phone, legacy_cliente_id, is_paciente_modelo, model_discount_pct")
    .eq("org_id", orgId)
    .order("name", { ascending: true })
    .limit(400);
  if (error) {
    const retry = await supabase
      .from("clients")
      .select("id, name, email, phone, is_paciente_modelo, model_discount_pct")
      .eq("org_id", orgId)
      .order("name", { ascending: true })
      .limit(400);
    data = retry.data;
    error = retry.error;
  }
  if (error) throw error;
  const list = (data || [])
    .filter((c) => !isCadastroTesteE2e(c.name || c.nome))
    .map((c) => ({
      ...c,
      nome: c.name || c.nome,
    }));
  return list.map((c) => ({
    id: c.id,
    name: c.name || c.nome,
    nome: c.name || c.nome,
    is_paciente_modelo: c.is_paciente_modelo,
    model_discount_pct: c.model_discount_pct,
  }));
}

/**
 * Lista clientes da organização com filtros e busca
 * @param {Object} filters - { search, state, responsible_user_id, created_after, last_event_after }
 */
export async function getClientes(filters = {}) {
  const orgId = getOrgOrThrow();
  const basicos = await listClientesBasicosContador();
  if (basicos) return basicos.filter((c) => c.state !== "arquivado");
  const hasFilters = Object.keys(filters).filter((k) => filters[k] != null && filters[k] !== "").length > 0;
  const cacheKey = hasFilters ? getCacheKey(orgId, JSON.stringify(filters)) : getCacheKey(orgId);
  const cached = getCache(cacheKey);
  if (cached && !hasFilters) return cached;

  const COLUNAS = "id, name, email, phone, cpf, state, status, avatar_url, created_at, birth_date, is_paciente_modelo, model_discount_pct, relacao_comercial";
  const limit = Number(filters.limit);
  const montar = (colunas) => {
  let query = supabase
    .from("clients")
    .select(colunas)
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (!filters.state) {
    query = query.neq("state", "arquivado");
    query = query.not("name", "ilike", "E2E-GF-%");
  } else if (filters.state) {
    query = query.eq("state", filters.state);
  }
  if (filters.responsible_user_id) {
    query = query.eq("responsible_user_id", filters.responsible_user_id);
  }
  if (filters.created_after) {
    query = query.gte("created_at", filters.created_after);
  }
  if (filters.relacao_comercial) {
    query = query.eq("relacao_comercial", filters.relacao_comercial);
  }

  if (filters.search && filters.search.trim()) {
    const term = filters.search.trim();
    const safe = term.replace(/[%(),]/g, " ").trim();
    if (safe) query = query.or(`name.ilike.%${safe}%,email.ilike.%${safe}%,phone.ilike.%${safe}%`);
  }
  if (Number.isFinite(limit) && limit > 0) {
    query = query.limit(Math.min(limit, 500));
  }
  return query;
  };

  // cadastro_origem / cadastro_visto_em: marcam o cadastro do link que ninguém abriu ainda.
  let { data, error } = await montar(`${COLUNAS}, cadastro_origem, cadastro_visto_em`);
  if (error && /cadastro_(origem|visto_em)/i.test(String(error.message || ""))) {
    ({ data, error } = await montar(COLUNAS)); // banco ainda sem a coluna: lista sem o selo "Novo"
  }

  if (error && /relacao_comercial/i.test(String(error.message || ""))) {
    const retry = await supabase
      .from("clients")
      .select("id, name, email, phone, cpf, state, status, avatar_url, created_at, birth_date, is_paciente_modelo, model_discount_pct")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(Number.isFinite(limit) && limit > 0 ? Math.min(limit, 500) : 1000);
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;

  let list = data || [];
  if (!filters.state) {
    list = list.filter(
      (c) =>
        (c.state || "em_acompanhamento") !== "arquivado" &&
        c.status !== "archived" &&
        !isCadastroTesteE2e(c.name)
    );
  } else if (filters.state) {
    list = list.filter((c) => (c.state || "em_acompanhamento") === filters.state);
  }
  if (filters.relacao_comercial) {
    list = list.filter((c) => (c.relacao_comercial || "") === filters.relacao_comercial);
  }

  if (filters.search && filters.search.trim()) {
    const term = filters.search.trim().toLowerCase();
    const termDigits = term.replace(/\D/g, "");
    list = list.filter(
      (c) =>
        (c.name && c.name.toLowerCase().includes(term)) ||
        (c.email && c.email.toLowerCase().includes(term)) ||
        (c.phone && String(c.phone).includes(term)) ||
        (c.cpf && (c.cpf.includes(term) || c.cpf.includes(termDigits)))
    );
  }

  if (!hasFilters) {
    setCache(getCacheKey(orgId), list);
  }
  return withSignedFields(list, "avatar_url", "client-photos");
}

/**
 * Lista clientes que fazem aniversário hoje ou nos próximos dias (esta semana).
 * @param {"hoje" | "semana"} periodo - "hoje" = só hoje; "semana" = hoje + próximos 6 dias
 * @returns {Promise<Array<{id, name, phone, birth_date, _quando: string}>>}
 */
export async function getAniversariantes(periodo = "semana") {
  const orgId = getOrgOrThrow();
  const { data, error } = await supabase
    .from("clients")
    .select("id, name, phone, birth_date")
    .eq("org_id", orgId)
    .not("birth_date", "is", null);

  if (error) throw error;
  const list = data || [];

  const today = new Date();
  const hojeM = today.getMonth() + 1;
  const hojeD = today.getDate();

  const diasNoPeriodo = periodo === "hoje" ? [0] : [0, 1, 2, 3, 4, 5, 6];
  const setMD = new Set();
  for (const offset of diasNoPeriodo) {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    setMD.add(`${d.getMonth() + 1}-${d.getDate()}`);
  }

  const out = [];
  for (const c of list) {
    const b = c.birth_date ? new Date(c.birth_date) : null;
    if (!b) continue;
    const m = b.getMonth() + 1;
    const d = b.getDate();
    const key = `${m}-${d}`;
    if (!setMD.has(key)) continue;
    const quando = m === hojeM && d === hojeD ? "hoje" : `dia ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
    out.push({ ...c, _quando: quando });
  }
  out.sort((a, b) => {
    const [ma, da] = [a.birth_date ? new Date(a.birth_date) : null, a.birth_date ? new Date(a.birth_date).getDate() : 0];
    const [mb, db] = [b.birth_date ? new Date(b.birth_date) : null, b.birth_date ? new Date(b.birth_date).getDate() : 0];
    if (!ma || !mb) return 0;
    const keyA = (ma.getMonth() + 1) * 100 + ma.getDate();
    const keyB = (mb.getMonth() + 1) * 100 + mb.getDate();
    return keyA - keyB;
  });
  return out;
}

/**
 * Remove tudo que não é dígito (para CPF)
 */
function normalizeCpf(cpf) {
  if (!cpf || typeof cpf !== "string") return null;
  const digits = cpf.replace(/\D/g, "");
  return digits.length === 11 ? digits : null;
}

/**
 * Busca cliente por CPF na organização (evitar duplicado)
 */
export async function getClientByCpf(cpf) {
  const orgId = getOrgOrThrow();
  const normalized = normalizeCpf(cpf);
  if (!normalized) return null;

  const { data, error } = await supabase
    .from("clients")
    .select("id, name")
    .eq("org_id", orgId)
    .eq("cpf", normalized)
    .maybeSingle();

  if (error) throw error;
  return data;
}

/**
 * Retorna outro cliente (diferente do excludeClientId) com o mesmo CPF na organização, se existir.
 * Útil para exibir aviso de duplicidade no perfil.
 */
export async function getOtherClientWithSameCpf(cpf, excludeClientId) {
  const orgId = getOrgOrThrow();
  const normalized = normalizeCpf(cpf);
  if (!normalized || !excludeClientId) return null;

  const { data, error } = await supabase
    .from("clients")
    .select("id, name")
    .eq("org_id", orgId)
    .eq("cpf", normalized)
    .neq("id", excludeClientId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

/**
 * Busca um cliente por ID
 */
export async function getClientById(clientId) {
  if (!clientId) throw new Error("Cliente inválido");
  const orgId = getOrgOrThrow();

  const { data, error } = await supabase
    .from("clients")
    .select("*")
    .eq("id", clientId)
    .eq("org_id", orgId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Cliente não encontrado");
  return withSignedField(data, "avatar_url", "client-photos");
}

/**
 * Marca que alguém da clínica abriu o cadastro vindo do link (some o selo "Novo").
 * Só grava na primeira vez. Sem a coluna ou sem permissão, não faz nada e não quebra.
 */
export async function marcarCadastroVisto(clientId) {
  if (!clientId) return false;
  const orgId = getOrgOrThrow();
  const { error } = await supabase
    .from("clients")
    .update({ cadastro_visto_em: new Date().toISOString() })
    .eq("id", clientId)
    .eq("org_id", orgId)
    .is("cadastro_visto_em", null);
  if (error) return false;
  setCache(getCacheKey(orgId), null);
  return true;
}

/* =========================
   CREATE
========================= */

/**
 * Cria cliente: nome + (telefone ou email) obrigatórios.
 * CPF opcional; se informado, evita duplicado na mesma org.
 * avatar_url opcional (foto do cadastro).
 */
export async function createClient({
  name,
  email,
  phone,
  cpf,
  birth_date,
  sex,
  notes,
  responsible_user_id,
  state = "em_acompanhamento",
  avatar_url,
  relacao_comercial,
  cep,
  endereco,
  complemento,
  cidade,
  estado,
  origem,
  origem_campanha,
}) {
  if (!name || !name.trim()) throw new Error("Nome é obrigatório");
  if (!email && !phone) throw new Error("Informe telefone ou e-mail");

  const orgId = getOrgOrThrow();

  const normalizedCpf = normalizeCpf(cpf);
  if (normalizedCpf) {
    const existing = await getClientByCpf(normalizedCpf);
    if (existing) {
      throw new Error("Já existe um cliente com este CPF nesta organização.");
    }
  }

  // Quem está cadastrando é sempre o usuário da sessão (auditoria automática pelo id)
  const { data: userData } = await supabase.auth.getUser();
  const currentUserId = userData?.user?.id;
  const responsibleId = responsible_user_id ?? currentUserId;

  const limits = await getLimits();
  if (limits?.limite_clientes) {
    const { count, error } = await supabase
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId);

    if (error) throw error;
    if (count >= limits.limite_clientes) {
      throw new Error("Limite de clientes do plano atingido");
    }
  }

  const row = {
    org_id: orgId,
    name: name.trim(),
    email: email?.trim() || null,
    phone: phone?.trim() || null,
    status: state === "arquivado" ? "archived" : "active",
  };

  const hasExtendedSchema = true;
  if (hasExtendedSchema) {
    row.birth_date = birth_date || null;
    row.sex = sex || null;
    row.notes = notes?.trim() || null;
    row.responsible_user_id = responsibleId;
    row.state = state || "em_acompanhamento";
    row.cpf = normalizedCpf || null;
    row.avatar_url = avatar_url || null;
    const rel = normalizeRelacaoComercial(relacao_comercial);
    if (rel) row.relacao_comercial = rel;
    if (cep) row.cep = String(cep).trim();
    if (endereco) row.endereco = String(endereco).trim();
    if (complemento) row.complemento = String(complemento).trim();
    if (cidade) row.cidade = String(cidade).trim();
    if (estado) row.estado = String(estado).trim().toUpperCase();
    // Como conheceu a clínica (sem o SQL de origem, o banco recusa e a coluna sai sozinha).
    if (origem) row.origem = origem;
    if (origem_campanha) row.origem_campanha = String(origem_campanha).trim().slice(0, 120);
  }

  let attempt = { ...row };
  for (let i = 0; i < 16; i++) {
    const { data, error } = await supabase.from("clients").insert(attempt).select().single();
    if (!error) {
      setCache(getCacheKey(orgId), null);
      return data;
    }
    const next = stripClientAttempt(attempt, error);
    if (!next) throwClientWrite(error, "Não foi possível salvar o cliente");
    attempt = next;
  }
  throw new Error("Não foi possível salvar o cliente");
}

/**
 * Upload da foto do cliente (Storage client-photos).
 * Caminho: org_id/client_id/avatar.ext
 * Retorna path interno (bucket privado) e URL assinada para preview imediato.
 */
export async function uploadClientPhoto(orgId, clientId, file) {
  if (!orgId || !clientId || !file) throw new Error("Dados inválidos para upload");
  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const path = `${orgId}/${clientId}/avatar.${ext}`;

  const { error } = await supabase.storage
    .from("client-photos")
    .upload(path, file, { upsert: true });

  if (error) throw error;
  const url = await signedStorageUrl("client-photos", path);
  return { path, url: url || null };
}

/* =========================
   UPDATE
========================= */

function stripUnknownClientCols(row, message) {
  const msg = String(message || "").toLowerCase();
  const next = { ...row };
  let changed = false;
  if (msg.includes("relacao_comercial") && "relacao_comercial" in next) {
    delete next.relacao_comercial;
    changed = true;
  }
  for (const k of ["cep", "endereco", "cidade", "estado", "complemento"]) {
    if (k in next && (msg.includes(k) || (msg.includes("column") && msg.includes("does not exist")))) {
      delete next[k];
      changed = true;
    }
  }
  return changed ? next : null;
}

function stripClientAttempt(attempt, error) {
  const parsed = stripUnknownColumn(attempt, error, { immutable: ["id", "org_id", "name"] });
  if (parsed) return parsed;
  return stripUnknownClientCols(attempt, error?.message);
}

function throwClientWrite(error, fallback) {
  const code = String(error?.code || "");
  if (code === "PGRST116") {
    throw new Error("Não foi possível salvar o cliente. Confira se você tem permissão nesta clínica.");
  }
  throw new Error(userFacingError(error, fallback));
}

export async function updateClient(clientId, updates) {
  if (!clientId) throw new Error("Cliente inválido");
  const orgId = getOrgOrThrow();

  let attempt = { ...updates, updated_at: new Date().toISOString() };
  for (let i = 0; i < 16; i++) {
    const { data, error } = await supabase
      .from("clients")
      .update(attempt)
      .eq("id", clientId)
      .eq("org_id", orgId)
      .select()
      .single();
    if (!error) {
      setCache(getCacheKey(orgId), null);
      return data;
    }
    const next = stripClientAttempt(attempt, error);
    if (!next) throwClientWrite(error, "Não foi possível atualizar o cliente");
    attempt = next;
  }
  throw new Error("Não foi possível atualizar o cliente");
}

/**
 * Transição de estado (evento registrado separadamente pelo caller)
 */
export async function updateClientState(clientId, newState) {
  const allowed = [
    "pre_cadastro",
    "em_acompanhamento",
    "pausado",
    "alta",
    "arquivado",
  ];
  if (!allowed.includes(newState)) throw new Error("Estado inválido");
  return updateClient(clientId, {
    state: newState,
    status: newState === "arquivado" ? "archived" : "active",
  });
}

/* =========================
   ARCHIVE
========================= */

export async function archiveClient(clientId) {
  return updateClientState(clientId, "arquivado");
}

export async function applyRelacaoComercial(clientId, atual, evento) {
  const next = (await import("../utils/cliente-relacao.js")).nextRelacaoComercial(atual, evento);
  if (!next || next === normalizeRelacaoComercial(atual)) return null;
  try {
    return await updateClient(clientId, { relacao_comercial: next });
  } catch {
    return null;
  }
}

/* =========================
   PORTAL DO CLIENTE (link para completar cadastro)
========================= */

/**
 * Cria sessão (link) para o cliente acessar o portal e completar o cadastro.
 * Usa a API do servidor (/api/create-portal-session). Base da API vem de getApiBase() (em localhost = porta 3000).
 * @returns {{ token: string, url: string }}
 */
export async function createClientPortalSession(clientId) {
  const orgId = getOrgOrThrow();
  if (!clientId) throw new Error("Cliente inválido");

  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Faça login para gerar o link");

  const res = await apiFetch("/api/create-portal-session", {
    method: "POST",
    json: { org_id: orgId, client_id: clientId },
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) {
      const base = getApiBase();
      const healthRes = await fetch(`${base}/api/health`).catch(() => null);
      if (healthRes?.ok) {
        // Detalhe técnico só no console; a clínica vê o que fazer.
        console.warn("[PORTAL] /api/create-portal-session respondeu 404 com o servidor no ar", json);
        throw new Error(json.error === "Cliente não encontrado" ? "Paciente não encontrada nesta clínica. Recarregue a página e tente de novo." : "Não foi possível gerar o link agora. Tente de novo em instantes; se continuar, fale com o suporte.");
      }
      console.warn("[PORTAL] servidor da API não respondeu em", base);
      throw new Error("O servidor não respondeu. Confira a internet e tente de novo em instantes.");
    }
    throw new Error(json.error || "Não foi possível gerar o link");
  }

  return { token: json.token, url: json.url };
}
