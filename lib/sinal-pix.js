/**
 * Sinal por Pix no agendamento (servidor).
 * Gera o Pix do sinal de um horário, marca a agenda e confere sinais atrasados.
 * Nada é cancelado sozinho: sinal atrasado só avisa a clínica.
 */
import { provedor, provedorAtivo } from "./pagamento-provedor.js";
import { contaDaClinica } from "./conta-pagamento.js";
import { SINAL_PADRAO, calcularSinal, prazoDoSinal, sinalVencido } from "../js/utils/sinal-agendamento.js";

export const SQL_SINAL = "supabase/supabase-sinal-agendamento-colar.sql";

const semColuna = (error) => /sinal_|tipo|schema cache|column/i.test(String(error?.message || ""));

/** Configuração do sinal da clínica (padrão: desligado). */
export async function configSinal(admin, orgId) {
  const { data, error } = await admin
    .from("agenda_config")
    .select("sinal_ativo, sinal_percentual, sinal_prazo_horas")
    .eq("org_id", orgId)
    .maybeSingle();
  if (error || !data) return { ...SINAL_PADRAO };
  return {
    sinal_ativo: !!data.sinal_ativo,
    sinal_percentual: data.sinal_percentual != null ? Number(data.sinal_percentual) : SINAL_PADRAO.sinal_percentual,
    sinal_prazo_horas: data.sinal_prazo_horas != null ? Number(data.sinal_prazo_horas) : SINAL_PADRAO.sinal_prazo_horas,
  };
}

const CAMPOS_COBRANCA = "id, status, valor, copia_e_cola, qr_base64, link_pagamento, expira_em, provedor";

/**
 * Gera (ou devolve o já gerado) Pix do sinal de um horário.
 * origem: "portal" | "robo" | "recepcao". Portal e robô só cobram com o sinal ligado;
 * a recepção pode cobrar sempre que o Pix estiver ligado.
 * @returns {Promise<{ ok: boolean, motivo?: string, cobranca?: object, valor?: number, prazo?: string, ja_pago?: boolean, teste?: boolean }>}
 */
export async function gerarSinal(admin, { orgId, agendaId, origem = "recepcao", valor: valorPedido = null, userId = null, agora = new Date() }) {
  const nomeProv = provedorAtivo();
  if (!nomeProv) return { ok: false, motivo: "pix_desligado" };
  const prov = provedor(nomeProv);
  const teste = nomeProv === "simulado" || !!prov.teste;

  const cfg = await configSinal(admin, orgId);
  if (!cfg.sinal_ativo && origem !== "recepcao") return { ok: false, motivo: "sinal_desligado" };

  const { data: ag, error: agErr } = await admin.from("agenda").select("*").eq("id", agendaId).eq("org_id", orgId).maybeSingle();
  if (agErr) return { ok: false, motivo: semColuna(agErr) ? "falta_sql" : "erro" };
  if (!ag) return { ok: false, motivo: "agenda_nao_encontrada" };
  if (ag.cancelled_at) return { ok: false, motivo: "cancelado" };
  if (ag.sinal_status === "pago") return { ok: true, ja_pago: true, valor: Number(ag.sinal_valor) || null, teste };

  // Já gerado e ainda valendo: devolve o mesmo Pix (não cobra duas vezes).
  if ((ag.sinal_status === "pendente" || ag.sinal_status === "atrasado") && ag.sinal_cobranca_id) {
    const { data: cob } = await admin.from("cobrancas_app").select(CAMPOS_COBRANCA).eq("id", ag.sinal_cobranca_id).maybeSingle();
    const valendo = !cob?.expira_em || Date.parse(cob.expira_em) > new Date(agora).getTime();
    if (cob && cob.status === "aguardando_pagamento" && valendo) return { ok: true, cobranca: cob, valor: Number(cob.valor), prazo: ag.sinal_prazo, teste };
  }

  let proc = null;
  if (ag.procedure_id) {
    const r = await admin.from("procedures").select("id, name, valor_cobrado, sinal_valor_fixo").eq("id", ag.procedure_id).eq("org_id", orgId).maybeSingle();
    if (r.error && semColuna(r.error)) return { ok: false, motivo: "falta_sql" };
    proc = r.data || null;
  }
  let preco = proc?.valor_cobrado != null ? Number(proc.valor_cobrado) : null;
  if (preco != null && ag.is_modelo_agendamento && ag.desconto_modelo_pct != null) preco = preco * (1 - Number(ag.desconto_modelo_pct) / 100);

  let valor = calcularSinal({ precoProcedimento: preco, percentual: cfg.sinal_percentual, valorFixo: proc?.sinal_valor_fixo });
  // A recepção pode ajustar o valor na hora.
  if (origem === "recepcao" && Number(valorPedido) > 0) valor = Math.round(Number(valorPedido) * 100) / 100;
  if (!(valor > 0)) return { ok: false, motivo: "sem_valor" };
  if (valor > 100000) return { ok: false, motivo: "valor_invalido" };

  const clienteId = ag.cliente_id || ag.client_id || null;
  let cliente = null;
  if (clienteId) {
    const { data: cl } = await admin.from("clients").select("id, name, cpf, email").eq("id", clienteId).eq("org_id", orgId).maybeSingle();
    if (cl) cliente = { id: cl.id, nome: cl.name, cpf: cl.cpf, email: cl.email };
  }

  let conta = null;
  if (prov.precisaConta) {
    conta = await contaDaClinica(admin, orgId);
    if (!conta) return { ok: false, motivo: "sem_conta" };
    if (!cliente?.cpf) {
      await admin.from("agenda").update({ sinal_status: "sem_cpf", sinal_valor: valor }).eq("id", ag.id).eq("org_id", orgId);
      return { ok: false, motivo: "sem_cpf", valor };
    }
  }

  const prazo = prazoDoSinal({ agora, prazoHoras: cfg.sinal_prazo_horas, data: ag.data, hora: ag.hora });
  const expiraEmMin = Math.max(30, Math.round((Date.parse(prazo) - new Date(agora).getTime()) / 60000) + 60 * 24);
  const descricao = `Sinal — ${proc?.name || ag.procedimento || "agendamento"} ${String(ag.data || "").slice(0, 10)} ${String(ag.hora || "").slice(0, 5)}`.trim().slice(0, 140);

  let pix;
  try {
    pix = await prov.criarPix({ valor, descricao, referencia: ag.id, conta, cliente, expiraEmMin });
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
      tipo: "sinal",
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

  const up = await admin
    .from("agenda")
    .update({ sinal_status: "pendente", sinal_valor: valor, sinal_cobranca_id: cob.id, sinal_prazo: prazo })
    .eq("id", ag.id)
    .eq("org_id", orgId);
  if (up.error) return { ok: false, motivo: semColuna(up.error) ? "falta_sql" : "erro" };

  return { ok: true, cobranca: cob, valor, prazo, teste };
}

/** Frase para a tela quando o sinal não saiu. */
export function mensagemSinal(motivo) {
  return (
    {
      pix_desligado: "A cobrança por Pix ainda não está ligada.",
      sinal_desligado: "O sinal está desligado nas configurações da agenda.",
      agenda_nao_encontrada: "Agendamento não encontrado nesta clínica.",
      cancelado: "Este horário foi cancelado.",
      sem_valor: "O procedimento não tem preço cadastrado. Informe o valor do sinal.",
      valor_invalido: "Informe um valor válido.",
      sem_conta: "Conecte a conta Asaas da clínica em Configurações › Empresa › Recebimentos.",
      sem_cpf: "Falta o CPF da paciente: o Asaas pede o CPF de quem paga.",
      provedor_recusou: "A operadora recusou o Pix. Tente de novo em instantes.",
      falta_sql: `Falta o SQL do sinal. Cole ${SQL_SINAL} no Supabase.`,
    }[motivo] || "Não foi possível gerar o sinal agora."
  );
}

/** Pix do sinal pago: marca o horário como pago e confirmado, e avisa a clínica. */
export async function sinalPago(admin, cob) {
  if (!cob?.agenda_id || cob.tipo !== "sinal") return false;
  const { data: ag } = await admin.from("agenda").select("id, org_id, cancelled_at, confirmed_at, data, hora, procedimento").eq("id", cob.agenda_id).maybeSingle();
  if (!ag) return false;
  const marca = { sinal_status: "pago" };
  if (!ag.cancelled_at && !ag.confirmed_at) marca.confirmed_at = new Date().toISOString();
  await admin.from("agenda").update(marca).eq("id", ag.id);
  await admin.from("notificacoes").insert({
    org_id: ag.org_id,
    user_id: null,
    titulo: "Sinal pago",
    mensagem: `Sinal de R$ ${Number(cob.valor || 0).toFixed(2).replace(".", ",")} pago por Pix — ${ag.procedimento || "agendamento"} em ${String(ag.data).slice(8, 10)}/${String(ag.data).slice(5, 7)} às ${String(ag.hora).slice(0, 5)}. O horário ficou confirmado.`,
  });
  return true;
}

/**
 * Sinais pendentes que passaram do prazo: marca "atrasado" e avisa a clínica, uma vez.
 * Não cancela o horário: quem decide é a clínica.
 */
export async function conferirSinaisAtrasados(admin, { agora = new Date() } = {}) {
  const { data, error } = await admin
    .from("agenda")
    .select("id, org_id, data, hora, procedimento, sinal_status, sinal_prazo, sinal_valor, cancelled_at")
    .eq("sinal_status", "pendente")
    .lt("sinal_prazo", new Date(agora).toISOString())
    .is("cancelled_at", null)
    .limit(500);
  if (error) return { ok: false, atrasados: 0, erro: error.message };
  let n = 0;
  for (const ag of data || []) {
    if (!sinalVencido(ag, agora)) continue;
    const { error: e } = await admin.from("agenda").update({ sinal_status: "atrasado" }).eq("id", ag.id).eq("sinal_status", "pendente");
    if (e) continue;
    n++;
    await admin.from("notificacoes").insert({
      org_id: ag.org_id,
      user_id: null,
      titulo: "Sinal não pago",
      mensagem: `O sinal de ${ag.procedimento || "um agendamento"} em ${String(ag.data).slice(8, 10)}/${String(ag.data).slice(5, 7)} às ${String(ag.hora).slice(0, 5)} passou do prazo. O horário continua marcado: decida se mantém, cobra de novo ou libera.`,
    });
  }
  return { ok: true, atrasados: n };
}
