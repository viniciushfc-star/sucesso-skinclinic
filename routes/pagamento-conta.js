/**
 * Conta de recebimento da clínica (Asaas): Pix e nota fiscal no CNPJ dela.
 * GET  /api/pagamento-conta?org=  → { pix_ligado, nfse_ligado, provedor, teste, conta:{ conectada, nome_conta, ... }, pode_criar }
 * POST /api/pagamento-conta { acao: "conectar_chave", api_key }
 *                           { acao: "criar_conta", dados:{...} }   (subconta pela conta do SkinClinic)
 *                           { acao: "webhook" }                    (refaz o aviso de pagamento)
 *                           { acao: "desligar" }
 * Ver: gestor/financeiro. Mudar: só gestor (team:permissions). A chave nunca volta ao navegador.
 */
import { getAdminClient, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { asaasSandbox, conferirChave, criarSubconta, registrarWebhook } from "../lib/asaas.js";
import { SQL_CONTA, contaDaClinica, linhaConta, salvarConta, semTabelaConta, situacaoConta } from "../lib/conta-pagamento.js";
import { provedorAtivo } from "../lib/pagamento-provedor.js";
import { nfseProvedorAtivo } from "../lib/nfse-provedor.js";

const baseUrl = () => (process.env.BASE_URL || "https://skinclinic-one.vercel.app").replace(/\/$/, "");

export function estadoLigacao(env = process.env) {
  const pix = provedorAtivo(env);
  const nfse = nfseProvedorAtivo(env);
  const usaAsaas = pix === "asaas" || nfse === "asaas";
  return {
    pix_ligado: !!pix,
    nfse_ligado: !!nfse,
    provedor: usaAsaas ? "asaas" : pix || nfse || null,
    teste: usaAsaas ? asaasSandbox(env) : pix === "simulado" || nfse === "simulado",
    pode_criar: usaAsaas && !!env.ASAAS_API_KEY,
    aviso_pronto: !!env.ASAAS_WEBHOOK_TOKEN,
  };
}

export default async function pagamentoConta(req, res) {
  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: req.method === "GET" ? "financeiro:manage" : "team:permissions" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  const admin = getAdminClient();
  const orgId = auth.orgId;
  const ligacao = estadoLigacao();
  const responder = async () => res.status(200).json({ ...ligacao, conta: situacaoConta(await linhaConta(admin, orgId)) });

  try {
    if (req.method === "GET") return await responder();
    if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });
    if (ligacao.provedor !== "asaas") return res.status(400).json({ error: "Os recebimentos pelo Asaas ainda não foram ligados no servidor." });

    const acao = String(req.body?.acao || "");
    const ambiente = ligacao.teste ? "sandbox" : "producao";

    if (acao === "conectar_chave") {
      const apiKey = String(req.body?.api_key || "").trim();
      if (apiKey.length < 20) return res.status(400).json({ error: "Cole a chave de API inteira (Asaas › Integrações › Chave de API)." });
      if ((ligacao.teste && apiKey.includes("_prod_")) || (!ligacao.teste && apiKey.includes("_hmlg_"))) {
        return res.status(400).json({ error: ligacao.teste ? "O app está em modo de teste: use a chave do Asaas Sandbox." : "Esta chave é do ambiente de teste (Sandbox). Use a chave de produção." });
      }
      let info;
      try {
        info = await conferirChave(apiKey);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
      await salvarConta(admin, orgId, { api_key: apiKey, wallet_id: info.wallet_id, nome_conta: info.nome, origem: "chave", ambiente, userId: auth.user.id });
      let webhookOk = false;
      try {
        await registrarWebhook(apiKey, baseUrl());
        webhookOk = true;
      } catch (e) {
        console.warn("[pagamento-conta] webhook", e?.message || e);
      }
      await admin.from("contas_pagamento").update({ webhook_ok: webhookOk }).eq("org_id", orgId);
      return await responder();
    }

    if (acao === "criar_conta") {
      if (await linhaConta(admin, orgId)) return res.status(400).json({ error: "Esta clínica já tem uma conta Asaas conectada." });
      let nova;
      try {
        nova = await criarSubconta(req.body?.dados || {}, { baseUrl: baseUrl() });
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
      await salvarConta(admin, orgId, { ...nova, nome_conta: String(req.body?.dados?.nome || "").slice(0, 100), origem: "subconta", ambiente, userId: auth.user.id });
      await admin.from("contas_pagamento").update({ webhook_ok: !!process.env.ASAAS_WEBHOOK_TOKEN }).eq("org_id", orgId);
      return res.status(200).json({
        ...ligacao,
        conta: situacaoConta(await linhaConta(admin, orgId)),
        aviso: "Conta criada. O Asaas vai mandar um e-mail para a clínica enviar os documentos; o Pix e a nota liberam depois da aprovação deles.",
      });
    }

    if (acao === "webhook") {
      const conta = await contaDaClinica(admin, orgId);
      if (!conta) return res.status(400).json({ error: "Conecte a conta Asaas primeiro." });
      try {
        await registrarWebhook(conta.api_key, baseUrl());
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
      await admin.from("contas_pagamento").update({ webhook_ok: true }).eq("org_id", orgId);
      return await responder();
    }

    if (acao === "desligar") {
      await admin.from("contas_pagamento").update({ ativo: false, updated_at: new Date().toISOString() }).eq("org_id", orgId);
      return await responder();
    }
    return res.status(400).json({ error: "Ação desconhecida." });
  } catch (e) {
    if (semTabelaConta(e)) return res.status(400).json({ error: `Rode ${SQL_CONTA} no Supabase primeiro.` });
    if (/SEGREDOS_KEY/.test(e?.message || "")) return res.status(500).json({ error: "O servidor ainda não está pronto para guardar a chave (falta SEGREDOS_KEY na Vercel)." });
    console.error("[pagamento-conta]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
