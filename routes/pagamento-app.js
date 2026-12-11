/**
 * Cobrança pelo app. Sem parceria (flag + chave) recusa — não cobra.
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import { PARCELAS_MAXIMAS } from "../js/core/pagamento-regras.js";
import { MSG_PARCERIA, montarCobranca, montarInteresse, recusarSemParceria } from "../js/utils/pagamento-app.js";
import { provedor, provedorAtivo } from "../lib/pagamento-provedor.js";
import { darBaixaPix } from "../lib/pix-baixa.js";
import { contaDaClinica } from "../lib/conta-pagamento.js";
import { gerarSinal, mensagemSinal } from "../lib/sinal-pix.js";
import { cpfValido } from "../js/utils/sinal-agendamento.js";

/** Pix (stand by até PAGAMENTO_PROVEDOR existir). Cartão continua desligado. */
async function acaoPix(req, res, auth, acao) {
  const nomeProv = provedorAtivo();
  if (!nomeProv) return res.status(403).json({ error: "A cobrança por Pix ainda não está ligada.", pix_ativo: false });
  const prov = provedor(nomeProv);
  const admin = getAdminClient();

  if (acao === "pix") {
    const valor = Math.round(Number(req.body?.valor) * 100) / 100;
    if (!(valor > 0) || valor > 100000) return res.status(400).json({ error: "Informe um valor válido." });
    const descricao = String(req.body?.descricao || "").trim().slice(0, 140) || null;
    const agendaId = req.body?.agenda_id || null;
    const clientId = req.body?.client_id || null;
    // Agendamento e paciente precisam ser desta clínica.
    if (agendaId) {
      const { data: ag } = await admin.from("agenda").select("id").eq("id", agendaId).eq("org_id", auth.orgId).maybeSingle();
      if (!ag) return res.status(400).json({ error: "Agendamento não encontrado nesta clínica." });
    }
    let cliente = null;
    if (clientId) {
      const { data: cl } = await admin.from("clients").select("id, name, cpf, email").eq("id", clientId).eq("org_id", auth.orgId).maybeSingle();
      if (!cl) return res.status(400).json({ error: "Paciente não encontrada nesta clínica." });
      cliente = { id: cl.id, nome: cl.name, cpf: cl.cpf, email: cl.email };
    }
    let conta = null;
    if (prov.precisaConta) {
      conta = await contaDaClinica(admin, auth.orgId);
      if (!conta) return res.status(400).json({ error: "Conecte a conta Asaas da clínica em Configurações › Empresa › Recebimentos.", precisa_conta: true });
      if (!cliente) return res.status(400).json({ error: "Escolha a paciente: o Asaas pede nome e CPF de quem paga." });
    }
    let pix;
    try {
      pix = await prov.criarPix({ valor, descricao, referencia: agendaId || clientId || auth.orgId, conta, cliente });
    } catch (e) {
      return res.status(400).json({ error: e?.message || "O provedor recusou o Pix." });
    }
    const { data, error } = await admin
      .from("cobrancas_app")
      .insert({
        org_id: auth.orgId,
        client_id: clientId,
        agenda_id: agendaId,
        valor,
        metodo: "pix",
        parcelas: 1,
        descricao,
        status: "aguardando_pagamento",
        provedor: nomeProv,
        provedor_ref: pix.ref,
        copia_e_cola: pix.copia_e_cola,
        qr_base64: pix.qr_base64,
        link_pagamento: pix.link,
        expira_em: pix.expira_em,
        criado_por: auth.user.id,
      })
      .select("id, status, valor, copia_e_cola, qr_base64, link_pagamento, expira_em, provedor")
      .single();
    if (error) {
      if (/provedor|copia_e_cola|schema cache|column/i.test(error.message || "")) {
        return res.status(400).json({ error: "Falta o SQL do Pix. Cole supabase-cobranca-pix-colar.sql no Supabase." });
      }
      return res.status(400).json({ error: "Não foi possível gerar o Pix." });
    }
    return res.status(200).json({ ok: true, cobranca: data, teste: nomeProv === "simulado" || !!prov.teste });
  }

  const id = String(req.body?.id || "");
  const { data: cob } = await admin.from("cobrancas_app").select("*").eq("id", id).eq("org_id", auth.orgId).maybeSingle();
  if (!cob) return res.status(404).json({ error: "Cobrança não encontrada." });

  if (acao === "pix_status") {
    return res.status(200).json({ ok: true, status: cob.status, pago_em: cob.pago_em, valor_pago: cob.valor_pago });
  }
  if (acao === "pix_simular_pago") {
    // Só no provedor de teste: faz o papel do aviso da operadora.
    if (nomeProv !== "simulado") return res.status(403).json({ error: "Só no modo de teste." });
    const r = await darBaixaPix(admin, { provedor: cob.provedor, ref: cob.provedor_ref, valor_pago: cob.valor, pago_em: new Date().toISOString() });
    if (!r.ok) return res.status(400).json({ error: "Não foi possível simular o pagamento." });
    return res.status(200).json({ ok: true, status: "pago", financeiro_id: r.financeiro_id });
  }
  return res.status(400).json({ error: "Ação inválida." });
}

/** Sinal do agendamento pela recepção. Pode ajustar o valor e informar o CPF que falta. */
async function acaoSinal(req, res, auth) {
  const admin = getAdminClient();
  const agendaId = String(req.body?.agenda_id || "");
  if (!agendaId) return res.status(400).json({ error: "Escolha o agendamento." });
  const cpf = String(req.body?.cpf || "").replace(/\D/g, "");
  if (cpf) {
    if (!cpfValido(cpf)) return res.status(400).json({ error: "CPF inválido. Confira os números." });
    const { data: ag } = await admin.from("agenda").select("cliente_id, client_id").eq("id", agendaId).eq("org_id", auth.orgId).maybeSingle();
    const clienteId = ag?.cliente_id || ag?.client_id;
    if (clienteId) await admin.from("clients").update({ cpf }).eq("id", clienteId).eq("org_id", auth.orgId);
  }
  const r = await gerarSinal(admin, { orgId: auth.orgId, agendaId, origem: "recepcao", valor: req.body?.valor, userId: auth.user.id });
  if (!r.ok) {
    return res.status(400).json({ error: mensagemSinal(r.motivo), motivo: r.motivo, valor: r.valor ?? null, precisa_cpf: r.motivo === "sem_cpf" });
  }
  return res.status(200).json({ ok: true, ja_pago: !!r.ja_pago, cobranca: r.cobranca || null, valor: r.valor, prazo: r.prazo || null, teste: !!r.teste });
}

function recusa(res) {
  return res.status(403).json({ error: MSG_PARCERIA, ativa: false });
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Método não permitido" });
  }

  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "financeiro:manage" });
  } catch (e) {
    return sendAuthError(res, e);
  }

  const recusaEnv = recusarSemParceria(process.env);

  if (req.method === "GET") {
    const nomeProv = provedorAtivo();
    return res.status(200).json({
      ativa: !recusaEnv,
      motivo: recusaEnv || "",
      pix_ativo: !!nomeProv,
      pix_teste: nomeProv === "simulado" || !!provedor(nomeProv)?.teste,
      pix_provedor: nomeProv || null,
    });
  }

  const acao = String(req.body?.acao || "cobrar");
  if (acao === "sinal") {
    try {
      return await acaoSinal(req, res, auth);
    } catch (e) {
      console.error("[pagamento-app] sinal", e?.message || e);
      return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
    }
  }
  if (acao === "pix" || acao === "pix_status" || acao === "pix_simular_pago") {
    try {
      return await acaoPix(req, res, auth, acao);
    } catch (e) {
      console.error("[pagamento-app] pix", e?.message || e);
      return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
    }
  }

  if (acao === "interesse") {
    let interesse;
    try {
      interesse = montarInteresse(req.body || {});
    } catch (err) {
      return res.status(400).json({ error: err.message || "Dados inválidos." });
    }
    const admin = getAdminClient();
    const { error } = await admin.from("pagamento_adesao").upsert(
      {
        org_id: auth.orgId,
        user_id: auth.user.id,
        ...interesse,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "org_id" }
    );
    if (error && /pagamento_adesao|schema cache|does not exist/i.test(error.message || "")) {
      return res.status(200).json({
        ok: true,
        via: "pendente_sql",
        aviso: "Interesse anotado nesta sessão. Cole supabase-fase0-cobrancas-app-colar.sql para gravar no banco.",
      });
    }
    if (error) return res.status(400).json({ error: "Não foi possível anotar o interesse." });
    return res.status(200).json({ ok: true, via: "banco", aviso: "Anotamos. Quando a parceria fechar, ligamos a cobrança." });
  }

  if (recusaEnv) return recusa(res);

  if (acao !== "cobrar") {
    return res.status(400).json({ error: "Ação inválida." });
  }

  let payload;
  try {
    payload = montarCobranca(req.body || {}, PARCELAS_MAXIMAS);
  } catch (err) {
    return res.status(400).json({ error: err.message || "Dados inválidos." });
  }

  const admin = getAdminClient();
  const { data, error } = await admin
    .from("cobrancas_app")
    .insert({
      org_id: auth.orgId,
      client_id: payload.client_id,
      agenda_id: payload.agenda_id,
      valor: payload.valor,
      metodo: payload.metodo,
      parcelas: payload.parcelas,
      descricao: payload.descricao,
      status: payload.status,
      criado_por: auth.user.id,
    })
    .select("id, status, valor, metodo")
    .single();

  if (error) {
    if (/cobrancas_app|schema cache|does not exist/i.test(error.message || "")) {
      return res.status(400).json({
        error: "Falta a tabela de cobranças. Cole supabase-fase0-cobrancas-app-colar.sql no Supabase.",
      });
    }
    return res.status(400).json({ error: "Não foi possível abrir a cobrança." });
  }

  return res.status(200).json({
    ok: true,
    cobranca: data,
    aviso: "A maquininha recebe o pedido. O caixa só muda quando alguém da clínica confirmar o recebimento.",
  });
}
