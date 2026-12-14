/**
 * WhatsApp da clínica (número oficial na Meta).
 * GET  /api/whatsapp-conexao?org=   → situação (sem a chave), uso do mês e limite
 * POST /api/whatsapp-conexao        → { acao: "salvar" | "embutido" | "teste" | "modelos" | "atualizar" | "desligar" }
 * Só gestor (team:permissions). A chave de acesso é cifrada e nunca volta ao navegador.
 */
import { getAdminClient, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import {
  LIMITE_MENSAL_PADRAO,
  cifrarToken,
  conferirNumero,
  criarModelos,
  decifrarToken,
  enviarMensagem,
  inicioDoMes,
  inscreverApp,
  mensagemTeste,
  statusModelos,
  telefoneMeta,
} from "../lib/whatsapp-clinica.js";
import { concluirCadastroEmbutido, configPublica } from "../lib/whatsapp-embedded.js";
import { painelEconomia } from "../lib/whatsapp-economia.js";

const SQL = "supabase/supabase-whatsapp-clinica-colar.sql";

function semTabela(error) {
  return /whatsapp_conexoes|schema cache|does not exist|42P01|PGRST205/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

/** Situação para a tela: nunca inclui a chave. */
export function situacaoPublica(c, usadasNoMes = 0, env = process.env) {
  const cadastro_embutido = configPublica(env);
  if (!c) return { conectado: false, usadas_no_mes: usadasNoMes, limite_mensal: LIMITE_MENSAL_PADRAO, cadastro_embutido };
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
    origem: c.origem || "manual",
    recebe_mensagens: !!c.inscrito_mensagens,
    cadastro_embutido,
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

/** Inscreve o app na conta (para o robô receber mensagens) e anota se deu certo. Nunca derruba o salvar. */
async function marcarInscricao(admin, orgId, wabaId, token) {
  if (!wabaId) return;
  try {
    const r = await inscreverApp({ wabaId, token });
    await admin.from("whatsapp_conexoes").update({ inscrito_mensagens: !!r.ok, origem: "manual" }).eq("org_id", orgId);
  } catch (e) {
    console.warn("[whatsapp-conexao] inscrever", e?.message || e);
  }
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
      let economia = null;
      try {
        economia = await painelEconomia(admin, { orgId });
      } catch (_) {}
      return res.status(200).json({ ...situacaoPublica(data, await usoDoMes(admin, orgId)), economia });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });

    const acao = String(req.body?.acao || "");

    if (acao === "salvar") {
      const phoneNumberId = String(req.body?.phone_number_id || "").replace(/\D/g, "");
      const wabaId = String(req.body?.waba_id || "").replace(/\D/g, "");
      const token = String(req.body?.token || "").trim();
      if (!phoneNumberId || !token) return res.status(400).json({ error: "Informe o ID do número e a chave de acesso." });
      const conf = await conferirNumero({ phoneNumberId, token });
      if (!conf.ok) return res.status(400).json({ error: conf.erro });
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
      await marcarInscricao(admin, orgId, wabaId, token);
      const { data } = await ler();
      return res.status(200).json(situacaoPublica(data, await usoDoMes(admin, orgId)));
    }

    if (acao === "embutido") {
      let r;
      try {
        r = await concluirCadastroEmbutido({ code: req.body?.code, phone_number_id: req.body?.phone_number_id, waba_id: req.body?.waba_id });
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
      const conf = await conferirNumero({ phoneNumberId: r.phone_number_id, token: r.token });
      let cifrado;
      try {
        cifrado = cifrarToken(r.token);
      } catch {
        return res.status(500).json({ error: "O servidor ainda não está pronto para guardar a chave (falta WHATSAPP_TOKEN_KEY na Vercel)." });
      }
      const { error } = await admin.from("whatsapp_conexoes").upsert(
        {
          org_id: orgId,
          phone_number_id: r.phone_number_id,
          waba_id: r.waba_id,
          token_cifrado: cifrado,
          pin_cifrado: r.pin ? cifrarToken(r.pin) : null,
          display_phone: conf.ok ? conf.display_phone : null,
          verified_name: conf.ok ? conf.verified_name : null,
          origem: "embutido",
          inscrito_mensagens: true,
          ativo: true,
          conectado_por: auth.user.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "org_id" }
      );
      if (error) {
        if (semTabela(error)) return res.status(400).json({ error: `Rode ${SQL} e supabase/supabase-whatsapp-assistente-colar.sql no Supabase primeiro.` });
        throw error;
      }
      const { data } = await ler();
      return res.status(200).json({ ...situacaoPublica(data, await usoDoMes(admin, orgId)), aviso: r.registrado ? "" : "O número foi conectado, mas a Meta ainda não terminou o registro. Se o teste falhar, confira o número no Gerenciador do WhatsApp." });
    }

    const { data: c, error: errLer } = await ler();
    if (errLer) throw errLer;
    if (!c) return res.status(400).json({ error: "Conecte o número da clínica primeiro." });

    if (acao === "teste") {
      const para = telefoneMeta(req.body?.para);
      if (!para) return res.status(400).json({ error: "Digite um celular com DDD para receber o teste." });
      const r = await enviarMensagem({ phoneNumberId: c.phone_number_id, token: decifrarToken(c.token_cifrado), corpo: mensagemTeste(para) });
      if (!r.sent) return res.status(400).json({ error: r.detail || "A Meta não entregou o teste." });
      return res.status(200).json({ ok: true, aviso: "Teste enviado. Confira o WhatsApp do celular informado (chega uma mensagem “Hello World” da Meta)." });
    }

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
