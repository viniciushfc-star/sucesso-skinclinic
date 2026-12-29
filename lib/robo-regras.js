/**
 * Robô de atendimento: regras puras (sem banco, sem IA), para o servidor e os testes.
 *  - Aprendizado: tira dados pessoais, descarta o que fala de saúde, junta
 *    "pergunta da paciente → resposta da atendente" e resume o jeito de escrever.
 *  - Segurança: pedido de pessoa, urgência clínica, limite do mês, trava de
 *    diagnóstico/promessa e preço que não está na tabela da clínica.
 */
import { createHash } from "node:crypto";

export const LIMITE_MENSAL_ROBO = 500;
export const LIMITE_MAXIMO_ROBO = 2000;
export const HORAS_HUMANO = 12;

export const MSG_HUMANO = "Claro! Já chamei uma pessoa da equipe para falar com você. Assim que alguém estiver livre, responde por aqui. 😊";
export const MSG_URGENCIA =
  "Entendi. Vou chamar a equipe agora para te orientar. Se estiver com muita dor, falta de ar, sangramento que não para ou inchaço que piora rápido, procure um pronto-socorro ou ligue 192.";
export const MSG_LIMITE = "Recebi sua mensagem! Uma pessoa da equipe já vai te responder por aqui.";
export const MSG_SO_TEXTO = "Por aqui não consegui entender esse arquivo. Pode me contar por texto? Se preferir, peço para alguém da equipe te responder.";

/** A equipe confirma: o robô nunca cancela sozinho. */
export function msgPedidoCancelamento({ data, hora } = {}) {
  const [, m, d] = String(data || "").split("-");
  return `Entendi! Já pedi para a equipe confirmar o cancelamento do seu horário${d && m ? ` de ${d}/${m}` : ""}${hora ? ` às ${String(hora).slice(0, 5)}` : ""}. Te aviso por aqui assim que confirmarem.`;
}
export function msgCancelado({ data, hora } = {}) {
  const [, m, d] = String(data || "").split("-");
  return `Prontinho, seu horário${d && m ? ` de ${d}/${m}` : ""}${hora ? ` às ${String(hora).slice(0, 5)}` : ""} foi cancelado. Quando quiser marcar de novo, é só chamar por aqui.`;
}

const PREFIXO_CANCELAR = "cancelar:";
/** O pedido fica no motivo da conversa: "cancelar:<id do horário>". */
export const motivoCancelar = (agendaId) => `${PREFIXO_CANCELAR}${agendaId}`;
export function agendaDoPedido(conversa) {
  const m = String(conversa?.motivo_humano || "");
  return conversa?.precisa_humano && m.startsWith(PREFIXO_CANCELAR) ? m.slice(PREFIXO_CANCELAR.length) : null;
}

/* ---------- Tempo de resposta ---------- */

const ehPassagem = (texto) => {
  const t = String(texto || "");
  return [MSG_HUMANO, MSG_URGENCIA, MSG_LIMITE].some((m) => t.endsWith(m)) || /Já pedi para a equipe confirmar o cancelamento/.test(t);
};
const mediana = (l) => {
  if (!l.length) return null;
  const o = [...l].sort((a, b) => a - b);
  const i = Math.floor(o.length / 2);
  return Math.round(o.length % 2 ? o[i] : (o[i - 1] + o[i]) / 2);
};

/**
 * Tempo (segundos, mediana) até o robô e até a equipe responderem, e quem está esperando.
 * Quando o robô só passa para a equipe, a paciente continua esperando a equipe.
 * @param mensagens [{ conversa_id, autor, texto, created_at }] em qualquer ordem
 */
export function medirAtendimento(mensagens = [], agora = new Date()) {
  const porConversa = new Map();
  for (const m of [...mensagens].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))) {
    if (!porConversa.has(m.conversa_id)) porConversa.set(m.conversa_id, []);
    porConversa.get(m.conversa_id).push(m);
  }
  const robo = [];
  const equipe = [];
  const esperando = {};
  for (const [id, msgs] of porConversa) {
    let desde = null;
    let passou = false;
    for (const m of msgs) {
      const quando = new Date(m.created_at);
      if (m.autor === "paciente") {
        if (!desde) desde = quando;
        continue;
      }
      if (!desde) continue;
      const seg = (quando - desde) / 1000;
      if (m.autor === "robo") {
        if (!passou) robo.push(seg);
        if (ehPassagem(m.texto)) passou = true;
        else if (!passou) desde = null;
        continue;
      }
      equipe.push(seg);
      desde = null;
      passou = false;
    }
    if (desde && agora - desde >= 0) esperando[id] = desde.toISOString();
  }
  return { robo_seg: mediana(robo), equipe_seg: mediana(equipe), esperando };
}

export function apresentacao(nomeClinica) {
  return `Oi! Sou a assistente virtual da ${nomeClinica || "clínica"} 🤖. Posso tirar dúvidas, ver horários e agendar. Se preferir falar com uma pessoa, é só pedir.`;
}

/* ---------- Texto ---------- */

const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Tira dados pessoais do texto. `nomes` = nomes conhecidos da paciente/contato. */
export function anonimizar(texto, { nomes = [] } = {}) {
  let t = String(texto || "");
  t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "{email}");
  t = t.replace(/https?:\/\/\S+/g, "{link}");
  t = t.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "{cpf}");
  t = t.replace(/\b\d{5}-?\d{3}\b/g, "{cep}");
  t = t.replace(/(\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g, "{telefone}");
  t = t.replace(/\b\d{2}\/\d{2}\/\d{2,4}\b/g, "{data}");
  t = t.replace(/\b(?:\d[ -]?){13,19}\b/g, "{numero}");
  for (const n of nomes) {
    for (const parte of String(n || "").split(/\s+/)) {
      if (parte.length < 3) continue;
      const re = new RegExp(`\\b${parte.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
      t = t.replace(re, "{nome}");
    }
  }
  // Tratamento + nome próprio que não conhecíamos ("Oi Maria", "Dona Ana").
  const comuns = new Set(["tudo", "bem", "como", "boa", "bom", "gostaria", "queria", "vou", "estou", "sim", "pode", "qual", "quanto", "tenho", "amanha", "hoje"]);
  t = t.replace(/(^|[^\p{L}])([Oo]i|[Oo]l[áa]|[Bb]om dia|[Bb]oa tarde|[Bb]oa noite|[Oo]brigad[ao]|[Dd]ona|[Ss]ra?\.?|[Qq]uerida|[Ll]inda|[Ff]lor)(\s*,?\s+)([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]{2,})/gu, (m, pre, a, esp, nome) =>
    comuns.has(semAcento(nome)) ? m : `${pre}${a}${esp}{nome}`
  );
  return t.replace(/(\{nome\}\s*){2,}/g, "{nome} ").trim();
}

/** Assuntos de saúde: conversa sobre isso NÃO vira material de aprendizado. */
const SENSIVEIS = [
  "gestante", "gravida", "gravidez", "amamenta", "alergi", "doenca", "diabet", "hipertens", "pressao alta", "cancer", "tumor", "hiv",
  "depress", "ansiedade", "remedio", "medicament", "antibiotic", "roacutan", "isotretinoina", "anticoagul", "cirurgia", "operei",
  "diagnost", "exame", "laudo", "infecc", "herpes", "sangra", "pus", "necrose", "reacao", "inflam", "tireoide", "hormoni", "lupus",
  "psoriase", "dermatite", "queloide", "cicatriz", "tratamento psiq", "convenio medico", "cid ",
];
export function temDadoSensivel(texto) {
  const t = semAcento(texto);
  return SENSIVEIS.some((p) => t.includes(p));
}

const EMOJI = /\p{Extended_Pictographic}/gu;
const TEM_EMOJI = /\p{Extended_Pictographic}/u;

/* ---------- Aprendizado ---------- */

/**
 * Junta mensagens seguidas da paciente e a resposta seguinte da atendente.
 * mensagens: [{ autor: "paciente"|"atendente"|"robo", texto, created_at }] em ordem.
 */
export function extrairPares(mensagens = [], { janelaMin = 180 } = {}) {
  const pares = [];
  let pergunta = [];
  let tPergunta = null;
  let resposta = [];
  const fechar = () => {
    if (pergunta.length && resposta.length) pares.push({ pergunta: pergunta.join("\n"), resposta: resposta.join("\n") });
    pergunta = [];
    resposta = [];
    tPergunta = null;
  };
  for (const m of mensagens) {
    const texto = String(m?.texto || "").trim();
    if (!texto) continue;
    const t = m.created_at ? new Date(m.created_at).getTime() : null;
    if (m.autor === "paciente") {
      if (resposta.length) fechar();
      pergunta.push(texto);
      tPergunta = tPergunta ?? t;
    } else if (m.autor === "atendente") {
      if (!pergunta.length) continue;
      if (tPergunta != null && t != null && t - tPergunta > janelaMin * 60000) {
        pergunta = [];
        tPergunta = null;
        continue;
      }
      resposta.push(texto);
    }
    // Mensagem do robô no meio não separa: a atendente pode responder a pergunta que o robô passou.
  }
  fechar();
  return pares;
}

export function assinaturaPar(p) {
  return createHash("sha256").update(semAcento(`${p.pergunta}\u0000${p.resposta}`).replace(/\s+/g, " ")).digest("hex").slice(0, 32);
}

/** Pares prontos para revisão: anonimizados, sem saúde, de tamanho razoável. */
export function exemplosParaRevisar(mensagens, { nomes = [] } = {}) {
  const out = [];
  for (const p of extrairPares(mensagens)) {
    if (temDadoSensivel(p.pergunta) || temDadoSensivel(p.resposta)) continue;
    const resposta = anonimizar(p.resposta, { nomes });
    const pergunta = anonimizar(p.pergunta, { nomes });
    const util = resposta.replace(EMOJI, "").replace(/\{\w+\}/g, "").trim();
    if (util.length < 8 || resposta.length > 700 || pergunta.length > 700) continue;
    const ex = { pergunta, resposta };
    out.push({ ...ex, assinatura: assinaturaPar(ex) });
  }
  return out;
}

/**
 * Lê a conversa exportada do WhatsApp ("Exportar conversa", sem mídia).
 * Formatos: "12/03/2025 14:05 - Nome: texto" ou "[12/03/2025, 14:05:33] Nome: texto".
 * `atendente` = nome de quem atendeu como aparece no arquivo.
 */
export function lerExportacaoWhatsapp(conteudo, { atendente } = {}) {
  const linhas = String(conteudo || "").replace(/\r\n/g, "\n").replace(/‎/g, "").split("\n");
  const re = /^\[?(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?\]?\s*(?:-\s*)?([^:]{1,60}):\s?(.*)$/;
  const alvo = semAcento(atendente).trim();
  const msgs = [];
  const contatos = new Set();
  for (const l of linhas) {
    const m = l.match(re);
    if (m) {
      const [, d, mo, a, h, mi, nome, texto] = m;
      const ano = a.length === 2 ? `20${a}` : a;
      const quando = new Date(`${ano}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}T${h.padStart(2, "0")}:${mi}:00`);
      const eAtendente = alvo && semAcento(nome).trim() === alvo;
      if (!eAtendente) contatos.add(nome.trim());
      if (/<(m[ií]dia|media) (oculta|omitted)>|mensagem apagada|this message was deleted/i.test(texto)) continue;
      msgs.push({ autor: eAtendente ? "atendente" : "paciente", texto, created_at: isNaN(quando) ? null : quando.toISOString() });
    } else if (msgs.length && l.trim()) {
      msgs[msgs.length - 1].texto += "\n" + l;
    }
  }
  return { mensagens: msgs, contatos: [...contatos] };
}

/** Jeito de escrever da atendente, sem IA (contagem simples). */
export function estiloDaAtendente(respostas = []) {
  const textos = respostas.map((r) => String(r || "").trim()).filter(Boolean);
  if (!textos.length) return null;
  const conta = (lista) => {
    const m = new Map();
    for (const x of lista) if (x) m.set(x, (m.get(x) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);
  };
  const abertura = (t) => (t.match(/^(oi+|olá|ola|bom dia|boa tarde|boa noite|oie)[^.!?\n]{0,20}[!.,]?/i)?.[0] || "").replace(/\{nome\}/g, "").trim();
  const fecho = (t) => (t.match(/(beijos?|bjs|abraços?|qualquer d[uú]vida[^.!?]*|estou à disposição|até (mais|logo|breve))[^\n]{0,20}$/i)?.[0] || "").trim();
  const comEmoji = textos.filter((t) => TEM_EMOJI.test(t)).length;
  const emojis = conta(textos.flatMap((t) => t.match(EMOJI) || []));
  const media = Math.round(textos.reduce((s, t) => s + t.length, 0) / textos.length);
  const tratamentos = conta(textos.flatMap((t) => semAcento(t).match(/\b(querida|linda|flor|amore?|minha linda|senhora|voce|vc)\b/g) || []));
  return {
    aberturas: conta(textos.map(abertura)),
    fechamentos: conta(textos.map(fecho)),
    emojis,
    usa_emoji: comEmoji / textos.length,
    tamanho_medio: media,
    tratamentos,
    total: textos.length,
  };
}

/** Rascunho da "voz da clínica" a partir do estilo (a clínica revisa e aprova). */
export function vozDoEstilo(e) {
  if (!e) return "";
  const linhas = [];
  linhas.push(`Mensagens ${e.tamanho_medio < 120 ? "curtas e diretas" : e.tamanho_medio < 260 ? "de tamanho médio" : "mais completas"}, como no WhatsApp.`);
  if (e.aberturas.length) linhas.push(`Costuma começar com: ${e.aberturas.map((x) => `"${x}"`).join(", ")}.`);
  if (e.fechamentos.length) linhas.push(`Costuma terminar com: ${e.fechamentos.map((x) => `"${x}"`).join(", ")}.`);
  if (e.tratamentos.length) linhas.push(`Chama a paciente de: ${e.tratamentos.join(", ")}.`);
  linhas.push(
    e.usa_emoji > 0.5 ? `Usa emoji na maioria das mensagens (${e.emojis.join(" ")}).` : e.usa_emoji > 0.15 ? `Usa emoji às vezes (${e.emojis.join(" ")}).` : "Quase não usa emoji."
  );
  return linhas.join("\n");
}

/* ---------- Escolha de exemplos (sem IA) ---------- */

const PARADAS = new Set("a o e é de da do das dos que em um uma para pra por com no na nos nas me te se eu vc voce você ai aí oi ola olá bom boa dia tarde noite tudo bem obrigada obrigado".split(" "));
const termos = (t) => new Set(semAcento(t).replace(/\{\w+\}/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !PARADAS.has(w)));

export function escolherExemplos(pergunta, exemplos = [], n = 4) {
  const q = termos(pergunta);
  const pont = exemplos.map((e) => {
    const t = termos(e.pergunta);
    let comum = 0;
    for (const w of q) if (t.has(w)) comum++;
    return { e, s: comum / Math.max(1, q.size + t.size - comum) };
  });
  pont.sort((a, b) => b.s - a.s);
  const bons = pont.filter((p) => p.s > 0).slice(0, n).map((p) => p.e);
  // Sem nenhum parecido: ainda mostra 2 exemplos para o robô pegar o tom.
  return bons.length ? bons : exemplos.slice(0, Math.min(2, n));
}

/* ---------- Antes da IA ---------- */

export function pedeHumano(texto) {
  const t = semAcento(texto);
  return /\b(atendente|humano|humana|pessoa de verdade|falar com (alguem|uma pessoa|a moca|a dra|a doutora|o doutor|a recep)|nao quero (falar com )?robo|chama (alguem|a moca))\b/.test(t);
}

export function urgenciaClinica(texto) {
  const t = semAcento(texto);
  return /\b(muita dor|dor forte|sangrando|sangramento|falta de ar|nao consigo respirar|inchad[oa] demais|inchaco (forte|piorando)|ficou roxo|roxo|necrose|pus|febre|alergia|reacao alergica|vista embacada|visao turva|urgente|emergencia)\b/.test(t);
}

/** Opt-out do aprendizado pela própria paciente. */
export function pedeSemAprendizado(texto) {
  return /\b(nao (quero|autorizo) que (usem|use|guardem)|nao use minhas mensagens|apague minhas mensagens)\b/.test(semAcento(texto));
}

export function dentroDoHorario(horario, agora = new Date()) {
  if (horario !== "fora_expediente") return false;
  const sp = new Date(agora.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const dia = sp.getDay();
  const h = sp.getHours();
  return dia >= 1 && dia <= 5 && h >= 9 && h < 18;
}

/**
 * O que fazer com a mensagem antes de gastar IA.
 * @returns {{ acao: "ignorar"|"humano"|"urgencia"|"limite"|"so_texto"|"ia", motivo?: string }}
 */
export function decidirAntesDaIA({ config, conversa, planoOk, usadasNoMes, tipo = "text", texto = "", agora = new Date() }) {
  if (!config?.ativo) return { acao: "ignorar", motivo: "robo_desligado" };
  if (!planoOk) return { acao: "ignorar", motivo: "plano_sem_ia" };
  if (dentroDoHorario(config.horario, agora)) return { acao: "ignorar", motivo: "expediente" };
  if (conversa?.estado === "humano" && (!conversa.humano_ate || new Date(conversa.humano_ate) > agora)) return { acao: "ignorar", motivo: "com_atendente" };
  if (tipo !== "text") return { acao: "so_texto" };
  if (urgenciaClinica(texto)) return { acao: "urgencia", motivo: "urgencia_clinica" };
  if (pedeHumano(texto)) return { acao: "humano", motivo: "paciente_pediu" };
  const limite = Math.min(Number(config.limite_mensal) || LIMITE_MENSAL_ROBO, LIMITE_MAXIMO_ROBO);
  if ((Number(usadasNoMes) || 0) >= limite) return { acao: "limite", motivo: "limite_mensal" };
  return { acao: "ia" };
}

/* ---------- Prompt e resposta da IA ---------- */

const brl = (v) => `R$ ${Number(v).toFixed(2).replace(".", ",")}`;

export function montarMensagensIA({ clinica = {}, voz = "", exemplos = [], procedimentos = [], links = {}, historico = [], hoje = new Date(), extra = "", resultadoAcao = null, sugestao = false }) {
  const data = new Date(hoje).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  const tabela = procedimentos.length
    ? procedimentos.map((p) => `- ${p.name}${Number(p.valor_cobrado) > 0 ? `: ${brl(p.valor_cobrado)}` : " (preço: consultar a equipe)"}${p.duration_minutes ? ` · ${p.duration_minutes} min` : ""}`).join("\n")
    : "(sem tabela cadastrada: para preço, chame a equipe)";
  const sistema = `Você atende pelo WhatsApp da ${clinica.name || "clínica"} (clínica de estética). Hoje é ${data}.
Escreva como a atendente da clínica escreveria: português do Brasil, natural, curto, uma mensagem só, sem listas com marcadores.

REGRAS QUE NUNCA QUEBRA
- Nunca dá diagnóstico, nunca diz o que a paciente tem, nunca indica remédio nem dose, nunca promete resultado ("garantido", "vai sumir", "100%").
- Dúvida de saúde, reação, contraindicação ou "isso é normal?": diz que vai chamar a profissional e usa a ação "humano".
- Preço: só os da tabela abaixo, exatamente como estão. Fora da tabela: "humano".
- Não inventa horário, endereço, promoção nem regra. Se não sabe: "humano".
- Não pede CPF, documento nem dado de saúde por aqui. Para cadastro, manda o link de cadastro.

DADOS DA CLÍNICA
${clinica.endereco ? `Endereço: ${clinica.endereco}${clinica.cidade ? `, ${clinica.cidade}` : ""}\n` : ""}${clinica.telefone ? `Telefone: ${clinica.telefone}\n` : ""}${links.cadastro ? `Link de pré-cadastro: ${links.cadastro}\n` : ""}${links.agendar ? `Link para agendar sozinha: ${links.agendar}\n` : ""}${extra ? `Informações da clínica: ${extra}\n` : ""}
PROCEDIMENTOS E PREÇOS
${tabela}

JEITO DE ESCREVER DA CLÍNICA
${voz || "Simpático, acolhedor e objetivo."}

AÇÕES (responda SEMPRE em JSON: {"resposta": "...", "acao": null | {...}})
- {"tipo":"ver_horarios","data":"AAAA-MM-DD","procedimento":"nome"} → quando a paciente quer agendar e já disse o dia (ou "amanhã" etc.). Na resposta, diga que vai olhar a agenda.
- {"tipo":"agendar","data":"AAAA-MM-DD","hora":"HH:MM","procedimento":"nome","nome":"nome da paciente"} → só depois que a paciente escolheu um horário que você mostrou.
- {"tipo":"remarcar","data":"AAAA-MM-DD","hora":"HH:MM"} → paciente quer mudar o horário que já tem, e escolheu um horário livre que você mostrou.
- {"tipo":"pedir_cancelamento","data":"AAAA-MM-DD ou null"} → paciente quer cancelar o horário que já tem (data só se ela disse). Antes, ofereça remarcar uma vez. Você NÃO cancela: a equipe confirma. Nunca diga que já cancelou.
- {"tipo":"humano","motivo":"..."} → quando não sabe, quando é assunto de saúde, ou quando pedem uma pessoa.`;
  /** O sistema vai à parte (a camada de IA monta a mensagem de sistema). */
  const msgs = [];
  for (const e of exemplos) {
    msgs.push({ role: "user", content: e.pergunta });
    msgs.push({ role: "assistant", content: JSON.stringify({ resposta: e.resposta, acao: null }) });
  }
  for (const h of historico.slice(-12)) {
    msgs.push(h.autor === "paciente" ? { role: "user", content: h.texto } : { role: "assistant", content: JSON.stringify({ resposta: h.texto, acao: null }) });
  }
  const fim = resultadoAcao ? `\n\nRESULTADO DA AÇÃO QUE VOCÊ PEDIU\n${resultadoAcao}\nAgora responda à paciente com isso (acao null, a não ser que precise de "humano").` : "";
  const rascunho = sugestao
    ? "\n\nATENÇÃO: agora você escreve um RASCUNHO para a atendente revisar e enviar. Não use agendar, remarcar nem pedir_cancelamento, e não diga que já fez algo. Só pode usar ver_horarios ou humano."
    : "";
  return { sistema: sistema + fim + rascunho, mensagens: msgs };
}

export function lerRespostaIA(conteudo) {
  let j;
  try {
    j = JSON.parse(String(conteudo || "").replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    const t = String(conteudo || "").trim();
    return t ? { resposta: t.slice(0, 1000), acao: null } : { resposta: "", acao: { tipo: "humano", motivo: "resposta_vazia" } };
  }
  const resposta = String(j?.resposta || "").trim().slice(0, 1000);
  const a = j?.acao && typeof j.acao === "object" ? j.acao : null;
  const tipos = new Set(["ver_horarios", "agendar", "remarcar", "pedir_cancelamento", "humano"]);
  return { resposta, acao: a && tipos.has(a.tipo) ? a : null };
}

const PROIBIDOS = [
  /\bgarant(o|imos|ido|ida)\b/i,
  /\b100\s?%/,
  /\bvai (sumir|desaparecer|curar)\b/i,
  /\bresultado (garantido|certo|definitivo)\b/i,
  /\bvoc[eê] (tem|está com|esta com) (melasma|rosácea|rosacea|acne|dermatite|alergia|infec[cç][aã]o|herpes|foliculite)\b/i,
  /\b(diagn[oó]stico [eé]|isso [eé] (normal|grave)|pode ser (alergia|infec[cç][aã]o|necrose))\b/i,
  /\b\d+\s?(mg|ml)\b.*\b(tome|tomar|use|usar|aplique)\b|\b(tome|tomar)\b.*\b\d+\s?(mg|ml)\b/i,
  /\b(receit|prescrev)/i,
];

/** Última trava antes de enviar: nada de diagnóstico/promessa, preço só da tabela. */
export function conferirResposta(texto, { procedimentos = [] } = {}) {
  const t = String(texto || "");
  if (!t.trim()) return { ok: false, motivo: "vazia" };
  if (PROIBIDOS.some((re) => re.test(t))) return { ok: false, motivo: "fala_clinica" };
  const precos = new Set(procedimentos.filter((p) => Number(p.valor_cobrado) > 0).map((p) => Number(p.valor_cobrado).toFixed(2)));
  for (const m of t.matchAll(/R\$\s?([\d.]+(?:,\d{1,2})?)/g)) {
    const v = Number(m[1].replace(/\./g, "").replace(",", ".")).toFixed(2);
    if (!precos.has(v)) return { ok: false, motivo: "preco_fora_da_tabela" };
  }
  return { ok: true };
}

/** Acha o procedimento pelo nome que a IA usou (aproximado). */
export function acharProcedimento(nome, procedimentos = []) {
  const alvo = semAcento(nome).trim();
  if (!alvo) return null;
  return (
    procedimentos.find((p) => semAcento(p.name) === alvo) ||
    procedimentos.find((p) => semAcento(p.name).includes(alvo) || alvo.includes(semAcento(p.name))) ||
    null
  );
}
