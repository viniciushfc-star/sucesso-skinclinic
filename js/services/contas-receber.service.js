/**
 * Contas a receber (parcelas). A baixa passa pela função do banco
 * receber_dar_baixa, que lança a entrada no Financeiro uma vez só.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg } from "../core/org.js";
import { dividirEmParcelas } from "../utils/contas-receber.js";
import { listClientesBasicosContador } from "./clientes.service.js";

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

const SEM_PERMISSAO = "Você pode ver as parcelas, mas não alterar. Peça à administradora a permissão \"Gerenciar financeiro\".";

function tabelaFalta(error) {
  if (error?.code === "42501") return false;
  return /contas_a_receber|receber_dar_baixa|schema cache|does not exist/i.test(error?.message || "");
}

/** Nome e telefone nas parcelas (devedor_nome: compradora de pedido, que não é paciente); o contador recebe pela função própria (não lê clients). */
async function comPaciente(linhas) {
  const basicos = await listClientesBasicosContador().catch(() => null);
  const porId = new Map((basicos || []).map((c) => [c.id, c]));
  return (linhas || []).map((p) => {
    const c = p.clients || porId.get(p.client_id);
    return { ...p, cliente_nome: c?.name || p.devedor_nome || "", cliente_tel: c?.phone || "" };
  });
}

/** Lista parcelas (abertas e dos últimos meses), com nome e telefone da paciente. */
export async function listContasReceber({ desdeMeses = 6 } = {}) {
  const desde = new Date();
  desde.setMonth(desde.getMonth() - desdeMeses);
  const { data, error } = await withOrg(
    supabase
      .from("contas_a_receber")
      .select("*, clients(name, phone)")
      .or(`status.eq.aberto,vencimento.gte.${desde.toISOString().slice(0, 10)}`)
      .order("vencimento", { ascending: true })
      .limit(1000)
  );
  if (error) {
    if (tabelaFalta(error)) return { lista: [], semTabela: true };
    throw error;
  }
  const lista = await comPaciente(data);
  return { lista, semTabela: false };
}

/** Só as vencidas em aberto (para o aviso do Hoje). */
export async function listParcelasVencidas(hoje) {
  const { data, error } = await withOrg(
    supabase
      .from("contas_a_receber")
      .select("*, clients(name)")
      .eq("status", "aberto")
      .lt("vencimento", hoje)
      .limit(500)
  );
  if (error) return [];
  return comPaciente(data);
}

/** Cria a venda já dividida em parcelas. */
export async function criarVendaParcelada({ clientId, descricao, total, parcelas, primeiroVencimento, observacao }) {
  const orgId = getOrgOrThrow();
  const desc = String(descricao || "").trim();
  if (!desc) throw new Error("Diga o que foi vendido.");
  const partes = dividirEmParcelas({ total, parcelas, primeiroVencimento });
  const grupo = partes.length > 1 ? crypto.randomUUID() : null;
  const linhas = partes.map((p) => ({
    org_id: orgId,
    client_id: clientId || null,
    descricao: desc,
    valor: p.valor,
    vencimento: p.vencimento,
    parcela_num: p.parcela_num,
    parcelas_total: p.parcelas_total,
    grupo_id: grupo,
    observacao: String(observacao || "").trim() || null,
  }));
  const { data, error } = await supabase.from("contas_a_receber").insert(linhas).select("id");
  if (error) {
    if (error.code === "42501") throw new Error(SEM_PERMISSAO);
    if (tabelaFalta(error)) throw new Error("Contas a receber ainda não está ativo. Rode o SQL de contas a receber.");
    throw error;
  }
  return data || [];
}

/** Dá baixa: marca paga e lança a entrada no Financeiro (uma vez só). */
export async function darBaixaParcela(id, { valor = null, forma = null, data = null } = {}) {
  const { data: r, error } = await supabase.rpc("receber_dar_baixa", {
    p_id: id,
    p_valor: valor == null || valor === "" ? null : Number(valor),
    p_forma: forma || null,
    p_data: data || null,
  });
  if (error) throw new Error(error.message || "Não foi possível dar baixa.");
  // Sem permissão o banco não muda nada e devolve a parcela ainda aberta.
  if (r?.status === "aberto") throw new Error(SEM_PERMISSAO);
  return r;
}

export async function cancelarParcela(id) {
  const { data, error } = await withOrg(
    supabase.from("contas_a_receber").update({ status: "cancelado", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "aberto").select("id")
  );
  if (error) throw error;
  if (!data?.length) throw new Error("Nada foi cancelado: a parcela já mudou ou você não tem a permissão \"Gerenciar financeiro\".");
}
