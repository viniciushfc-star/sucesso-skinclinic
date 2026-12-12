/**
 * Vale-presente (servidor, com a chave de serviço).
 *  - Venda na recepção: o vale nasce ativo e a venda entra no Financeiro (vale:venda:…).
 *  - Venda pelo link público: Pix pelo Asaas da clínica; quando o Pix cai, o vale é
 *    emitido sozinho (pix-baixa → valePago). A entrada no Financeiro é a do Pix (vale:…).
 *  - Resgate na baixa: a recepção digita o código; o servidor recalcula o desconto,
 *    gasta o saldo uma vez por atendimento e a baixa lança só o restante.
 *  - Só para clínica no Brasil (Asaas).
 */
import { randomBytes } from "node:crypto";
import { provedor, provedorAtivo } from "./pagamento-provedor.js";
import { contaDaClinica } from "./conta-pagamento.js";
import {
  VALE_CONFIG_PADRAO,
  codigoValeValido,
  descontoDoVale,
  diasParaVencer,
  gerarCodigoVale,
  hojeIso,
  lancamentoDaVenda,
  linkVale,
  normalizarCodigoVale,
  normalizarConfigVale,
  normalizarVale,
  painelDosVales,
  situacaoVale,
  tokenValeValido,
} from "../js/utils/vale-presente.js";

export { mensagemVale } from "../js/utils/vale-presente.js";

const faltaSql = (error) => /vale_config|vales_presente|vale_usos|vale_id|schema cache|does not exist/i.test(String(error?.message || error || ""));
const CAMPOS_PUBLICOS = "id, org_id, codigo, token, tipo, valor, saldo, procedimento_nome, de_nome, para_nome, mensagem, validade, status";

export function novoTokenVale() {
  return randomBytes(18).toString("base64url");
}

function fmtBrl(v) {
  return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

async function avisarClinica(admin, orgId, titulo, mensagem) {
  try {
    await admin.from("notificacoes").insert({ org_id: orgId, user_id: null, titulo, mensagem });
  } catch (_) {}
}

async function dadosDaClinica(admin, orgId) {
  const { data } = await admin.from("organizations").select("*").eq("id", orgId).maybeSingle();
  return data || null;
}

/** Vale-presente usa o Asaas: só para clínica no Brasil. Sem a coluna pais, vale Brasil. */
export function clinicaNoBrasil(org) {
  return !!org && String(org.pais || "BR").toUpperCase() === "BR";
}

/* =========================================================
   Configuração
========================================================= */

export async function lerConfigVale(admin, orgId) {
  const { data, error } = await admin.from("vale_config").select("*").eq("org_id", orgId).maybeSingle();
  if (error && faltaSql(error)) return { ok: false, motivo: "falta_sql" };
  return { ok: true, config: { ...VALE_CONFIG_PADRAO, ...(data || {}) } };
}

export async function salvarConfigVale(admin, orgId, input = {}) {
  const n = normalizarConfigVale(input);
  if (!n.ok) return n;
  const { error } = await admin.from("vale_config").upsert({ org_id: orgId, ...n.config, updated_at: new Date().toISOString() }, { onConflict: "org_id" });
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  return { ok: true, config: n.config };
}

/* =========================================================
   Criar o vale
========================================================= */

async function procedimentoDaClinica(admin, orgId, id) {
  if (!id) return null;
  const { data } = await admin.from("procedures").select("id, name, valor_cobrado").eq("id", id).eq("org_id", orgId).maybeSingle();
  return data || null;
}

/** Grava o vale com código único (tenta de novo se o código já existir). */
async function inserirVale(admin, row, { rnd = Math.random } = {}) {
  for (let i = 0; i < 6; i++) {
    const tentativa = { ...row, codigo: gerarCodigoVale(rnd), token: novoTokenVale() };
    const { data, error } = await admin.from("vales_presente").insert(tentativa).select("*").single();
    if (!error) return { ok: true, vale: data };
    if (faltaSql(error)) return { ok: false, motivo: "falta_sql" };
    if (!/duplicate|unique/i.test(error.message || "")) return { ok: false, erro: error.message };
  }
  return { ok: false, erro: "Não consegui criar o código do vale agora. Tente de novo." };
}

/**
 * Venda na recepção: o pagamento foi recebido como hoje (dinheiro, cartão, Pix na maquininha).
 * O vale nasce ativo e a venda entra no Financeiro uma vez.
 */
export async function venderNaRecepcao(admin, { orgId, input = {}, forma = "pix", userId = null, baseUrl = "", agora = new Date(), rnd } = {}) {
  const org = await dadosDaClinica(admin, orgId);
  if (!clinicaNoBrasil(org)) return { ok: false, motivo: "so_brasil" };
  const c = await lerConfigVale(admin, orgId);
  if (!c.ok) return c;
  const hoje = hojeIso(agora);
  const proc = input.tipo === "procedimento" ? await procedimentoDaClinica(admin, orgId, input.procedure_id) : null;
  const n = normalizarVale(input, { config: c.config, hoje, origem: "recepcao", procedimento: proc });
  if (!n.ok) return n;
  const ins = await inserirVale(
    admin,
    { org_id: orgId, ...n.vale, status: "ativo", origem: "recepcao", forma_pagamento: String(forma || "pix").slice(0, 30), emitido_em: new Date(agora).toISOString(), criado_por: userId },
    { rnd },
  );
  if (!ins.ok) return ins;
  const vale = ins.vale;
  const lanc = lancamentoDaVenda(vale, { forma, data: hoje });
  let financeiroId = null;
  const f = await admin.from("financeiro").insert(lanc).select("id").single();
  if (!f.error) financeiroId = f.data?.id || null;
  else if (String(f.error.code) === "23505") {
    const ja = await admin.from("financeiro").select("id").eq("webhook_event_id", lanc.webhook_event_id).maybeSingle();
    financeiroId = ja.data?.id || null;
  }
  if (financeiroId) await admin.from("vales_presente").update({ financeiro_id: financeiroId }).eq("id", vale.id);
  return { ok: true, vale: { ...vale, financeiro_id: financeiroId }, link: linkVale(baseUrl, vale.token), financeiro: !!financeiroId };
}

/**
 * Compra pelo link público: cria o vale aguardando pagamento e o Pix pelo Asaas.
 * @param input.comprador { nome, cpf, email, telefone }
 */
export async function iniciarCompraLink(admin, { orgId, input = {}, agora = new Date(), rnd } = {}) {
  const org = await dadosDaClinica(admin, orgId);
  if (!clinicaNoBrasil(org)) return { ok: false, motivo: "so_brasil" };
  const c = await lerConfigVale(admin, orgId);
  if (!c.ok) return c;
  if (!c.config.venda_link_ativa) return { ok: false, motivo: "link_desligado" };
  const nomeProv = provedorAtivo();
  if (!nomeProv) return { ok: false, motivo: "pix_desligado" };
  const prov = provedor(nomeProv);
  const hoje = hojeIso(agora);
  // Pelo link só vale em R$ (procedimento é combinado na recepção).
  const n = normalizarVale({ ...input, tipo: "valor" }, { config: c.config, hoje, origem: "link" });
  if (!n.ok) return n;
  const comp = input.comprador || {};
  const compradorNome = String(comp.nome || "").replace(/\s+/g, " ").trim().slice(0, 100);
  if (compradorNome.length < 3) return { ok: false, erro: "Informe seu nome." };
  const cpf = String(comp.cpf || "").replace(/\D/g, "");
  const email = String(comp.email || "").trim().slice(0, 120) || null;
  let conta = null;
  if (prov.precisaConta) {
    conta = await contaDaClinica(admin, orgId);
    if (!conta) return { ok: false, motivo: "sem_conta" };
    if (cpf.length !== 11 && cpf.length !== 14) return { ok: false, motivo: "sem_cpf" };
  }
  const ins = await inserirVale(
    admin,
    {
      org_id: orgId,
      ...n.vale,
      status: "aguardando_pagamento",
      origem: "link",
      forma_pagamento: "pix",
      comprador_nome: compradorNome,
      comprador_email: email,
      comprador_telefone: String(comp.telefone || "").replace(/\D/g, "").slice(0, 13) || null,
    },
    { rnd },
  );
  if (!ins.ok) return ins;
  const vale = ins.vale;
  const descricao = `Vale-presente ${vale.codigo} — ${org?.name || "clínica"}`.slice(0, 140);
  let pix;
  try {
    pix = await prov.criarPix({ valor: vale.valor, descricao, referencia: vale.id, conta, cliente: { id: null, nome: compradorNome, cpf, email }, expiraEmMin: 60 * 24 });
  } catch (e) {
    await admin.from("vales_presente").update({ status: "cancelado", cancelado_em: new Date(agora).toISOString() }).eq("id", vale.id);
    return { ok: false, motivo: "provedor_recusou", erro: e?.message || "" };
  }
  const { data: cob, error } = await admin
    .from("cobrancas_app")
    .insert({
      org_id: orgId,
      client_id: null,
      agenda_id: null,
      vale_id: vale.id,
      valor: vale.valor,
      metodo: "pix",
      parcelas: 1,
      descricao,
      tipo: "vale",
      status: "aguardando_pagamento",
      provedor: nomeProv,
      provedor_ref: pix.ref,
      copia_e_cola: pix.copia_e_cola,
      qr_base64: pix.qr_base64,
      link_pagamento: pix.link,
      expira_em: pix.expira_em,
    })
    .select("id, status, valor, copia_e_cola, qr_base64, link_pagamento, expira_em")
    .single();
  if (error) return { ok: false, motivo: faltaSql(error) ? "falta_sql" : "erro" };
  await admin.from("vales_presente").update({ cobranca_id: cob.id }).eq("id", vale.id);
  return { ok: true, token: vale.token, valor: vale.valor, cobranca: cob, teste: nomeProv === "simulado" || !!prov.teste };
}

/**
 * Pix do vale pago (chamado pela baixa do Pix, que já lançou a entrada no Financeiro):
 * o vale passa a valer e a clínica é avisada. Chamado de novo, não muda nada.
 */
export async function valePago(admin, cob) {
  if (cob?.tipo !== "vale" || !cob.vale_id) return false;
  const { data: v } = await admin.from("vales_presente").select("*").eq("id", cob.vale_id).maybeSingle();
  if (!v || v.status !== "aguardando_pagamento") return false;
  await admin
    .from("vales_presente")
    .update({ status: "ativo", emitido_em: new Date().toISOString(), financeiro_id: cob.financeiro_id || null, updated_at: new Date().toISOString() })
    .eq("id", v.id)
    .eq("status", "aguardando_pagamento");
  await avisarClinica(
    admin,
    v.org_id,
    "Vale-presente vendido pelo link",
    `${v.comprador_nome || "Alguém"} comprou um vale de ${fmtBrl(v.valor)} para ${v.para_nome || "presentear"} (código ${v.codigo}). O Pix já entrou no Financeiro.`,
  );
  return true;
}

/* =========================================================
   Página pública do vale (vale.html)
========================================================= */

/** O que a página mostra. O código só aparece com o vale pago. */
export async function verValePublico(admin, token, { agora = new Date() } = {}) {
  if (!tokenValeValido(token)) return { ok: false, motivo: "nao_encontrado" };
  const { data: v } = await admin.from("vales_presente").select(CAMPOS_PUBLICOS).eq("token", token).maybeSingle();
  if (!v || v.status === "cancelado") return { ok: false, motivo: "nao_encontrado" };
  const org = await dadosDaClinica(admin, v.org_id);
  const sit = situacaoVale(v, hojeIso(agora));
  return {
    ok: true,
    clinica: org?.name || "",
    logo_url: org?.logo_url || null,
    cor: org?.cor_primaria || org?.brand_color || null,
    situacao: sit,
    pago: sit !== "aguardando_pagamento",
    codigo: sit === "aguardando_pagamento" ? null : v.codigo,
    tipo: v.tipo,
    valor: Number(v.valor),
    saldo: Number(v.saldo),
    procedimento: v.procedimento_nome || null,
    de_nome: v.de_nome || null,
    para_nome: v.para_nome || null,
    mensagem: v.mensagem || null,
    validade: v.validade,
  };
}

/** Página de compra: nome e marca da clínica, limites e se a venda está ligada. */
export async function verLojaPublica(admin, orgId) {
  const org = await dadosDaClinica(admin, orgId);
  if (!org) return { ok: false, motivo: "nao_encontrado" };
  const c = await lerConfigVale(admin, orgId);
  const ativa = c.ok && c.config.venda_link_ativa && clinicaNoBrasil(org) && !!provedorAtivo();
  return {
    ok: true,
    ativa,
    clinica: org.name || "",
    logo_url: org.logo_url || null,
    valor_minimo: c.ok ? Number(c.config.valor_minimo) : null,
    valor_maximo: c.ok ? Number(c.config.valor_maximo) : null,
    validade_dias: c.ok ? Number(c.config.validade_dias) : null,
  };
}

/* =========================================================
   Resgate na baixa
========================================================= */

async function valePorCodigo(admin, orgId, codigo) {
  const cod = normalizarCodigoVale(codigo);
  if (!cod) return { erro: "codigo_invalido" };
  const { data, error } = await admin.from("vales_presente").select("*").eq("org_id", orgId).eq("codigo", cod).maybeSingle();
  if (error) return { erro: faltaSql(error) ? "falta_sql" : "erro" };
  if (!data) return { erro: "nao_encontrado" };
  return { vale: data };
}

async function precoAtual(admin, orgId, procedureId) {
  if (!procedureId) return null;
  const p = await procedimentoDaClinica(admin, orgId, procedureId);
  return p?.valor_cobrado != null ? Number(p.valor_cobrado) : null;
}

/** Prévia para a tela da baixa (não gasta nada). */
export async function conferirVale(admin, { orgId, codigo, valorAtendimento, procedureId = null, agora = new Date() }) {
  const r = await valePorCodigo(admin, orgId, codigo);
  if (r.erro) return { ok: false, motivo: r.erro };
  const v = r.vale;
  const d = descontoDoVale(v, { valorAtendimento, procedureId, precoProcedimento: v.tipo === "procedimento" ? await precoAtual(admin, orgId, v.procedure_id) : null, hoje: hojeIso(agora) });
  if (!d.ok) return { ok: false, motivo: d.motivo, validade: v.validade };
  return {
    ok: true,
    codigo: v.codigo,
    tipo: v.tipo,
    procedimento: v.procedimento_nome,
    para_nome: v.para_nome,
    saldo: Number(v.saldo),
    desconto: d.desconto,
    saldo_depois: d.saldoDepois,
    validade: v.validade,
  };
}

/**
 * Gasta o vale na baixa. O servidor recalcula (não confia no valor da tela).
 * A mesma baixa não gasta duas vezes (vale_usos único por vale + atendimento) e o
 * saldo só muda se ninguém mexeu nele ao mesmo tempo.
 */
export async function usarVale(admin, { orgId, codigo, agendaId = null, clientId = null, valorAtendimento, procedureId = null, userId = null, agora = new Date() }) {
  const r = await valePorCodigo(admin, orgId, codigo);
  if (r.erro) return { ok: false, motivo: r.erro };
  const v = r.vale;
  if (agendaId) {
    const { data: ja } = await admin.from("vale_usos").select("id, valor").eq("vale_id", v.id).eq("agenda_id", agendaId);
    if ((ja || []).length) return { ok: true, ja_usado: true, desconto: Number(ja[0].valor) || 0, codigo: v.codigo, saldo: Number(v.saldo) };
  }
  const d = descontoDoVale(v, { valorAtendimento, procedureId, precoProcedimento: v.tipo === "procedimento" ? await precoAtual(admin, orgId, v.procedure_id) : null, hoje: hojeIso(agora) });
  if (!d.ok) return { ok: false, motivo: d.motivo };
  const uso = await admin.from("vale_usos").insert({ org_id: orgId, vale_id: v.id, agenda_id: agendaId, client_id: clientId, valor: d.desconto, criado_por: userId }).select("id").single();
  if (uso.error) return /duplicate|unique/i.test(uso.error.message || "") ? { ok: false, motivo: "ja_usado" } : { ok: false, erro: uso.error.message };
  const up = await admin
    .from("vales_presente")
    .update({ saldo: d.saldoDepois, status: d.statusDepois, updated_at: new Date(agora).toISOString() })
    .eq("id", v.id)
    .eq("saldo", v.saldo)
    .select("id");
  if (up.error || !(up.data || []).length) {
    // Outra baixa gastou o vale no mesmo instante: desfaz este uso.
    await admin.from("vale_usos").delete().eq("id", uso.data.id);
    return { ok: false, erro: "O saldo do vale mudou agora mesmo. Confira o código e tente de novo." };
  }
  return { ok: true, desconto: d.desconto, saldo: d.saldoDepois, status: d.statusDepois, codigo: v.codigo };
}

/** Cancela um vale sem uso (ex.: venda errada). O dinheiro é acertado no Financeiro pela clínica. */
export async function cancelarVale(admin, { orgId, valeId, agora = new Date() }) {
  const { data: v } = await admin.from("vales_presente").select("id, status, valor, saldo").eq("id", valeId).eq("org_id", orgId).maybeSingle();
  if (!v) return { ok: false, motivo: "nao_encontrado" };
  if (v.status === "cancelado") return { ok: true };
  const { data: usos } = await admin.from("vale_usos").select("id").eq("vale_id", v.id);
  if ((usos || []).length) return { ok: false, motivo: "tem_uso" };
  await admin.from("vales_presente").update({ status: "cancelado", cancelado_em: new Date(agora).toISOString() }).eq("id", v.id).eq("org_id", orgId);
  return { ok: true, tinha_pagamento: v.status === "ativo" };
}

/* =========================================================
   Painel
========================================================= */

export async function painelVales(admin, orgId, { baseUrl = "", agora = new Date() } = {}) {
  const org = await dadosDaClinica(admin, orgId);
  const c = await lerConfigVale(admin, orgId);
  if (!c.ok) return c;
  const { data, error } = await admin
    .from("vales_presente")
    .select("id, codigo, token, tipo, valor, saldo, procedimento_nome, de_nome, para_nome, para_telefone, validade, status, origem, comprador_nome, cobranca_id, created_at, emitido_em")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) return faltaSql(error) ? { ok: false, motivo: "falta_sql" } : { ok: false, erro: error.message };
  const hoje = hojeIso(agora);
  const lista = (data || []).map((v) => ({ ...v, valor: Number(v.valor), saldo: Number(v.saldo), situacao: situacaoVale(v, hoje), dias_para_vencer: diasParaVencer(v, hoje), link: linkVale(baseUrl, v.token) }));
  return {
    ok: true,
    no_brasil: clinicaNoBrasil(org),
    clinica: org?.name || "",
    pix: !!provedorAtivo(),
    config: c.config,
    resumo: painelDosVales(data || [], hoje),
    vales: lista,
  };
}

export { codigoValeValido };
