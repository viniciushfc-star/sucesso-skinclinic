/**
 * Recursos que dependem do país da clínica.
 *
 * Pix, nota fiscal de serviço (NFS-e), WhatsApp da Meta com número +55, CPF/CNPJ,
 * CEP e os textos de CFM e LGPD só existem no Brasil. Em outro país eles somem
 * da tela sem quebrar nada; o resto do app funciona igual.
 *
 * Meio de pagamento: no Brasil é o Asaas (Pix e boleto). Fora do Brasil ainda
 * não há nenhum ligado: provedorPagamento() devolve null e a tela não mostra
 * o botão. Quando entrar outro (ex.: Stripe), basta ligar aqui.
 */

import { getPais } from "../i18n/index.js";

export const RECURSOS_SO_BRASIL = Object.freeze([
  "pix",
  "nfse",
  "whatsapp_cloud",
  "cpf",
  "cnpj",
  "cep",
  "cfm",
  "lgpd",
  "asaas",
]);

/** O recurso aparece para a clínica deste país? */
export function recursoDisponivel(recurso, pais = getPais()) {
  if (RECURSOS_SO_BRASIL.includes(recurso)) return pais === "BR";
  return true;
}

/** Ponto preparado para outros meios de pagamento. Hoje: Asaas no Brasil, nenhum fora. */
const PROVEDORES = {
  BR: { id: "asaas", nome: "Asaas", metodos: ["pix", "boleto"] },
};

export function provedorPagamento(pais = getPais()) {
  return PROVEDORES[pais] || null;
}

/**
 * Esconde na tela o que é só do Brasil.
 * Marque no HTML com data-so-brasil (ou data-so-brasil="pix" para um recurso).
 */
export function aplicarRecursosDoPais(raiz = typeof document !== "undefined" ? document : null, pais = getPais()) {
  if (!raiz?.querySelectorAll) return;
  raiz.querySelectorAll("[data-so-brasil]").forEach((el) => {
    const recurso = el.getAttribute("data-so-brasil") || "pix";
    // No Brasil não mexe em nada: o elemento fica como o HTML e as telas deixarem.
    if (!recursoDisponivel(recurso, pais)) {
      el.hidden = true;
      // Campo escondido não pode travar o envio do formulário.
      el.querySelectorAll?.("[required]").forEach((c) => {
        c.removeAttribute("required");
        c.dataset.eraObrigatorio = "1";
      });
      if (el.hasAttribute?.("required")) {
        el.removeAttribute("required");
        el.dataset.eraObrigatorio = "1";
      }
    }
  });
}
