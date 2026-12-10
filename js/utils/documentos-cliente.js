/**
 * Resumo dos documentos da paciente na ficha: termo de consentimento,
 * anamnese assinada (por área) e contratos. Sem DOM.
 * estado: "ok" (em dia) | "pendente" (falta algo) | "info" (sem dado ainda).
 */
import { CHAVE_ASSINATURA } from "./anamnese-ficha.js";
import { data as fmtData } from "./formato.js";

const dataBR = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : fmtData(d);
};

/** Última ficha completa de cada área, mais nova primeiro. */
function ultimaFichaPorArea(registros = []) {
  const porArea = new Map();
  const ordenados = [...(registros || [])].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  for (const r of ordenados) {
    if (!r?.ficha || typeof r.ficha !== "object" || !Object.keys(r.ficha).length) continue; // evolução não conta
    const area = r.anamnesis_funcoes?.nome || r.anamnesis_funcoes?.slug || "Anamnese";
    if (!porArea.has(area)) porArea.set(area, r);
  }
  return porArea;
}

export function resumoDocumentos({ client = {}, registrosAnamnese = [], contratos = null } = {}) {
  const itens = [];

  if (client.consent_terms_accepted_at) {
    itens.push({ chave: "termo", estado: "ok", titulo: "Termo de consentimento", texto: `Aceito em ${dataBR(client.consent_terms_accepted_at)}` });
  } else {
    itens.push({ chave: "termo", estado: "pendente", titulo: "Termo de consentimento", texto: "Pendente" });
  }

  const areas = ultimaFichaPorArea(registrosAnamnese);
  if (!areas.size) {
    itens.push({ chave: "anamnese", estado: "info", titulo: "Anamnese", texto: "Nenhuma ficha salva ainda" });
  }
  for (const [area, r] of areas) {
    const a = r.ficha[CHAVE_ASSINATURA];
    itens.push(a
      ? { chave: "anamnese", estado: "ok", titulo: `Anamnese · ${area}`, texto: `Assinada por ${a.nome || "paciente"} em ${dataBR(a.assinado_em)}` }
      : { chave: "anamnese", estado: "pendente", titulo: `Anamnese · ${area}`, texto: `Ficha de ${dataBR(r.created_at)} sem assinatura da paciente` });
  }

  if (Array.isArray(contratos)) {
    const ativos = contratos.filter((c) => c.status !== "cancelado");
    const assinados = ativos.filter((c) => c.status === "assinado").length;
    const aguardando = ativos.length - assinados;
    if (!ativos.length) {
      itens.push({ chave: "contratos", estado: "info", titulo: "Contratos", texto: "Nenhum contrato enviado" });
    } else {
      const partes = [];
      if (assinados) partes.push(`${assinados} assinado${assinados > 1 ? "s" : ""}`);
      if (aguardando) partes.push(`${aguardando} aguardando assinatura`);
      itens.push({ chave: "contratos", estado: aguardando ? "pendente" : "ok", titulo: "Contratos", texto: partes.join(" · ") });
    }
  }
  return itens;
}

/** Quantos itens pedem ação (para o título da seção). */
export function pendenciasDocumentos(itens = []) {
  return itens.filter((i) => i.estado === "pendente").length;
}
