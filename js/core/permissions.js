import { getRole } 
from "../services/permissions.service.js";

import { supabase } 
from "./supabase.js";

import { getActiveOrg } 
from "./org.js";

import { ROLE_PERMISSIONS, normalizeRole } 
from "./permissions.map.js";



function log(type, msg, data = null) {
 console[type](`[PERMISSIONS] ${msg}`, data || "");
}


/* =========================
   APLICAR PERMISSÕES UI
========================= */

export async function applyPermissions() {
 try {

  const role = await getRole();

  if (!role) {
   log("warn", "Role não encontrada");
   return;
  }

  log("info", "Aplicando role", role);

  /* Configurações: dono da clínica é master (legado: admin) */
  const isOwner = role === "master" || role === "admin";
  if (!isOwner) {
   document
    .querySelectorAll(".admin-only")
    .forEach(el => el.remove());
  }

  /* VISUALIZADOR */
  if (role === "viewer") {
   document
    .querySelectorAll(
     "button:not(.allow-viewer)"
    )
    .forEach(btn => {
     btn.disabled = true;
     btn.classList.add("disabled");
    });
  }

 } catch (err) {

  log("error", "Erro permissions", err);

 }
}

/* =========================
   SPA HELPER
========================= */

/* =========================
   CheckPermission
========================= */

let skipOverridesTable = false;

/*
 * Memória curta das checagens: a ficha da paciente chegava a fazer ~29 checagens
 * seguidas, 4 consultas cada, em fila (uns 8 s). Agora a resposta vale 60 s por
 * clínica + usuário + permissão, e chamadas iguais ao mesmo tempo dividem a mesma busca.
 */
const PERM_TTL_MS = 60 * 1000;
const permCache = new Map();

const papelCache = new Map();

/** Limpa a memória (troca de clínica, mudança de papel ou de permissões). */
/** Dona da clínica (master; legado admin): é quem vê Configurações. */
export async function ehDonaDaClinica() {
  try {
    const role = await getRole();
    return role === "master" || role === "admin";
  } catch (_) {
    return false;
  }
}

export function invalidatePermissionCache() {
  permCache.clear();
  papelCache.clear();
  excecoesCache.clear();
}

async function papelNaClinica(orgId, userId) {
  const chave = `${orgId}|${userId}`;
  const salvo = papelCache.get(chave);
  if (salvo && Date.now() - salvo.em < PERM_TTL_MS) return salvo.valor;
  const busca = supabase
    .from("organization_users")
    .select("role")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .maybeSingle()
    .then(({ data, error }) => {
      const valor = error || !data ? null : data.role;
      if (valor) papelCache.set(chave, { valor, em: Date.now() });
      else papelCache.delete(chave);
      return valor;
    });
  papelCache.set(chave, { valor: busca, em: Date.now() });
  return busca;
}

const excecoesCache = new Map();

/** Todas as exceções (organization_user_permissions) da pessoa na clínica, numa busca só; vale 60 s. */
function excecoesDaPessoa(orgId, userId) {
  if (skipOverridesTable) return Promise.resolve(null);
  const chave = `${orgId}|${userId}`;
  const salvo = excecoesCache.get(chave);
  if (salvo && Date.now() - salvo.em < PERM_TTL_MS) return Promise.resolve(salvo.valor);
  const busca = supabase
    .from("organization_user_permissions")
    .select("permission, allowed")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .then(({ data, error }) => {
      if (error) {
        skipOverridesTable = true;
        excecoesCache.delete(chave);
        return null;
      }
      const mapa = new Map((data || []).map((r) => [r.permission, { allowed: r.allowed }]));
      excecoesCache.set(chave, { valor: mapa, em: Date.now() });
      return mapa;
    })
    .catch(() => {
      skipOverridesTable = true;
      excecoesCache.delete(chave);
      return null;
    });
  excecoesCache.set(chave, { valor: busca, em: Date.now() });
  return busca;
}

export async function checkPermission(permission) {
  const orgId = getActiveOrg();
  if (!orgId) {
    console.warn("[PERMISSIONS] Org ativa não definida");
    return false;
  }
  // Sessão local (sem ida ao servidor); a checagem de verdade é no banco (RLS) e na API.
  const { data: sess } = await supabase.auth.getSession();
  const userId = sess?.session?.user?.id;
  if (!userId) return false;

  const chave = `${orgId}|${userId}|${permission}`;
  const salvo = permCache.get(chave);
  if (salvo && Date.now() - salvo.em < PERM_TTL_MS) return salvo.valor;

  const busca = checarPermissaoNoBanco(permission, orgId, userId)
    .then((valor) => {
      permCache.set(chave, { valor, em: Date.now() });
      return valor;
    })
    .catch((err) => {
      permCache.delete(chave);
      throw err;
    });
  permCache.set(chave, { valor: busca, em: Date.now() });
  return busca;
}

async function checarPermissaoNoBanco(permission, orgId, userId) {
  const user = { id: userId };

  if (!user) {
    return false;
  }

  // 3️⃣ override explícito (opcional – tabela pode não existir no projeto).
  // Uma busca só traz todas as exceções da pessoa nesta clínica (antes era uma por permissão,
  // ~19 em fila ao abrir o app; tour no navegador de 13/12/2026).
  let override = null;
  const excecoes = await excecoesDaPessoa(orgId, user.id);
  if (excecoes) {
    override = excecoes.get(permission) ?? null;
    // Compatibilidade: auditoria:view / auditoria:acknowledge aceitam override de logs:view / logs:acknowledge
    if (!override && (permission === "auditoria:view" || permission === "auditoria:acknowledge")) {
      override = excecoes.get(permission === "auditoria:view" ? "logs:view" : "logs:acknowledge") ?? null;
    }
  }

  if (override) {
    return override.allowed === true;
  }

  // 4️⃣ role técnico do usuário na org (uma busca por minuto, não uma por permissão)
  const papel = await papelNaClinica(orgId, user.id);
  if (!papel) {
    return false;
  }

  const role = normalizeRole(papel);

  // 5️⃣ master tem acesso total
  if (role === "master") {
    return true;
  }

  // 6️⃣ verifica permissões do role
  const allowed = ROLE_PERMISSIONS[role] || [];

  return allowed.includes(permission);
}