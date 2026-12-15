/**
 * Mensagem visível à clínica. Código técnico (403, PGRST, JWT) vira português.
 */

const HTTP_PT = {
  400: "O pedido não pôde ser aceito. Falta algum dado ou o formato não serve.",
  401: "Sua sessão expirou. Entre de novo.",
  403: "Este perfil não pode fazer isso. Peça à administradora se precisar.",
  404: "Não encontramos isso. Pode ter sido removido ou o endereço mudou.",
  408: "Demorou demais para responder. Tente de novo em instantes.",
  409: "Isso já existe ou está em conflito com outro registro.",
  422: "Algum campo está inválido. Confira o que foi preenchido.",
  429: "Muitas tentativas seguidas. Espere um minuto e tente de novo.",
  500: "O servidor falhou agora. Tente de novo em instantes.",
  502: "O servidor não respondeu direito. Tente de novo em instantes.",
  503: "O serviço está temporariamente fora. Tente de novo em instantes.",
  504: "Demorou demais para responder. Tente de novo em instantes.",
};

/** Frases curtas que dizem o que aconteceu e o que fazer (também em js/i18n/textos.js). */
export const ERRO_PT = {
  rede: "Sem internet. Confira a conexão e tente de novo.",
  permissao: "Você não tem permissão para isso. Peça à dona da clínica.",
  sessao: "Sua sessão expirou. Entre de novo.",
  bancoDesatualizado: "O banco precisa de uma atualização. Avise o suporte.",
  duplicado: "Isso já está cadastrado. Confira se não é repetido.",
  ligado: "Esse item está ligado a outro registro. Apague ou troque o outro primeiro.",
  demora: "Demorou demais para responder. Tente de novo em instantes.",
  servidor: "O sistema teve um problema agora. Tente de novo em alguns minutos.",
  generico: "Não foi possível concluir. Tente de novo.",
};

function textoDe(err) {
  if (err == null) return "";
  if (typeof err === "string" || typeof err === "number") return String(err).trim();
  return String(
    err.message ||
      err.error_description ||
      err.error ||
      err.msg ||
      err.hint ||
      err.details ||
      ""
  ).trim();
}

function statusDe(err) {
  const direto = Number(err?.status || err?.statusCode || err?.httpStatus);
  if (direto >= 400 && direto < 600) return direto;
  const t = textoDe(err);
  const soNumero = t.match(/^(?:erro:?\s*|http\s+)?(\d{3})$/i);
  if (soNumero) return Number(soNumero[1]);
  const http = t.match(/\bHTTP\s+(\d{3})\b/i);
  if (http) return Number(http[1]);
  return 0;
}

function soCodigoTecnico(raw) {
  const t = String(raw || "").trim();
  if (!t) return true;
  if (t.length > 220 || t.startsWith("{") || t.startsWith("[")) return true;
  if (/^(?:erro:?\s*|http\s+)?\d{3,}$/i.test(t)) return true;
  if (/^https?:\/\//i.test(t) && t.length < 12) return true;
  if (/^(PGRST\d+|42P01|42501|23505|23503|23514|22P02|P0001|28000|28P01|42703|42704)\b/i.test(t)) return true;
  if (/^[a-z][a-z0-9_]{2,48}$/i.test(t) && /_/.test(t)) return true;
  if (/permission denied|jwt expired|not authorized|row-level security|failed to fetch/i.test(t)) return true;
  if (/^[A-Z][A-Z0-9_]{2,40}$/.test(t)) return true;
  if (pareceIngles(t)) return true;
  return false;
}

/** Mensagem crua em inglês (do navegador, do banco ou de uma biblioteca): a clínica não deve ver. */
function pareceIngles(t) {
  if (/[áàãâéêíóôõúçÁÀÃÂÉÊÍÓÔÕÚÇ]/.test(t)) return false;
  if (/\b(de|do|da|dos|das|para|com|nao|um|uma|seu|sua|ao|no|na|em|ou|por|tente|confira|preencha|erro)\b/i.test(t)) return false;
  return /\b(the|is|are|not|of|for|failed|invalid|cannot|could|unable|error|unexpected|undefined|null|token|reading|function|violates|denied|exist|exists|missing|request|response|aborted|timeout)\b/i.test(t);
}

/** O que a clínica vê quando falta algo no banco ou na instalação (o detalhe vai só para o console). */
export const AVISO_CONFIGURACAO = "Algo não está configurado. Fale com o suporte.";

/** Texto que fala com o programador (Supabase, arquivo .sql, RLS), não com a clínica. */
export function ehDetalheTecnico(texto) {
  return /supabase|\.sql\b|\bRLS\b|\bSQL\b|row-level security|schema cache|could not find the table/i.test(String(texto ?? ""));
}

/** Guarda o detalhe técnico só no console e devolve a frase simples para a tela. */
export function avisoConfiguracao(detalhe) {
  if (detalhe && typeof console !== "undefined") console.warn("[SkinClinic · configuração]", detalhe);
  return AVISO_CONFIGURACAO;
}

/** Igual a userFacingError, mas pronto para pôr dentro de HTML. */
export function mensagemParaTela(err, fallback) {
  return userFacingError(err, fallback)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * @param {unknown} err
 * @param {string} [fallback]
 */
export function userFacingError(err, fallback = ERRO_PT.generico) {
  const msg = traduzirErro(err, fallback);
  if (ehDetalheTecnico(msg)) return avisoConfiguracao(textoDe(err) || msg);
  return msg;
}

/**
 * A função comum das telas: frase em português simples dizendo o que aconteceu e o que fazer.
 * `contexto` é a frase usada quando o erro não diz nada útil (ex.: "Não foi possível salvar.").
 * @param {unknown} err
 * @param {string} [contexto]
 */
export function mensagemDeErro(err, contexto) {
  return userFacingError(err, contexto || ERRO_PT.generico);
}

function traduzirErro(err, fallback) {
  const code = String(err?.code || err?.error_code || "").trim();
  const raw = textoDe(err);
  const status = statusDe(err);
  const s = `${raw} ${code} ${status}`.toLowerCase();

  if (s.includes("campos obrigatórios")) return "Preencha nome, CPF, e-mail e senha.";
  if (s.includes("senhas não conferem") || s.includes("senhas nao conferem")) return "As senhas não são iguais.";
  if (
    code === "email_exists" ||
    s.includes("already registered") ||
    s.includes("user already") ||
    s.includes("email already")
  ) {
    return "Este e-mail já tem conta. Entre com a senha ou use “Esqueci minha senha”.";
  }
  if (code === "weak_password" || (s.includes("password") && (s.includes("least") || s.includes("6 character") || s.includes("too short") || s.includes("weak")))) {
    return "A senha precisa ter pelo menos 8 caracteres, com letras e números.";
  }
  if (code === "email_address_invalid" || s.includes("invalid email") || s.includes("unable to validate email")) {
    return "E-mail inválido. Confira o endereço.";
  }
  if (
    s.includes("signups not allowed") ||
    s.includes("signup is disabled") ||
    s.includes("signups are disabled") ||
    s.includes("sign up is disabled") ||
    s.includes("email signups")
  ) {
    return "O cadastro por e-mail está desligado no Supabase. Ligue “Allow new users to sign up” em Authentication → Providers → Email, ou crie o usuário em Authentication → Users.";
  }
  if (s.includes("over_email") || s.includes("too many requests") || status === 429) {
    return HTTP_PT[429];
  }
  if (s.includes("database error") || s.includes("saving new user") || s.includes("error saving")) {
    return "O banco recusou o usuário novo (geralmente trigger de perfil). No Supabase: Authentication → veja o erro, e SQL do profiles.";
  }
  if (s.includes("redirect") && (s.includes("not allowed") || s.includes("whitelist") || s.includes("allow"))) {
    return "URL de retorno não autorizada. Em Authentication → URL Configuration, inclua https://skinclinic-one.vercel.app/** e /new-password.html";
  }
  if (
    s.includes("failed to fetch") || s.includes("networkerror") || s.includes("load failed") ||
    s.includes("network request failed") || s.includes("err_internet_disconnected")
  ) {
    return ERRO_PT.rede;
  }
  if (s.includes("jwt expired") || s.includes("invalid jwt") || code === "PGRST301" || code === "PGRST303" || (s.includes("session") && s.includes("expired"))) {
    return ERRO_PT.sessao;
  }
  if (code === "42501" || s.includes("row-level security") || /\brls\b/.test(s) || s.includes("permission denied for")) {
    return ERRO_PT.permissao;
  }
  if (
    code === "57014" || err?.name === "AbortError" || err?.name === "TimeoutError" ||
    s.includes("timed out") || s.includes("timeout") || status === 408 || status === 504
  ) {
    return ERRO_PT.demora;
  }
  if (code === "PGRST116" || s.includes("pgrst116") || s.includes("cannot coerce the result to a single json object")) {
    return "Nada foi salvo. Confira se você tem permissão de editar nesta clínica.";
  }
  if (
    code === "PGRST204" || code === "42703" ||
    (s.includes("could not find the") && s.includes("column")) ||
    (s.includes("column") && s.includes("does not exist"))
  ) {
    if (typeof console !== "undefined") console.warn("[SkinClinic · banco desatualizado]", raw || code);
    return ERRO_PT.bancoDesatualizado;
  }
  if (code === "PGRST205" || code === "42P01" || s.includes("pgrst205") || s.includes("42p01") || s.includes("schema cache") || s.includes("could not find the table")) {
    return "Falta uma tabela no banco. Cole o SQL correspondente no Editor SQL do Supabase.";
  }
  if (code === "23505" || s.includes("duplicate")) {
    return ERRO_PT.duplicado;
  }
  if (code === "23503" || s.includes("foreign key")) {
    return ERRO_PT.ligado;
  }
  if (code === "23514" || s.includes("check constraint")) {
    if (s.includes("role")) {
      return "O banco ainda não aceita a função Profissional ou Recepção. Rode o SQL supabase-fase0-equipe-fotos-convite-colar.sql.";
    }
    return "O banco recusou um valor deste formulário.";
  }
  if (s.includes("does not provide an export") || s.includes("failed to resolve module")) {
    return "A página quebrou ao carregar (módulo ausente). Recarregue com Ctrl+F5; se persistir, o deploy está incompleto.";
  }
  if (s.includes("forbidden") || s.includes("not allowed for this role") || s.includes("insufficient")) {
    return HTTP_PT[403];
  }
  if (s.includes("unauthorized") || s.includes("not authenticated") || s.includes("no authorization")) {
    return HTTP_PT[401];
  }

  if (HTTP_PT[status]) return HTTP_PT[status];
  if (status >= 500) return ERRO_PT.servidor;

  if (raw && !soCodigoTecnico(raw)) return raw;
  return fallback;
}

/**
 * Lê corpo de resposta HTTP e devolve texto em português (nunca só o número).
 */
export async function mensagemDeRespostaHttp(res) {
  const status = Number(res?.status) || 0;
  let body = {};
  try {
    body = await res.clone().json();
  } catch (_) {
    try {
      const t = await res.clone().text();
      if (t && t.length < 220) body = { message: t };
    } catch (_) {}
  }
  return userFacingError({
    status,
    code: body.code || body.error_code,
    message: body.error || body.message || body.msg || "",
  });
}
