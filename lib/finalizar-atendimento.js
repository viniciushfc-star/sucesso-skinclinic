/**
 * "Finalizar atendimento" no servidor: a mesma baixa para o botão "Finalizar"
 * (dinheiro, cartão…) e para o Pix gerado na tela, quando ele cai.
 *
 * Nada conta duas vezes:
 *  - a baixa trava o horário (agenda.baixa_em) antes de lançar; quem chega depois recebe "já feito";
 *  - o lançamento tem identidade única por horário (financeiro.webhook_event_id = atendimento:<id>);
 *  - clube, crédito de indicação, vale e pacote já são únicos por atendimento no banco;
 *  - o sinal pago é descontado da conta, não lançado de novo.
 * O Pix da tela guarda a conta e as escolhas (cobrancas_app.detalhes): quando cai, a baixa
 * usa exatamente o que a paciente pagou.
 */
import { provedor, provedorAtivo } from "./pagamento-provedor.js";
import { contaDaClinica } from "./conta-pagamento.js";
import { beneficioDaPaciente, registrarUso } from "./clube-assinatura.js";
import { creditosDaPaciente, usarCreditos } from "./avaliacoes-indicacao.js";
import { conferirVale, usarVale, mensagemVale } from "./vale-presente.js";
import { calcularTotalAtendimento, chaveLancamentoAtendimento, textoDescontos } from "../js/utils/finalizar-atendimento.js";
import { ehEntradaDeSinal } from "../js/utils/sinal-agendamento.js";

export const SQL_FINALIZAR = "supabase/supabase-finalizar-atendimento-colar.sql";
export const TIPO_COBRANCA = "atendimento";

const CAMPOS_COBRANCA = "id, status, valor, copia_e_cola, qr_base64, link_pagamento, expira_em, provedor";
const semColuna = (error) => /atendido_em|baixa_em|detalhes|schema cache|column/i.test(String(error?.message || error || ""));
const c2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const moeda = (v) => `R$ ${c2(v).toFixed(2).replace(".", ",")}`;

export function mensagemFinalizar(motivo) {
  return (
    {
      agenda_nao_encontrada: "Agendamento não encontrado nesta clínica.",
      cancelado: "Este horário foi cancelado.",
      ja_feito: "Este atendimento já teve a baixa. Confira no Financeiro.",
      sem_valor: "O procedimento não tem preço cadastrado. Informe o valor.",
      nada_a_cobrar: "Não há nada a receber: os descontos cobrem o atendimento. Use Finalizar.",
      pix_desligado: "A cobrança por Pix ainda não está ligada.",
      sem_conta: "Conecte a conta Asaas da clínica em Configurações › Empresa › Recebimentos.",
      sem_cliente: "Este horário não tem paciente: o Asaas pede nome e CPF de quem paga.",
      provedor_recusou: "A operadora recusou o Pix. Tente de novo em instantes.",
      pacote_invalido: "Este pacote não tem sessões disponíveis para esta paciente.",
      falta_sql: `Falta o SQL do Finalizar atendimento. Cole ${SQL_FINALIZAR} no Supabase.`,
      erro: "Não foi possível concluir agora. Tente de novo em instantes.",
    }[motivo] || "Não foi possível concluir agora."
  );
}

/* ---------- Leitura ---------- */

async function lerAgenda(admin, orgId, agendaId) {
  const { data, error } = await admin.from("agenda").select("*").eq("id", agendaId).eq("org_id", orgId).maybeSingle();
  if (error) return { erro: "erro" };
  if (!data) return { erro: "agenda_nao_encontrada" };
  return { ag: data };
}

/** Entradas do financeiro que já são a baixa deste horário (o sinal não conta). */
async function baixaExistente(admin, orgId, agendaId) {
  const { data } = await admin.from("financeiro").select("id, webhook_event_id, valor").eq("org_id", orgId).eq("agenda_id", agendaId).eq("tipo", "entrada");
  return (data || []).filter((r) => !ehEntradaDeSinal(r));
}

async function precoDoProcedimento(admin, orgId, ag) {
  if (!ag.procedure_id) return null;
  const { data } = await admin.from("procedures").select("id, valor_cobrado").eq("id", ag.procedure_id).eq("org_id", orgId).maybeSingle();
  let preco = data?.valor_cobrado != null && data.valor_cobrado !== "" ? Number(data.valor_cobrado) : null;
  if (preco != null && ag.is_modelo_agendamento && ag.desconto_modelo_pct != null) preco = preco * (1 - Number(ag.desconto_modelo_pct) / 100);
  return preco != null ? c2(preco) : null;
}

async function pacoteDaPaciente(admin, orgId, clientId, pacoteId) {
  if (!pacoteId) return null;
  const { data } = await admin.from("client_packages").select("*").eq("id", pacoteId).eq("org_id", orgId).maybeSingle();
  if (!data) return { erro: "pacote_invalido" };
  if (clientId && data.client_id && data.client_id !== clientId) return { erro: "pacote_invalido" };
  return { pacote: data };
}

const clienteDoHorario = (ag) => ag.cliente_id || ag.client_id || null;

/**
 * Conta do atendimento com os dados do servidor (não confia no valor da tela).
 * escolhas: { pacote_id, acrescimo, valor_manual, clube: "credito"|"desconto"|null, usar_credito, vale_codigo }
 */
export async function calcularAtendimento(admin, { orgId, agendaId, escolhas = {}, ag: agPronto = null }) {
  let ag = agPronto;
  if (!ag) {
    const r = await lerAgenda(admin, orgId, agendaId);
    if (r.erro) return { ok: false, motivo: r.erro };
    ag = r.ag;
  }
  const clientId = clienteDoHorario(ag);
  const avisos = [];
  let valorProcedimento = await precoDoProcedimento(admin, orgId, ag);
  if (!(valorProcedimento > 0) && Number(escolhas.valor_manual) > 0) valorProcedimento = c2(escolhas.valor_manual);

  let pacote = null;
  if (escolhas.pacote_id) {
    const p = await pacoteDaPaciente(admin, orgId, clientId, escolhas.pacote_id);
    if (p.erro) return { ok: false, motivo: p.erro };
    pacote = p.pacote;
  }
  if (!pacote && !(valorProcedimento > 0)) return { ok: false, motivo: "sem_valor" };

  let clube = null;
  if (!pacote && clientId && (escolhas.clube === "credito" || escolhas.clube === "desconto")) {
    const b = await beneficioDaPaciente(admin, { orgId, clientId, procedureId: ag.procedure_id || null, agendaId: ag.id }).catch(() => null);
    if (b && !b.ja_usado) {
      if (escolhas.clube === "credito" && b.credito?.disponivel > 0) clube = { usarCredito: true, nome: b.plano_nome };
      else if (escolhas.clube === "desconto" && b.desconto_pct > 0) clube = { descontoPct: b.desconto_pct, nome: b.plano_nome };
    }
    if (!clube) avisos.push("O benefício do clube não está disponível agora; a conta segue sem ele.");
  }

  let creditos = null;
  if (!pacote && clientId && escolhas.usar_credito) {
    const cr = await creditosDaPaciente(admin, orgId, clientId).catch(() => ({ ok: false }));
    if (cr.ok) creditos = cr.creditos;
  }

  const sinalPago = ag.sinal_status === "pago" ? Number(ag.sinal_valor) || 0 : 0;
  const base = {
    valorProcedimento,
    acrescimo: escolhas.acrescimo,
    pacote: pacote ? { id: pacote.id, valor_pago: pacote.valor_pago, total_sessoes: pacote.total_sessoes } : null,
    clube,
    creditos,
    sinalPago,
  };
  // O vale é conferido sobre o valor que sobra depois do clube e do crédito.
  let calc = calcularTotalAtendimento(base);
  let vale = null;
  if (!pacote && escolhas.vale_codigo && calc.depoisCredito > 0) {
    const v = await conferirVale(admin, { orgId, codigo: escolhas.vale_codigo, valorAtendimento: calc.depoisCredito, procedureId: ag.procedure_id || null }).catch(() => ({ ok: false, motivo: "erro" }));
    if (v.ok) {
      vale = { codigo: v.codigo, desconto: v.desconto };
      calc = calcularTotalAtendimento({ ...base, valeDesconto: v.desconto, valeCodigo: v.codigo });
    } else {
      avisos.push(`Vale-presente: ${mensagemVale(v.motivo)}`);
    }
  }
  return { ok: true, ag, calc, clube, vale, pacote, avisos };
}

/* ---------- Pix com o valor certo ---------- */

/**
 * Gera o Pix do atendimento pelo total a receber, guardando a conta e as escolhas.
 * Se já há um Pix valendo com o mesmo valor, devolve o mesmo (não cobra duas vezes).
 */
export async function gerarPixAtendimento(admin, { orgId, agendaId, escolhas = {}, userId = null, agora = new Date() }) {
  const nomeProv = provedorAtivo();
  if (!nomeProv) return { ok: false, motivo: "pix_desligado" };
  const prov = provedor(nomeProv);
  const teste = nomeProv === "simulado" || !!prov.teste;

  const r = await lerAgenda(admin, orgId, agendaId);
  if (r.erro) return { ok: false, motivo: r.erro };
  const ag = r.ag;
  if (ag.cancelled_at) return { ok: false, motivo: "cancelado" };
  if (ag.baixa_em || (await baixaExistente(admin, orgId, ag.id)).length) return { ok: false, motivo: "ja_feito" };

  const c = await calcularAtendimento(admin, { orgId, agendaId, escolhas, ag });
  if (!c.ok) return c;
  const valor = c.calc.totalReceber;
  if (!(valor > 0)) return { ok: false, motivo: "nada_a_cobrar", calc: c.calc };

  // Pix anterior deste atendimento ainda aberto.
  const { data: abertas } = await admin.from("cobrancas_app").select("*").eq("agenda_id", ag.id).eq("org_id", orgId).eq("tipo", TIPO_COBRANCA).eq("status", "aguardando_pagamento");
  for (const cob of abertas || []) {
    const valendo = !cob.expira_em || Date.parse(cob.expira_em) > new Date(agora).getTime();
    if (valendo && c2(cob.valor) === c2(valor)) {
      return { ok: true, cobranca: pick(cob), calc: c.calc, avisos: c.avisos, teste, reaproveitado: true };
    }
    // A conta mudou: o Pix antigo deixa de valer aqui (se for pago mesmo assim, a clínica é avisada).
    await admin.from("cobrancas_app").update({ status: "cancelada" }).eq("id", cob.id).eq("status", "aguardando_pagamento");
  }

  const clientId = clienteDoHorario(ag);
  let cliente = null;
  if (clientId) {
    const { data: cl } = await admin.from("clients").select("id, name, cpf, email").eq("id", clientId).eq("org_id", orgId).maybeSingle();
    if (cl) cliente = { id: cl.id, nome: cl.name, cpf: cl.cpf, email: cl.email };
  }
  let conta = null;
  if (prov.precisaConta) {
    conta = await contaDaClinica(admin, orgId);
    if (!conta) return { ok: false, motivo: "sem_conta" };
    if (!cliente) return { ok: false, motivo: "sem_cliente" };
  }
  const descricao = String(escolhas.descricao || `${ag.procedimento || "Atendimento"} ${String(ag.data || "").slice(0, 10)}`).trim().slice(0, 140);
  let pix;
  try {
    pix = await prov.criarPix({ valor, descricao, referencia: ag.id, conta, cliente });
  } catch (e) {
    return { ok: false, motivo: "provedor_recusou", erro: e?.message || "" };
  }
  const { data: cob, error } = await admin
    .from("cobrancas_app")
    .insert({
      org_id: orgId,
      client_id: cliente?.id || null,
      agenda_id: ag.id,
      valor,
      metodo: "pix",
      parcelas: 1,
      descricao,
      tipo: TIPO_COBRANCA,
      detalhes: { escolhas: limparEscolhas(escolhas), calculo: c.calc },
      status: "aguardando_pagamento",
      provedor: nomeProv,
      provedor_ref: pix.ref,
      copia_e_cola: pix.copia_e_cola,
      qr_base64: pix.qr_base64,
      link_pagamento: pix.link,
      expira_em: pix.expira_em,
      criado_por: userId,
    })
    .select(CAMPOS_COBRANCA)
    .single();
  if (error) return { ok: false, motivo: semColuna(error) ? "falta_sql" : "erro" };
  await marcarAtendido(admin, ag, agora);
  return { ok: true, cobranca: pick(cob), calc: c.calc, avisos: c.avisos, teste };
}

function pick(cob) {
  const out = {};
  for (const k of CAMPOS_COBRANCA.split(", ")) out[k] = cob[k];
  return out;
}

function limparEscolhas(e = {}) {
  return {
    pacote_id: e.pacote_id || null,
    acrescimo: Number(e.acrescimo) > 0 ? c2(e.acrescimo) : 0,
    valor_manual: Number(e.valor_manual) > 0 ? c2(e.valor_manual) : null,
    clube: e.clube === "credito" || e.clube === "desconto" ? e.clube : null,
    usar_credito: !!e.usar_credito,
    vale_codigo: e.vale_codigo ? String(e.vale_codigo).slice(0, 20) : null,
    descricao: e.descricao ? String(e.descricao).slice(0, 140) : null,
  };
}

/** Passo 1 salvo (ou Pix gerado): o horário fica "atendido, aguardando pagamento". */
export async function marcarAtendido(admin, ag, agora = new Date()) {
  if (ag.atendido_em) return;
  try {
    await admin.from("agenda").update({ atendido_em: new Date(agora).toISOString() }).eq("id", ag.id).is("atendido_em", null);
  } catch (_) { /* sem o SQL novo: segue */ }
}

/* ---------- A baixa completa ---------- */

/**
 * Dá a baixa do atendimento uma vez só: lança no financeiro e gasta clube, crédito,
 * vale e sessão do pacote. Usada pelo "Finalizar" e pelo Pix quando cai.
 * @param {object} p
 * @param {object} [p.cobranca]  Pix do atendimento que caiu (usa a conta guardada nele)
 * @returns {Promise<{ ok: boolean, ja_feito?: boolean, motivo?: string, financeiro_id?: string|null, calc?: object, avisos?: string[] }>}
 */
export async function concluirAtendimento(admin, {
  orgId,
  agendaId,
  escolhas = {},
  forma = "",
  valorRecebido = null,
  data = null,
  descricao = "",
  userId = null,
  cobranca = null,
  valorPago = null,
  pagoEm = null,
  agora = new Date(),
}) {
  const r = await lerAgenda(admin, orgId, agendaId);
  if (r.erro) return { ok: false, motivo: r.erro };
  const ag = r.ag;
  if (ag.baixa_em) return { ok: true, ja_feito: true };
  const ja = await baixaExistente(admin, orgId, ag.id);
  if (ja.length) return { ok: true, ja_feito: true, financeiro_id: ja[0].id };

  // A conta: a guardada no Pix (o que a paciente pagou) ou a de agora.
  const esc = cobranca?.detalhes?.escolhas || escolhas;
  let calc = cobranca?.detalhes?.calculo || null;
  let avisos = [];
  if (!calc) {
    const c = await calcularAtendimento(admin, { orgId, agendaId, escolhas: esc, ag });
    if (!c.ok) return c;
    calc = c.calc;
    avisos = c.avisos;
  }

  // Trava: só uma baixa passa daqui (outra aba, Pix e botão ao mesmo tempo, aviso repetido).
  const agoraIso = new Date(agora).toISOString();
  let travou = false;
  const trava = await admin.from("agenda").update({ baixa_em: agoraIso }).eq("id", ag.id).is("baixa_em", null).select("id");
  if (trava.error) {
    if (!semColuna(trava.error)) return { ok: false, motivo: "erro" };
  } else {
    if (!(trava.data || []).length) return { ok: true, ja_feito: true };
    travou = true;
  }
  const destravar = async () => {
    if (travou) await admin.from("agenda").update({ baixa_em: null }).eq("id", ag.id);
  };

  const viaPix = !!cobranca;
  const extra = textoDescontos(calc, { moeda });
  const base = String(descricao || esc.descricao || "").trim() || `${ag.procedimento || "Atendimento"}${viaPix ? " (Pix)" : ""}`;
  const lanc = {
    org_id: orgId,
    user_id: userId,
    tipo: "entrada",
    descricao: (extra ? `${base} (${extra})` : base).slice(0, 300),
    valor: c2(calc.valorLancar),
    data: String(viaPix ? pagoEm || agoraIso : data || agoraIso).slice(0, 10),
    agenda_id: ag.id,
    forma_pagamento: viaPix ? "pix" : forma || null,
    webhook_event_id: chaveLancamentoAtendimento(ag.id),
  };
  if (ag.procedure_id) lanc.procedure_id = ag.procedure_id;
  const recebido = viaPix ? Number(valorPago) || Number(cobranca.valor) : valorRecebido != null && valorRecebido !== "" ? Number(valorRecebido) : calc.valorRecebido;
  if (recebido != null && Number.isFinite(Number(recebido))) lanc.valor_recebido = c2(recebido);
  if (!lanc.forma_pagamento) delete lanc.forma_pagamento;

  let financeiroId = null;
  if (lanc.valor > 0) {
    const ins = await admin.from("financeiro").insert(lanc).select("id").single();
    if (ins.error) {
      if (String(ins.error.code) !== "23505") {
        await destravar();
        return { ok: false, motivo: "erro", erro: ins.error.message };
      }
      const j = await admin.from("financeiro").select("id").eq("webhook_event_id", lanc.webhook_event_id).maybeSingle();
      return { ok: true, ja_feito: true, financeiro_id: j.data?.id || null };
    }
    financeiroId = ins.data?.id || null;
  }

  // Gasta o que foi descontado. Cada um é único por atendimento no banco.
  const clientId = clienteDoHorario(ag);
  const d = calc.descontos || {};
  if (esc.pacote_id && calc.comPacote) {
    const p = await consumirSessaoServidor(admin, { orgId, pacoteId: esc.pacote_id, agendaId: ag.id });
    if (!p.ok) avisos.push("A sessão do pacote não foi descontada: confira no perfil da paciente.");
  }
  if (d.clube > 0 && clientId) {
    const u = await registrarUso(admin, { orgId, clientId, agendaId: ag.id, procedureId: ag.procedure_id || null, tipo: esc.clube === "credito" ? "credito" : "desconto", valorDesconto: d.clube, userId, agora }).catch(() => ({ ok: false }));
    if (!u.ok) avisos.push("O uso do clube não foi registrado: confira na ficha da paciente.");
  }
  if (d.credito > 0 && clientId) {
    const u = await usarCreditos(admin, { orgId, clientId, agendaId: ag.id, valor: calc.depoisClube, userId }).catch(() => ({ ok: false }));
    if (!u.ok) avisos.push("O crédito de indicação não foi descontado: confira na ficha da paciente.");
  }
  if (d.vale > 0 && esc.vale_codigo) {
    const u = await usarVale(admin, { orgId, codigo: esc.vale_codigo, agendaId: ag.id, clientId, valorAtendimento: calc.depoisCredito, procedureId: ag.procedure_id || null, userId, agora }).catch(() => ({ ok: false }));
    if (!u.ok) avisos.push(`O vale ${esc.vale_codigo} não foi descontado: confira em Marketing › Vale-presente.`);
  }

  await marcarAtendido(admin, ag, agora);
  // Baixa manual: um Pix desta tela que ainda estava aberto deixa de valer.
  if (!viaPix) {
    await admin.from("cobrancas_app").update({ status: "cancelada" }).eq("agenda_id", ag.id).eq("org_id", orgId).eq("tipo", TIPO_COBRANCA).eq("status", "aguardando_pagamento");
  }
  // Pix pago: se algo não pôde ser descontado, a clínica fica sabendo (ninguém estava olhando a tela).
  if (viaPix && avisos.length) {
    await admin.from("notificacoes").insert({ org_id: orgId, user_id: null, titulo: "Pix do atendimento recebido", mensagem: `${ag.procedimento || "Atendimento"} em ${String(ag.data || "").slice(8, 10)}/${String(ag.data || "").slice(5, 7)}: ${avisos.join(" ")}` });
  }
  return { ok: true, financeiro_id: financeiroId, calc, avisos };
}

/** Sessão do pacote pelo servidor: a mesma sessão não sai duas vezes no mesmo horário. */
export async function consumirSessaoServidor(admin, { orgId, pacoteId, agendaId }) {
  const { data: ja } = await admin.from("package_consumptions").select("id").eq("package_id", pacoteId).eq("agenda_id", agendaId);
  if ((ja || []).length) return { ok: true, ja_usado: true };
  const { data: pack } = await admin.from("client_packages").select("id, total_sessoes, sessoes_utilizadas").eq("id", pacoteId).eq("org_id", orgId).maybeSingle();
  if (!pack) return { ok: false, motivo: "pacote_invalido" };
  const usadas = Number(pack.sessoes_utilizadas) || 0;
  if (usadas + 1 > (Number(pack.total_sessoes) || 0)) return { ok: false, motivo: "pacote_invalido" };
  const up = await admin.from("client_packages").update({ sessoes_utilizadas: usadas + 1 }).eq("id", pacoteId).eq("sessoes_utilizadas", pack.sessoes_utilizadas).select("id");
  if (up.error || !(up.data || []).length) return { ok: false, motivo: "erro" };
  await admin.from("package_consumptions").insert({ package_id: pacoteId, agenda_id: agendaId });
  return { ok: true, sessoes_restantes: Math.max(0, (Number(pack.total_sessoes) || 0) - usadas - 1) };
}

/**
 * Pix do atendimento pago (chamado pela baixa do Pix). Se a baixa manual veio antes,
 * o dinheiro entra como Pix avulso e a clínica é avisada: nenhum desconto é gasto de novo.
 * @returns {{ ok: boolean, financeiro_id?: string|null, ja_pago?: boolean, em_dobro?: boolean }}
 */
export async function pixDoAtendimentoPago(admin, cob, { valor_pago, pago_em, lancarAvulso }) {
  // Trava a cobrança: aviso repetido ou simultâneo não processa duas vezes.
  if (cob.status === "pago") return { ok: true, ja_pago: true };
  const concluirPeloPix = () => concluirAtendimento(admin, { orgId: cob.org_id, agendaId: cob.agenda_id, cobranca: cob, valorPago: valor_pago, pagoEm: pago_em, userId: cob.criado_por || null });
  if (cob.status === "processando") {
    // Outro aviso deste mesmo Pix começou (ou parou no meio): termina sem lançar de novo.
    const r = await concluirPeloPix();
    if (!r.ok) return { ok: false, erro: r.motivo || "erro" };
    return r.ja_feito ? { ok: true, ja_pago: true } : { ok: true, financeiro_id: r.financeiro_id || null };
  }
  if (cob.status !== "cancelada") {
    const trava = await admin.from("cobrancas_app").update({ status: "processando" }).eq("id", cob.id).eq("status", cob.status).select("id");
    if (!trava.error && !(trava.data || []).length) return { ok: true, ja_pago: true };
    const r = await concluirPeloPix();
    if (!r.ok) {
      await admin.from("cobrancas_app").update({ status: cob.status }).eq("id", cob.id);
      return { ok: false, erro: r.motivo || "erro" };
    }
    if (!r.ja_feito) return { ok: true, financeiro_id: r.financeiro_id || null };
  }
  // A baixa já tinha sido dada de outro jeito: o Pix entra sozinho, sem descontos.
  const f = await lancarAvulso();
  if (!f.ok) return f;
  if (!f.repetido) {
    await admin.from("notificacoes").insert({
      org_id: cob.org_id,
      user_id: null,
      titulo: "Pix pago depois da baixa",
      mensagem: `Chegou um Pix de ${moeda(valor_pago || cob.valor)} de um atendimento que já tinha baixa. Confira no Financeiro se a paciente pagou duas vezes e combine a devolução.`,
    });
  }
  return { ok: true, financeiro_id: f.financeiro_id, em_dobro: true };
}
