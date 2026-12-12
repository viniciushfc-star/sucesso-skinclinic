/**
 * Autorização de uso da imagem (equipe). Separada do prontuário.
 * Só lê e insere: o histórico nunca é alterado. Revogar = registro novo "só prontuário".
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { VERSAO_CONSENTIMENTO_IMAGEM, nivelValido } from "../utils/fotos-padronizadas.js";

export const SQL_FOTOS_PADRONIZADAS = "supabase/supabase-fotos-padronizadas-colar.sql";

export function faltaTabelaConsentimentoImagem(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  return code === "42P01" || code === "PGRST205" || /consentimentos_imagem|does not exist|schema cache/i.test(msg);
}

/** Histórico da paciente, do mais novo para o mais antigo. Sem a tabela: lista vazia + aviso. */
export async function listarConsentimentosImagem(clientId) {
  const orgId = getActiveOrg();
  if (!orgId || !clientId) return { historico: [], semTabela: false };
  const { data, error } = await supabase
    .from("consentimentos_imagem")
    .select("id, nivel, acao, origem, texto_versao, assinado_nome, assinatura_img, registrado_por_nome, created_at")
    .eq("org_id", orgId)
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    if (faltaTabelaConsentimentoImagem(error)) return { historico: [], semTabela: true };
    throw error;
  }
  return { historico: data ?? [], semTabela: false };
}

/**
 * Registra a autorização colhida na clínica (tablet ou papel).
 * @param {{ clientId: string, nivel: string, assinadoNome?: string, assinaturaImg?: string, textoHash?: string }} p
 */
export async function registrarConsentimentoImagem({ clientId, nivel, assinadoNome = "", assinaturaImg = "", textoHash = "" }) {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  if (!clientId || !nivelValido(nivel)) throw new Error("Escolha uma opção de uso da imagem.");
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user?.id) throw new Error("Entre de novo para registrar.");
  const nomeEquipe = user.user_metadata?.full_name || user.user_metadata?.name || user.email || "";
  const row = {
    org_id: orgId,
    client_id: clientId,
    nivel,
    acao: nivel === "prontuario" ? "revogou" : "autorizou",
    origem: "clinica",
    texto_versao: VERSAO_CONSENTIMENTO_IMAGEM,
    texto_hash: textoHash || null,
    assinado_nome: String(assinadoNome || "").trim() || null,
    assinatura_img: String(assinaturaImg || "").startsWith("data:image/png;base64,") ? assinaturaImg : null,
    registrado_por: user.id,
    registrado_por_nome: nomeEquipe,
    user_agent: typeof navigator !== "undefined" ? String(navigator.userAgent || "").slice(0, 400) : null,
  };
  const { data, error } = await supabase.from("consentimentos_imagem").insert(row).select().single();
  if (error) {
    if (faltaTabelaConsentimentoImagem(error)) {
      throw new Error(`Rode o SQL ${SQL_FOTOS_PADRONIZADAS} para registrar a autorização de imagem.`);
    }
    throw error;
  }
  return data;
}
