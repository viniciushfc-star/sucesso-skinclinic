/**
 * Ciclo ouro SkinClinic — o que o código já amarra.
 * E2E autenticado (gravação) está em scripts/e2e-golden-flow.js.
 */

export const GOLDEN_CYCLE = [
  { id: "paciente", view: "clientes.views.js", service: "clientes.service.js", table: "clients" },
  { id: "avaliacao", view: "analise-pele.views.js", service: "analise-pele.service.js", table: "analise_pele" },
  { id: "anamnese", view: "anamnese.views.js", service: "anamnesis.service.js", table: "anamnesis_registros" },
  { id: "plano", view: "procedimento.views.js", service: "planos-terapeuticos.service.js", table: "planos_terapeuticos" },
  { id: "protocolo", view: "protocolo.views.js", service: "protocolo-db.service.js", table: "protocolos" },
  { id: "aplicado", view: "agenda.views.js", service: "protocolo-db.service.js", table: "protocolos_aplicados" },
  { id: "estoque", view: "estoque.views.js", service: "estoque-entradas.service.js", table: "estoque_entradas" },
  { id: "custo", view: "procedimento.views.js", service: "procedimento-pl.service.js", table: "procedures" },
  { id: "margem", view: "financeiro.views.js", service: "audit.service.js", table: "financeiro" },
  { id: "crm", view: "crm.views.js", service: "crm.service.js", table: "agenda" },
  { id: "inteligencia", view: "dashboard.views.js", service: "intelligence.service.js", table: null },
];

export const SETUP_STEP_IDS = [
  "empresa",
  "equipe",
  "procedimento",
  "link_agenda",
  "pix",
  "whatsapp",
  "custo",
  "cliente",
  "agenda",
  "anamnese",
  "plano",
  "aplicado",
  "financeiro",
];

/** Soma 25 min — roteiro do primeiro dia, não vídeo gravado (Pix e WhatsApp só aparecem no Brasil). */
export const SETUP_STEP_MINUTES = {
  empresa: 2,
  equipe: 2,
  procedimento: 3,
  custo: 2,
  cliente: 2,
  agenda: 2,
  anamnese: 3,
  plano: 2,
  aplicado: 1,
  financeiro: 1,
  link_agenda: 1,
  pix: 2,
  whatsapp: 2,
};

/** Marca, neste aparelho, que o link de agendamento já foi copiado (passo do primeiro dia). */
export const CHAVE_LINK_AGENDA_COPIADO = "skinclinic_link_agenda_copiado";

/** Primeiro item ainda em aberto — um botão, não dez iguais. */
export function proximoPassoSetup(steps = []) {
  return (steps || []).find((s) => s && !s.ok) || null;
}
