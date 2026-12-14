/**
 * Economia no WhatsApp oficial (servidor): janela de 24h, registro de cada envio
 * (grátis ou pago) e o cartão do mês. Banco sem o SQL novo não quebra nada:
 * a janela conta como fechada e o registro é ignorado.
 * SQL: supabase/supabase-whatsapp-economia-colar.sql
 */
import { inicioDoMes } from "./whatsapp-clinica.js";
import { janelaAberta, registroEnvio, resumoEconomia, variantesTelefone } from "../js/utils/whatsapp-economia.js";
import { CAMPANHAS_CONFIG_PADRAO } from "../js/utils/campanhas.js";

export const SQL_ECONOMIA = "supabase/supabase-whatsapp-economia-colar.sql";

/** Guarda quando a paciente escreveu (abre a janela de 24h grátis). */
export async function marcarMensagemDaPaciente(admin, { orgId, telefone, quando = new Date() }) {
  try {
    const iso = new Date(quando).toISOString();
    await admin.from("whatsapp_conversas").update({ ultima_msg_paciente_em: iso }).eq("org_id", orgId).in("telefone", variantesTelefone(telefone));
  } catch (_) {
    /* sem a coluna: segue sem a janela */
  }
}

/** A paciente com este telefone escreveu há menos de 24h? */
export async function janelaDaPaciente(admin, { orgId, telefone, agora = new Date() }) {
  const tels = variantesTelefone(telefone);
  if (!tels.length) return false;
  try {
    const { data, error } = await admin.from("whatsapp_conversas").select("telefone, ultima_msg_paciente_em").eq("org_id", orgId).in("telefone", tels);
    if (error) return false;
    return (data || []).some((c) => janelaAberta(c.ultima_msg_paciente_em, agora));
  } catch (_) {
    return false;
  }
}

/** Registra um envio (portal, WhatsApp grátis ou pago). Nunca derruba o envio. */
export async function registrarEnvio(admin, dados) {
  try {
    await admin.from("envios_canal").insert(registroEnvio(dados));
  } catch (_) {}
}

/** Quantas pacientes têm os avisos do portal ligados (pelo menos um aparelho). */
async function pacientesComPortal(admin, orgId) {
  try {
    const { data } = await admin.from("portal_push_inscricoes").select("client_id").eq("org_id", orgId).limit(50000);
    return new Set((data || []).map((x) => x.client_id)).size;
  } catch (_) {
    return 0;
  }
}

/** Cartão "Economia no WhatsApp" do mês. */
export async function painelEconomia(admin, { orgId, agora = new Date() }) {
  const { data: cfg } = await admin.from("campanhas_config").select("custo_whatsapp").eq("org_id", orgId).maybeSingle().then(
    (r) => r,
    () => ({ data: null }),
  );
  const custo = cfg?.custo_whatsapp != null ? Number(cfg.custo_whatsapp) : CAMPANHAS_CONFIG_PADRAO.custo_whatsapp;
  const { data: envios, error } = await admin.from("envios_canal").select("canal, gratis, tipo").eq("org_id", orgId).gte("created_at", inicioDoMes(agora)).limit(50000);
  const falta_sql = !!error && /envios_canal|schema cache|does not exist|42P01|PGRST205/i.test(`${error.code || ""} ${error.message || ""}`);
  return { ...resumoEconomia({ envios: error ? [] : envios || [], pacientesPortal: await pacientesComPortal(admin, orgId), custoPorMensagem: custo }), falta_sql: falta_sql ? SQL_ECONOMIA : null };
}
