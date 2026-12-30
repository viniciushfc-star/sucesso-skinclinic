import { dinheiro, data as fmtData, dataHora as fmtDataHora } from "./formato.js"
/**
 * Contratos com assinatura pela paciente: campos automáticos, modelos padrão e hash.
 * Usado na ficha (clínica), no portal (paciente) e nos testes. Sem DOM.
 */

/** Campos que a clínica pode usar no texto do modelo. */
export const CAMPOS_CONTRATO = [
  { chave: "nome", rotulo: "Nome da paciente" },
  { chave: "cpf", rotulo: "CPF da paciente" },
  { chave: "clinica", rotulo: "Nome da clínica" },
  { chave: "data", rotulo: "Data de hoje" },
  { chave: "procedimento", rotulo: "Procedimento" },
  { chave: "valor", rotulo: "Valor" },
];

/** Primeiros modelos da clínica. Ela edita à vontade; o texto vira o contrato no envio. */
export const MODELOS_PADRAO = [
  {
    nome: "Termo de consentimento e prestação de serviços",
    corpo: [
      "Eu, {nome}, CPF {cpf}, declaro que contratei os serviços da {clinica} de forma voluntária.",
      "",
      "1. Procedimento: {procedimento}. Recebi explicações sobre como ele é feito, os resultados esperados, os riscos, os cuidados antes e depois e as alternativas. Tive a chance de tirar minhas dúvidas.",
      "",
      "2. Saúde: informei meu histórico de saúde, alergias, medicamentos e gestação de forma completa e verdadeira, e vou avisar a clínica sobre qualquer mudança.",
      "",
      "3. Cuidados: comprometo-me a seguir as orientações dadas pela equipe. Sei que o resultado varia de pessoa para pessoa e não é garantido.",
      "",
      "4. Valor: {valor}.",
      "",
      "5. Dados pessoais: autorizo o uso dos meus dados para o meu atendimento e prontuário, conforme a LGPD. Posso pedir acesso ou correção a qualquer momento.",
      "",
      "Data: {data}.",
    ].join("\n"),
  },
  {
    nome: "Autorização de uso de imagem",
    corpo: [
      "Eu, {nome}, CPF {cpf}, autorizo a {clinica} a registrar fotos e vídeos do meu tratamento ({procedimento}) para o meu prontuário e acompanhamento.",
      "",
      "Autorizo também o uso dessas imagens em divulgação da clínica (redes sociais, site e materiais), sem identificar meu nome, salvo autorização à parte.",
      "",
      "Posso retirar esta autorização a qualquer momento, por escrito, sem efeito sobre o que já foi publicado antes do pedido.",
      "",
      "Data: {data}.",
    ].join("\n"),
  },
];

function cpfFormatado(cpf) {
  const d = String(cpf || "").replace(/\D/g, "");
  if (d.length !== 11) return String(cpf || "").trim();
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function valorFormatado(v) {
  if (v == null || v === "") return "";
  if (typeof v === "number" && Number.isFinite(v)) {
    return dinheiro(v);
  }
  return String(v).trim();
}

function dataHoje(agora = new Date()) {
  return fmtData(agora, { day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * Troca {campo} pelos dados. Campo sem valor vira "____" para a clínica notar antes de enviar.
 * Chaves desconhecidas ficam como estão (a clínica pode ter escrito chaves no texto de propósito).
 */
export function preencherContrato(corpo, dados = {}, { agora } = {}) {
  const valores = {
    nome: String(dados.nome || "").trim(),
    cpf: cpfFormatado(dados.cpf),
    clinica: String(dados.clinica || "").trim(),
    data: dados.data ? String(dados.data) : dataHoje(agora),
    procedimento: String(dados.procedimento || "").trim(),
    valor: valorFormatado(dados.valor),
  };
  return String(corpo || "")
    .replace(/\r\n/g, "\n")
    .replace(/\{(\w+)\}/g, (inteiro, chave) => {
      if (!(chave in valores)) return inteiro;
      return valores[chave] || "____";
    });
}

/** Campos que ficaram sem valor depois de preencher (para avisar antes de enviar). */
export function camposVazios(textoPreenchido) {
  return (String(textoPreenchido || "").match(/____/g) || []).length;
}

/**
 * SHA-256 em hex do texto em UTF-8. Mesmo resultado que o banco:
 * encode(digest(convert_to(corpo, 'UTF8'), 'sha256'), 'hex').
 */
export async function hashContrato(texto) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Este navegador não consegue conferir o contrato. Atualize o navegador.");
  const bytes = new TextEncoder().encode(String(texto ?? ""));
  const buf = await subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Nome completo mínimo: duas palavras e 5 letras. Igual à regra do banco. */
export function nomeCompletoValido(nome) {
  const n = String(nome || "").trim();
  return n.length >= 5 && n.includes(" ");
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Parágrafos do texto do contrato em HTML seguro. */
export function corpoEmHtml(corpo) {
  return String(corpo || "")
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/**
 * Página completa para imprimir ou salvar em PDF (cópia da paciente e da clínica).
 * Só aceita assinatura em data:image/png (o banco já exige esse formato).
 */
export function htmlImprimivelContrato(c = {}) {
  const quando = c.assinado_em ? fmtDataHora(new Date(c.assinado_em)) : "";
  const img = String(c.assinatura_img || "").startsWith("data:image/png;base64,") ? c.assinatura_img : "";
  const prova = c.status === "assinado"
    ? `<section class="prova">
        ${img ? `<img src="${esc(img)}" alt="Assinatura">` : ""}
        <p><strong>${esc(c.assinado_nome)}</strong></p>
        <p>Assinado eletronicamente em ${esc(quando)}${c.assinatura_ip ? ` · IP ${esc(c.assinatura_ip)}` : ""}</p>${c.restaurado_em ? `<p>Restaurado de uma cópia de segurança em ${esc(fmtDataHora(new Date(c.restaurado_em)))}</p>` : ""}
        ${c.assinatura_user_agent ? `<p class="mini">Aparelho: ${esc(c.assinatura_user_agent)}</p>` : ""}
        <p class="mini">Código do texto (SHA-256): ${esc(c.corpo_hash)}</p>
      </section>`
    : `<p class="mini">Ainda não assinado.</p>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(c.titulo)}</title>
<style>body{font-family:Georgia,serif;max-width:720px;margin:32px auto;padding:0 20px;color:#222;line-height:1.55}
h1{font-size:1.35rem}h2{font-size:.95rem;color:#666;font-weight:normal;margin-top:-8px}
.prova{margin-top:32px;border-top:1px solid #ccc;padding-top:16px}.prova img{max-width:280px;max-height:120px;display:block}
.mini{font-size:.75rem;color:#666;word-break:break-all}@media print{body{margin:0 auto}}</style></head>
<body><h1>${esc(c.titulo)}</h1>${c.clinica ? `<h2>${esc(c.clinica)}</h2>` : ""}${corpoEmHtml(c.corpo)}${prova}</body></html>`;
}

export function rotuloStatusContrato(status) {
  if (status === "assinado") return "Assinado";
  if (status === "cancelado") return "Cancelado";
  return "Aguardando assinatura";
}
