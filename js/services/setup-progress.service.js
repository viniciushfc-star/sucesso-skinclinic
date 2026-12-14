/**
 * Checklist de setup da clínica (P1-6).
 * Calculado dos dados reais — não é um tutorial de marketing.
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg, withOrg, getOrgMembers } from "../core/org.js";
import { getOrganizationProfile } from "./organization-profile.service.js";
import { listProcedures } from "./procedimentos.service.js";
import { SETUP_STEP_MINUTES, CHAVE_LINK_AGENDA_COPIADO } from "../utils/golden-flow.js";
import { recursoDisponivel } from "../core/regiao.js";
import { statusPix } from "./pagamento-app.service.js";
import { apiFetch } from "../core/api-fetch.js";

/** WhatsApp da clínica conectado? Sem servidor ou sem tabela: conta como não conectado. */
async function whatsappConectado(orgId) {
  try {
    const res = await apiFetch(`/api/whatsapp-conexao?org=${encodeURIComponent(orgId)}`);
    const json = await res.json().catch(() => ({}));
    return !!(res.ok && json.conectado);
  } catch (_) {
    return false;
  }
}

function linkAgendaCopiado() {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(CHAVE_LINK_AGENDA_COPIADO) === "1";
  } catch (_) {
    return false;
  }
}

function headCount(table, extra = (q) => q) {
  const orgId = getActiveOrg();
  if (!orgId) return Promise.resolve(0);
  return extra(withOrg(supabase.from(table).select("id", { count: "exact", head: true }))).then(
    ({ count, error }) => (error ? 0 : count || 0)
  );
}

export async function getSetupProgress() {
  const orgId = getActiveOrg();
  if (!orgId) {
    return { pct: 0, done: 0, total: 0, steps: [], aha: false };
  }

  const [
    profile,
    members,
    procedures,
    nClientes,
    nAgenda,
    nEstoque,
    nAplicados,
    nAnamnese,
    nPlanos,
    nFinanceiro,
    pix,
    whatsapp,
  ] = await Promise.all([
    getOrganizationProfile().catch(() => null),
    getOrgMembers().catch(() => []),
    listProcedures(false).catch(() => []),
    headCount("clients"),
    headCount("agenda"),
    headCount("estoque_entradas"),
    headCount("protocolos_aplicados"),
    headCount("anamnesis_registros"),
    headCount("planos_terapeuticos"),
    headCount("financeiro"),
    recursoDisponivel("pix") ? statusPix().catch(() => ({ pix_ativo: false })) : null,
    recursoDisponivel("whatsapp_cloud") ? whatsappConectado(orgId) : null,
  ]);

  const procs = procedures || [];
  const temProcPreco = procs.some(
    (p) => Number(p.duration_minutes) > 0 && Number(p.valor_cobrado) > 0
  );
  const temCusto =
    nEstoque > 0 || procs.some((p) => Number(p.custo_material_estimado) > 0);

  // Ordem do primeiro dia: o que traz paciente e dinheiro logo vem antes do que é avançado.
  const steps = [
    { id: "empresa", ok: !!(profile?.name && String(profile.name).trim() && profile?.cidade), view: "empresa-clinica", minutes: SETUP_STEP_MINUTES.empresa, label: "Nome e cidade da clínica (~2 min)" },
    { id: "equipe", ok: (members || []).length >= 1, view: "team", minutes: SETUP_STEP_MINUTES.equipe, label: "Pelo menos 1 profissional (~2 min)" },
    { id: "procedimento", ok: temProcPreco, view: "procedimento", minutes: SETUP_STEP_MINUTES.procedimento, label: "1 procedimento com duração e preço (~3 min)" },
    { id: "link_agenda", ok: linkAgendaCopiado(), view: "empresa-agendamento", minutes: SETUP_STEP_MINUTES.link_agenda, label: "Copiar o link de agendamento para o Instagram e o WhatsApp (~1 min)" },
    pix && { id: "pix", ok: !!pix.pix_ativo, view: "empresa-pagamentos", minutes: SETUP_STEP_MINUTES.pix, label: "Ligar o Pix para receber pelo app (~2 min)" },
    whatsapp !== null && { id: "whatsapp", ok: whatsapp, view: "empresa-whatsapp", minutes: SETUP_STEP_MINUTES.whatsapp, label: "Conectar o WhatsApp da clínica (~2 min)" },
    { id: "cliente", ok: nClientes > 0, view: "clientes", minutes: SETUP_STEP_MINUTES.cliente, label: "1 paciente (cadastre ou importe a sua lista) (~2 min)" },
    { id: "agenda", ok: nAgenda > 0, view: "agenda", minutes: SETUP_STEP_MINUTES.agenda, label: "1 horário na agenda (~2 min)" },
    // A Anamnese só entra no guia quando está no menu (Configurações › Minha clínica → Preferências); senão ela se abre pela ficha da paciente.
    profile?.menu_anamnese_visible && { id: "anamnese", ok: nAnamnese > 0, view: "anamnese", minutes: SETUP_STEP_MINUTES.anamnese, label: "1 anamnese no primeiro atendimento (~3 min)" },
    { id: "custo", ok: temCusto, view: "estoque", minutes: SETUP_STEP_MINUTES.custo, label: "Quanto de produto cada procedimento gasta, ou 1 item no estoque (~2 min)" },
    { id: "plano", ok: nPlanos > 0, view: "procedimento", openPlanos: true, minutes: SETUP_STEP_MINUTES.plano, label: "1 plano de tratamento (pacote de sessões) (~2 min)" },
    { id: "aplicado", ok: nAplicados > 0, view: "agenda", minutes: SETUP_STEP_MINUTES.aplicado, label: "Anotar o que foi feito num atendimento (o estoque baixa sozinho) (~1 min)" },
    { id: "financeiro", ok: nFinanceiro > 0, view: "financeiro", minutes: SETUP_STEP_MINUTES.financeiro, label: "1 lançamento no financeiro (~1 min)" },
  ].filter(Boolean);

  const done = steps.filter((s) => s.ok).length;
  const total = steps.length;
  const pct = Math.round((done / total) * 100);
  return {
    pct,
    done,
    total,
    steps,
    aha: nAplicados > 0,
  };
}
