/**
 * Fichas antigas (papel ou outro sistema) guardadas em foto ou PDF: regras puras, sem DOM e sem banco.
 */
import { data as fmtData } from "./formato.js";

export const MAX_ARQUIVOS = 20;
export const MAX_PDF = 20 * 1024 * 1024;
export const TITULO_PADRAO = "Ficha de anamnese antiga";

/** O que vira alerta no topo da ficha e na Agenda. */
export const PERGUNTAS_SAUDE = Object.freeze([
  Object.freeze({ chave: "alergias", rotulo: "Alergias", exemplo: "Ex.: dipirona, látex, lidocaína", prefixo: "Alergia", gravidade: "alta" }),
  Object.freeze({ chave: "remedios", rotulo: "Remédios que usa", exemplo: "Ex.: anticoagulante, Roacutan", prefixo: "Remédio em uso", gravidade: "atencao" }),
  Object.freeze({ chave: "outros", rotulo: "Doença, gestação ou outro cuidado", exemplo: "Ex.: diabetes, queloide, marca-passo", prefixo: "Saúde", gravidade: "atencao" }),
]);

export const ehPdf = (arquivo) => arquivo?.type === "application/pdf" || /\.pdf$/i.test(arquivo?.name || arquivo || "");

/** Motivo para não aceitar o arquivo, ou "" se serve. */
export function problemaDoArquivo(arquivo) {
  if (ehPdf(arquivo)) return arquivo.size > MAX_PDF ? "Este PDF passa de 20 MB. Divida em dois ou mande fotos das páginas." : "";
  return /^image\//.test(arquivo?.type || "") ? "" : "Mande foto ou PDF. Se for Word ou planilha, salve como PDF antes.";
}

const dia = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || "")) ? fmtData(new Date(`${String(iso).slice(0, 10)}T12:00:00`)) : "");

/** Data escrita na ficha: vazia serve; futura ou impossível, não. */
export function dataDaFichaValida(iso, hoje = new Date()) {
  if (!iso) return true;
  const d = new Date(`${iso}T00:00:00`);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(d.getTime()) && d.getFullYear() >= 1950 && d <= hoje;
}

/** Respostas → alertas; campo vazio ou "não"/"nenhuma" não vira alerta. */
export function alertasDaFichaAntiga(respostas = {}, dataFicha = "") {
  const origem = dia(dataFicha) ? ` (ficha antiga de ${dia(dataFicha)})` : " (ficha antiga)";
  return PERGUNTAS_SAUDE.flatMap((p) => {
    const t = String(respostas[p.chave] || "").replace(/\s+/g, " ").trim().slice(0, 800);
    if (t.length < 2 || /^(n[ãa]o( tem| usa| possui| sabe)?|nenhum[a]?|nada|nega|sem)[.!]?$/i.test(t)) return [];
    return [{ tipo: "aviso", gravidade: p.gravidade, texto: `${p.prefixo}: ${t}${origem}` }];
  });
}

/** Alguma resposta foi escrita (mesmo que "não")? */
export const temResposta = (respostas = {}) => PERGUNTAS_SAUDE.some((p) => String(respostas[p.chave] || "").trim());

export function resumoArquivos(caminhos = []) {
  const pdf = caminhos.filter((c) => ehPdf(c)).length;
  const fotos = caminhos.length - pdf;
  return [fotos && `${fotos} foto${fotos > 1 ? "s" : ""}`, pdf && `${pdf} PDF`].filter(Boolean).join(" e ");
}

export function linhaDaFicha(f) {
  return [dia(f.data_ficha) ? `Ficha de ${dia(f.data_ficha)}` : "Sem data na ficha", resumoArquivos(f.arquivos)].join(" · ");
}

export const diaCurto = dia;
