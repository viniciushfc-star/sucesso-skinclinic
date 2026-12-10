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

/** Eventos do Asaas que o app escuta (Pix pago e nota fiscal). */
export const EVENTOS_ASAAS = [
  "PAYMENT_RECEIVED",
  "PAYMENT_CONFIRMED",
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
    return {
      tipo: "pagamento",
      evento,
      ref: String(b.payment.id),
      pago: evento === "PAYMENT_RECEIVED" || evento === "PAYMENT_CONFIRMED",
      valor_pago: Number(b.payment.value) || null,
      pago_em: b.payment.clientPaymentDate || b.payment.paymentDate || new Date().toISOString(),
    };
  }
  if (b.invoice?.id) return { tipo: "nota", evento, ref: String(b.invoice.id), nota: notaDoAsaas(b.invoice) };
  return { tipo: "outro", evento };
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
