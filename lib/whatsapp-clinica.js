/**
 * WhatsApp oficial (Meta Cloud API) com o número de cada clínica.
 *  - A chave de acesso da clínica fica cifrada no banco (AES-256-GCM com
 *    WHATSAPP_TOKEN_KEY, só no servidor). O navegador nunca vê a chave.
 *  - Lembrete iniciado pela clínica exige modelo aprovado pela Meta:
 *    véspera e dia, os dois com botão "Confirmar presença".
 *  - Limite de mensagens por mês por clínica (incluso no plano).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { erroMetaPt } from "./whatsapp-erros.js";

export const GRAPH = "https://graph.facebook.com/v21.0";
export const LIMITE_MENSAL_PADRAO = 300;

export const MODELOS = {
  vespera: "skinclinic_lembrete_vespera",
  dia: "skinclinic_lembrete_dia",
  pesquisa: "skinclinic_pesquisa_atendimento",
  campanha: "skinclinic_campanha_novidade",
};

export const BOTAO_SAIR = "Não quero receber";
export const BOTAO_AVISOS_PORTAL = "Avisos grátis no app";

/* ---------- Chave cifrada ---------- */

function chaveCifra(env = process.env) {
  const segredo = String(env.WHATSAPP_TOKEN_KEY || "");
  if (segredo.length < 16) throw new Error("Falta WHATSAPP_TOKEN_KEY no servidor (mínimo 16 caracteres).");
  return createHash("sha256").update(segredo).digest();
}

export function cifrarToken(token, env) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chaveCifra(env), iv);
  const dados = Buffer.concat([c.update(String(token), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), dados.toString("base64")].join(":");
}

export function decifrarToken(cifrado, env) {
  const [v, iv, tag, dados] = String(cifrado || "").split(":");
  if (v !== "v1" || !iv || !tag || !dados) throw new Error("Chave do WhatsApp em formato desconhecido.");
  const d = createDecipheriv("aes-256-gcm", chaveCifra(env), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(dados, "base64")), d.final()]).toString("utf8");
}

/* ---------- Modelos de mensagem (enviados para aprovação da Meta) ---------- */

export function definicoesModelos(baseUrl) {
  const base = String(baseUrl || "").replace(/\/$/, "");
  const botao = {
    type: "BUTTONS",
    buttons: [
      {
        type: "URL",
        text: "Confirmar presença",
        url: `${base}/portal.html?confirmToken={{1}}`,
        example: [`${base}/portal.html?confirmToken=exemplo123`],
      },
      // Convite fixo (sem parâmetro): os próximos avisos chegam de graça pelo portal.
      { type: "URL", text: BOTAO_AVISOS_PORTAL, url: `${base}/portal.html?avisos=1` },
    ],
  };
  return [
    {
      name: MODELOS.vespera,
      language: "pt_BR",
      category: "UTILITY",
      components: [
        {
          type: "BODY",
          text: "Olá, {{1}}! Lembrete da {{2}}: seu horário é amanhã, {{3}}, às {{4}}. Toque no botão para confirmar sua presença.",
          example: { body_text: [["Ana", "Clínica Bella", "12/03", "14:00"]] },
        },
        botao,
      ],
    },
    {
      name: MODELOS.dia,
      language: "pt_BR",
      category: "UTILITY",
      components: [
        {
          type: "BODY",
          text: "Olá, {{1}}! A {{2}} lembra: seu horário é hoje, às {{3}}. Se ainda não confirmou, toque no botão.",
          example: { body_text: [["Ana", "Clínica Bella", "14:00"]] },
        },
        botao,
      ],
    },
    {
      // Pesquisa de satisfação depois do atendimento. Não fala em prêmio (CFM 2.336/2023).
      name: MODELOS.pesquisa,
      language: "pt_BR",
      category: "UTILITY",
      components: [
        {
          type: "BODY",
          text: "Olá, {{1}}! Obrigada pela visita à {{2}}. Como foi seu atendimento? Toque no botão para dar sua nota de 1 a 5.",
          example: { body_text: [["Ana", "Clínica Bella"]] },
        },
        {
          type: "BUTTONS",
          buttons: [
            {
              type: "URL",
              text: "Dar minha nota",
              url: `${base}/avaliacao.html?t={{1}}`,
              example: [`${base}/avaliacao.html?t=exemplo123exemplo123`],
            },
          ],
        },
      ],
    },
    {
      // Campanha da clínica (marketing): a Meta cobra por mensagem no Brasil.
      // O botão de sair deixa a paciente pedir para não receber mais (LGPD).
      name: MODELOS.campanha,
      language: "pt_BR",
      category: "MARKETING",
      components: [
        {
          type: "BODY",
          text: "Olá, {{1}}! A {{2}} tem um recado para você: {{3}} Se não quiser mais receber novidades, toque no botão abaixo.",
          example: { body_text: [["Ana", "Clínica Bella", "Neste mês a limpeza de pele está com 15% de desconto. Responda aqui para marcar."]] },
        },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: BOTAO_SAIR }] },
      ],
    },
  ];
}

/** Corpo do envio de uma campanha (modelo de marketing aprovado). Texto em uma linha só. */
export function mensagemCampanha({ para, nome, clinica, texto }) {
  const curto = (t, max) => ({ type: "text", text: String(t || "").slice(0, max) || "-" });
  return {
    messaging_product: "whatsapp",
    to: para,
    type: "template",
    template: {
      name: MODELOS.campanha,
      language: { code: "pt_BR" },
      components: [{ type: "body", parameters: [curto(nome, 60), curto(clinica, 60), curto(String(texto || "").replace(/[\r\n\t]+/g, " "), 1000)] }],
    },
  };
}

/** Corpo do envio da pesquisa de satisfação (modelo + botão com o código da pesquisa). */
export function mensagemPesquisa({ para, nome, clinica, token }) {
  const texto = (t) => ({ type: "text", text: String(t || "").slice(0, 60) || "-" });
  return {
    messaging_product: "whatsapp",
    to: para,
    type: "template",
    template: {
      name: MODELOS.pesquisa,
      language: { code: "pt_BR" },
      components: [
        { type: "body", parameters: [texto(nome), texto(clinica)] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: String(token || "") }] },
      ],
    },
  };
}

/** Corpo do envio do lembrete (modelo + parâmetros + botão com o código de confirmação). */
export function mensagemLembrete({ tipo, para, nome, clinica, data, hora, confirmToken }) {
  const texto = (t) => ({ type: "text", text: String(t || "").slice(0, 60) || "-" });
  const corpo = tipo === "vespera" ? [nome, clinica, data, hora] : [nome, clinica, hora];
  const components = [{ type: "body", parameters: corpo.map(texto) }];
  if (confirmToken) {
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: confirmToken }] });
  }
  return {
    messaging_product: "whatsapp",
    to: para,
    type: "template",
    template: { name: tipo === "vespera" ? MODELOS.vespera : MODELOS.dia, language: { code: "pt_BR" }, components },
  };
}

/* ---------- Quando e se envia ---------- */

/**
 * Tipo do lembrete para um horário: "vespera" (amanhã) ou "dia" (hoje, ainda por vir,
 * com pelo menos 1 hora de antecedência). null = nada a enviar agora.
 */
export function tipoLembrete({ data, hora, hojeIso, amanhaIso, agoraHHMM }) {
  if (data === amanhaIso) return "vespera";
  if (data === hojeIso) {
    const [h, m] = String(hora || "00:00").slice(0, 5).split(":").map(Number);
    const [ah, am] = String(agoraHHMM || "00:00").split(":").map(Number);
    return h * 60 + m - (ah * 60 + am) >= 60 ? "dia" : null;
  }
  return null;
}

/** Decide se manda pelo WhatsApp da clínica. Não envia. */
export function decisaoWhatsappClinica({ conexao, tipo, usadasNoMes, emSilencio, telefone }) {
  if (!conexao?.ativo || !conexao?.phone_number_id || !conexao?.token_cifrado) return { enviar: false, reason: "sem_conexao" };
  const aprovados = conexao.modelos_status || {};
  if (aprovados[tipo] !== "APPROVED") return { enviar: false, reason: "modelo_nao_aprovado" };
  if (!telefone || String(telefone).length < 12) return { enviar: false, reason: "sem_telefone" };
  if (emSilencio) return { enviar: false, reason: "silencio_humano" };
  const limite = Number(conexao.limite_mensal) || LIMITE_MENSAL_PADRAO;
  if ((Number(usadasNoMes) || 0) >= limite) return { enviar: false, reason: "limite_mensal" };
  return { enviar: true, reason: null };
}

/* ---------- Chamadas à Meta ---------- */

async function graph(caminho, { token, method = "GET", body, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(`${GRAPH}/${caminho}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, json };
}

/** Confere o número com a Meta antes de salvar (nome verificado e número exibido). */
export async function conferirNumero({ phoneNumberId, token, fetchImpl }) {
  const r = await graph(`${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`, { token, fetchImpl });
  if (!r.ok) return { ok: false, erro: r.json?.error ? erroMetaPt(r.json) : "A Meta não reconheceu o número ou a chave." };
  return { ok: true, display_phone: r.json.display_phone_number || "", verified_name: r.json.verified_name || "" };
}

/** Pede à Meta a criação dos modelos (ficam "PENDING" até aprovar). Modelo já existente não é erro. */
export async function criarModelos({ wabaId, token, baseUrl, fetchImpl }) {
  const resultado = {};
  for (const m of definicoesModelos(baseUrl)) {
    const r = await graph(`${encodeURIComponent(wabaId)}/message_templates`, { token, method: "POST", body: m, fetchImpl });
    const msg = String(r.json?.error?.message || r.json?.error?.error_user_msg || "");
    resultado[m.name] = r.ok ? r.json?.status || "PENDING" : /already exists|já existe|duplicate/i.test(msg) ? "EXISTE" : `ERRO: ${msg || r.status}`;
  }
  return resultado;
}

/** Situação dos modelos na Meta: { vespera: "APPROVED"|"PENDING"|"REJECTED"|..., dia: ... } */
export async function statusModelos({ wabaId, token, fetchImpl }) {
  const r = await graph(`${encodeURIComponent(wabaId)}/message_templates?fields=name,status&limit=100`, { token, fetchImpl });
  if (!r.ok) return { ok: false, erro: r.json?.error ? erroMetaPt(r.json) : "Não consegui consultar os modelos." };
  const porNome = Object.fromEntries((r.json?.data || []).map((t) => [t.name, t.status]));
  return { ok: true, status: { vespera: porNome[MODELOS.vespera] || "AUSENTE", dia: porNome[MODELOS.dia] || "AUSENTE", pesquisa: porNome[MODELOS.pesquisa] || "AUSENTE", campanha: porNome[MODELOS.campanha] || "AUSENTE" } };
}

export async function enviarMensagem({ phoneNumberId, token, corpo, fetchImpl }) {
  const r = await graph(`${encodeURIComponent(phoneNumberId)}/messages`, { token, method: "POST", body: corpo, fetchImpl });
  if (!r.ok) return { sent: false, reason: "whatsapp_erro", detail: r.json?.error ? erroMetaPt(r.json) : String(r.status), codigo: r.json?.error?.code || null };
  return { sent: true, channel: "whatsapp", id: r.json?.messages?.[0]?.id || null };
}

/** Áudio do WhatsApp: até 3 MB (vários minutos de voz). */
export const AUDIO_MAX_BYTES = 3 * 1024 * 1024;
const HOST_MIDIA = /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/i;

/** Baixa o áudio da paciente. Fica só na memória. A chave só vai para endereços da Meta. */
export async function baixarAudio({ mediaId, token, fetchImpl = fetch }) {
  const r = await graph(encodeURIComponent(mediaId), { token, fetchImpl });
  if (!r.ok || !r.json?.url) throw new Error("A Meta não liberou o áudio.");
  if (Number(r.json.file_size) > AUDIO_MAX_BYTES) throw new Error("Áudio grande demais.");
  const url = new URL(r.json.url);
  if (url.protocol !== "https:" || !HOST_MIDIA.test(url.hostname)) throw new Error("Endereço do áudio não é da Meta.");
  const a = await fetchImpl(url.href, { headers: { Authorization: `Bearer ${token}` } });
  if (!a.ok) throw new Error("Não consegui baixar o áudio.");
  const audio = Buffer.from(await a.arrayBuffer());
  if (!audio.length || audio.length > AUDIO_MAX_BYTES) throw new Error("Áudio vazio ou grande demais.");
  return { audio, mime: r.json.mime_type || "audio/ogg" };
}

/**
 * Mensagem de teste do assistente: usa o modelo "hello_world" que a Meta cria em
 * toda conta nova (funciona fora da janela de 24h, sem esperar aprovação).
 */
export function mensagemTeste(para) {
  return { messaging_product: "whatsapp", to: para, type: "template", template: { name: "hello_world", language: { code: "en_US" } } };
}

/** Inscreve o app na conta (sem isso as mensagens das pacientes não chegam ao robô). */
export async function inscreverApp({ wabaId, token, fetchImpl }) {
  const r = await graph(`${encodeURIComponent(wabaId)}/subscribed_apps`, { token, method: "POST", fetchImpl });
  return r.ok ? { ok: true } : { ok: false, erro: erroMetaPt(r.json) };
}

/** Telefone digitado na tela → formato da Meta (55 + DDD + número). */
export function telefoneMeta(t) {
  let d = String(t || "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d.length >= 12 && d.length <= 13 ? d : null;
}

/** Início do mês (UTC) para contar o uso. */
export function inicioDoMes(agora = new Date()) {
  return new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1)).toISOString();
}
