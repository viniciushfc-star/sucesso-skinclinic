/**
 * Nota fiscal de serviço (NFS-e): regras puras, usadas pela tela e pelo servidor.
 * O que falta para emitir aparece em português simples, antes de mandar ao emissor.
 */

/** Itens da lista de serviços (LC 116/2003) mais usados por clínicas de estética. */
export const CODIGOS_SERVICO = [
  { codigo: "06.02", rotulo: "06.02 — Esteticistas, tratamento de pele, depilação e congêneres" },
  { codigo: "06.01", rotulo: "06.01 — Barbearia, cabeleireiros, manicuros, pedicuros e congêneres" },
  { codigo: "04.01", rotulo: "04.01 — Medicina e biomedicina" },
  { codigo: "04.03", rotulo: "04.03 — Hospitais, clínicas, laboratórios e congêneres" },
  { codigo: "04.08", rotulo: "04.08 — Terapia ocupacional, fisioterapia e fonoaudiologia" },
];

export const STATUS_NOTA = {
  processando: "Enviando",
  autorizada: "Emitida",
  erro: "Com erro",
  cancelada: "Cancelada",
};

const so = (s) => String(s || "").replace(/\D/g, "");

/** Confere os dígitos do CPF. */
export function cpfValido(cpf) {
  const d = so(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (const t of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(d[i]) * (t + 1 - i);
    const dig = ((soma * 10) % 11) % 10;
    if (dig !== Number(d[t])) return false;
  }
  return true;
}

/** Confere os dígitos do CNPJ. */
export function cnpjValido(cnpj) {
  const d = so(cnpj);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = pesos.reduce((s, p, i) => s + Number(d[i]) * p, 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

/**
 * O que falta nos dados da clínica para emitir (cadastro feito uma vez).
 * @returns {string[]} pendências em português; vazio = pronto
 */
export function pendenciasClinica(org = {}) {
  const p = [];
  if (!cnpjValido(org.cnpj)) p.push("CNPJ da clínica (em Configurações › Minha clínica)");
  if (!String(org.nfse_inscricao_municipal || "").trim()) p.push("Inscrição municipal");
  if (!String(org.nfse_codigo_servico || "").trim()) p.push("Código do serviço");
  const aliq = Number(org.nfse_aliquota_iss);
  if (!(aliq >= 2 && aliq <= 5)) p.push("Alíquota do ISS (entre 2% e 5%)");
  if (!String(org.cidade || "").trim() || !String(org.estado || "").trim()) p.push("Cidade e estado da clínica (em Configurações › Minha clínica)");
  return p;
}

/**
 * Monta a nota a partir do recebimento. Não envia nada.
 * @returns {{ nota: object|null, pendencias: string[] }}
 */
export function montarNota({ org = {}, lancamento = {}, tomador = {}, descricao = "" } = {}) {
  const pendencias = pendenciasClinica(org);
  const valor = Math.round(Number(lancamento.valor_recebido ?? lancamento.valor) * 100) / 100;
  if (!(valor > 0)) pendencias.push("Valor do serviço");
  const nome = String(tomador.nome || "").trim();
  const cpf = so(tomador.cpf);
  if (cpf && !cpfValido(cpf)) pendencias.push("CPF da paciente está inválido");
  const texto = String(descricao || lancamento.descricao || org.nfse_descricao_padrao || "").trim();
  if (!texto) pendencias.push("Descrição do serviço");
  if (pendencias.length) return { nota: null, pendencias };
  const aliq = Number(org.nfse_aliquota_iss);
  return {
    pendencias: [],
    nota: {
      prestador: {
        cnpj: so(org.cnpj),
        inscricao_municipal: String(org.nfse_inscricao_municipal).trim(),
        regime: org.regime_tributario || "nao_informado",
        cidade: org.cidade,
        estado: org.estado,
      },
      tomador: nome || cpf ? { nome: nome || null, cpf: cpf || null, email: String(tomador.email || "").trim() || null } : null,
      servico: {
        codigo: String(org.nfse_codigo_servico).trim(),
        descricao: texto.slice(0, 1000),
        valor,
        aliquota_iss: aliq,
        iss: Math.round(valor * aliq) / 100,
      },
      data_competencia: String(lancamento.data || "").slice(0, 10) || null,
    },
  };
}

/**
 * Recebimentos que entram na emissão automática: entradas com valor,
 * sem nota ainda, dos últimos dias. Não pega lançamento importado de extrato.
 */
export function recebimentosParaEmitir(lancamentos = [], notasPorFinanceiro = new Set(), { desde = "" } = {}) {
  return lancamentos.filter(
    (l) =>
      l &&
      l.tipo === "entrada" &&
      !l.importado &&
      Number(l.valor_recebido ?? l.valor) > 0 &&
      !notasPorFinanceiro.has(l.id) &&
      (!desde || String(l.data || "") >= desde)
  );
}
