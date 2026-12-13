/**
 * Portal: Pix do sinal do agendamento que a paciente acabou de marcar.
 * POST /api/sinal-portal  { token, agenda_id, acao: "gerar" | "status", cpf? }
 * Só o próprio horário da paciente do token. Sem o sinal ligado, responde que não há sinal.
 */
import { getAdminClient } from "../lib/api-auth.js";
import { gerarSinal, configSinal } from "../lib/sinal-pix.js";
import { provedorAtivo } from "../lib/pagamento-provedor.js";
import { cpfValido, calcularSinal } from "../js/utils/sinal-agendamento.js";

export default async function sinalPortal(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const token = String(req.body?.token || "").trim();
  if (!token) return res.status(401).json({ error: "Não autenticado" });

  try {
    const admin = getAdminClient();
    const { data: session, error: sessionError } = await admin.rpc("get_client_session_by_token", { p_token: token });
    if (sessionError || !session?.length) return res.status(401).json({ error: "Não autenticado" });
    const { client_id, org_id } = session[0];
    if (!client_id || !org_id) return res.status(401).json({ error: "Não autenticado" });

    const acao = String(req.body?.acao || "gerar");

    // Lista: situação do sinal dos próximos horários da paciente (para o botão "Pagar sinal").
    if (acao === "lista") {
      const { data: rows, error } = await admin
        .from("agenda")
        .select("id, sinal_status, sinal_valor")
        .eq("org_id", org_id)
        .eq("cliente_id", client_id)
        .is("cancelled_at", null)
        .gte("data", new Date(Date.now() - 86400000).toISOString().slice(0, 10))
        .not("sinal_status", "is", null);
      if (error) return res.status(200).json({ ok: true, sinais: {} });
      const sinais = Object.fromEntries((rows || []).map((r) => [r.id, { status: r.sinal_status, valor: r.sinal_valor }]));
      return res.status(200).json({ ok: true, sinais });
    }

    // Prévia: antes de marcar, quanto seria o sinal deste procedimento (só leitura, nada é gravado).
    if (acao === "previa") {
      const procId = String(req.body?.procedure_id || "");
      const cfg = await configSinal(admin, org_id);
      if (!cfg.sinal_ativo || !provedorAtivo() || !procId) return res.status(200).json({ ok: true, tem_sinal: false });
      const { data: proc } = await admin
        .from("procedures")
        .select("valor_cobrado, sinal_valor_fixo")
        .eq("id", procId)
        .eq("org_id", org_id)
        .maybeSingle();
      const valor = calcularSinal({
        precoProcedimento: proc?.valor_cobrado,
        percentual: cfg.sinal_percentual,
        valorFixo: proc?.sinal_valor_fixo,
      });
      return res.status(200).json({ ok: true, tem_sinal: valor > 0, valor: valor > 0 ? valor : null });
    }

    const agendaId = String(req.body?.agenda_id || "");
    const { data: ag } = await admin
      .from("agenda")
      .select("id, cliente_id, client_id, sinal_status, sinal_valor, sinal_cobranca_id, sinal_prazo")
      .eq("id", agendaId)
      .eq("org_id", org_id)
      .maybeSingle();
    if (!ag || (ag.cliente_id || ag.client_id) !== client_id) return res.status(404).json({ error: "Agendamento não encontrado." });

    if (acao === "status") {
      return res.status(200).json({ ok: true, sinal_status: ag.sinal_status || null });
    }
    // "ver" só mostra um sinal que já existe; "gerar" (logo depois de agendar) cria.
    if (acao === "ver" && !ag.sinal_status) return res.status(200).json({ ok: true, tem_sinal: false });

    const cpf = String(req.body?.cpf || "").replace(/\D/g, "");
    if (cpf) {
      if (!cpfValido(cpf)) return res.status(400).json({ error: "CPF inválido. Confira os números.", precisa_cpf: true });
      await admin.from("clients").update({ cpf }).eq("id", client_id).eq("org_id", org_id);
    }

    const r = await gerarSinal(admin, { orgId: org_id, agendaId: ag.id, origem: "portal" });
    if (r.ok) {
      const c = r.cobranca;
      return res.status(200).json({
        ok: true,
        tem_sinal: true,
        ja_pago: !!r.ja_pago,
        valor: r.valor,
        prazo: r.prazo || null,
        copia_e_cola: c?.copia_e_cola || null,
        qr_base64: c?.qr_base64 || null,
        teste: !!r.teste,
      });
    }
    if (r.motivo === "sem_cpf") {
      return res.status(200).json({ ok: true, tem_sinal: true, precisa_cpf: true, valor: r.valor ?? null });
    }
    // Sinal desligado, Pix desligado ou procedimento sem preço: o agendamento vale sem sinal.
    return res.status(200).json({ ok: true, tem_sinal: false });
  } catch (e) {
    console.error("[sinal-portal]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
