/**
 * WhatsApp da clínica (número oficial na Meta).
 * GET  /api/whatsapp-conexao?org=   → situação (sem a chave), uso do mês e limite
 * POST /api/whatsapp-conexao        → { acao: "salvar" | "modelos" | "atualizar" | "desligar" }
 * Só gestor (team:permissions). A chave de acesso é cifrada e nunca volta ao navegador.
 */
import { getAdminClient, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import {
  LIMITE_MENSAL_PADRAO,
  cifrarToken,
  conferirNumero,
  criarModelos,
  decifrarToken,
  inicioDoMes,
  statusModelos,
} from "../lib/whatsapp-clinica.js";

const SQL = "supabase/supabase-whatsapp-clinica-colar.sql";

function semTabela(error) {
  return /whatsapp_conexoes|schema cache|does not exist|42P01|PGRST205/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

/** Situação para a tela: nunca inclui a chave. */
export function situacaoPublica(c, usadasNoMes = 0) {
  if (!c) return { conectado: false, usadas_no_mes: usadasNoMes, limite_mensal: LIMITE_MENSAL_PADRAO };
  return {
    conectado: true,
    ativo: !!c.ativo,
    display_phone: c.display_phone || "",
    verified_name: c.verified_name || "",
    tem_waba: !!c.waba_id,
    modelos: c.modelos_status || {},
    limite_mensal: Number(c.limite_mensal) || LIMITE_MENSAL_PADRAO,
    usadas_no_mes: usadasNoMes,
    atualizado_em: c.updated_at || null,
  };
}

async function usoDoMes(admin, orgId) {
  const { count } = await admin
    .from("whatsapp_logs")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .eq("status", "enviado")
    .ilike("channel", "%whatsapp%")
    .gte("created_at", inicioDoMes());
  return count || 0;
}

export default async function whatsappConexao(req, res) {
  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "team:permissions" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  const orgId = auth.orgId;
  const admin = getAdminClient();
  const ler = () => admin.from("whatsapp_conexoes").select("*").eq("org_id", orgId).maybeSingle();

  try {
    if (req.method === "GET") {
      const { data, error } = await ler();
      if (error) {
        if (semTabela(error)) return res.status(200).json({ conectado: false, precisa_sql: SQL });
        throw error;
      }
      return res.status(200).json(situacaoPublica(data, await usoDoMes(admin, orgId)));
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });

    const acao = String(req.body?.acao || "");

    if (acao === "salvar") {
      const phoneNumberId = String(req.body?.phone_number_id || "").replace(/\D/g, "");
      const wabaId = String(req.body?.waba_id || "").replace(/\D/g, "");
      const token = String(req.body?.token || "").trim();
      if (!phoneNumberId || !token) return res.status(400).json({ error: "Informe o ID do número e a chave de acesso." });
      const conf = await conferirNumero({ phoneNumberId, token });
      if (!conf.ok) return res.status(400).json({ error: `A Meta recusou: ${conf.erro}` });
      let cifrado;
      try {
        cifrado = cifrarToken(token);
      } catch (e) {
        return res.status(500).json({ error: "O servidor ainda não está pronto para guardar a chave (falta WHATSAPP_TOKEN_KEY na Vercel)." });
      }
      const row = {
        org_id: orgId,
        phone_number_id: phoneNumberId,
        waba_id: wabaId || null,
        token_cifrado: cifrado,
        display_phone: conf.display_phone,
        verified_name: conf.verified_name,
        ativo: true,
        conectado_por: auth.user.id,
        updated_at: new Date().toISOString(),
      };
      const { error } = await admin.from("whatsapp_conexoes").upsert(row, { onConflict: "org_id" });
      if (error) {
        if (semTabela(error)) return res.status(400).json({ error: `Rode ${SQL} no Supabase primeiro.` });
        throw error;
      }
      const { data } = await ler();
      return res.status(200).json(situacaoPublica(data, await usoDoMes(admin, orgId)));
    }

    const { data: c, error: errLer } = await ler();
    if (errLer) throw errLer;
    if (!c) return res.status(400).json({ error: "Conecte o número da clínica primeiro." });

    if (acao === "modelos" || acao === "atualizar") {
      if (!c.waba_id) return res.status(400).json({ error: "Informe o ID da conta do WhatsApp Business (WABA) para criar os modelos." });
      const token = decifrarToken(c.token_cifrado);
      if (acao === "modelos") {
        const baseUrl = (process.env.BASE_URL || "https://skinclinic-one.vercel.app").replace(/\/$/, "");
        await criarModelos({ wabaId: c.waba_id, token, baseUrl });
      }
      const st = await statusModelos({ wabaId: c.waba_id, token });
      if (!st.ok) return res.status(400).json({ error: st.erro });
      await admin.from("whatsapp_conexoes").update({ modelos_status: st.status, updated_at: new Date().toISOString() }).eq("org_id", orgId);
      const { data } = await ler();
      return res.status(200).json(situacaoPublica(data, await usoDoMes(admin, orgId)));
    }

    if (acao === "desligar" || acao === "ligar") {
      await admin.from("whatsapp_conexoes").update({ ativo: acao === "ligar", updated_at: new Date().toISOString() }).eq("org_id", orgId);
      const { data } = await ler();
      return res.status(200).json(situacaoPublica(data, await usoDoMes(admin, orgId)));
    }

    return res.status(400).json({ error: "Ação desconhecida." });
  } catch (e) {
    console.error("[whatsapp-conexao]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
