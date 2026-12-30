/** Quem abriu a ficha de cada paciente (vai para a Auditoria). */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { audit } from "./audit.service.js";

export const ACAO_FICHA_ABERTA = "ficha.abriu";
const INTERVALO = 30 * 60_000;

/** Uma anotação por pessoa e paciente a cada 30 minutos. Nunca atrapalha a tela. */
export async function anotarFichaAberta(clientId) {
  try {
    const { data } = await supabase.auth.getSession();
    const eu = data?.session?.user?.id;
    if (!clientId || !eu) return;
    const chave = `ficha_aberta:${eu}:${clientId}`;
    if (Date.now() - Number(sessionStorage.getItem(chave) || 0) < INTERVALO) return;
    sessionStorage.setItem(chave, String(Date.now()));
    await audit({ action: ACAO_FICHA_ABERTA, tableName: "clients", recordId: clientId, permissionUsed: "clientes:view" });
  } catch (_) {}
}

export async function quemAbriuFicha(clientId) {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("user_email, created_at")
    .eq("org_id", getActiveOrg())
    .eq("action", ACAO_FICHA_ABERTA)
    .eq("record_id", clientId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data || [];
}
