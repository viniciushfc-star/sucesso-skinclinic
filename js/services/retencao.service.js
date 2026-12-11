/**
 * Painel de retenção: lê agenda, funil, conversas do robô e clube pelo
 * supabase do navegador (RLS por organização). Só leitura.
 * Tabela que não existe no banco desta clínica vira "sem dado" na tela.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import {
  periodoRetencao,
  somaDias,
  diaLocal,
  retornoMarcado,
  itensDoFunil,
  itensDoRobo,
  tempoRespostaLeads,
  voltaPacientes,
  pacientesSumidas,
  pacientesAtivas,
  assinantesClube,
  agendamentoOnline,
  ATIVA_DIAS,
} from "../utils/retencao-painel.js";

const PAGINA = 1000;
const MAX_PAGINAS = 30;
const LOTE_IDS = 150;

function orgOuErro() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

function tabelaFalta(error) {
  return /does not exist|schema cache|relation .* does not exist|Could not find the table/i.test(error?.message || "");
}

/** Começo e fim do dia no fuso do aparelho, em ISO (o banco guarda em UTC). */
function iniDia(d) {
  return new Date(`${d}T00:00:00`).toISOString();
}
function fimDia(d) {
  return new Date(`${d}T23:59:59.999`).toISOString();
}

/** Lê todas as páginas (o Supabase devolve no máximo 1000 linhas por vez). */
async function todasPaginas(montar) {
  const out = [];
  for (let p = 0; p < MAX_PAGINAS; p += 1) {
    const { data, error } = await montar().range(p * PAGINA, p * PAGINA + PAGINA - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGINA) break;
  }
  return out;
}

/** Busca por lotes de ids (evita URL longa demais). */
async function porIds(ids, montar) {
  const out = [];
  for (let i = 0; i < ids.length; i += LOTE_IDS) {
    out.push(...(await todasPaginas(() => montar(ids.slice(i, i + LOTE_IDS)))));
  }
  return out;
}

async function lerAgenda(orgId, desde, ate) {
  const montar = (sel) => () =>
    supabase.from("agenda").select(sel).eq("org_id", orgId).gte("data", desde).lte("data", ate).order("data").order("id");
  try {
    return await todasPaginas(montar("*, clients(name, phone)"));
  } catch (e) {
    if (tabelaFalta(e)) throw e;
    return await todasPaginas(montar("*"));
  }
}

async function lerFunil(orgId, inicio, fim) {
  try {
    const leads = await todasPaginas(() =>
      supabase.from("leads").select("id, created_at, origem").eq("org_id", orgId).gte("created_at", iniDia(inicio)).lte("created_at", fimDia(fim)).order("created_at")
    );
    const contatos = leads.length
      ? await porIds(leads.map((l) => l.id), (ids) => supabase.from("lead_contatos").select("lead_id, created_at").eq("org_id", orgId).in("lead_id", ids).order("created_at"))
      : [];
    return itensDoFunil(leads, contatos);
  } catch (e) {
    if (tabelaFalta(e)) return null;
    throw e;
  }
}

async function lerRobo(orgId, inicio, fim) {
  try {
    const conversas = await todasPaginas(() =>
      supabase.from("whatsapp_conversas").select("id, created_at").eq("org_id", orgId).gte("created_at", iniDia(inicio)).lte("created_at", fimDia(fim)).order("created_at")
    );
    const mensagens = conversas.length
      ? await porIds(conversas.map((c) => c.id), (ids) =>
          supabase.from("whatsapp_mensagens").select("conversa_id, direcao, autor, created_at").eq("org_id", orgId).in("conversa_id", ids).order("created_at")
        )
      : [];
    return itensDoRobo(conversas, mensagens);
  } catch (e) {
    if (tabelaFalta(e)) return null;
    throw e;
  }
}

async function contarCadastrosLink(orgId, inicio, fim) {
  try {
    const { count, error } = await supabase
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("cadastro_origem", "link")
      .gte("created_at", iniDia(inicio))
      .lte("created_at", fimDia(fim));
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}

async function lerClube(orgId) {
  try {
    return await todasPaginas(() =>
      supabase.from("clube_assinaturas").select("id, client_id, status, valor_mensal, cancelada_em").eq("org_id", orgId).order("created_at")
    );
  } catch (e) {
    if (tabelaFalta(e)) return null;
    throw e;
  }
}

/**
 * @param {{ periodo?: "mes"|"30"|"90", retornoDias?: number, sumidaDias?: number, hoje?: Date }} op
 */
export async function getPainelRetencao({ periodo = "mes", retornoDias, sumidaDias, hoje = new Date() } = {}) {
  const orgId = orgOuErro();
  const p = periodoRetencao(periodo, hoje);
  const dHoje = diaLocal(hoje);
  // Agenda: do mais antigo que precisamos (sumidas e pacientes ativas olham ~1 ano) até o horário futuro mais distante útil.
  const desde = [p.anteriorInicio, somaDias(dHoje, -Math.max(ATIVA_DIAS, 365, Number(sumidaDias) || 0))].sort()[0];
  const ate = somaDias(dHoje, 730);

  const [agenda, funil, robo, cadastrosLink, assinaturas] = await Promise.all([
    lerAgenda(orgId, desde, ate),
    lerFunil(orgId, p.inicio, p.fim),
    lerRobo(orgId, p.inicio, p.fim),
    contarCadastrosLink(orgId, p.inicio, p.fim),
    lerClube(orgId),
  ]);

  return {
    periodo: p,
    retorno: retornoMarcado({ agenda, periodo: p, dias: retornoDias }),
    resposta: tempoRespostaLeads({ funil, robo, link: { cadastros: cadastrosLink } }),
    volta: voltaPacientes({ agenda, periodo: p }),
    sumidas: pacientesSumidas({ agenda, hoje, dias: sumidaDias }),
    clube: assinantesClube({ assinaturas, ativas: pacientesAtivas(agenda, hoje), periodo: p }),
    online: agendamentoOnline({ agenda, periodo: p }),
  };
}
