/**
 * Emissor de NFS-e pela conta da plataforma. Em stand by: só liga com
 * NFSE_PROVEDOR no servidor. Hoje existe apenas o "simulado" (modo de teste,
 * não vale como nota de verdade). O emissor escolhido entra aqui com as mesmas funções:
 *   emitir(nota, { referencia }) → { ref, status: "autorizada"|"processando"|"erro", numero, codigo_verificacao, pdf_url, xml_url, erro }
 *   consultar(ref)               → mesmo formato
 *   cancelar(ref, motivo)        → { ok, erro }
 */
import { randomUUID } from "node:crypto";
import { asaasSandbox, cancelarNotaAsaas, consultarNotaAsaas, emitirNotaAsaas } from "./asaas.js";

/** Asaas: nota no CNPJ da clínica, pela conta Asaas dela (a rota passa { conta }). */
const asaas = {
  nome: "asaas",
  precisaConta: true,
  get teste() {
    return asaasSandbox();
  },
  async emitir(nota, { referencia, conta, tomadorId } = {}) {
    return emitirNotaAsaas(conta?.api_key, nota, { referencia, tomadorId });
  },
  async consultar(ref, { conta } = {}) {
    return consultarNotaAsaas(conta?.api_key, ref);
  },
  async cancelar(ref, _motivo, { conta } = {}) {
    return cancelarNotaAsaas(conta?.api_key, ref);
  },
};

const simulado = {
  nome: "simulado",
  teste: true,
  async emitir(nota, { referencia } = {}) {
    if (!nota?.servico?.valor) return { ref: null, status: "erro", erro: "Nota sem valor." };
    return {
      ref: `sim-${referencia || randomUUID()}`,
      status: "autorizada",
      numero: String(Date.now()).slice(-8),
      codigo_verificacao: randomUUID().slice(0, 8).toUpperCase(),
      pdf_url: null,
      xml_url: null,
    };
  },
  async consultar(ref) {
    return { ref, status: "autorizada" };
  },
  async cancelar() {
    return { ok: true };
  },
};

const PROVEDORES = { simulado, asaas };

export function nfseProvedorAtivo(env = process.env) {
  const nome = String(env.NFSE_PROVEDOR || "").trim().toLowerCase();
  return PROVEDORES[nome] ? nome : null;
}

export function nfseProvedor(nome) {
  return PROVEDORES[nome] || null;
}
