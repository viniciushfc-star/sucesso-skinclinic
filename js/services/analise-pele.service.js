/**
 * Análise de Pele por IA (MVP) — serviço para o dashboard (clínica).
 * Listar pendentes, obter uma, validar, incorporar à Anamnese (função Pele).
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { listFuncoes, createRegistro } from "./anamnesis.service.js";
import { conteudoAnamneseDaAnalise } from "../utils/analise-pele-storage.js";

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/** Lista análises da org; por padrão só pending_validation. */
export async function listAnalisesPele(status = "pending_validation") {
  const orgId = getOrgOrThrow();
  let q = withOrg(
    supabase
      .from("analise_pele")
      .select("id, client_id, imagens, respostas, ia_preliminar, status, validado_em, created_at, clients(name)")
      .order("created_at", { ascending: false })
  );
  // Bancos antigos gravam a análise nova como "pendente"; sem isto ela nunca aparece para validar.
  if (status === "pending_validation") q = q.in("status", ["pending_validation", "pendente"]);
  else if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) throw error;
  return data ?? [];
}

/** Lista análises de pele de um cliente (para contexto em Skincare, etc.). Mais recentes primeiro. */
export async function listAnalisesPeleByClient(clientId) {
  if (!clientId) return [];
  const orgId = getOrgOrThrow();
  const { data, error } = await withOrg(
    supabase
      .from("analise_pele")
      .select("id, texto_validado, status, created_at")
      .eq("org_id", orgId)
      .eq("client_id", clientId)
      .order("created_at", { ascending: false })
  );
  if (error) throw error;
  return data ?? [];
}

/** Retorna uma análise por id (com cliente). */
export async function getAnalisePeleById(id) {
  const orgId = getOrgOrThrow();
  const { data, error } = await withOrg(
    supabase
      .from("analise_pele")
      .select("*, clients(id, name, phone, email)")
      .eq("id", id)
      .single()
  );
  if (error) throw error;
  return data;
}

/** Marca análise como validada (texto_validado opcional). */
export async function validarAnalisePele(id, textoValidado = null) {
  const orgId = getOrgOrThrow();
  const { data: user } = await supabase.auth.getUser();
  const { data, error } = await withOrg(
    supabase
      .from("analise_pele")
      .update({
        status: "validated",
        texto_validado: textoValidado && textoValidado.trim() ? textoValidado.trim() : null,
        validado_por: user?.user?.id || null,
        validado_em: new Date().toISOString(),
      })
      .eq("id", id)
      .select()
      .single()
  );
  if (error) throw error;
  return data;
}

/** Incorpora análise validada à Anamnese (função Pele) e marca status = incorporated. */
export async function incorporarAnalisePeleNaAnamnese(id) {
  const analise = await getAnalisePeleById(id);
  if (!analise || analise.status !== "validated") {
    throw new Error("Análise não encontrada ou ainda não validada.");
  }
  const orgId = getOrgOrThrow();
  const funcoes = await listFuncoes();
  const pele = funcoes.find((f) => f.slug === "rosto_pele");
  if (!pele) throw new Error("Função Pele (rosto_pele) não encontrada na anamnese. Cadastre as funções padrão.");
  const { data: user } = await supabase.auth.getUser();
  const conteudo = conteudoAnamneseDaAnalise(analise);
  const registro = await createRegistro({
    clientId: analise.client_id,
    funcaoId: pele.id,
    conteudo,
    ficha: analise.respostas && typeof analise.respostas === "object" ? analise.respostas : {},
    fotos: Array.isArray(analise.imagens) ? analise.imagens : [],
    conduta_tratamento: null,
    agendaId: null,
    authorId: user?.user?.id || null,
  });
  const { data, error } = await withOrg(
    supabase
      .from("analise_pele")
      .update({ status: "incorporated", anamnesis_registro_id: registro.id })
      .eq("id", id)
      .select()
      .single()
  );
  if (error) throw error;
  return data;
}

/* ===== Liberação da análise pela clínica (controle de custo da IA) ===== */

export const SQL_LIBERACAO_ANALISE = "supabase/supabase-analise-liberacao-colar.sql";

function erroLiberacao(error) {
  const msg = String(error?.message || "");
  if (String(error?.code) === "42P01" || String(error?.code) === "PGRST205" || /analise_pele_liberacoes|schema cache/i.test(msg)) {
    return new Error(`Liberação de análise ainda não está ativa no banco. Rode o SQL ${SQL_LIBERACAO_ANALISE} no Supabase.`);
  }
  return new Error(msg || "Não foi possível concluir. Tente de novo.");
}

/** Liberações ainda não usadas por esta paciente. */
export async function contarLiberacoesPendentes(clientId) {
  if (!clientId) return 0;
  const { count, error } = await withOrg(
    supabase
      .from("analise_pele_liberacoes")
      .select("id", { count: "exact", head: true })
      .eq("client_id", clientId)
      .is("usada_em", null)
      .is("cancelada_em", null)
  );
  if (error) throw erroLiberacao(error);
  return count || 0;
}

/** Libera uma análise de pele pelo portal (vale um envio). */
export async function liberarAnalise(clientId) {
  const orgId = getOrgOrThrow();
  const { error } = await supabase.from("analise_pele_liberacoes").insert({ org_id: orgId, client_id: clientId });
  if (error) throw erroLiberacao(error);
}

/** Cancela a liberação mais antiga ainda não usada. */
export async function cancelarLiberacao(clientId) {
  const { data, error } = await withOrg(
    supabase
      .from("analise_pele_liberacoes")
      .select("id")
      .eq("client_id", clientId)
      .is("usada_em", null)
      .is("cancelada_em", null)
      .order("created_at")
      .limit(1)
  );
  if (error) throw erroLiberacao(error);
  const id = data?.[0]?.id;
  if (!id) return false;
  const up = await withOrg(supabase.from("analise_pele_liberacoes").update({ cancelada_em: new Date().toISOString() }).eq("id", id));
  if (up.error) throw erroLiberacao(up.error);
  return true;
}
