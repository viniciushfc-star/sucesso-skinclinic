import { avisoConfiguracao } from "../core/errors.js";
/**
 * Vale-presente — regras puras (sem banco). Usadas no servidor, nas telas e nos testes.
 *  - Vale em R$ (pode usar aos poucos; o saldo fica) ou de um procedimento (vale uma vez).
 *  - Código para a recepção digitar na baixa e link com a página bonita do vale.
 *  - Dinheiro: a venda entra no Financeiro uma vez (identidade vale:…). No resgate a
 *    baixa lança só o restante: a receita não conta duas vezes.
 */

export const VALE_CONFIG_PADRAO = Object.freeze({
  venda_link_ativa: false,
  validade_dias: 180,
  valor_minimo: 50,
  valor_maximo: 3000,
});

export const VALOR_MAXIMO_VALE = 100000;
export const DIAS_VENCENDO = 30;

// Sem 0/O, 1/I/L: a recepção lê o código no celular da paciente e digita.
const ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const arred = (v) => Math.round(Number(v || 0) * 100) / 100;
const num = (v) => {
  if (v == null || v === "") return NaN;
  return Number(String(v).replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
};
const texto = (v, max) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};

export function gerarCodigoVale(rnd = Math.random) {
  const bloco = () => Array.from({ length: 4 }, () => ALFABETO[Math.floor(rnd() * ALFABETO.length) % ALFABETO.length]).join("");
  return `VP-${bloco()}-${bloco()}`;
}

/** "vp 7k3m q9tx" → "VP-7K3M-Q9TX" (aceita sem traço e com espaço). */
export function normalizarCodigoVale(c) {
  const s = String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const corpo = s.startsWith("VP") ? s.slice(2) : s;
  if (corpo.length !== 8) return "";
  const n = `VP-${corpo.slice(0, 4)}-${corpo.slice(4)}`;
  return codigoValeValido(n) ? n : "";
}

export function codigoValeValido(c) {
  return new RegExp(`^VP-[${ALFABETO}]{4}-[${ALFABETO}]{4}$`).test(String(c || ""));
}

export function tokenValeValido(t) {
  return /^[A-Za-z0-9_-]{20,64}$/.test(String(t || ""));
}

export function linkVale(baseUrl, token) {
  return `${String(baseUrl || "").replace(/\/$/, "")}/vale.html?v=${encodeURIComponent(token || "")}`;
}

export function linkCompraVale(baseUrl, orgId) {
  return `${String(baseUrl || "").replace(/\/$/, "")}/vale.html?org=${encodeURIComponent(orgId || "")}`;
}

function somaDiasIso(hojeIso, dias) {
  const d = new Date(`${hojeIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function hojeIso(agora = new Date()) {
  // Dia de Brasília (o vale é só para clínica no Brasil).
  return new Date(new Date(agora).getTime() - 3 * 3600000).toISOString().slice(0, 10);
}

export function normalizarConfigVale(input = {}) {
  const c = { ...VALE_CONFIG_PADRAO };
  c.venda_link_ativa = input.venda_link_ativa === true || input.venda_link_ativa === "true";
  const dias = Math.round(num(input.validade_dias));
  c.validade_dias = Number.isFinite(dias) ? Math.min(Math.max(dias, 30), 730) : VALE_CONFIG_PADRAO.validade_dias;
  const min = num(input.valor_minimo);
  const max = num(input.valor_maximo);
  c.valor_minimo = Number.isFinite(min) && min > 0 ? arred(min) : VALE_CONFIG_PADRAO.valor_minimo;
  c.valor_maximo = Number.isFinite(max) && max > 0 ? arred(Math.min(max, VALOR_MAXIMO_VALE)) : VALE_CONFIG_PADRAO.valor_maximo;
  if (c.valor_minimo > c.valor_maximo) return { ok: false, erro: "O valor mínimo não pode passar do máximo." };
  return { ok: true, config: c };
}

/**
 * Confere o vale que a clínica (ou quem compra pelo link) preencheu.
 * @param input { tipo, valor, procedure_id, procedimento_nome, de_nome, para_nome, para_telefone, mensagem, validade }
 * @param op { config, hoje, origem: "recepcao" | "link", procedimento: { id, name, valor_cobrado } | null }
 */
export function normalizarVale(input = {}, { config = VALE_CONFIG_PADRAO, hoje = hojeIso(), origem = "recepcao", procedimento = null } = {}) {
  const tipo = input.tipo === "procedimento" ? "procedimento" : "valor";
  let valor = arred(num(input.valor));
  let procedureId = null;
  let procedimentoNome = null;
  if (tipo === "procedimento") {
    if (!procedimento?.id) return { ok: false, erro: "Escolha o procedimento do vale." };
    procedureId = procedimento.id;
    procedimentoNome = texto(procedimento.name || input.procedimento_nome, 120) || "Procedimento";
    // O preço é o do cadastro no dia da venda; a recepção pode ajustar.
    if (!(valor > 0)) valor = arred(procedimento.valor_cobrado);
    if (!(valor > 0)) return { ok: false, erro: "O procedimento não tem preço cadastrado. Informe o valor do vale." };
  }
  if (!(valor > 0)) return { ok: false, erro: "Informe o valor do vale." };
  if (valor > VALOR_MAXIMO_VALE) return { ok: false, erro: "Valor alto demais para um vale." };
  if (origem === "link" && tipo === "valor") {
    if (valor < Number(config.valor_minimo || 0)) return { ok: false, erro: "Valor abaixo do mínimo da clínica.", minimo: config.valor_minimo };
    if (valor > Number(config.valor_maximo || VALOR_MAXIMO_VALE)) return { ok: false, erro: "Valor acima do máximo da clínica.", maximo: config.valor_maximo };
  }
  const paraNome = texto(input.para_nome, 80);
  if (!paraNome) return { ok: false, erro: "Informe o nome de quem vai receber o vale." };
  const tel = String(input.para_telefone || "").replace(/\D/g, "");
  if (tel && (tel.length < 10 || tel.length > 13)) return { ok: false, erro: "Telefone de quem recebe parece incompleto." };
  let validade = String(input.validade || "").slice(0, 10);
  const padrao = somaDiasIso(hoje, Number(config.validade_dias) || VALE_CONFIG_PADRAO.validade_dias);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validade) || origem === "link") validade = padrao;
  if (validade < somaDiasIso(hoje, 7)) return { ok: false, erro: "A validade precisa ser de pelo menos 7 dias." };
  if (validade > somaDiasIso(hoje, 3 * 365)) return { ok: false, erro: "Validade longa demais (até 3 anos)." };
  return {
    ok: true,
    vale: {
      tipo,
      valor,
      saldo: valor,
      procedure_id: procedureId,
      procedimento_nome: procedimentoNome,
      de_nome: texto(input.de_nome, 80),
      para_nome: paraNome,
      para_telefone: tel || null,
      mensagem: String(input.mensagem ?? "").trim().slice(0, 300) || null,
      validade,
    },
  };
}

/** Situação para a tela: aguardando_pagamento | ativo | usado | cancelado | vencido. */
export function situacaoVale(v, hoje = hojeIso()) {
  if (!v) return "cancelado";
  if (v.status === "cancelado" || v.status === "aguardando_pagamento") return v.status;
  if (v.status === "usado" || Number(v.saldo) <= 0) return "usado";
  if (String(v.validade || "") < hoje) return "vencido";
  return "ativo";
}

export function diasParaVencer(v, hoje = hojeIso()) {
  const a = Date.parse(`${hoje}T12:00:00Z`);
  const b = Date.parse(`${String(v?.validade || "").slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(b) ? Math.round((b - a) / 86400000) : null;
}

/**
 * Quanto o vale desconta nesta baixa.
 *  - R$: até o saldo, sem passar do valor do atendimento. O resto do saldo fica.
 *  - Procedimento: vale para aquele procedimento, uma vez. Cobre o preço de hoje
 *    (se subiu, a clínica honra); o que passar disso é cobrado.
 * @returns {{ ok, desconto, saldoDepois, statusDepois, motivo? }}
 */
export function descontoDoVale(v, { valorAtendimento, procedureId = null, precoProcedimento = null, hoje = hojeIso() } = {}) {
  const sit = situacaoVale(v, hoje);
  if (sit !== "ativo") return { ok: false, motivo: sit === "aguardando_pagamento" ? "nao_pago" : sit, desconto: 0 };
  const valor = arred(valorAtendimento);
  if (!(valor > 0)) return { ok: false, motivo: "sem_valor", desconto: 0 };
  if (v.tipo === "procedimento") {
    if (v.procedure_id && procedureId && v.procedure_id !== procedureId) return { ok: false, motivo: "outro_procedimento", desconto: 0 };
    const cobre = Math.max(Number(v.valor) || 0, Number(precoProcedimento) || 0);
    return { ok: true, desconto: arred(Math.min(valor, cobre)), saldoDepois: 0, statusDepois: "usado" };
  }
  const desconto = arred(Math.min(valor, Number(v.saldo) || 0));
  const saldoDepois = arred((Number(v.saldo) || 0) - desconto);
  return { ok: true, desconto, saldoDepois, statusDepois: saldoDepois > 0 ? "ativo" : "usado" };
}

/** Frase da recepção quando o vale não serve. */
export function mensagemVale(motivo) {
  return (
    {
      nao_encontrado: "Não encontrei um vale com esse código nesta clínica.",
      nao_pago: "Este vale ainda não foi pago.",
      usado: "Este vale já foi usado por inteiro.",
      cancelado: "Este vale foi cancelado.",
      vencido: "Este vale passou da validade. A clínica pode decidir aceitar e ajustar o valor à mão.",
      outro_procedimento: "Este vale é de outro procedimento.",
      sem_valor: "Informe o valor do atendimento antes de usar o vale.",
      codigo_invalido: "Código inválido. Ele tem este formato: VP-XXXX-XXXX.",
      ja_usado: "Este vale já foi descontado neste atendimento.",
      so_brasil: "Vale-presente está disponível só para clínicas no Brasil.",
      link_desligado: "A venda de vale pelo link está desligada nesta clínica.",
      pix_desligado: "A cobrança por Pix ainda não está ligada.",
      sem_conta: "Conecte a conta Asaas da clínica em Configurações › Empresa › Recebimentos.",
      sem_cpf: "Informe o CPF de quem paga: o Asaas pede o CPF.",
      provedor_recusou: "A operadora recusou o Pix. Tente de novo em instantes.",
      tem_uso: "Este vale já foi usado em parte e não pode ser cancelado.",
      falta_sql: avisoConfiguracao("Vale-presente: falta supabase-vale-presente-campanhas-colar.sql"),
    }[motivo] || "Não foi possível concluir agora."
  );
}

/**
 * Lançamento da venda no Financeiro (venda na recepção). Identidade própria, como o sinal:
 * a mesma venda não entra duas vezes e o resgate não vira receita de novo.
 */
export function lancamentoDaVenda(vale, { forma = "pix", data = hojeIso() } = {}) {
  const valor = arred(vale.valor);
  return {
    org_id: vale.org_id,
    tipo: "entrada",
    valor,
    valor_recebido: valor,
    data,
    descricao: `Vale-presente vendido — ${vale.codigo}${vale.para_nome ? ` (para ${vale.para_nome})` : ""}`,
    forma_pagamento: forma || "pix",
    agenda_id: null,
    webhook_event_id: `vale:venda:${vale.id}`,
  };
}

/**
 * Números do painel.
 * @returns {{ vendidos, valorVendido, usados, abertos, saldoAberto, vencendo, saldoVencendo, vencidos, saldoVencido, aguardando }}
 */
export function painelDosVales(vales = [], hoje = hojeIso(), diasVencendo = DIAS_VENCENDO) {
  const r = { vendidos: 0, valorVendido: 0, usados: 0, abertos: 0, saldoAberto: 0, vencendo: 0, saldoVencendo: 0, vencidos: 0, saldoVencido: 0, aguardando: 0 };
  for (const v of vales) {
    const sit = situacaoVale(v, hoje);
    if (sit === "aguardando_pagamento") {
      r.aguardando++;
      continue;
    }
    if (sit === "cancelado") continue;
    r.vendidos++;
    r.valorVendido += Number(v.valor) || 0;
    if (sit === "usado") r.usados++;
    if (sit === "ativo") {
      r.abertos++;
      r.saldoAberto += Number(v.saldo) || 0;
      const d = diasParaVencer(v, hoje);
      if (d != null && d <= diasVencendo) {
        r.vencendo++;
        r.saldoVencendo += Number(v.saldo) || 0;
      }
    }
    if (sit === "vencido") {
      r.vencidos++;
      r.saldoVencido += Number(v.saldo) || 0;
    }
  }
  for (const k of ["valorVendido", "saldoAberto", "saldoVencendo", "saldoVencido"]) r[k] = arred(r[k]);
  return r;
}

/** Mensagem para mandar no WhatsApp (no clique, pela clínica ou por quem comprou). */
export function textoWhatsVale({ para_nome, de_nome, clinica, link }) {
  const para = String(para_nome || "").trim().split(/\s+/)[0];
  return `Oi${para ? `, ${para}` : ""}! Você ganhou um vale-presente${de_nome ? ` de ${de_nome}` : ""}${clinica ? ` na ${clinica}` : ""}. Veja aqui: ${link}`;
}
