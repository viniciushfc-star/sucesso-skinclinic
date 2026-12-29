/**
 * Estoque — entradas (OCR, manual, XML) e consumo estimado.
 * Canon: referência inteligente, não verdade absoluta; entrada facilitada.
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { lerTodas } from "../core/paginas.js";
import { audit } from "./audit.service.js";
import { createAfazer, TIPOS_AFAZERES } from "./afazeres.service.js";
import { custoRealFromUsage } from "../utils/estoque-custo.js";
import { custoUnitarioComFrete, DIAS_VALIDADE_ALERTA } from "../utils/estoque-revenda.js";
import { lotesComSaldo, payloadPerda, payloadAjustePorInventario, conferirInventario } from "../utils/estoque-lotes.js";
import { garantirCatalogoPorNome, listProdutosCatalogo } from "./estoque-produtos.service.js";
import { chaveProduto, ehBaixaRepetida, grupoProduto } from "../utils/estoque-chave.js";
import { acharPorNomeOuApelido } from "../utils/produto-parecido.js";

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/** Lista entradas recentes (últimas N). */
export async function listEntradas(limit = 100) {
  const orgId = getOrgOrThrow();
  const { data, error } = await supabase
    .from("estoque_entradas")
    .select("*")
    .eq("org_id", orgId)
    .order("data_entrada", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

/** Cria uma entrada (manual ou após OCR). */
export async function createEntrada(payload) {
  const orgId = getOrgOrThrow();
  const { data: { user } } = await supabase.auth.getUser();
  const {
    produto_nome,
    quantidade,
    valor_unitario,
    valor_total,
    fornecedor,
    data_entrada,
    data_validade,
    lote,
    origem = "manual",
    ocr_nota_id,
    valor_frete
  } = payload;

  if (!(produto_nome && produto_nome.trim())) throw new Error("Informe o produto.");

  const qty = Number(quantidade);
  if (isNaN(qty) || qty <= 0) throw new Error("Quantidade inválida. Cadastre o produto no portfólio se ainda não chegou estoque.");

  // Nome igual a um apelido confirmado (ex.: como vem na nota) entra no produto do cadastro.
  let nomeProduto = produto_nome.trim();
  try {
    const hit = acharPorNomeOuApelido(nomeProduto, await listProdutosCatalogo());
    if (hit?.nome) nomeProduto = hit.nome;
  } catch (_) { /* sem cadastro: segue com o nome digitado */ }

  const dataEntrada = data_entrada ? new Date(data_entrada).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  const unit = valor_unitario != null && valor_unitario !== "" ? Number(valor_unitario) : null;
  const total = valor_total != null && valor_total !== "" ? Number(valor_total) : null;
  const frete = valor_frete != null && valor_frete !== "" ? Number(valor_frete) : null;

  const insertRow = {
    org_id: orgId,
    produto_nome: nomeProduto,
    quantidade: qty,
    valor_unitario: unit,
    valor_total: total,
    fornecedor: (fornecedor || "").trim() || null,
    data_entrada: dataEntrada,
    data_validade: data_validade ? new Date(data_validade).toISOString().slice(0, 10) : null,
    lote: (lote || "").trim() || null,
    origem: origem === "ocr" || origem === "xml" ? origem : "manual",
    ocr_nota_id: ocr_nota_id || null,
    created_by: user?.id ?? null
  };
  if (frete != null && Number.isFinite(frete)) insertRow.valor_frete = frete;

  let { data, error } = await supabase
    .from("estoque_entradas")
    .insert(insertRow)
    .select()
    .single();
  if (error && insertRow.valor_frete != null && /valor_frete|schema cache|column/i.test(String(error.message || ""))) {
    delete insertRow.valor_frete;
    const retry = await supabase.from("estoque_entradas").insert(insertRow).select().single();
    data = retry.data;
    error = retry.error;
  }
  if (error) throw error;
  try {
    await garantirCatalogoPorNome(insertRow.produto_nome);
  } catch (_) {}

  try {
    await checkMargemPosEntrada(orgId, data);
  } catch (e) {
    console.warn("[ESTOQUE] checkMargemPosEntrada falhou:", e);
  }

  return data;
}

/** Resumo por produto: total entradas, total consumo, saldo estimado. */
export async function getResumoPorProduto() {
  const orgId = getOrgOrThrow();
  const lerEntradas = (colunas) =>
    lerTodas((de, ate) => supabase.from("estoque_entradas").select(colunas).eq("org_id", orgId).order("id").range(de, ate));
  let entradasRes = await lerEntradas("produto_nome, quantidade, valor_unitario, valor_total, valor_frete");
  if (entradasRes.error && /valor_frete|schema cache|column/i.test(String(entradasRes.error.message || ""))) {
    entradasRes = await lerEntradas("produto_nome, quantidade, valor_unitario, valor_total");
  }
  const consumoRes = await lerTodas((de, ate) =>
    supabase.from("estoque_consumo").select("produto_nome, quantidade").eq("org_id", orgId).order("id").range(de, ate)
  );
  if (entradasRes.error) throw entradasRes.error;
  if (consumoRes.error) throw consumoRes.error;

  const entradas = entradasRes.data ?? [];
  const consumos = consumoRes.data ?? [];
  let catalogo = [];
  try {
    catalogo = await listProdutosCatalogo();
  } catch (_) {
    catalogo = [];
  }

  // "Luva" e "luva " são o mesmo produto: agrupa pela chave; o nome do cadastro vence.
  const byProduto = new Map();
  const novo = () => ({ entrada_qty: 0, entrada_total: 0, consumo_qty: 0, minimo: null });
  for (const p of catalogo) {
    const g = grupoProduto(byProduto, p.nome, novo);
    if (!g) continue;
    const min = p.quantidade_minima != null && p.quantidade_minima !== "" ? Number(p.quantidade_minima) : null;
    g.minimo = Number.isFinite(min) ? min : null;
  }
  for (const e of entradas) {
    const g = grupoProduto(byProduto, e.produto_nome, novo);
    if (!g) continue;
    const qty = Number(e.quantidade) || 0;
    g.entrada_qty += qty;
    const unit = custoUnitarioComFrete({
      valorUnitario: e.valor_unitario,
      valorTotal: e.valor_total,
      quantidade: qty,
      valorFrete: e.valor_frete,
    });
    if (qty > 0 && unit != null) g.entrada_total += unit * qty;
  }
  for (const c of consumos) {
    const g = grupoProduto(byProduto, c.produto_nome, novo);
    if (g) g.consumo_qty += Number(c.quantidade) || 0;
  }

  return [...byProduto.values()].map((p) => ({
    ...p,
    saldo_estimado: Math.max(0, p.entrada_qty - p.consumo_qty),
    custo_medio: p.entrada_qty > 0 ? p.entrada_total / p.entrada_qty : null
  }));
}

/** Registra consumo estimado (quando procedimento ocorre ou registro de protocolo com produtos). */
export async function registrarConsumoEstimado(payload) {
  const orgId = getOrgOrThrow();
  const { data: { user } } = await supabase.auth.getUser();
  const { produto_nome, quantidade, procedure_id, agenda_id, protocolo_aplicado_id, tipo = "estimado", lote, motivo } = payload;

  if (!(produto_nome && produto_nome.trim())) throw new Error("Informe o produto.");
  const qty = Number(quantidade);
  if (isNaN(qty) || qty < 0) throw new Error("Quantidade inválida.");

  const tipoVal = tipo === "ajuste" ? "ajuste" : tipo === "real" ? "real" : "estimado";
  const insertPayload = {
    org_id: orgId,
    produto_nome: (produto_nome || "").trim(),
    quantidade: qty,
    procedure_id: procedure_id || null,
    agenda_id: agenda_id || null,
    tipo: tipoVal,
    created_by: user?.id ?? null
  };
  if (protocolo_aplicado_id) insertPayload.protocolo_aplicado_id = protocolo_aplicado_id;
  const loteVal = String(lote || "").trim();
  const motivoVal = String(motivo || "").trim();
  if (loteVal) insertPayload.lote = loteVal;
  if (motivoVal) insertPayload.motivo = motivoVal;

  let { data, error } = await supabase
    .from("estoque_consumo")
    .insert(insertPayload)
    .select()
    .single();
  if (error && /lote|motivo|schema cache|column/i.test(String(error.message || ""))) {
    delete insertPayload.lote;
    delete insertPayload.motivo;
    const retry = await supabase.from("estoque_consumo").insert(insertPayload).select().single();
    data = retry.data;
    error = retry.error;
  }
  if (error && ehBaixaRepetida(error)) {
    // A trava do banco recusou: este material já saiu nesta sessão. Não conta de novo.
    return { ja_registrado: true, produto_nome: insertPayload.produto_nome };
  }
  if (error) throw error;
  return data;
}

/** Produtos que já saíram do estoque nesta sessão da agenda (chaves), para não baixar de novo. */
export async function chavesJaBaixadasNoAtendimento(agendaId) {
  if (!agendaId) return new Set();
  const orgId = getOrgOrThrow();
  const { data, error } = await supabase
    .from("estoque_consumo")
    .select("produto_nome")
    .eq("org_id", orgId)
    .eq("agenda_id", agendaId)
    .is("protocolo_aplicado_id", null) // só a baixa da agenda; cada protocolo tem a sua (igual à trava do banco)
    .eq("tipo", "estimado");
  if (error) return new Set();
  return new Set((data || []).map((r) => chaveProduto(r.produto_nome)).filter(Boolean));
}

export async function listConsumoEstoque(limit = 2000) {
  const orgId = getOrgOrThrow();
  let q = await supabase
    .from("estoque_consumo")
    .select("produto_nome, quantidade, tipo, lote, motivo, created_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (q.error && /lote|motivo|schema cache|column/i.test(String(q.error.message || ""))) {
    q = await supabase
      .from("estoque_consumo")
      .select("produto_nome, quantidade, tipo, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: true })
      .limit(limit);
  }
  if (q.error) throw q.error;
  return q.data || [];
}

export async function getLotesComSaldo() {
  const [entradas, consumos] = await Promise.all([listEntradas(500), listConsumoEstoque()]);
  return lotesComSaldo(entradas, consumos);
}

export async function registrarPerda(payload) {
  const row = payloadPerda(payload?.produto_nome, payload?.quantidade, {
    lote: payload?.lote,
    motivo: payload?.motivo || "perda",
  });
  if (!row) throw new Error("Informe produto e quantidade da perda.");
  return registrarConsumoEstimado(row);
}

export async function registrarInventario({ produto_nome, saldoEstimado, contado, lote }) {
  const conf = conferirInventario(saldoEstimado, contado);
  if (!conf) throw new Error("Informe o saldo da tela e a quantidade contada.");
  if (conf.sentido === "ok") return { conferido: conf, gravado: null };
  if (conf.sentido === "sobrou") return { conferido: conf, gravado: null };
  const row = payloadAjustePorInventario(produto_nome, conf, { lote, motivo: "inventario" });
  const gravado = row ? await registrarConsumoEstimado(row) : null;
  return { conferido: conf, gravado };
}

/**
 * Registra consumo real (para indicador de acurácia: previsto vs real).
 * A clínica informa o que foi realmente usado no período (ex.: após contagem).
 */
export async function registrarConsumoReal(payload) {
  return registrarConsumoEstimado({ ...payload, tipo: "real" });
}

const META_ACURACIA_PCT = 85;

/**
 * Indicador de acurácia: consumo previsto (protocolo/estimado) vs consumo real no período.
 * @param {number} periodoDias - Últimos N dias (default 30)
 * @returns {{ totalPrevisto, totalReal, acuraciaPct, metaPct, porProduto }}
 */
export async function getAcuraciaEstoque(periodoDias = 30) {
  const orgId = getOrgOrThrow();
  const desde = new Date();
  desde.setDate(desde.getDate() - Math.max(1, periodoDias));

  const { data, error } = await supabase
    .from("estoque_consumo")
    .select("produto_nome, quantidade, tipo")
    .eq("org_id", orgId)
    .gte("created_at", desde.toISOString());

  if (error) throw error;
  const rows = data ?? [];

  const grupos = new Map();
  for (const r of rows) {
    const g = grupoProduto(grupos, r.produto_nome, () => ({ previsto: 0, real: 0 }));
    if (!g) continue;
    const qty = Number(r.quantidade) || 0;
    if (r.tipo === "estimado") g.previsto += qty;
    else if (r.tipo === "real") g.real += qty;
  }
  const byProduto = Object.fromEntries(grupos);

  let totalPrevisto = 0;
  let totalReal = 0;
  const porProduto = Object.values(byProduto).map((p) => {
    totalPrevisto += p.previsto;
    totalReal += p.real;
    const acuraciaPct =
      p.previsto > 0 ? Math.min(100, (p.real / p.previsto) * 100) : (p.real > 0 ? 100 : null);
    return { ...p, acuraciaPct };
  });

  const acuraciaPct =
    totalPrevisto > 0 ? Math.min(100, (totalReal / totalPrevisto) * 100) : null;

  return {
    totalPrevisto,
    totalReal,
    acuraciaPct,
    metaPct: META_ACURACIA_PCT,
    porProduto: porProduto.filter((p) => p.previsto > 0 || p.real > 0)
  };
}

/**
 * Verifica se a nova entrada aumentou demais o custo médio do produto
 * e, se sim, registra alerta em auditoria + cria afazer para compras.
 */
/** Depois de uma nota inteira: avisa aumento de custo de cada produto. Nunca atrapalha a entrada. */
export async function conferirMargemDasEntradas(entradas) {
  const porProduto = new Map((entradas || []).map((e) => [e.produto_nome, e]));
  for (const e of porProduto.values()) {
    try {
      await checkMargemPosEntrada(e.org_id, e);
    } catch (err) {
      console.warn("[ESTOQUE] checkMargemPosEntrada falhou:", err);
    }
  }
}

async function checkMargemPosEntrada(orgId, entrada) {
  const nome = (entrada.produto_nome || "").trim();
  if (!nome) return;

  // Busca últimas 5 entradas deste produto (incluindo a atual)
  const { data, error } = await supabase
    .from("estoque_entradas")
    .select("id, valor_unitario, valor_total, quantidade, data_entrada")
    .eq("org_id", orgId)
    .eq("produto_nome", nome)
    .order("data_entrada", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  const rows = data ?? [];
  if (rows.length < 2) return; // precisa ter histórico

  const newest = rows[0];
  const anteriores = rows.slice(1);
  const custoNovo = getUnitCost(newest);
  const custosAntigos = anteriores.map(getUnitCost).filter((v) => v > 0);
  if (!(custoNovo > 0) || custosAntigos.length === 0) return;

  const mediaAntiga = custosAntigos.reduce((s, v) => s + v, 0) / custosAntigos.length;
  if (!(mediaAntiga > 0)) return;

  const variacao = ((custoNovo - mediaAntiga) / mediaAntiga) * 100;
  const LIMIAR_ALERTA = 15; // % de aumento para alertar
  if (variacao < LIMIAR_ALERTA) return;

  // Auditoria de aumento de custo
  await audit({
    action: "estoque.custo_aumentou",
    tableName: "estoque_entradas",
    recordId: newest.id,
    permissionUsed: "estoque:manage",
    metadata: {
      produto_nome: nome,
      custo_medio_anterior: mediaAntiga,
      custo_novo: custoNovo,
      variacao_percentual: variacao,
    },
  });

  // Afazer para conferência / compras
  const prazo = newest.data_entrada || new Date().toISOString().slice(0, 10);
  await createAfazer({
    responsavelUserId: null,
    titulo: `Rever custo de ${nome}`,
    descricao: `O custo médio subiu aproximadamente ${variacao.toFixed(
      1
    )}%. Avaliar fornecedor, alternativa ou ajuste de precificação.`,
    prazo,
    tipo: TIPOS_AFAZERES.conferencia_estoque ? "conferencia_estoque" : "geral",
  });
}

function getUnitCost(row) {
  const unit = Number(row.valor_unitario ?? 0);
  if (unit > 0) return unit;
  const total = Number(row.valor_total ?? 0);
  const qty = Number(row.quantidade ?? 0);
  if (total > 0 && qty > 0) return total / qty;
  return 0;
}

/**
 * Lotes e cadastros com validade já vencida ou a menos de 1 ano (padrão 365 dias).
 */
export async function getProdutosProximosVencer(dias = DIAS_VALIDADE_ALERTA) {
  const orgId = getActiveOrg();
  if (!orgId) return [];
  const fim = new Date();
  fim.setDate(fim.getDate() + Number(dias));
  const fimStr = fim.toISOString().slice(0, 10);

  const { data, error } = await supabase
    .from("estoque_entradas")
    .select("id, produto_nome, data_validade, quantidade, lote")
    .eq("org_id", orgId)
    .not("data_validade", "is", null)
    .lte("data_validade", fimStr)
    .order("data_validade", { ascending: true });

  const lotes = error
    ? []
    : (data ?? []).map((r) => ({
        id: r.id,
        produto_nome: r.produto_nome || "",
        data_validade: r.data_validade,
        quantidade: Number(r.quantidade) || 0,
        lote: r.lote || null,
        origem_alerta: "lote",
      }));

  let catalogo = [];
  try {
    catalogo = await listProdutosCatalogo();
  } catch (_) {
    catalogo = [];
  }
  const extra = catalogo
    .filter((p) => p.validade_referencia && String(p.validade_referencia).slice(0, 10) <= fimStr)
    .map((p) => ({
      id: p.id,
      produto_nome: p.nome || "",
      data_validade: p.validade_referencia,
      quantidade: 0,
      lote: null,
      origem_alerta: "catalogo",
    }));

  const seen = new Set(lotes.map((r) => `${r.produto_nome}|${r.data_validade}|${r.lote || ""}`));
  for (const e of extra) {
    const key = `${e.produto_nome}|${e.data_validade}|`;
    if (!seen.has(key)) lotes.push(e);
  }
  lotes.sort((a, b) => String(a.data_validade).localeCompare(String(b.data_validade)));
  return lotes;
}

/**
 * Custo real calculado do procedimento: soma (quantity_used × custo_medio) por item.
 * Usa procedure_stock_usage e custo_medio do resumo de estoque (getResumoPorProduto).
 * @param {string} procedureId
 * @returns {Promise<{ custoReal: number, itens: Array<{ item_ref: string, quantity_used: number, custo_unitario: number | null, subtotal: number }> }>}
 */
export async function getCustoRealProcedimento(procedureId) {
  const { getProcedureStockUsage } = await import("./procedimentos.service.js");
  const usage = await getProcedureStockUsage(procedureId);
  if (usage.length === 0) return { custoReal: null, incompleto: false, itens: [] };

  const resumo = await getResumoPorProduto();
  const custoPorNome = {};
  for (const r of resumo) {
    const nome = (r.produto_nome || "").trim();
    if (nome) custoPorNome[nome.toLowerCase()] = r.custo_medio != null ? Number(r.custo_medio) : null;
  }

  return custoRealFromUsage(usage, custoPorNome);
}

/**
 * Procedimentos que usam determinado produto (procedure_stock_usage.item_ref).
 * Útil para campanhas: "produto X vence em 30 dias → promova procedimentos que usam X".
 * @param {string} produtoNome - nome do produto (match por item_ref ilike)
 * @returns {Promise<Array<{ procedure_id: string, procedure_name: string }>>}
 */
export async function getProcedimentosQueUsamProduto(produtoNome) {
  if (!(produtoNome && String(produtoNome).trim())) return [];
  const { data: usages, error: errU } = await withOrg(
    supabase.from("procedure_stock_usage").select("procedure_id, item_ref, quantity_used")
  );
  if (errU || !usages?.length) return [];
  const { usageCasaComProduto } = await import("../utils/margem-risco.js");
  const matched = usages.filter((u) => usageCasaComProduto(u.item_ref, produtoNome));
  if (!matched.length) return [];
  const procedureIds = [...new Set(matched.map((u) => u.procedure_id).filter(Boolean))];
  if (procedureIds.length === 0) return [];
  const { data: procedures, error: errP } = await withOrg(
    supabase.from("procedures").select("id, name").in("id", procedureIds)
  );
  if (errP) return [];
  const byId = (procedures ?? []).reduce((acc, p) => {
    acc[p.id] = p.name || "—";
    return acc;
  }, {});
  return procedureIds.map((id) => ({ procedure_id: id, procedure_name: byId[id] || "—" }));
}
