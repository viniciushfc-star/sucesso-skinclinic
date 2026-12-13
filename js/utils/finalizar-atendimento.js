/**
 * "Finalizar atendimento": a conta do pagamento, igual na tela, na baixa manual e no Pix.
 *
 * Ordem dos descontos (a mesma da baixa antiga):
 *   procedimento + acréscimo → clube → crédito de indicação → vale-presente → sinal já pago.
 * Com pacote, a sessão já foi paga no pacote: clube, crédito e vale não entram;
 * só o acréscimo (menos o sinal) é cobrado.
 *
 * Sem banco e sem tela: o servidor recalcula com os dados dele antes de lançar.
 */
import { valorFinanceiroNaBaixa } from "./ciclo-ouro.js";
import { valorComBeneficio } from "./clube-assinatura.js";
import { aplicarCreditosNaBaixa } from "./avaliacoes-indicacao.js";
import { restanteNaBaixa } from "./sinal-agendamento.js";

const c2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? c2(v) : 0);

/** Identidade do lançamento da baixa: o mesmo atendimento nunca lança duas vezes. */
export const chaveLancamentoAtendimento = (agendaId) => `atendimento:${agendaId}`;

/** Lançamento que é a baixa de um atendimento (não é sinal nem vale vendido). */
export function ehLancamentoDeAtendimento(row) {
  return String(row?.webhook_event_id || "").startsWith("atendimento:");
}

/**
 * @param {object} p
 * @param {number|null} p.valorProcedimento  preço do procedimento (já com desconto de modelo)
 * @param {number} [p.acrescimo]
 * @param {{ id: string, valor_pago?: number, total_sessoes?: number }|null} [p.pacote]
 * @param {{ usarCredito?: boolean, descontoPct?: number, nome?: string }|null} [p.clube]
 * @param {Array|null} [p.creditos]          créditos de indicação em aberto (null = não usar)
 * @param {number} [p.valeDesconto]          quanto o vale cobre (o servidor confere o código)
 * @param {string} [p.valeCodigo]
 * @param {number} [p.sinalPago]             sinal já recebido por Pix
 */
export function calcularTotalAtendimento({
  valorProcedimento = null,
  acrescimo = 0,
  pacote = null,
  clube = null,
  creditos = null,
  valeDesconto = 0,
  valeCodigo = "",
  sinalPago = 0,
} = {}) {
  const preco = pos(valorProcedimento);
  const extra = pos(acrescimo);
  const sinal = pos(sinalPago);
  const linhas = [];
  const descontos = { pacote: 0, clube: 0, credito: 0, vale: 0, sinal: 0 };

  if (pacote?.id) {
    const sessaoMaisExtra = valorFinanceiroNaBaixa({
      pacoteId: pacote.id,
      acrescimo: extra,
      valorPagoPacote: pacote.valor_pago,
      totalSessoes: pacote.total_sessoes,
    });
    const sessao = c2(sessaoMaisExtra - extra);
    const mostrado = preco > 0 ? preco : sessao;
    linhas.push({ chave: "procedimento", valor: mostrado });
    if (extra > 0) linhas.push({ chave: "acrescimo", valor: extra });
    descontos.pacote = mostrado;
    linhas.push({ chave: "pacote", valor: -mostrado });
    descontos.sinal = c2(Math.min(sinal, extra));
    if (descontos.sinal > 0) linhas.push({ chave: "sinal", valor: -descontos.sinal });
    const totalReceber = restanteNaBaixa(extra, sinal);
    return {
      linhas,
      descontos,
      valorAtendimento: c2(mostrado + extra),
      depoisClube: c2(mostrado + extra),
      depoisCredito: c2(mostrado + extra),
      depoisVale: c2(mostrado + extra),
      totalReceber,
      // O financeiro registra o valor da sessão (não o preço cheio de novo), menos o sinal.
      valorLancar: restanteNaBaixa(sessaoMaisExtra, sinal),
      valorRecebido: totalReceber,
      comPacote: true,
    };
  }

  const valor = valorFinanceiroNaBaixa({ valorProcedimento: preco, acrescimo: extra });
  linhas.push({ chave: "procedimento", valor: preco });
  if (extra > 0) linhas.push({ chave: "acrescimo", valor: extra });

  let depoisClube = valor;
  if (clube && (clube.usarCredito || Number(clube.descontoPct) > 0)) {
    depoisClube = valorComBeneficio({ valor, usarCredito: !!clube.usarCredito, descontoPct: clube.usarCredito ? 0 : clube.descontoPct });
    descontos.clube = c2(valor - depoisClube);
    if (descontos.clube > 0) linhas.push({ chave: "clube", valor: -descontos.clube, credito: !!clube.usarCredito });
  }

  let depoisCredito = depoisClube;
  if (Array.isArray(creditos) && creditos.length && depoisClube > 0) {
    const r = aplicarCreditosNaBaixa(depoisClube, creditos);
    depoisCredito = r.valor;
    descontos.credito = r.desconto;
    if (r.desconto > 0) linhas.push({ chave: "credito", valor: -r.desconto });
  }

  let depoisVale = depoisCredito;
  if (pos(valeDesconto) > 0 && depoisCredito > 0) {
    descontos.vale = c2(Math.min(depoisCredito, pos(valeDesconto)));
    depoisVale = c2(depoisCredito - descontos.vale);
    linhas.push({ chave: "vale", valor: -descontos.vale, codigo: valeCodigo || "" });
  }

  descontos.sinal = c2(Math.min(sinal, depoisVale));
  if (descontos.sinal > 0) linhas.push({ chave: "sinal", valor: -descontos.sinal });
  const totalReceber = restanteNaBaixa(depoisVale, sinal);

  return {
    linhas,
    descontos,
    valorAtendimento: valor,
    depoisClube,
    depoisCredito,
    depoisVale,
    totalReceber,
    valorLancar: totalReceber,
    valorRecebido: null,
    comPacote: false,
  };
}

/** Rótulo de cada linha da conta (português; a tela traduz com t()). */
export const ROTULOS_LINHA = {
  procedimento: "Procedimento",
  acrescimo: "Acréscimo",
  pacote: "Sessão do pacote (já paga)",
  clube: "Clube",
  credito: "Crédito de indicação",
  vale: "Vale-presente",
  sinal: "Sinal pago",
};

/** Frase curta para a descrição do lançamento (o que foi descontado). */
export function textoDescontos(calc, { moeda = (v) => `R$ ${c2(v).toFixed(2).replace(".", ",")}` } = {}) {
  const d = calc?.descontos || {};
  const partes = [];
  if (d.pacote > 0) partes.push("sessão do pacote");
  if (d.clube > 0) partes.push(`clube ${moeda(d.clube)}`);
  if (d.credito > 0) partes.push(`crédito de indicação ${moeda(d.credito)}`);
  if (d.vale > 0) partes.push(`vale-presente ${moeda(d.vale)}`);
  if (d.sinal > 0) partes.push(`sinal de ${moeda(d.sinal)} já recebido`);
  return partes.join("; ");
}

/**
 * Em que pé está o atendimento, para o painel do horário.
 *  - "pago": já tem baixa;
 *  - "aguardando_pagamento": o que foi feito já está anotado, falta receber;
 *  - "aberto": falta anotar e receber.
 */
export function situacaoDoAtendimento(row, { temBaixa = false, temRegistro = false } = {}) {
  if (temBaixa || row?.baixa_em) return "pago";
  if (row?.atendido_em || temRegistro) return "aguardando_pagamento";
  return "aberto";
}

/** Quem não tem permissão de financeiro vê só o passo 1 (o que foi feito). */
export function passosVisiveis({ podeFinanceiro = false } = {}) {
  return podeFinanceiro ? [1, 2] : [1];
}

/** Botão final do passo 2. */
export function rotuloBotaoFinal({ forma = "", pixAtivo = false, totalReceber = 0 } = {}) {
  return forma === "pix" && pixAtivo && Number(totalReceber) > 0 ? "Finalizar e cobrar Pix" : "Finalizar";
}
