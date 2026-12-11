/**
 * Asaas (Pix + nota fiscal de serviço). Cada clínica usa a PRÓPRIA conta Asaas
 * (subconta criada pela conta do SkinClinic, ou conta que a clínica já tinha):
 * o dinheiro do Pix cai direto na clínica e a nota sai no CNPJ dela.
 *
 * Variáveis no servidor:
 *   ASAAS_AMBIENTE        "sandbox" (padrão) ou "producao"
 *   ASAAS_API_KEY         chave da conta-mãe do SkinClinic (só para criar subcontas)
 *   ASAAS_WEBHOOK_TOKEN   segredo que o Asaas manda no aviso (header asaas-access-token)
 */
import { secretsEqual } from "./http-security.js";

export function asaasBase(env = process.env) {
  return String(env.ASAAS_AMBIENTE || "").toLowerCase() === "producao" ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3";
}

export const asaasSandbox = (env = process.env) => !asaasBase(env).startsWith("https://api.asaas.com");

/** Eventos do Asaas que o app escuta (Pix pago, nota fiscal e clube de assinatura). */
export const EVENTOS_ASAAS = [
  "PAYMENT_RECEIVED",
  "PAYMENT_CONFIRMED",
  "PAYMENT_OVERDUE",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED",
  "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED",
  "INVOICE_AUTHORIZED",
  "INVOICE_ERROR",
  "INVOICE_CANCELED",
  "INVOICE_SYNCHRONIZED",
];

/** Erro do Asaas em português (o Asaas já devolve descrições em português). */
export function erroAsaas(status, json) {
  const d = Array.isArray(json?.errors) ? json.errors.map((e) => e?.description).filter(Boolean).join(" ") : "";
  if (d) return d;
  if (status === 401) return "A chave do Asaas foi recusada. Confira se copiou a chave inteira e se é do ambiente certo (teste ou produção).";
  if (status === 403) return "O Asaas não permitiu esta operação para esta conta.";
  if (status === 404) return "O Asaas não encontrou este registro.";
  if (status >= 500) return "O Asaas está fora do ar agora. Tente de novo em alguns minutos.";
  return "O Asaas recusou o pedido.";
}

/** Chamada à API. Lança Error com mensagem em português. */
export async function asaas(apiKey, metodo, caminho, corpo, { env = process.env, fetchFn = globalThis.fetch } = {}) {
  if (!apiKey) throw new Error("A clínica ainda não conectou a conta Asaas.");
  const res = await fetchFn(asaasBase(env) + caminho, {
    method: metodo,
    headers: { access_token: apiKey, "Content-Type": "application/json", "User-Agent": "SkinClinic" },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(erroAsaas(res.status, json)), { status: res.status });
  return json;
}

const so = (s) => String(s || "").replace(/\D/g, "");
const hoje = () => new Date().toISOString().slice(0, 10);

/** Acha (pela referência = id da paciente) ou cria o cliente no Asaas. CPF é obrigatório lá. */
export async function garantirCliente(apiKey, { id, nome, cpf, email }, opts) {
  const doc = so(cpf);
  if (doc.length !== 11 && doc.length !== 14) throw new Error("Para cobrar ou emitir nota pelo Asaas, cadastre o CPF da paciente.");
  if (id) {
    const achou = await asaas(apiKey, "GET", `/customers?externalReference=${encodeURIComponent(id)}&limit=1`, null, opts);
    if (achou?.data?.[0]?.id) return achou.data[0].id;
  }
  const c = await asaas(apiKey, "POST", "/customers", { name: String(nome || "Paciente").slice(0, 100), cpfCnpj: doc, email: email || undefined, externalReference: id || undefined, notificationDisabled: true }, opts);
  return c.id;
}

/** Cria a cobrança Pix e devolve copia e cola + QR. */
export async function criarPixAsaas(apiKey, { valor, descricao, referencia, cliente, expiraEmMin = 60 * 24 }, opts) {
  const customer = await garantirCliente(apiKey, cliente || {}, opts);
  const venc = new Date(Date.now() + expiraEmMin * 60000).toISOString().slice(0, 10);
  const p = await asaas(apiKey, "POST", "/payments", {
    customer,
    billingType: "PIX",
    value: valor,
    dueDate: venc < hoje() ? hoje() : venc,
    description: descricao || undefined,
    externalReference: referencia || undefined,
  }, opts);
  const qr = await asaas(apiKey, "GET", `/payments/${encodeURIComponent(p.id)}/pixQrCode`, null, opts);
  return {
    ref: p.id,
    copia_e_cola: qr.payload,
    qr_base64: qr.encodedImage || null,
    link: p.invoiceUrl || null,
    expira_em: qr.expirationDate ? new Date(String(qr.expirationDate).replace(" ", "T")).toISOString() : null,
  };
}

/** Confere o aviso do Asaas. null = não veio do Asaas (segredo errado). */
export function lerAvisoAsaas(req, env = process.env) {
  const segredo = String(env.ASAAS_WEBHOOK_TOKEN || "");
  const recebido = String(req.headers?.["asaas-access-token"] || "");
  if (!segredo || !secretsEqual(segredo, recebido)) return null;
  const b = req.body || {};
  const evento = String(b.event || "");
  if (b.payment?.id) {
    const p = b.payment;
    const aviso = {
      tipo: "pagamento",
      evento,
      ref: String(p.id),
      pago: evento === "PAYMENT_RECEIVED" || evento === "PAYMENT_CONFIRMED",
      valor_pago: Number(p.value) || null,
      pago_em: p.clientPaymentDate || p.paymentDate || new Date().toISOString(),
    };
    if (evento === "PAYMENT_OVERDUE") aviso.atrasado = true;
    // Mensalidade do clube: o Asaas cria a cobrança sozinho e diz de qual assinatura é.
    if (p.subscription) aviso.assinatura_ref = String(p.subscription);
    if (p.pixAutomaticAuthorizationId) aviso.autorizacao_ref = String(p.pixAutomaticAuthorizationId);
    if (p.customer) aviso.cliente_ref = String(p.customer);
    if (p.billingType === "BOLETO") aviso.forma = "boleto";
    return aviso;
  }
  // Pix Automático: autorização ativada, cancelada, vencida ou recusada pelo banco.
  if (b.authorization?.id) {
    return {
      tipo: "autorizacao",
      evento,
      ref: String(b.authorization.id),
      status: b.authorization.status || null,
      motivo: b.authorization.cancellationReason || null,
      assinatura_ref: b.authorization.subscriptionId ? String(b.authorization.subscriptionId) : null,
    };
  }
  // Pix Automático: o banco recusou o débito do mês (ex.: sem saldo).
  if (b.paymentInstruction?.id) {
    return {
      tipo: "autorizacao",
      evento,
      ref: String(b.paymentInstruction.authorization?.id || ""),
      status: b.paymentInstruction.status || null,
      motivo: null,
      assinatura_ref: null,
    };
  }
  if (b.invoice?.id) return { tipo: "nota", evento, ref: String(b.invoice.id), nota: notaDoAsaas(b.invoice) };
  return { tipo: "outro", evento };
}

/* ---------- Clube de assinatura (mensalidade) ---------- */

/** Mesmo dia no mês seguinte (31/01 → 28/02). */
export function proximoMes(iso) {
  const [a, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

const so35 = (s) => String(s || "").slice(0, 35) || undefined;

/**
 * Pix Automático: a paciente paga a 1ª mensalidade pelo QR e, no mesmo passo,
 * autoriza no banco as próximas. Modo SUBSCRIPTION: o Asaas cria as mensalidades.
 * Falta de saldo: até 3 novas tentativas em 7 dias.
 */
export async function criarPixAutomaticoAsaas(apiKey, { cliente, valor, descricao, contrato, inicio = hoje(), expiraSeg = 60 * 60 * 24 }, opts) {
  const customerId = await garantirCliente(apiKey, cliente || {}, opts);
  const a = await asaas(apiKey, "POST", "/pix/automatic/authorizations", {
    customerId,
    frequency: "MONTHLY",
    contractId: String(contrato || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 35) || undefined,
    startDate: proximoMes(inicio),
    value: valor,
    description: so35(descricao),
    paymentCreationMode: "SUBSCRIPTION",
    retryPolicy: "ALLOW_THREE_IN_SEVEN_DAYS",
    immediateQrCode: { expirationSeconds: expiraSeg, originalValue: valor, description: so35(descricao) },
  }, opts);
  // A resposta pode vir sem o QR: busca de novo uma vez.
  const comQr = a.payload ? a : await asaas(apiKey, "GET", `/pix/automatic/authorizations/${encodeURIComponent(a.id)}`, null, opts).catch(() => a);
  return {
    cliente_ref: customerId,
    autorizacao_ref: a.id,
    assinatura_ref: comQr.subscriptionId || a.subscriptionId || null,
    copia_e_cola: comQr.payload || null,
    qr_base64: comQr.encodedImage || null,
    link: null,
  };
}

/** Assinatura comum (alternativa): todo mês uma cobrança por Pix ou boleto; a paciente escolhe como paga. */
export async function criarAssinaturaAsaas(apiKey, { cliente, valor, descricao, referencia, inicio = hoje(), forma = "UNDEFINED" }, opts) {
  const customer = await garantirCliente(apiKey, cliente || {}, opts);
  const s = await asaas(apiKey, "POST", "/subscriptions", {
    customer,
    billingType: forma,
    value: valor,
    nextDueDate: inicio,
    cycle: "MONTHLY",
    description: descricao || undefined,
    externalReference: referencia || undefined,
  }, opts);
  const pg = await asaas(apiKey, "GET", `/subscriptions/${encodeURIComponent(s.id)}/payments?limit=1`, null, opts).catch(() => ({}));
  return { cliente_ref: customer, autorizacao_ref: null, assinatura_ref: s.id, copia_e_cola: null, qr_base64: null, link: pg?.data?.[0]?.invoiceUrl || null };
}

/** Cancela as próximas mensalidades no Asaas (autorização e/ou assinatura). Já cancelada lá conta como ok. */
export async function cancelarAssinaturaAsaas(apiKey, { autorizacao_ref, assinatura_ref }, opts) {
  const erros = [];
  const apagar = async (caminho) => {
    try {
      await asaas(apiKey, "DELETE", caminho, null, opts);
    } catch (e) {
      if (e.status !== 404) erros.push(e.message);
    }
  };
  if (autorizacao_ref) await apagar(`/pix/automatic/authorizations/${encodeURIComponent(autorizacao_ref)}`);
  if (assinatura_ref) await apagar(`/subscriptions/${encodeURIComponent(assinatura_ref)}`);
  return erros.length ? { ok: false, erro: erros.join(" ") } : { ok: true };
}

/**
 * Contas conectadas antes do clube têm o aviso sem os eventos novos: acrescenta.
 * Quem chama ignora falhas (não derruba a assinatura).
 */
export async function garantirEventosWebhook(apiKey, baseUrl, opts = {}) {
  const env = opts.env || process.env;
  if (!env.ASAAS_WEBHOOK_TOKEN) return { ok: false };
  const lista = await asaas(apiKey, "GET", "/webhooks", null, opts);
  const nosso = (lista?.data || []).find((w) => String(w.url || "").endsWith("/api/pagamento-webhook"));
  if (!nosso) return { ok: false };
  const faltam = EVENTOS_ASAAS.filter((e) => !(nosso.events || []).includes(e));
  if (!faltam.length) return { ok: true, atualizado: false };
  await asaas(apiKey, "PUT", `/webhooks/${encodeURIComponent(nosso.id)}`, definicaoWebhook(baseUrl, env), opts);
  return { ok: true, atualizado: true };
}

/* ---------- Nota fiscal ---------- */

const STATUS_NOTA = {
  AUTHORIZED: "autorizada",
  SCHEDULED: "processando",
  SYNCHRONIZED: "processando",
  AUTHORIZATION_PENDING: "processando",
  PROCESSING_CANCELLATION: "processando",
  CANCELED: "cancelada",
  CANCELLATION_DENIED: "autorizada",
  ERROR: "erro",
};

export function notaDoAsaas(inv = {}) {
  const status = STATUS_NOTA[inv.status] || "processando";
  return {
    ref: inv.id || null,
    status,
    numero: inv.number || null,
    codigo_verificacao: inv.validationCode || null,
    pdf_url: inv.pdfUrl || null,
    xml_url: inv.xmlUrl || null,
    erro: status === "erro" ? inv.statusDescription || "A prefeitura recusou a nota." : null,
  };
}

/** Monta o pedido de nota do Asaas a partir da nota do app (js/utils/nota-fiscal.js). */
export function corpoNotaAsaas(nota, { customer, referencia }) {
  return {
    customer,
    serviceDescription: nota.servico.descricao,
    observations: "Nota emitida pelo SkinClinic.",
    value: nota.servico.valor,
    deductions: 0,
    effectiveDate: nota.data_competencia || hoje(),
    municipalServiceCode: nota.servico.codigo,
    municipalServiceName: nota.servico.descricao.slice(0, 250),
    externalReference: referencia || undefined,
    taxes: { retainIss: false, iss: Number(nota.servico.aliquota_iss) || 0, cofins: 0, csll: 0, inss: 0, ir: 0, pis: 0 },
  };
}

export async function emitirNotaAsaas(apiKey, nota, { referencia, tomadorId } = {}, opts) {
  if (!nota?.tomador?.cpf) return { ref: null, status: "erro", erro: "Para emitir pelo Asaas, a paciente precisa ter CPF no cadastro." };
  const customer = await garantirCliente(apiKey, { id: tomadorId, nome: nota.tomador.nome, cpf: nota.tomador.cpf, email: nota.tomador.email }, opts);
  const inv = await asaas(apiKey, "POST", "/invoices", corpoNotaAsaas(nota, { customer, referencia }), opts);
  // Agendada por padrão: pede para emitir já.
  const aut = await asaas(apiKey, "POST", `/invoices/${encodeURIComponent(inv.id)}/authorize`, null, opts).catch(() => inv);
  return notaDoAsaas(aut?.id ? aut : inv);
}

export async function consultarNotaAsaas(apiKey, ref, opts) {
  return notaDoAsaas(await asaas(apiKey, "GET", `/invoices/${encodeURIComponent(ref)}`, null, opts));
}

export async function cancelarNotaAsaas(apiKey, ref, opts) {
  try {
    await asaas(apiKey, "POST", `/invoices/${encodeURIComponent(ref)}/cancel`, null, opts);
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

/* ---------- Conta da clínica ---------- */

/** Confere a chave colada pela clínica e devolve o nome/carteira da conta. */
export async function conferirChave(apiKey, opts) {
  const conta = await asaas(apiKey, "GET", "/myAccount/commercialInfo", null, opts).catch(async (e) => {
    if (e.status === 401) throw e;
    return asaas(apiKey, "GET", "/finance/balance", null, opts).then(() => ({}));
  });
  const carteira = await asaas(apiKey, "GET", "/wallets", null, opts).catch(() => ({}));
  return { nome: conta?.companyName || conta?.name || "", cpf_cnpj: conta?.cpfCnpj || "", wallet_id: carteira?.data?.[0]?.id || null };
}

/** Webhook de avisos na conta da clínica, apontando para o app. */
export function definicaoWebhook(baseUrl, env = process.env) {
  return {
    name: "SkinClinic",
    url: `${String(baseUrl || "").replace(/\/$/, "")}/api/pagamento-webhook`,
    email: env.ASAAS_WEBHOOK_EMAIL || undefined,
    enabled: true,
    interrupted: false,
    apiVersion: 3,
    sendType: "SEQUENTIALLY",
    authToken: env.ASAAS_WEBHOOK_TOKEN,
    events: EVENTOS_ASAAS,
  };
}

export async function registrarWebhook(apiKey, baseUrl, opts = {}) {
  const env = opts.env || process.env;
  if (!env.ASAAS_WEBHOOK_TOKEN) throw new Error("Falta ASAAS_WEBHOOK_TOKEN no servidor.");
  return asaas(apiKey, "POST", "/webhooks", definicaoWebhook(baseUrl, env), opts);
}

const TIPOS_EMPRESA = new Set(["MEI", "LIMITED", "INDIVIDUAL", "ASSOCIATION"]);

/** Valida e monta o pedido de subconta. Lança Error com o que falta. */
export function corpoSubconta(d = {}, { baseUrl, env = process.env } = {}) {
  const falta = [];
  const doc = so(d.cpf_cnpj);
  if (!String(d.nome || "").trim()) falta.push("nome da clínica");
  if (!/^\S+@\S+\.\S+$/.test(String(d.email || ""))) falta.push("e-mail");
  if (doc.length !== 14 && doc.length !== 11) falta.push("CNPJ (ou CPF)");
  if (so(d.celular).length < 10) falta.push("celular com DDD");
  if (so(d.cep).length !== 8) falta.push("CEP");
  if (!String(d.endereco || "").trim()) falta.push("endereço");
  if (!String(d.numero || "").trim()) falta.push("número");
  if (!String(d.bairro || "").trim()) falta.push("bairro");
  if (!(Number(d.faturamento_mensal) > 0)) falta.push("faturamento mensal aproximado");
  if (doc.length === 14 && !TIPOS_EMPRESA.has(d.tipo_empresa)) falta.push("tipo de empresa");
  if (doc.length === 11 && !/^\d{4}-\d{2}-\d{2}$/.test(String(d.nascimento || ""))) falta.push("data de nascimento");
  if (falta.length) throw new Error("Preencha: " + falta.join(", ") + ".");
  return {
    name: String(d.nome).trim().slice(0, 100),
    email: String(d.email).trim(),
    cpfCnpj: doc,
    birthDate: doc.length === 11 ? d.nascimento : undefined,
    companyType: doc.length === 14 ? d.tipo_empresa : undefined,
    mobilePhone: so(d.celular),
    address: String(d.endereco).trim(),
    addressNumber: String(d.numero).trim(),
    complement: d.complemento ? String(d.complemento).trim() : undefined,
    province: String(d.bairro).trim(),
    postalCode: so(d.cep),
    incomeValue: Number(d.faturamento_mensal),
    webhooks: env.ASAAS_WEBHOOK_TOKEN ? [definicaoWebhook(baseUrl, env)] : undefined,
  };
}

/** Cria a subconta da clínica pela conta-mãe do SkinClinic. */
export async function criarSubconta(dados, { baseUrl, env = process.env, fetchFn } = {}) {
  const raiz = env.ASAAS_API_KEY;
  if (!raiz) throw new Error("A criação de conta Asaas pelo app ainda não está ligada (falta ASAAS_API_KEY no servidor).");
  const r = await asaas(raiz, "POST", "/accounts", corpoSubconta(dados, { baseUrl, env }), { env, fetchFn });
  if (!r.apiKey) throw new Error("O Asaas criou a conta mas não devolveu a chave. Fale com o suporte do SkinClinic.");
  return { account_id: r.id, wallet_id: r.walletId || null, api_key: r.apiKey };
}
