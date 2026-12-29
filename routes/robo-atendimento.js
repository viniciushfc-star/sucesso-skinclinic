/**
 * Painel do robô de atendimento.
 * GET  /api/robo-atendimento?org=&parte=painel|conversa|exemplos[&id=][&status=]
 * POST /api/robo-atendimento { acao, ... }
 *   Equipe que atende (whatsapp:send): responder, assumir, devolver, sugerir (rascunho, não envia).
 *   Quem mexe na agenda (agenda:manage): cancelar_horario, manter_horario.
 *   Gestor (team:permissions): config, gerar_voz, salvar_voz, exemplo, exemplo_novo, importar, apagar_aprendizado.
 */
import { exigirPlanoComIA, getAdminClient, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { decifrarToken, enviarMensagem } from "../lib/whatsapp-clinica.js";
import { aprenderDaConversa, gerarVoz, gravarAvisoDaEquipe, iaPadrao, lerConfig, registrarAtendente, salvarExemplos, sugerirResposta } from "../lib/robo-atendimento.js";
import { LIMITE_MAXIMO_ROBO, LIMITE_MENSAL_ROBO, assinaturaPar, exemplosParaRevisar, lerExportacaoWhatsapp, temDadoSensivel, anonimizar, agendaDoPedido, medirAtendimento, msgCancelado } from "../lib/robo-regras.js";

const SQL = "supabase/supabase-robo-atendimento-colar.sql";
const ACOES_GESTOR = new Set(["config", "gerar_voz", "salvar_voz", "exemplo", "exemplo_novo", "importar", "apagar_aprendizado"]);
const ACOES_AGENDA = new Set(["cancelar_horario", "manter_horario"]);
const SEM_SUGESTAO = {
  sem_texto: "Não há mensagem escrita da paciente para responder.",
  saude: "Este assunto é de saúde. Melhor a profissional responder.",
  nao_sabe: "O robô não tem essa informação. Responda você e ele aprende com a sua resposta.",
  precisa_equipe: "Isto mexe na agenda. Confira o horário e responda você.",
};
const semTabela = (e) => /robo_|whatsapp_conversas|whatsapp_mensagens|schema cache|does not exist|42P01|PGRST205/i.test(`${e?.code || ""} ${e?.message || ""}`);

/** Configuração para a tela (com padrões). */
export function configPublica(c) {
  return {
    ativo: !!c?.ativo,
    horario: c?.horario === "fora_expediente" ? "fora_expediente" : "24h",
    aprender: c?.aprender !== false,
    voz_clinica: c?.voz_clinica || "",
    voz_aprovada: !!c?.voz_aprovada,
    voz_atualizada_em: c?.voz_atualizada_em || null,
    info_extra: c?.info_extra || "",
    limite_mensal: Math.min(Number(c?.limite_mensal) || LIMITE_MENSAL_ROBO, LIMITE_MAXIMO_ROBO),
  };
}

async function painel(admin, orgId) {
  const inicio = new Date();
  inicio.setUTCDate(1);
  inicio.setUTCHours(0, 0, 0, 0);
  const semana = new Date(Date.now() - 7 * 86400000).toISOString();
  const [config, uso, pend, conv, conexao, recentes] = await Promise.all([
    lerConfig(admin, orgId),
    admin.from("whatsapp_mensagens").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("autor", "robo").gte("created_at", inicio.toISOString()),
    admin.from("robo_exemplos").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("status", "pendente"),
    admin.from("whatsapp_conversas").select("id, telefone, nome_contato, estado, humano_ate, precisa_humano, motivo_humano, ultima_msg_em").eq("org_id", orgId).order("ultima_msg_em", { ascending: false }).limit(40),
    admin.from("whatsapp_conexoes").select("ativo, inscrito_mensagens").eq("org_id", orgId).maybeSingle(),
    admin.from("whatsapp_mensagens").select("conversa_id, autor, texto, created_at").eq("org_id", orgId).gte("created_at", semana).order("created_at", { ascending: false }).limit(1000),
  ]);
  if (conv.error) throw conv.error;
  let planoOk = true;
  try {
    await exigirPlanoComIA(orgId, { admin });
  } catch {
    planoOk = false;
  }
  const tempos = medirAtendimento(recentes.data || []);
  return {
    config: configPublica(config),
    tempo_robo_seg: tempos.robo_seg,
    tempo_equipe_seg: tempos.equipe_seg,
    usadas_no_mes: uso.count || 0,
    exemplos_pendentes: pend.count || 0,
    conversas: (conv.data || []).map((c) => ({ ...c, esperando_desde: tempos.esperando[c.id] || null })),
    plano_ok: planoOk,
    whatsapp_conectado: !!conexao.data?.ativo,
    recebe_mensagens: !!conexao.data?.inscrito_mensagens,
  };
}

/** Horário que a paciente pediu para cancelar, para a equipe conferir antes de confirmar. */
async function pedidoDeCancelamento(admin, orgId, conversa) {
  const id = agendaDoPedido(conversa);
  if (!id) return null;
  const { data: ag } = await admin.from("agenda").select("id, data, hora, procedimento, cliente_id, cancelled_at, sinal_status").eq("id", id).eq("org_id", orgId).maybeSingle();
  if (!ag || ag.cancelled_at) return { situacao: "ja_cancelado" };
  const { data: cl } = ag.cliente_id ? await admin.from("clients").select("name").eq("id", ag.cliente_id).eq("org_id", orgId).maybeSingle() : { data: null };
  return { situacao: "aberto", data: ag.data, hora: String(ag.hora || "").slice(0, 5), procedimento: ag.procedimento || "", paciente: cl?.name || "", sinal_pago: ag.sinal_status === "pago" };
}

export default async function roboAtendimento(req, res) {
  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "whatsapp:send" });
    if (req.method === "POST" && ACOES_GESTOR.has(String(req.body?.acao || ""))) auth = await requireStaffAccess(req, { permission: "team:permissions" });
    if (req.method === "POST" && ACOES_AGENDA.has(String(req.body?.acao || ""))) auth = await requireStaffAccess(req, { permission: "agenda:manage" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  const admin = getAdminClient();
  const orgId = auth.orgId;

  try {
    if (req.method === "GET") {
      const parte = String(req.query?.parte || "painel");
      if (parte === "conversa") {
        const id = String(req.query?.id || "");
        const { data: c } = await admin.from("whatsapp_conversas").select("*").eq("id", id).eq("org_id", orgId).maybeSingle();
        if (!c) return res.status(404).json({ error: "Conversa não encontrada." });
        const { data: msgs } = await admin.from("whatsapp_mensagens").select("id, direcao, autor, texto, created_at").eq("conversa_id", id).order("created_at", { ascending: true }).limit(200);
        return res.status(200).json({ conversa: c, mensagens: msgs || [], pedido_cancelamento: await pedidoDeCancelamento(admin, orgId, c) });
      }
      if (parte === "exemplos") {
        const status = ["pendente", "aprovado", "rejeitado"].includes(req.query?.status) ? req.query.status : "pendente";
        const { data } = await admin.from("robo_exemplos").select("id, pergunta, resposta, origem, status, created_at").eq("org_id", orgId).eq("status", status).order("created_at", { ascending: false }).limit(100);
        return res.status(200).json({ exemplos: data || [] });
      }
      return res.status(200).json(await painel(admin, orgId));
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });

    const b = req.body || {};
    const acao = String(b.acao || "");
    const agora = new Date().toISOString();

    if (acao === "config") {
      const atual = configPublica(await lerConfig(admin, orgId));
      const novo = {
        ativo: b.ativo === undefined ? atual.ativo : !!b.ativo,
        horario: b.horario === "fora_expediente" ? "fora_expediente" : b.horario === "24h" ? "24h" : atual.horario,
        aprender: b.aprender === undefined ? atual.aprender : !!b.aprender,
        info_extra: b.info_extra === undefined ? atual.info_extra : String(b.info_extra).slice(0, 1500),
        limite_mensal: Math.max(50, Math.min(LIMITE_MAXIMO_ROBO, Number(b.limite_mensal) || atual.limite_mensal)),
      };
      if (novo.ativo) {
        try {
          await exigirPlanoComIA(orgId, { admin });
        } catch (e) {
          return res.status(403).json({ error: "O robô de atendimento faz parte do plano Com IA. " + (e.message || ""), code: "plano" });
        }
        if (novo.info_extra && temDadoSensivel(novo.info_extra)) return res.status(400).json({ error: "As informações da clínica não podem ter dados de saúde de pacientes." });
      }
      const { error } = await admin.from("robo_config").upsert({ org_id: orgId, ...novo, updated_by: auth.user.id, updated_at: agora }, { onConflict: "org_id" });
      if (error) throw error;
      return res.status(200).json(await painel(admin, orgId));
    }

    if (acao === "gerar_voz") {
      const r = await gerarVoz(admin, { orgId, ia: iaPadrao });
      if (r.erro) return res.status(400).json({ error: r.erro });
      return res.status(200).json({ ...(await painel(admin, orgId)), aviso: "Rascunho pronto. Leia, ajuste e aprove para o robô usar." });
    }

    if (acao === "salvar_voz") {
      const texto = anonimizar(String(b.texto || "").trim().slice(0, 2000));
      if (texto.length < 20) return res.status(400).json({ error: "Escreva um pouco mais sobre o jeito da clínica (pelo menos uma frase)." });
      const { error } = await admin.from("robo_config").upsert({ org_id: orgId, voz_clinica: texto, voz_aprovada: !!b.aprovar, voz_atualizada_em: agora, updated_by: auth.user.id, updated_at: agora }, { onConflict: "org_id" });
      if (error) throw error;
      return res.status(200).json(await painel(admin, orgId));
    }

    if (acao === "exemplo") {
      const status = ["aprovado", "rejeitado", "pendente"].includes(b.status) ? b.status : null;
      if (!status) return res.status(400).json({ error: "Escolha aprovar ou descartar." });
      const upd = { status, revisado_por: auth.user.id, revisado_em: agora };
      if (b.pergunta !== undefined) upd.pergunta = anonimizar(String(b.pergunta).slice(0, 700));
      if (b.resposta !== undefined) upd.resposta = anonimizar(String(b.resposta).slice(0, 700));
      if (status === "aprovado" && (temDadoSensivel(upd.pergunta || "") || temDadoSensivel(upd.resposta || ""))) {
        return res.status(400).json({ error: "Este exemplo fala de saúde. Para proteger as pacientes, ele não pode entrar no robô." });
      }
      const { data, error } = await admin.from("robo_exemplos").update(upd).eq("id", String(b.id || "")).eq("org_id", orgId).select("id, pergunta, resposta, status").maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Exemplo não encontrado." });
      if (status === "aprovado" && (temDadoSensivel(data.pergunta) || temDadoSensivel(data.resposta))) {
        await admin.from("robo_exemplos").update({ status: "rejeitado" }).eq("id", data.id);
        return res.status(400).json({ error: "Este exemplo fala de saúde. Para proteger as pacientes, ele não pode entrar no robô." });
      }
      return res.status(200).json({ ok: true, exemplo: data });
    }

    if (acao === "exemplo_novo") {
      const pergunta = anonimizar(String(b.pergunta || "").trim().slice(0, 700));
      const resposta = anonimizar(String(b.resposta || "").trim().slice(0, 700));
      if (pergunta.length < 3 || resposta.length < 3) return res.status(400).json({ error: "Escreva a pergunta e a resposta." });
      if (temDadoSensivel(pergunta) || temDadoSensivel(resposta)) return res.status(400).json({ error: "Exemplos não podem falar de saúde; para isso o robô chama a equipe." });
      const { error } = await admin.from("robo_exemplos").insert({ org_id: orgId, pergunta, resposta, origem: "manual", status: "aprovado", assinatura: assinaturaPar({ pergunta, resposta }), revisado_por: auth.user.id, revisado_em: agora });
      if (error && error.code !== "23505") throw error;
      return res.status(200).json({ ok: true });
    }

    if (acao === "importar") {
      const conteudo = String(b.conteudo || "");
      if (conteudo.length > 2_000_000) return res.status(400).json({ error: "Arquivo grande demais. Exporte uma conversa por vez (sem mídia)." });
      const atendente = String(b.atendente || "").trim();
      if (!atendente) return res.status(400).json({ error: "Informe o nome de quem atendeu, como aparece no arquivo." });
      const { mensagens, contatos } = lerExportacaoWhatsapp(conteudo, { atendente });
      if (!mensagens.some((m) => m.autor === "atendente")) return res.status(400).json({ error: `Não achei mensagens de "${atendente}" no arquivo. Confira o nome exatamente como aparece.` });
      const r = await salvarExemplos(admin, orgId, exemplosParaRevisar(mensagens, { nomes: contatos }), "importado");
      return res.status(200).json({ ok: true, novos: r.novos, aviso: r.novos ? `${r.novos} exemplo(s) para revisar. Nada entra no robô antes da sua aprovação.` : "Nenhum exemplo novo (conversas sobre saúde ficam de fora)." });
    }

    if (acao === "apagar_aprendizado") {
      await admin.from("robo_exemplos").delete().eq("org_id", orgId);
      await admin.from("robo_config").upsert({ org_id: orgId, voz_clinica: null, voz_aprovada: false, updated_at: agora }, { onConflict: "org_id" });
      return res.status(200).json(await painel(admin, orgId));
    }

    // Ações da equipe que atende.
    const { data: conversa } = await admin.from("whatsapp_conversas").select("*").eq("id", String(b.conversa_id || "")).eq("org_id", orgId).maybeSingle();
    if (!conversa) return res.status(404).json({ error: "Conversa não encontrada." });

    if (acao === "responder") {
      const texto = String(b.texto || "").trim().slice(0, 4000);
      if (!texto) return res.status(400).json({ error: "Escreva a mensagem." });
      const { data: c } = await admin.from("whatsapp_conexoes").select("phone_number_id, token_cifrado, ativo").eq("org_id", orgId).maybeSingle();
      if (!c?.ativo) return res.status(400).json({ error: "Conecte o WhatsApp da clínica em Configurações › Empresa." });
      const r = await enviarMensagem({ phoneNumberId: c.phone_number_id, token: decifrarToken(c.token_cifrado), corpo: { messaging_product: "whatsapp", to: conversa.telefone, type: "text", text: { preview_url: true, body: texto } } });
      if (!r.sent) return res.status(400).json({ error: r.detail || "A Meta não entregou a mensagem." });
      await registrarAtendente(admin, { orgId, telefone: conversa.telefone, texto, metaId: r.id, userId: auth.user.id });
      return res.status(200).json({ ok: true });
    }
    if (acao === "sugerir") {
      try {
        await exigirPlanoComIA(orgId, { admin });
      } catch (e) {
        return res.status(403).json({ error: "A sugestão de resposta faz parte do plano Com IA. " + (e.message || ""), code: "plano" });
      }
      const s = await sugerirResposta(admin, { orgId, conversa });
      return res.status(200).json(s.texto ? { ok: true, texto: s.texto } : { ok: false, aviso: SEM_SUGESTAO[s.motivo] || SEM_SUGESTAO.nao_sabe });
    }
    if (ACOES_AGENDA.has(acao)) {
      const agendaId = agendaDoPedido(conversa);
      if (!agendaId) return res.status(400).json({ error: "Este pedido de cancelamento já foi resolvido." });
      const resolvido = { precisa_humano: false, motivo_humano: null };
      if (acao === "manter_horario") {
        await admin.from("whatsapp_conversas").update(resolvido).eq("id", conversa.id);
        return res.status(200).json({ ok: true, aviso: "Horário mantido. Escreva para a paciente avisando." });
      }
      // Só cancela o que ainda está marcado: dois cliques não cancelam duas vezes.
      const { data: ag, error } = await admin.from("agenda").update({ cancelled_at: agora }).eq("id", agendaId).eq("org_id", orgId).is("cancelled_at", null).select("id, data, hora").maybeSingle();
      if (error) throw error;
      await admin.from("whatsapp_conversas").update(resolvido).eq("id", conversa.id);
      if (!ag) return res.status(200).json({ ok: true, aviso: "Este horário já estava cancelado." });
      const texto = msgCancelado(ag);
      let avisada = false;
      try {
        const { data: c } = await admin.from("whatsapp_conexoes").select("phone_number_id, token_cifrado, ativo").eq("org_id", orgId).maybeSingle();
        if (c?.ativo) {
          const r = await enviarMensagem({ phoneNumberId: c.phone_number_id, token: decifrarToken(c.token_cifrado), corpo: { messaging_product: "whatsapp", to: conversa.telefone, type: "text", text: { body: texto } } });
          avisada = !!r.sent;
          if (r.sent) await gravarAvisoDaEquipe(admin, { orgId, conversaId: conversa.id, texto, metaId: r.id, userId: auth.user.id });
        }
      } catch (e) {
        console.warn("[robo-atendimento] aviso de cancelamento", e?.message || e);
      }
      return res.status(200).json({ ok: true, aviso: avisada ? "Horário cancelado e paciente avisada." : "Horário cancelado, mas a mensagem não saiu. Avise a paciente." });
    }
    if (acao === "assumir" || acao === "devolver") {
      const upd =
        acao === "assumir"
          ? { estado: "humano", humano_ate: null, precisa_humano: false }
          : { estado: "robo", humano_ate: null, precisa_humano: false, motivo_humano: null };
      await admin.from("whatsapp_conversas").update(upd).eq("id", conversa.id);
      if (acao === "devolver") await aprenderDaConversa(admin, { orgId, conversa });
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Ação desconhecida." });
  } catch (e) {
    if (semTabela(e)) return res.status(400).json({ error: `Rode ${SQL} no Supabase primeiro.` });
    console.error("[robo-atendimento]", e?.message || e);
    return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
  }
}
