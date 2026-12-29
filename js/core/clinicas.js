/**
 * Quem está em mais de uma clínica: listar, trocar e respeitar a última escolha.
 * Trocar recarrega a página inteira: permissões, menus e tudo o que estava na memória nascem de novo.
 */
import { supabase } from "./supabase.js";
import { ORG_KEY, getActiveOrg, getOrgDestaAba, loadUserOrganizations, lembrarEscolha, setActiveOrg } from "./org.js";
import { carregarRegiaoClinica } from "../services/regiao-clinica.service.js";

/** Clínicas da pessoa, com nome, logo e função nela. Em ordem alfabética, sem repetir. */
export async function listarMinhasClinicas() {
  const vinculos = await loadUserOrganizations();
  const papel = new Map(vinculos.filter((v) => v?.org_id).map((v) => [v.org_id, v.role]));
  if (!papel.size) return [];
  const { data, error } = await supabase.from("organizations").select("id, name, logo_url").in("id", [...papel.keys()]);
  if (error) throw error;
  return (data || [])
    .map((o) => ({ id: o.id, nome: String(o.name || "").trim() || "Clínica", logo_url: o.logo_url || "", papel: papel.get(o.id) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/** Tudo o que as telas da equipe deixam na aba (paciente aberta, busca, horário…). O portal da paciente fica de fora. */
export function limparEstadoDaClinica() {
  try {
    for (const chave of Object.keys(sessionStorage)) {
      if (!/^(client_portal_|portal_)/.test(chave)) sessionStorage.removeItem(chave);
    }
  } catch (_) {}
}

function recarregarEmHoje() {
  const aqui = window.location.pathname;
  if (/\/dashboard(\.html)?$/.test(aqui)) {
    window.history.replaceState({}, "", "#dashboard");
    window.location.reload();
  } else {
    window.location.replace("/dashboard.html");
  }
}

/** Passa para outra clínica da pessoa e lembra a escolha para os próximos acessos. */
export async function trocarDeClinica(orgId, { recarregar = recarregarEmHoje } = {}) {
  const vinculos = await loadUserOrganizations();
  if (!orgId || !vinculos.some((v) => v.org_id === orgId)) {
    throw new Error("Não foi possível abrir esta clínica. Tente de novo.");
  }
  await carregarRegiaoClinica(orgId).catch(() => null);
  const { data } = await supabase.auth.getSession();
  limparEstadoDaClinica();
  setActiveOrg(orgId);
  lembrarEscolha(data?.session?.user?.id, orgId);
  recarregar();
}

/**
 * A clínica ativa vale para o navegador todo. Se ela mudar em outra aba, esta aba ainda mostraria
 * a clínica anterior e gravaria na nova: recarrega na hora.
 */
export function vigiarTrocaEmOutraAba({ recarregar = recarregarEmHoje } = {}) {
  const conferir = (nova) => {
    const daqui = getOrgDestaAba();
    if (!nova || !daqui || nova === daqui) return;
    limparEstadoDaClinica();
    recarregar();
  };
  window.addEventListener("storage", (e) => {
    if (e.key === ORG_KEY) conferir(e.newValue);
  });
  // Página que volta "congelada" pelo botão Voltar não recebe o aviso acima.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) conferir(getActiveOrg());
  });
}
