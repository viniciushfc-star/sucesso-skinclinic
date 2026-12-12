/**
 * Cobrança por Pix pela operadora da plataforma (modelo "uma empresa só":
 * o SkinClinic negocia as taxas pelo volume de todas as clínicas).
 *
 * Em stand by: só liga com PAGAMENTO_PROVEDOR no servidor. Sem isso, nada aparece.
 * A operadora negociada entra como um "provedor" novo aqui, com as mesmas funções:
 *   criarPix({ valor, descricao, referencia, expiraEmMin }) → { ref, copia_e_cola, qr_base64, link, expira_em }
 *   lerWebhook(req) → { ref, pago, valor_pago, pago_em } | null (recusa o que não veio da operadora)
 * Cartão (maquininha) continua desligado.
 */
import { randomUUID } from "node:crypto";
import { secretsEqual } from "./http-security.js";
import { asaasSandbox, cancelarAssinaturaAsaas, criarAssinaturaAsaas, criarPixAsaas, criarPixAutomaticoAsaas, lerAvisoAsaas } from "./asaas.js";

/** Provedor configurado no servidor, ou null (stand by). */
export function provedorAtivo(env = process.env) {
  const nome = String(env.PAGAMENTO_PROVEDOR || "").trim().toLowerCase();
  return PROVEDORES[nome] ? nome : null;
}

/* ---------- BR Code (Pix "copia e cola") ---------- */

function campo(id, valor) {
  const v = String(valor);
  return `${id}${String(v.length).padStart(2, "0")}${v}`;
}

function crc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .-]/g, "");

/** Monta um Pix copia e cola no padrão do Banco Central (EMV + CRC16). */
export function brCodePix({ chave, nome, cidade, valor, txid = "***" }) {
  const conta = campo("00", "br.gov.bcb.pix") + campo("01", chave);
  const corpo =
    campo("00", "01") +
    campo("26", conta) +
    campo("52", "0000") +
    campo("53", "986") +
    (valor ? campo("54", Number(valor).toFixed(2)) : "") +
    campo("58", "BR") +
    campo("59", semAcento(nome).slice(0, 25) || "CLINICA") +
    campo("60", semAcento(cidade).slice(0, 15) || "SAO PAULO") +
    campo("62", campo("05", semAcento(txid).replace(/\s/g, "").slice(0, 25) || "***")) +
    "6304";
  return corpo + crc16(corpo);
}

/** Confere o CRC de um copia e cola (usado nos testes e para validar o que a operadora devolve). */
export function brCodeValido(codigo) {
  const s = String(codigo || "");
  return s.length > 8 && crc16(s.slice(0, -4)) === s.slice(-4);
}

/* ---------- Provedores ---------- */

const PROVEDORES = {
  /**
   * Asaas: cada clínica com a própria conta (o dinheiro cai direto nela).
   * criarPix recebe { conta, cliente } — a rota busca os dois.
   */
  asaas: {
    nome: "Asaas",
    precisaConta: true,
    get teste() {
      return asaasSandbox();
    },
    async criarPix({ valor, descricao, referencia, conta, cliente, expiraEmMin }) {
      return criarPixAsaas(conta?.api_key, { valor, descricao, referencia, cliente, expiraEmMin });
    },
    /** Clube: modo "pix_automatico" (autorização no banco) ou "assinatura" (Pix ou boleto todo mês). */
    async criarAssinatura({ modo, conta, cliente, valor, descricao, referencia, inicio }) {
      if (modo === "assinatura") return criarAssinaturaAsaas(conta?.api_key, { cliente, valor, descricao, referencia, inicio });
      return criarPixAutomaticoAsaas(conta?.api_key, { cliente, valor, descricao, contrato: referencia, inicio });
    },
    async cancelarAssinatura({ conta, autorizacao_ref, assinatura_ref }) {
      return cancelarAssinaturaAsaas(conta?.api_key, { autorizacao_ref, assinatura_ref });
    },
    lerWebhook(req, env = process.env) {
      const a = lerAvisoAsaas(req, env);
      if (!a) return null;
      if (a.tipo !== "pagamento") return { ...a, pago: false };
      return a;
    },
  },
  /**
   * Provedor de teste: gera um Pix com chave fictícia (não recebe dinheiro de verdade)
   * e aceita o aviso de pagamento vindo do próprio app ("Simular pagamento").
   */
  simulado: {
    nome: "Teste (simulado)",
    async criarPix({ valor, referencia, expiraEmMin = 60 }) {
      const ref = `sim_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
      return {
        ref,
        copia_e_cola: brCodePix({ chave: "teste@skinclinic.app", nome: "SKINCLINIC TESTE", cidade: "SAO PAULO", valor, txid: ref }),
        qr_base64: null,
        link: null,
        expira_em: new Date(Date.now() + expiraEmMin * 60000).toISOString(),
        referencia,
      };
    },
    /** Clube no modo de teste: QR fictício; o "Simular pagamento" faz o papel do banco. */
    async criarAssinatura({ modo, valor, referencia }) {
      const id = randomUUID().replace(/-/g, "").slice(0, 16);
      const pix = modo !== "assinatura";
      return {
        cliente_ref: `sim_cus_${id}`,
        autorizacao_ref: pix ? `sim_aut_${id}` : null,
        assinatura_ref: `sim_sub_${id}`,
        copia_e_cola: pix ? brCodePix({ chave: "teste@skinclinic.app", nome: "SKINCLINIC TESTE", cidade: "SAO PAULO", valor, txid: `clube${id}` }) : null,
        qr_base64: null,
        link: pix ? null : `https://sandbox.asaas.com/i/teste-${referencia || id}`,
      };
    },
    async cancelarAssinatura() {
      return { ok: true };
    },
    lerWebhook(req, env = process.env) {
      const segredo = String(env.PAGAMENTO_WEBHOOK_SECRET || "");
      const recebido = String(req.headers?.["x-pagamento-secret"] || "");
      if (!segredo || !secretsEqual(segredo, recebido)) return null;
      const b = req.body || {};
      if (!b.ref) return null;
      return { ref: String(b.ref), pago: b.status === "pago", valor_pago: Number(b.valor_pago) || null, pago_em: b.pago_em || new Date().toISOString() };
    },
  },
};

export function provedor(nome) {
  return PROVEDORES[nome] || null;
}

/** Lançamento no financeiro quando o Pix é pago (uma vez só: webhook_event_id único). */
export function lancamentoDoPix(cobranca, { valor_pago, pago_em } = {}) {
  const valor = Number(valor_pago) || Number(cobranca.valor) || 0;
  // Sinal tem identidade própria: a agenda não confunde o sinal com a baixa do atendimento.
  if (cobranca.tipo === "sinal") {
    return {
      org_id: cobranca.org_id,
      tipo: "entrada",
      valor,
      valor_recebido: valor,
      data: String(pago_em || new Date().toISOString()).slice(0, 10),
      descricao: cobranca.descricao ? `Sinal recebido por Pix — ${String(cobranca.descricao).replace(/^Sinal — /, "")}` : "Sinal recebido por Pix",
      forma_pagamento: "pix",
      agenda_id: cobranca.agenda_id || null,
      webhook_event_id: `sinal:${cobranca.provedor}:${cobranca.provedor_ref}`,
    };
  }
  // Mensalidade do clube: identidade própria, um lançamento por mensalidade.
  if (cobranca.tipo === "clube") {
    return {
      org_id: cobranca.org_id,
      tipo: "entrada",
      valor,
      valor_recebido: valor,
      data: String(pago_em || new Date().toISOString()).slice(0, 10),
      descricao: cobranca.descricao ? `Mensalidade do clube — ${cobranca.descricao}` : "Mensalidade do clube",
      forma_pagamento: cobranca.metodo === "boleto" ? "boleto" : "pix",
      agenda_id: null,
      webhook_event_id: `clube:${cobranca.provedor}:${cobranca.provedor_ref}`,
    };
  }
  // Vale-presente comprado pelo link: a venda entra aqui uma vez; o resgate na baixa
  // lança só o restante do atendimento (não conta duas vezes).
  if (cobranca.tipo === "vale") {
    return {
      org_id: cobranca.org_id,
      tipo: "entrada",
      valor,
      valor_recebido: valor,
      data: String(pago_em || new Date().toISOString()).slice(0, 10),
      descricao: cobranca.descricao ? `Vale-presente vendido pelo link — ${String(cobranca.descricao).replace(/^Vale-presente /, "")}` : "Vale-presente vendido pelo link",
      forma_pagamento: "pix",
      agenda_id: null,
      webhook_event_id: `vale:${cobranca.provedor}:${cobranca.provedor_ref}`,
    };
  }
  return {
    org_id: cobranca.org_id,
    tipo: "entrada",
    valor,
    valor_recebido: valor,
    data: String(pago_em || new Date().toISOString()).slice(0, 10),
    descricao: cobranca.descricao ? `Pix recebido — ${cobranca.descricao}` : "Pix recebido",
    forma_pagamento: "pix",
    agenda_id: cobranca.agenda_id || null,
    webhook_event_id: `pix:${cobranca.provedor}:${cobranca.provedor_ref}`,
  };
}
