/**
 * Robô de atendimento no WhatsApp (servidor): recebe o aviso da Meta, guarda a
 * conversa, decide (regras antes da IA), responde e aprende com a atendente.
 * Dependências injetáveis (ia, enviar) para teste sem internet.
 */
import { askAI, COMPLEXITY, transcreverAudio } from "../ai/core/index.js";
import { exigirPlanoComIA } from "./api-auth.js";
import { baixarAudio, decifrarToken, enviarMensagem } from "./whatsapp-clinica.js";
import { canonicalPhoneDigits } from "./phone-match.js";
import { atualizarStatusMeta, optoutPorTelefone } from "./campanhas.js";
import { marcarMensagemDaPaciente } from "./whatsapp-economia.js";
import { pedeSair } from "../js/utils/campanhas.js";
import { buildFreeSlots } from "../js/utils/portal-slots.js";
import { linkCadastro } from "../js/utils/cadastro-publico.js";
import { gerarSinal } from "./sinal-pix.js";
import { textoSinalParaPaciente } from "../js/utils/sinal-agendamento.js";
import {
  HORAS_HUMANO,
  MSG_HUMANO,
  MSG_LIMITE,
  MSG_SO_TEXTO,
  MSG_URGENCIA,
  acharProcedimento,
  apresentacao,
  conferirResposta,
  decidirAntesDaIA,
  escolherExemplos,
  estiloDaAtendente,
  exemplosParaRevisar,
  lerRespostaIA,
  montarMensagensIA,
  motivoCancelar,
  msgPedidoCancelamento,
  pedeSemAprendizado,
  urgenciaClinica,
  vozDoEstilo,
} from "./robo-regras.js";

const baseUrl = (env = process.env) => (env.BASE_URL || "https://skinclinic-one.vercel.app").replace(/\/$/, "");
const agoraIso = () => new Date().toISOString();

/* ---------- IA padrão ---------- */

export async function iaPadrao({ orgId, sistema, mensagens }) {
  const { content } = await askAI({
    userId: `robo:${orgId}`,
    orgId,
    feature: "robo-atendimento",
    messages: mensagens.length ? mensagens : [{ role: "user", content: "(sem mensagens)" }],
    systemInstruction: sistema,
    complexity: COMPLEXITY.SIMPLE,
    outputType: "short",
    checks: {},
    skipCache: true,
    extraCreateOptions: { response_format: { type: "json_object" }, max_tokens: 350, temperature: 0.5 },
  });
  return content;
}

/** Áudio da paciente → texto. A Meta não informa a duração: estimamos pelo tamanho (voz ≈ 2 KB/s). */
export async function transcreverPadrao({ orgId, mediaId, token }) {
  const { audio, mime } = await baixarAudio({ mediaId, token });
  const { text } = await transcreverAudio({ audio, mime, duracaoSeg: Math.ceil(audio.length / 2000), idioma: "pt-BR", userId: `robo:${orgId}`, orgId, feature: "robo-atendimento-audio" });
  return String(text || "").trim();
}

/* ---------- Banco ---------- */

export async function lerConfig(admin, orgId) {
  const { data } = await admin.from("robo_config").select("*").eq("org_id", orgId).maybeSingle();
  return data || null;
}

async function conversaDe(admin, orgId, telefone, nome) {
  const { data: c } = await admin.from("whatsapp_conversas").select("*").eq("org_id", orgId).eq("telefone", telefone).maybeSingle();
  if (c) {
    if (nome && !c.nome_contato) await admin.from("whatsapp_conversas").update({ nome_contato: nome }).eq("id", c.id);
    return c;
  }
  const { data: nova, error } = await admin
    .from("whatsapp_conversas")
    .insert({ org_id: orgId, telefone, nome_contato: nome || null })
    .select("*")
    .single();
  if (error && error.code === "23505") {
    const { data: outra } = await admin.from("whatsapp_conversas").select("*").eq("org_id", orgId).eq("telefone", telefone).single();
    return outra;
  }
  if (error) throw error;
  return nova;
}

/** Grava a mensagem. false = já existia (a Meta reenviou o mesmo aviso). */
async function gravar(admin, { orgId, conversaId, direcao, autor, texto, metaId = null, userId = null }) {
  const { error } = await admin.from("whatsapp_mensagens").insert({
    org_id: orgId,
    conversa_id: conversaId,
    direcao,
    autor,
    texto: texto ? String(texto).slice(0, 4000) : null,
    meta_id: metaId,
    enviado_por: userId,
  });
  if (error) {
    if (error.code === "23505") return false;
    throw error;
  }
  await admin.from("whatsapp_conversas").update({ ultima_msg_em: agoraIso() }).eq("id", conversaId);
  return true;
}

async function respostasDoRoboNoMes(admin, orgId) {
  const inicio = new Date();
  inicio.setUTCDate(1);
  inicio.setUTCHours(0, 0, 0, 0);
  const { count } = await admin
    .from("whatsapp_mensagens")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .eq("autor", "robo")
    .gte("created_at", inicio.toISOString());
  return count || 0;
}

async function planoComIA(orgId, admin) {
  try {
    await exigirPlanoComIA(orgId, { admin });
    return true;
  } catch {
    return false;
  }
}

/* ---------- Aprendizado ---------- */

/** Depois de uma resposta da atendente: guarda os pares bons como "para revisar". Sem IA. */
export async function aprenderDaConversa(admin, { orgId, conversa }) {
  if (!conversa || conversa.sem_aprendizado) return { novos: 0 };
  const config = await lerConfig(admin, orgId);
  if (config && config.aprender === false) return { novos: 0 };
  const { data: msgs } = await admin
    .from("whatsapp_mensagens")
    .select("autor, texto, created_at")
    .eq("conversa_id", conversa.id)
    .order("created_at", { ascending: false })
    .limit(30);
  const nomes = [conversa.nome_contato].filter(Boolean);
  if (conversa.client_id) {
    const { data: cl } = await admin.from("clients").select("name").eq("id", conversa.client_id).maybeSingle();
    if (cl?.name) nomes.push(cl.name);
  }
  return salvarExemplos(admin, orgId, exemplosParaRevisar((msgs || []).reverse(), { nomes }), "aprendido");
}

export async function salvarExemplos(admin, orgId, exemplos, origem) {
  let novos = 0;
  for (const e of exemplos) {
    const { error } = await admin.from("robo_exemplos").insert({ org_id: orgId, pergunta: e.pergunta, resposta: e.resposta, assinatura: e.assinatura, origem, status: "pendente" });
    if (!error) novos++;
    else if (error.code !== "23505") throw error;
  }
  return { novos };
}

/** Rascunho da voz da clínica (contagem sem IA; com o plano Com IA, a IA deixa o texto mais natural). */
export async function gerarVoz(admin, { orgId, ia = null }) {
  const { data: ex } = await admin.from("robo_exemplos").select("resposta, status").eq("org_id", orgId).neq("status", "rejeitado").order("created_at", { ascending: false }).limit(80);
  const respostas = (ex || []).map((e) => e.resposta);
  const estilo = estiloDaAtendente(respostas);
  if (!estilo) return { erro: "Ainda não há respostas da atendente para aprender. Importe uma conversa ou responda algumas pacientes pelo app." };
  let voz = vozDoEstilo(estilo);
  if (ia && (await planoComIA(orgId, admin))) {
    try {
      const amostra = respostas.slice(0, 25).map((r, i) => `${i + 1}. ${r}`).join("\n");
      const bruto = await ia({
        orgId,
        sistema:
          'Você resume o jeito de escrever de uma atendente de clínica de estética no WhatsApp. Devolva JSON {"resposta": "texto"} com até 8 linhas curtas: tom, como cumprimenta, como se despede, como chama a paciente, uso de emoji, expressões típicas entre aspas. Não inclua nomes, telefones nem dados de saúde.',
        mensagens: [{ role: "user", content: `Contagem automática:\n${voz}\n\nRespostas (já anonimizadas):\n${amostra}` }],
      });
      const r = lerRespostaIA(bruto).resposta;
      if (r && r.length > 40) voz = r;
    } catch (e) {
      console.warn("[robo] voz IA", e?.message || e);
    }
  }
  await admin.from("robo_config").upsert({ org_id: orgId, voz_clinica: voz, voz_aprovada: false, voz_atualizada_em: agoraIso(), updated_at: agoraIso() }, { onConflict: "org_id" });
  return { voz, estilo };
}

/* ---------- Agenda ---------- */

const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !isNaN(new Date(`${s}T12:00:00Z`));

async function horariosLivres(admin, orgId, data, proc) {
  const { data: ocupados, error } = await admin.rpc("list_public_busy_hours", { p_org_id: orgId, p_data: data });
  if (error) throw error;
  return buildFreeSlots((ocupados || []).map((r) => String(r.hora).slice(0, 5)), data, proc?.duration_minutes || 60);
}

/** Data e hora de agora em São Paulo ("AAAA-MM-DD", "HH:MM"). */
function agoraSP(d = new Date()) {
  const [data, hora] = d.toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).split(" ");
  return { data, hora: hora.slice(0, 5) };
}

/** Próximo horário ainda por vir de quem tem este telefone (na data pedida, se houver). */
export async function proximoHorarioDaPaciente(admin, orgId, telefone, data = null) {
  const fim = telefone.slice(-8);
  const { data: cls } = await admin.from("clients").select("id, phone").eq("org_id", orgId).ilike("phone", `%${fim.slice(0, 4)}%${fim.slice(4)}%`).limit(20);
  // O DDD também precisa bater (o WhatsApp às vezes manda o celular sem o 9).
  const chave = (t) => {
    const d = canonicalPhoneDigits(t);
    return d.length >= 12 ? d.slice(2, 4) + d.slice(-8) : "";
  };
  const alvo = chave(telefone);
  const ids = (cls || []).filter((c) => alvo && chave(c.phone) === alvo).map((c) => c.id);
  if (!ids.length) return null;
  const agora = agoraSP();
  const { data: ags, error } = await admin
    .from("agenda")
    .select("id, data, hora, cliente_id, procedure_id")
    .eq("org_id", orgId)
    .in("cliente_id", ids)
    .gte("data", agora.data)
    .is("cancelled_at", null)
    .order("data", { ascending: true })
    .limit(20);
  if (error) throw error;
  const futuros = (ags || [])
    .filter((a) => a.data > agora.data || String(a.hora || "").slice(0, 5) > agora.hora)
    .filter((a) => !data || a.data === data)
    .sort((a, b) => `${a.data} ${a.hora}`.localeCompare(`${b.data} ${b.hora}`));
  return futuros[0] || null;
}

/**
 * Paciente nova que marcou pelo robô: a origem é WhatsApp.
 * O banco marca "portal" ao criar o horário (create_public_appointment); aqui trocamos,
 * só se o cadastro acabou de nascer. Sem o SQL de origem, não faz nada.
 */
export async function marcarOrigemRobo(admin, orgId, agendaId) {
  try {
    const { data: ag } = await admin.from("agenda").select("cliente_id").eq("id", agendaId).eq("org_id", orgId).maybeSingle();
    if (!ag?.cliente_id) return false;
    const desde = new Date(Date.now() - 10 * 60000).toISOString();
    const { error } = await admin
      .from("clients")
      .update({ origem: "whatsapp" })
      .eq("id", ag.cliente_id)
      .eq("org_id", orgId)
      .gte("created_at", desde)
      .or("origem.is.null,origem.eq.portal");
    return !error;
  } catch (_) {
    return false;
  }
}

/** Executa a ação pedida pela IA e devolve um texto com o resultado (para a 2ª chamada). */
export async function executarAcao(admin, { orgId, acao, telefone, procedimentos, nomeContato }) {
  const hoje = agoraIso().slice(0, 10);
  const limite = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  if (acao.tipo === "ver_horarios" || acao.tipo === "agendar" || acao.tipo === "remarcar") {
    if (!dataValida(acao.data) || acao.data < hoje || acao.data > limite) return { texto: "Data inválida ou fora dos próximos 60 dias. Pergunte outra data." };
  }
  if (acao.tipo === "ver_horarios") {
    const proc = acharProcedimento(acao.procedimento, procedimentos);
    const livres = await horariosLivres(admin, orgId, acao.data, proc);
    if (!livres.length) return { texto: `Sem horário livre em ${acao.data}. Ofereça outro dia.` };
    return { texto: `Horários livres em ${acao.data}${proc ? ` para ${proc.name}` : ""}: ${livres.slice(0, 8).join(", ")}. Mostre alguns e pergunte qual prefere.` };
  }
  if (acao.tipo === "agendar") {
    const proc = acharProcedimento(acao.procedimento, procedimentos);
    if (!proc) return { texto: "Procedimento não encontrado na tabela. Pergunte qual procedimento ou chame a equipe.", humano: true };
    const hora = String(acao.hora || "").slice(0, 5);
    const livres = await horariosLivres(admin, orgId, acao.data, proc);
    if (!livres.includes(hora)) return { texto: `O horário ${hora} não está mais livre. Livres: ${livres.slice(0, 6).join(", ") || "nenhum"}.` };
    const nome = String(acao.nome || nomeContato || "").trim();
    if (nome.length < 2) return { texto: "Falta o nome da paciente. Pergunte o nome completo antes de agendar." };
    const { data: agendaId, error } = await admin.rpc("create_public_appointment", {
      p_org_id: orgId,
      p_name: nome.slice(0, 120),
      p_phone: telefone,
      p_data: acao.data,
      p_hora: `${hora}:00`,
      p_procedure_id: proc.id,
    });
    if (error) return { texto: `A agenda recusou: ${error.message}. Peça desculpas e chame a equipe.`, humano: true };
    if (agendaId) await marcarOrigemRobo(admin, orgId, agendaId);
    const feito = `Agendado: ${proc.name} em ${acao.data} às ${hora}, no nome de ${nome}. Confirme com a paciente e avise que ela recebe lembrete.`;
    // Sinal por Pix: o código vai numa mensagem separada (a IA não redigita o código).
    let sinal = null;
    try {
      sinal = agendaId ? await gerarSinal(admin, { orgId, agendaId, origem: "robo" }) : null;
    } catch (e) {
      console.warn("[robo] sinal", e?.message || e);
    }
    if (sinal?.ok && sinal.cobranca?.copia_e_cola) {
      const anexo = textoSinalParaPaciente({ nome, valor: sinal.valor, copiaECola: sinal.cobranca.copia_e_cola, data: acao.data, hora, prazo: sinal.prazo });
      return { texto: `${feito} A clínica cobra um sinal, descontado no dia: avise que o Pix do sinal, com o valor, vai na próxima mensagem. Não escreva valores nem códigos.`, agendou: true, anexo };
    }
    if (sinal?.motivo === "sem_cpf") {
      return { texto: `${feito} A clínica cobra sinal e vai enviar o Pix em seguida: avise a paciente. Não escreva valores nem códigos.`, agendou: true };
    }
    return { texto: feito, agendou: true };
  }
  if (acao.tipo === "remarcar") {
    const ag = await proximoHorarioDaPaciente(admin, orgId, telefone);
    if (!ag) return { texto: "Não achei horário marcado para este telefone. Chame a equipe.", humano: true };
    const proc = procedimentos.find((p) => p.id === ag.procedure_id) || null;
    const hora = String(acao.hora || "").slice(0, 5);
    const livres = await horariosLivres(admin, orgId, acao.data, proc);
    if (!livres.includes(hora)) return { texto: `O horário ${hora} não está livre em ${acao.data}. Livres: ${livres.slice(0, 6).join(", ") || "nenhum"}.` };
    const { error } = await admin.from("agenda").update({ data: acao.data, hora: `${hora}:00`, confirmed_at: null, reminder_sent_at: null, reminder_dia_sent_at: null, reminder_push_at: null }).eq("id", ag.id).eq("org_id", orgId);
    if (error) return { texto: "Não consegui mudar o horário. Chame a equipe.", humano: true };
    return { texto: `Remarcado de ${ag.data} ${String(ag.hora).slice(0, 5)} para ${acao.data} às ${hora}. Confirme com a paciente.` };
  }
  if (acao.tipo === "pedir_cancelamento") {
    const ag = await proximoHorarioDaPaciente(admin, orgId, telefone, dataValida(acao.data) ? acao.data : null);
    if (!ag) return { texto: "Pediu para cancelar, mas não achei o horário por este telefone.", humano: true };
    return { texto: "", cancelamento: ag };
  }
  return { texto: "", humano: true };
}

/* ---------- Responder ---------- */

/** Dados da clínica; banco antigo sem endereço/telefone ainda devolve o nome. */
async function orgBasica(admin, orgId) {
  const r = await admin.from("organizations").select("id, name, endereco, cidade, telefone").eq("id", orgId).maybeSingle();
  if (!r.error) return r;
  return admin.from("organizations").select("id, name").eq("id", orgId).maybeSingle();
}

async function contexto(admin, orgId) {
  const [{ data: org }, { data: procs }, { data: exs }] = await Promise.all([
    orgBasica(admin, orgId),
    admin.from("procedures").select("id, name, valor_cobrado, duration_minutes, active").eq("org_id", orgId).limit(80),
    admin.from("robo_exemplos").select("pergunta, resposta").eq("org_id", orgId).eq("status", "aprovado").order("revisado_em", { ascending: false }).limit(200),
  ]);
  return { org: org || {}, procedimentos: (procs || []).filter((p) => p.active !== false), exemplos: exs || [] };
}

/** Tudo o que a IA recebe: clínica, voz, exemplos parecidos, preços e as últimas mensagens. */
async function baseDaIA(admin, { orgId, conversa, config, texto, agora }) {
  const ctx = await contexto(admin, orgId);
  const { data: hist } = await admin.from("whatsapp_mensagens").select("autor, texto").eq("conversa_id", conversa.id).order("created_at", { ascending: false }).limit(12);
  const historico = (hist || []).reverse().filter((h) => h.texto && !/^\[\w+\]$/.test(h.texto));
  const base = {
    clinica: ctx.org,
    voz: config?.voz_aprovada ? config.voz_clinica : "",
    exemplos: escolherExemplos(texto, ctx.exemplos, 4),
    procedimentos: ctx.procedimentos,
    links: { cadastro: linkCadastro(baseUrl(), orgId), agendar: `${baseUrl()}/agendar.html?org=${orgId}` },
    historico,
    extra: config?.info_extra || "",
    hoje: agora || new Date(),
  };
  return { ctx, base, historico };
}

/**
 * Rascunho para a atendente conferir. Nunca envia nem mexe na agenda (só olha horários livres).
 * @returns {{ texto: string } | { motivo: string }}
 */
export async function sugerirResposta(admin, { orgId, conversa }, deps = {}) {
  const ia = deps.ia || iaPadrao;
  const config = await lerConfig(admin, orgId);
  const { data: ult } = await admin.from("whatsapp_mensagens").select("texto").eq("conversa_id", conversa.id).eq("autor", "paciente").order("created_at", { ascending: false }).limit(1);
  const texto = String(ult?.[0]?.texto || "");
  if (!texto || /^\[\w+\]$/.test(texto)) return { motivo: "sem_texto" };
  if (urgenciaClinica(texto)) return { motivo: "saude" };
  const { ctx, base } = await baseDaIA(admin, { orgId, conversa, config, texto, agora: deps.agora });
  const pedir = async (extra = {}) => {
    const { sistema, mensagens } = montarMensagensIA({ ...base, ...extra, sugestao: true });
    return lerRespostaIA(await ia({ orgId, sistema, mensagens }));
  };
  let saida = await pedir();
  if (saida.acao?.tipo === "ver_horarios") {
    const r = await executarAcao(admin, { orgId, acao: saida.acao, telefone: conversa.telefone, procedimentos: ctx.procedimentos });
    saida = await pedir({ resultadoAcao: r.texto });
  }
  if (saida.acao) return { motivo: saida.acao.tipo === "humano" ? "nao_sabe" : "precisa_equipe" };
  const trava = conferirResposta(saida.resposta, { procedimentos: ctx.procedimentos });
  if (!trava.ok) return { motivo: trava.motivo === "fala_clinica" ? "saude" : "nao_sabe" };
  return { texto: saida.resposta };
}

/** Recado do sistema aprovado pela equipe (ex.: cancelamento): grava sem virar exemplo de aprendizado. */
export async function gravarAvisoDaEquipe(admin, { orgId, conversaId, texto, metaId, userId }) {
  return gravar(admin, { orgId, conversaId, direcao: "saida", autor: "atendente", texto, metaId, userId });
}

async function passarParaHumano(admin, conversa, motivo) {
  await admin
    .from("whatsapp_conversas")
    .update({ estado: "humano", humano_ate: new Date(Date.now() + HORAS_HUMANO * 3600000).toISOString(), precisa_humano: true, motivo_humano: String(motivo || "").slice(0, 200) })
    .eq("id", conversa.id);
}

/**
 * Trata uma mensagem recebida. Devolve o que fez (para log e teste).
 * deps: { ia, enviar, agora, transcrever }
 */
export async function tratarMensagem(admin, { conexao, telefone, nome, metaId, tipo, texto, mediaId = null }, deps = {}) {
  const ia = deps.ia || iaPadrao;
  const orgId = conexao.org_id;
  const token = deps.token ?? decifrarToken(conexao.token_cifrado);
  const enviar = deps.enviar || ((corpo) => enviarMensagem({ phoneNumberId: conexao.phone_number_id, token, corpo }));

  const conversa = await conversaDe(admin, orgId, telefone, nome);
  const nova = await gravar(admin, { orgId, conversaId: conversa.id, direcao: "entrada", autor: "paciente", texto: tipo === "text" ? texto : `[${tipo}]`, metaId });
  if (!nova) return { feito: "repetida" };
  if (tipo === "text" && pedeSemAprendizado(texto)) await admin.from("whatsapp_conversas").update({ sem_aprendizado: true }).eq("id", conversa.id);

  const config = await lerConfig(admin, orgId);
  const situacao = {
    config,
    conversa,
    planoOk: config?.ativo ? await planoComIA(orgId, admin) : false,
    usadasNoMes: config?.ativo ? await respostasDoRoboNoMes(admin, orgId) : 0,
    agora: deps.agora || new Date(),
  };
  // Áudio: só gasta transcrição quando é o robô que vai responder.
  let decisao = null;
  if (tipo === "audio" && mediaId) {
    const antes = decidirAntesDaIA({ ...situacao, tipo: "text", texto: "" });
    if (antes.acao !== "ia") decisao = antes;
    else {
      try {
        const falado = await (deps.transcrever || transcreverPadrao)({ orgId, mediaId, token });
        if (falado) {
          tipo = "text";
          texto = falado.slice(0, 3900);
          if (metaId) await admin.from("whatsapp_mensagens").update({ texto: `🎤 ${texto}` }).eq("meta_id", metaId).eq("org_id", orgId);
          if (pedeSemAprendizado(texto)) await admin.from("whatsapp_conversas").update({ sem_aprendizado: true }).eq("id", conversa.id);
        }
      } catch (e) {
        console.warn("[robo] áudio", e?.message || e);
      }
    }
  }
  decisao ||= decidirAntesDaIA({ ...situacao, tipo, texto });
  if (decisao.acao === "ignorar") return { feito: "ignorado", motivo: decisao.motivo };

  const responder = async (msg) => {
    let corpoTexto = msg;
    if (!conversa.robo_apresentado && config?.aviso_ia !== false) {
      corpoTexto = `${apresentacao(deps.nomeClinica || (await nomeDaClinica(admin, orgId)))}\n\n${msg}`;
      await admin.from("whatsapp_conversas").update({ robo_apresentado: true }).eq("id", conversa.id);
    }
    const r = await enviar({ messaging_product: "whatsapp", to: telefone, type: "text", text: { preview_url: true, body: corpoTexto } });
    if (r?.sent) await gravar(admin, { orgId, conversaId: conversa.id, direcao: "saida", autor: "robo", texto: corpoTexto, metaId: r.id || null });
    return r;
  };

  if (decisao.acao === "so_texto") return { feito: "so_texto", envio: await responder(MSG_SO_TEXTO) };
  if (decisao.acao === "urgencia" || decisao.acao === "humano" || decisao.acao === "limite") {
    await passarParaHumano(admin, conversa, decisao.motivo);
    const msg = decisao.acao === "urgencia" ? MSG_URGENCIA : decisao.acao === "limite" ? MSG_LIMITE : MSG_HUMANO;
    return { feito: decisao.acao, envio: await responder(msg) };
  }

  // IA: contexto, exemplos parecidos aprovados pela clínica e as últimas mensagens.
  const { ctx, base } = await baseDaIA(admin, { orgId, conversa, config, texto, agora: deps.agora });

  // Mensagem extra pronta (ex.: Pix do sinal), enviada tal como está depois da resposta.
  let anexo = null;
  const enviarAnexo = async () => {
    if (!anexo) return null;
    const r = await enviar({ messaging_product: "whatsapp", to: telefone, type: "text", text: { preview_url: false, body: anexo } });
    if (r?.sent) await gravar(admin, { orgId, conversaId: conversa.id, direcao: "saida", autor: "robo", texto: anexo, metaId: r.id || null });
    return r;
  };

  let saida;
  try {
    let { sistema, mensagens } = montarMensagensIA(base);
    saida = lerRespostaIA(await ia({ orgId, sistema, mensagens }));
    if (saida.acao && saida.acao.tipo !== "humano") {
      const r = await executarAcao(admin, { orgId, acao: saida.acao, telefone, procedimentos: ctx.procedimentos, nomeContato: conversa.nome_contato || nome });
      anexo = r.anexo || null;
      if (r.cancelamento) {
        await passarParaHumano(admin, conversa, motivoCancelar(r.cancelamento.id));
        return { feito: "cancelamento_pedido", agenda_id: r.cancelamento.id, envio: await responder(msgPedidoCancelamento(r.cancelamento)) };
      }
      if (r.humano) saida = { resposta: "", acao: { tipo: "humano", motivo: r.texto } };
      else {
        ({ sistema, mensagens } = montarMensagensIA({ ...base, resultadoAcao: r.texto }));
        saida = lerRespostaIA(await ia({ orgId, sistema, mensagens }));
        if (saida.acao?.tipo !== "humano") saida.acao = null;
      }
    }
  } catch (e) {
    console.warn("[robo] IA", e?.message || e);
    saida = { resposta: "", acao: { tipo: "humano", motivo: "ia_indisponivel" } };
  }

  const trava = saida.acao?.tipo === "humano" ? { ok: false, motivo: saida.acao.motivo || "ia_pediu" } : conferirResposta(saida.resposta, { procedimentos: ctx.procedimentos });
  if (!trava.ok) {
    await passarParaHumano(admin, conversa, trava.motivo);
    const envio = await responder(MSG_HUMANO);
    return { feito: "humano", motivo: trava.motivo, envio, anexo: await enviarAnexo() };
  }
  const envio = await responder(saida.resposta);
  return { feito: "respondido", envio, anexo: await enviarAnexo() };
}

async function nomeDaClinica(admin, orgId) {
  const { data } = await admin.from("organizations").select("name").eq("id", orgId).maybeSingle();
  return data?.name || "";
}

/** Mensagem que a atendente mandou (pelo app ou pelo WhatsApp Business no celular): guarda, pausa o robô e aprende. */
export async function registrarAtendente(admin, { orgId, telefone, texto, metaId = null, userId = null }) {
  const conversa = await conversaDe(admin, orgId, telefone, null);
  const nova = await gravar(admin, { orgId, conversaId: conversa.id, direcao: "saida", autor: "atendente", texto, metaId, userId });
  await admin
    .from("whatsapp_conversas")
    .update({ estado: "humano", humano_ate: new Date(Date.now() + HORAS_HUMANO * 3600000).toISOString(), precisa_humano: false })
    .eq("id", conversa.id);
  if (nova) await aprenderDaConversa(admin, { orgId, conversa });
  return { conversa, nova };
}

/* ---------- Aviso da Meta ---------- */

/** Lê o aviso (POST do webhook) e trata cada mensagem. */
export async function processarAvisoMeta(admin, body, deps = {}) {
  const feitos = [];
  for (const entry of body?.entry || []) {
    for (const ch of entry?.changes || []) {
      const v = ch?.value || {};
      const phoneId = v.metadata?.phone_number_id;
      if (!phoneId) continue;
      const { data: conexao } = await admin.from("whatsapp_conexoes").select("*").eq("phone_number_id", String(phoneId)).maybeSingle();
      if (!conexao) {
        feitos.push({ feito: "numero_desconhecido" });
        continue;
      }
      if (ch.field === "smb_message_echoes") {
        for (const m of v.message_echoes || []) {
          if (m.type !== "text") continue;
          const r = await registrarAtendente(admin, { orgId: conexao.org_id, telefone: String(m.to), texto: m.text?.body, metaId: m.id });
          feitos.push({ feito: r.nova ? "atendente" : "repetida" });
        }
        continue;
      }
      // Campanhas: entregue / lida / falhou.
      if ((v.statuses || []).length) {
        try {
          const n = await atualizarStatusMeta(admin, v.statuses);
          if (n) feitos.push({ feito: "status_campanha", n });
        } catch (e) {
          console.warn("[robo] status", e?.message || e);
        }
      }
      const nomes = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages || []) {
        // A paciente escreveu: abre a janela de 24h em que a resposta da clínica é grátis.
        const marcarJanela = () => marcarMensagemDaPaciente(admin, { orgId: conexao.org_id, telefone: String(m.from), quando: m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date() });
        // "Não quero receber" (botão do modelo de campanha) ou "SAIR": sai das campanhas (LGPD).
        const textoMsg = m.button?.text || m.interactive?.button_reply?.title || m.text?.body || "";
        if ((m.type === "button" || m.type === "interactive" || m.type === "text") && pedeSair(textoMsg)) {
          try {
            const r = await optoutPorTelefone(admin, { orgId: conexao.org_id, telefone: String(m.from) });
            if (r.marcadas) {
              const enviar = deps.enviar || ((corpo) => enviarMensagem({ phoneNumberId: conexao.phone_number_id, token: deps.token ?? decifrarToken(conexao.token_cifrado), corpo }));
              await enviar({ messaging_product: "whatsapp", to: String(m.from), type: "text", text: { body: "Pronto, você não vai mais receber novidades da clínica por aqui. Os lembretes dos seus horários continuam." } });
            }
            feitos.push({ feito: "optout", marcadas: r.marcadas || 0 });
            await marcarJanela();
          } catch (e) {
            console.warn("[robo] optout", e?.message || e);
            feitos.push({ feito: "erro" });
          }
          continue;
        }
        try {
          feitos.push(
            await tratarMensagem(
              admin,
              { conexao, telefone: String(m.from), nome: nomes[m.from] || null, metaId: m.id, tipo: m.type, texto: m.text?.body || m.button?.text || "", mediaId: m.audio?.id || null },
              deps
            )
          );
          await marcarJanela();
        } catch (e) {
          console.error("[robo] mensagem", e?.message || e);
          feitos.push({ feito: "erro" });
        }
      }
    }
  }
  return feitos;
}
