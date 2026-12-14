/**
 * Job de lembrete automático: busca agendamentos das próximas 24h sem reminder_sent_at
 * e envia e-mail (Resend) e/ou WhatsApp Cloud API.
 *
 * POST ou GET /api/lembretes-auto
 * Cron (Vercel): Authorization Bearer CRON_SECRET — todas as clínicas.
 * Clínica logada: Bearer JWT + ?org=uuid — só a organização da sessão.
 */
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "crypto";
import { isCronAuthorized, requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { canonicalPhoneDigits } from "../lib/phone-match.js";
import { persistApiEvent } from "../lib/observability.js";
import { mapaSilencioPorCliente, estaEmSilencio, SILENCIO_EVENT_TYPE } from "../js/utils/whatsapp-regua.js";
import {
  decifrarToken,
  decisaoWhatsappClinica,
  enviarMensagem,
  inicioDoMes,
  mensagemLembrete,
  mensagemPesquisa,
  tipoLembrete,
} from "../lib/whatsapp-clinica.js";
import { avisoLembrete, enviarParaPaciente } from "../lib/portal-push.js";
import { conferirSinaisAtrasados } from "../lib/sinal-pix.js";
import { conferirMensalidadesAtrasadas } from "../lib/clube-assinatura.js";
import { enviarPesquisasPendentes } from "../lib/avaliacoes-indicacao.js";
import { processarFilaCampanhas } from "../lib/campanhas.js";
import { depsReais as depsCampanhas } from "./campanhas.js";
import { janelaDaPaciente, registrarEnvio } from "../lib/whatsapp-economia.js";
import { CANAIS, corpoTextoLivre, escolherCanal, textoLembreteJanela } from "../js/utils/whatsapp-economia.js";

/** Hoje, amanhã e hora atual em Brasília (o servidor roda em UTC). */
export function agoraBrasilia(agora = new Date()) {
  const fmt = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false }).format(agora);
  return { hojeIso: fmt(agora), amanhaIso: fmt(new Date(agora.getTime() + 24 * 3600 * 1000)), hhmm };
}

/**
 * Decide se o cron pode disparar WhatsApp. Não envia.
 * @returns {{ enviar: boolean, reason: string|null }}
 */
export function decisaoWhatsappLembrete({ events, hojeIso, clientId, temTelefone, origem } = {}) {
  if (origem === "lote" || origem === "cron") {
    return { enviar: false, reason: "humano_clica" };
  }
  if (!temTelefone) return { enviar: false, reason: "sem_telefone" };
  if (estaEmSilencio(mapaSilencioPorCliente(events || [], hojeIso), clientId)) {
    return { enviar: false, reason: "silencio_humano" };
  }
  return { enviar: true, reason: null };
}

function getAdmin() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL e SUPABASE_SERVICE_KEY são obrigatórios");
  return createClient(url, key, { auth: { persistSession: false } });
}


function formatDateBr(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = String(isoDate).split("-");
  if (!d) return isoDate;
  return `${d}/${m}/${y}`;
}

function buildTexto({ nome, data, hora, clinica, link }) {
  const base = `Olá, ${nome}! Lembrete: você tem agendamento dia ${data} às ${hora}.`;
  if (link) return `${base} Confirme sua presença: ${link} — ${clinica}`;
  return `${base} — ${clinica}`;
}

async function sendEmail(to, subject, body) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, reason: "sem_resend" };
  const from = process.env.INVITE_EMAIL_FROM || "SkinClinic <onboarding@resend.dev>";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from, to: [to], subject, text: body })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    return { sent: false, reason: "resend_erro", detail };
  }
  return { sent: true, channel: "email" };
}

async function sendWhatsapp(toDigits, text) {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_ID;
  if (!token || !phoneId || !toDigits) return { sent: false, reason: "sem_whatsapp" };
  const url = `https://graph.facebook.com/v21.0/${phoneId}/messages`;
  const payload = {
    messaging_product: "whatsapp",
    to: toDigits,
    type: "text",
    text: { preview_url: true, body: text }
  };
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    return { sent: false, reason: "whatsapp_erro", detail };
  }
  return { sent: true, channel: "whatsapp" };
}

/**
 * O que vai junto no lembrete (numa mensagem só): orientações de preparo do
 * procedimento e o Pix do sinal ainda em aberto. Banco sem as colunas: nada a juntar.
 */
export async function detalhesDoHorario(admin, ag) {
  const out = { procedimento: "", preparo: "", sinal: null };
  try {
    const { data: a } = await admin.from("agenda").select("*").eq("id", ag.id).eq("org_id", ag.org_id).maybeSingle();
    if (!a) return out;
    out.procedimento = a.procedimento || "";
    if (a.procedure_id) {
      const { data: p } = await admin.from("procedures").select("*").eq("id", a.procedure_id).eq("org_id", ag.org_id).maybeSingle();
      if (p) {
        out.procedimento = p.name || out.procedimento;
        out.preparo = String(p.preparo || "").trim();
      }
    }
    if ((a.sinal_status === "pendente" || a.sinal_status === "atrasado") && a.sinal_cobranca_id) {
      const { data: cob } = await admin.from("cobrancas_app").select("status, valor, copia_e_cola").eq("id", a.sinal_cobranca_id).maybeSingle();
      if (cob?.status === "aguardando_pagamento" && cob.copia_e_cola) out.sinal = { valor: Number(cob.valor) || Number(a.sinal_valor) || 0, copiaECola: cob.copia_e_cola, prazo: a.sinal_prazo || null };
    }
  } catch (_) {}
  return out;
}

async function logEnvio(admin, row) {
  try {
    await admin.from("whatsapp_logs").insert(row);
  } catch (_) {}
}

export default async function lembretesAuto(req, res) {
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  let orgFiltro = null;
  if (!isCronAuthorized(req)) {
    try {
      const auth = await requireStaffAccess(req, { permission: "dashboard:view" });
      orgFiltro = auth.orgId;
    } catch (e) {
      return sendAuthError(res, e);
    }
  }

  let admin;
  try {
    admin = getAdmin();
  } catch (e) {
    console.error("[lembretes-auto] admin", e?.message || e);
    return res.status(500).json({ error: "Erro interno" });
  }
  const now = new Date();
  const { hojeIso: today, amanhaIso: tomorrow, hhmm: agoraHHMM } = agoraBrasilia(now);
  const baseUrl = (process.env.BASE_URL || "").replace(/\/$/, "") || "https://skinclinic-one.vercel.app";

  // Véspera usa reminder_sent_at; o do dia usa reminder_dia_sent_at (SQL do WhatsApp da clínica).
  let temMarcaDia = true;
  let query = admin
    .from("agenda")
    .select("id, org_id, data, hora, cliente_id, reminder_sent_at, reminder_dia_sent_at, cancelled_at")
    .gte("data", today)
    .lte("data", tomorrow);
  if (orgFiltro) query = query.eq("org_id", orgFiltro);

  let { data: itens, error } = await query;
  if (error && String(error.message || "").includes("reminder_dia_sent_at")) {
    temMarcaDia = false;
    let q1 = admin
      .from("agenda")
      .select("id, org_id, data, hora, cliente_id, reminder_sent_at, cancelled_at")
      .gte("data", today)
      .lte("data", tomorrow)
      .is("reminder_sent_at", null);
    if (orgFiltro) q1 = q1.eq("org_id", orgFiltro);
    const r1 = await q1;
    itens = r1.data;
    error = r1.error;
  }
  if (error && String(error.message || "").includes("cancelled_at")) {
    let q2 = admin
      .from("agenda")
      .select("id, org_id, data, hora, cliente_id, reminder_sent_at")
      .gte("data", today)
      .lte("data", tomorrow)
      .is("reminder_sent_at", null);
    if (orgFiltro) q2 = q2.eq("org_id", orgFiltro);
    const retry = await q2;
    itens = retry.data;
    error = retry.error;
  }

  if (error) {
    console.error("[lembretes-auto]", error);
    return res.status(500).json({ error: "Erro interno" });
  }

  const pendentes = (itens || [])
    .filter((a) => a.cliente_id && !a.cancelled_at)
    .map((a) => ({ ...a, tipo: tipoLembrete({ data: a.data, hora: a.hora, hojeIso: today, amanhaIso: tomorrow, agoraHHMM }) }))
    .filter((a) => {
      if (a.tipo === "vespera") return !a.reminder_sent_at;
      if (a.tipo === "dia") return temMarcaDia ? !a.reminder_dia_sent_at : !a.reminder_sent_at;
      return false;
    });
  const resultados = [];
  // Número de WhatsApp de cada clínica e uso do mês (busca uma vez por clínica).
  const conexoes = new Map();
  async function conexaoDaClinica(orgId) {
    if (conexoes.has(orgId)) return conexoes.get(orgId);
    let c = null;
    try {
      const { data } = await admin.from("whatsapp_conexoes").select("*").eq("org_id", orgId).maybeSingle();
      if (data) {
        const { count } = await admin
          .from("whatsapp_logs")
          .select("id", { count: "exact", head: true })
          .eq("org_id", orgId)
          .eq("status", "enviado")
          .ilike("channel", "%whatsapp%")
          .gte("created_at", inicioDoMes(now));
        c = { ...data, usadas: count || 0 };
      }
    } catch (_) {
      c = null; // sem a tabela: segue só com e-mail
    }
    conexoes.set(orgId, c);
    return c;
  }

  for (const ag of pendentes) {
    if (orgFiltro && String(ag.org_id) !== String(orgFiltro)) {
      resultados.push({ id: ag.id, org_id: ag.org_id, ok: false, envios: [{ sent: false, reason: "cliente_outra_org" }] });
      continue;
    }
    const orgDoCliente = orgFiltro || ag.org_id;
    const { data: cli } = await admin
      .from("clients")
      .select("id, name, email, phone")
      .eq("id", ag.cliente_id)
      .eq("org_id", orgDoCliente)
      .maybeSingle();

    if (!cli) {
      resultados.push({ id: ag.id, org_id: ag.org_id, ok: false, envios: [{ sent: false, reason: "cliente_outra_org" }] });
      continue;
    }

    const nome = cli?.name || "Cliente";
    const email = (cli?.email || "").trim();
    const tel = canonicalPhoneDigits(cli?.phone);
    const dataFmt = formatDateBr(ag.data);
    const hora = ag.hora ? String(ag.hora).slice(0, 5) : "";

    let { data: org } = await admin.from("organizations").select("id, name").eq("id", ag.org_id).maybeSingle();
    const clinica = org?.name || "Clínica";

    let link = "";
    try {
      const token = randomUUID();
      await admin.from("appointment_confirmations").insert({
        appointment_id: ag.id,
        org_id: ag.org_id,
        token
      });
      link = `${baseUrl}/portal.html?confirmToken=${encodeURIComponent(token)}`;
    } catch (_) {}

    const texto = buildTexto({ nome, data: dataFmt, hora, clinica, link });
    const assunto = `Lembrete: agendamento ${dataFmt} às ${hora} — ${clinica}`;

    const envios = [];
    const extra = await detalhesDoHorario(admin, ag);
    // E-mail: uma vez por horário (na véspera, ou no dia se foi marcado em cima da hora).
    if (email && !ag.reminder_sent_at) envios.push(await sendEmail(email, assunto, texto));
    // 1º: aviso no celular pelo portal (sem custo). Se chegou, não gasta WhatsApp.
    let viaPush = false;
    try {
      const push = await enviarParaPaciente(admin, {
        orgId: ag.org_id,
        clientId: cli.id,
        aviso: avisoLembrete({ tipo: ag.tipo, clinica, data: dataFmt.slice(0, 5), hora, confirmToken: link ? link.split("confirmToken=")[1] : null, baseUrl, sinalPendente: !!extra.sinal, preparo: extra.preparo }),
      });
      if (push.enviados > 0) {
        viaPush = true;
        envios.push({ sent: true, channel: "push", aparelhos: push.enviados });
        await registrarEnvio(admin, { orgId: ag.org_id, clientId: cli.id, agendaId: ag.id, tipo: "lembrete", canal: CANAIS.portal });
      }
    } catch (_) { /* sem a tabela ou sem chaves: segue para o WhatsApp */ }
    const conexao = viaPush ? null : await conexaoDaClinica(ag.org_id);
    if (conexao && tel.length >= 12) {
      const { data: evsSil } = await admin
        .from("client_events")
        .select("client_id, event_type, description, created_at")
        .eq("org_id", ag.org_id)
        .eq("client_id", cli.id)
        .eq("event_type", SILENCIO_EVENT_TYPE)
        .order("created_at", { ascending: true })
        .limit(50);
      const emSilencio = estaEmSilencio(mapaSilencioPorCliente(evsSil || [], today), cli.id);
      const dec = decisaoWhatsappClinica({ conexao, tipo: ag.tipo, usadasNoMes: conexao.usadas, emSilencio, telefone: tel });
      // A paciente escreveu há menos de 24h: texto normal, de graça, com tudo numa mensagem só.
      const janela = !emSilencio && (await janelaDaPaciente(admin, { orgId: ag.org_id, telefone: tel, agora: now }));
      const escolha = escolherCanal({
        whatsappOk: !!(conexao.ativo && conexao.phone_number_id && conexao.token_cifrado),
        telefoneOk: true,
        emSilencio,
        janelaAberta: janela,
        modeloAprovado: dec.reason !== "modelo_nao_aprovado",
        dentroDoLimite: dec.reason !== "limite_mensal",
      });
      if (escolha.canal === CANAIS.janela) {
        let token = null;
        try {
          token = decifrarToken(conexao.token_cifrado);
        } catch (_) {
          envios.push({ sent: false, reason: "chave_invalida" });
        }
        if (token) {
          const texto = textoLembreteJanela({
            tipo: ag.tipo,
            nome,
            clinica,
            data: dataFmt.slice(0, 5),
            hora,
            linkConfirmar: link,
            sinal: extra.sinal,
            preparo: extra.preparo,
            procedimento: extra.procedimento,
            baseUrl,
          });
          const r = await enviarMensagem({ phoneNumberId: conexao.phone_number_id, token, corpo: corpoTextoLivre(tel, texto) });
          // Grátis: não conta no limite do plano (canal sem "whatsapp" no nome).
          envios.push(r.sent ? { ...r, channel: "janela_gratis" } : r);
          if (r.sent) await registrarEnvio(admin, { orgId: ag.org_id, clientId: cli.id, agendaId: ag.id, tipo: "lembrete", canal: CANAIS.janela });
        }
      } else if (!dec.enviar) {
        envios.push({ sent: false, reason: dec.reason });
      } else {
        let token = null;
        try {
          token = decifrarToken(conexao.token_cifrado);
        } catch (_) {
          envios.push({ sent: false, reason: "chave_invalida" });
        }
        if (token) {
          const corpo = mensagemLembrete({
            tipo: ag.tipo,
            para: tel,
            nome: String(nome).split(" ")[0],
            clinica,
            data: dataFmt.slice(0, 5),
            hora,
            confirmToken: link ? link.split("confirmToken=")[1] : null,
          });
          const r = await enviarMensagem({ phoneNumberId: conexao.phone_number_id, token, corpo });
          envios.push(r);
          if (r.sent) {
            conexao.usadas += 1;
            await registrarEnvio(admin, { orgId: ag.org_id, clientId: cli.id, agendaId: ag.id, tipo: "lembrete", canal: CANAIS.modelo });
          }
        }
      }
    } else if (!viaPush && tel.length >= 12) {
      const { data: evs } = await admin
        .from("client_events")
        .select("client_id, event_type, description, created_at")
        .eq("org_id", ag.org_id)
        .eq("client_id", cli.id)
        .eq("event_type", SILENCIO_EVENT_TYPE)
        .order("created_at", { ascending: true })
        .limit(50);
      const hoje = now.toISOString().slice(0, 10);
      const wa = decisaoWhatsappLembrete({
        events: evs || [],
        hojeIso: hoje,
        clientId: cli.id,
        temTelefone: true,
        origem: "lote",
      });
      if (!wa.enviar) {
        envios.push({ sent: false, reason: wa.reason });
      } else {
        envios.push(await sendWhatsapp(tel, texto));
      }
    }

    const ok = envios.some((e) => e.sent);
    if (ok) {
      const marca = ag.tipo === "dia" && temMarcaDia ? { reminder_dia_sent_at: new Date().toISOString() } : {};
      if (viaPush) marca.reminder_push_at = new Date().toISOString();
      if (!ag.reminder_sent_at) marca.reminder_sent_at = new Date().toISOString();
      await admin.from("agenda").update(marca).eq("id", ag.id);
    }
    await logEnvio(admin, {
      org_id: ag.org_id,
      agenda_id: ag.id,
      channel: envios.map((e) => e.channel).filter(Boolean).join(",") || "nenhum",
      destino: email || tel || "",
      status: ok ? "enviado" : "falhou",
      detalhe: JSON.stringify(envios)
    });
    resultados.push({ id: ag.id, org_id: ag.org_id, ok, envios });
  }

  const sent = resultados.filter((r) => r.ok).length;
  const porOrg = new Map();
  for (const r of resultados) {
    const oid = r.org_id;
    if (!oid) continue;
    const cur = porOrg.get(oid) || { scanned: 0, sent: 0 };
    cur.scanned += 1;
    if (r.ok) cur.sent += 1;
    porOrg.set(oid, cur);
  }
  if (porOrg.size) {
    for (const [oid, st] of porOrg) {
      persistApiEvent({
        kind: "job_run",
        status: 200,
        method: req.method,
        route: "/api/lembretes-auto",
        orgId: oid,
        message: `scanned=${st.scanned} sent=${st.sent}`,
      });
    }
  } else {
    persistApiEvent({
      kind: "job_run",
      status: 200,
      method: req.method,
      route: "/api/lembretes-auto",
      orgId: orgFiltro,
      message: `scanned=${pendentes.length} sent=${sent}`,
    });
  }

  // Rodada do robô (todas as clínicas): sinal que passou do prazo vira "atrasado" e a clínica é avisada.
  let sinaisAtrasados = 0;
  if (!orgFiltro) {
    try {
      sinaisAtrasados = (await conferirSinaisAtrasados(admin, { agora: now })).atrasados || 0;
    } catch (e) {
      console.warn("[lembretes-auto] sinais", e?.message || e);
    }
  }
  // Clube: assinatura sem mensalidade paga há mais de 35 dias vira "em atraso" e a clínica é avisada.
  let clubeAtrasadas = 0;
  if (!orgFiltro) {
    try {
      clubeAtrasadas = (await conferirMensalidadesAtrasadas(admin, { agora: now })).atrasadas || 0;
    } catch (e) {
      console.warn("[lembretes-auto] clube", e?.message || e);
    }
  }

  // Pesquisa de satisfação: sai horas depois da baixa, pelo aviso do portal ou pelo WhatsApp oficial da clínica.
  let pesquisas = { enviadas: 0, sem_canal: 0 };
  if (!orgFiltro) {
    try {
      pesquisas = await enviarPesquisasPendentes(admin, {
        agora: now,
        baseUrl,
        enviarPush: enviarParaPaciente,
        conexaoDaClinica,
        decisaoWhats: decisaoWhatsappClinica,
        enviarWhats: async ({ conexao, para, nome, clinica, token }) => {
          const chave = decifrarToken(conexao.token_cifrado);
          return enviarMensagem({ phoneNumberId: conexao.phone_number_id, token: chave, corpo: mensagemPesquisa({ para, nome, clinica, token }) });
        },
        janelaAberta: ({ orgId, telefone }) => janelaDaPaciente(admin, { orgId, telefone, agora: now }),
        enviarWhatsTexto: ({ conexao, para, texto }) => enviarMensagem({ phoneNumberId: conexao.phone_number_id, token: decifrarToken(conexao.token_cifrado), corpo: corpoTextoLivre(para, texto) }),
        registrar: (dados) => registrarEnvio(admin, dados),
      });
    } catch (e) {
      console.warn("[lembretes-auto] pesquisas", e?.message || e);
    }
  }

  // Campanhas confirmadas pela clínica: continua o WhatsApp que passou do limite de ontem.
  let campanhas = { whatsapp: 0, portal: 0 };
  if (!orgFiltro) {
    try {
      campanhas = await processarFilaCampanhas(admin, { agora: now, baseUrl, deps: depsCampanhas(baseUrl) });
    } catch (e) {
      console.warn("[lembretes-auto] campanhas", e?.message || e);
    }
  }

  return res.status(200).json({
    ok: true,
    campanhas_enviadas: (campanhas.whatsapp || 0) + (campanhas.portal || 0),
    scanned: pendentes.length,
    sent,
    sinais_atrasados: sinaisAtrasados,
    clube_atrasadas: clubeAtrasadas,
    pesquisas_enviadas: pesquisas.enviadas || 0,
    resultados
  });
}
