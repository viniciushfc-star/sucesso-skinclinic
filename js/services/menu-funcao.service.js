/**
 * Escolha da dona: quais itens aparecem no menu enxuto de cada função.
 * Tabela organization_menu_funcao (script supabase/supabase-menu-por-funcao-colar.sql):
 * toda a equipe lê; só a dona grava (RLS).
 * Sem a tabela, vale o padrão de js/utils/menu-funcao.js.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { avisoConfiguracao } from "../core/errors.js";
import { normalizarEscolha } from "../utils/menu-funcao.js";

const memoria = new Map();

/** Escolha salva da clínica ativa ({} = padrão). Nunca lança erro. */
export async function carregarEscolhaMenu({ recarregar = false } = {}) {
  const orgId = getActiveOrg();
  if (!orgId) return {};
  if (!recarregar && memoria.has(orgId)) return memoria.get(orgId);
  const busca = supabase
    .from("organization_menu_funcao")
    .select("escolha")
    .eq("org_id", orgId)
    .maybeSingle()
    .then(({ data, error }) => {
      if (error) {
        memoria.delete(orgId);
        return {};
      }
      return normalizarEscolha(data?.escolha);
    })
    .catch(() => {
      memoria.delete(orgId);
      return {};
    });
  memoria.set(orgId, busca);
  return busca;
}

/** Grava a escolha (só a dona consegue: o banco recusa os demais). */
export async function salvarEscolhaMenu(escolha) {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  const limpa = normalizarEscolha(escolha);
  const { data: sess } = await supabase.auth.getSession();
  const { error } = await supabase
    .from("organization_menu_funcao")
    .upsert(
      { org_id: orgId, escolha: limpa, updated_at: new Date().toISOString(), updated_by: sess?.session?.user?.id || null },
      { onConflict: "org_id" }
    );
  if (error) {
    if (/organization_menu_funcao|relation|does not exist|schema cache/i.test(error.message || "")) {
      throw new Error(avisoConfiguracao(error.message));
    }
    throw error;
  }
  memoria.set(orgId, Promise.resolve(limpa));
  return limpa;
}

export function esquecerEscolhaMenu() {
  memoria.clear();
}
