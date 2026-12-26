/**
 * Jornada do tratamento (lote 163): o que qualquer profissional precisa ver em segundos
 * para dar continuidade à paciente.
 *   - sessões por tratamento (contratadas, feitas, faltam, parâmetros de cada uma);
 *   - faltas (não compareceu, desmarcou em cima da hora, desmarcou com antecedência);
 *   - alertas que acompanham a paciente (intercorrências e avisos);
 *   - resumo das fichas de anamnese (contraindicações, alergias, fototipo, o que mudou).
 * Só lê e organiza: não grava, não desconta sessão, não muda preço.
 * Lote 164: assinatura da paciente por sessão, falta descontada do pacote (só quando a
 * clínica decide) e avisos de próxima sessão e de pacote perto de vencer.
 */

import { alertasContraindicacao } from "./anamnese-ficha.js";
import { alertasDepilacaoLaser, SLUG_DEPILACAO_LASER, FOTOTIPO_OPCOES, COR_PELO_OPCOES } from "../constants/anamnese-depilacao-laser.js";

/** Regra do termo da clínica: remarcar com pelo menos 24 h de antecedência. */
export const HORAS_AVISO_REMARCAR = 24;

/** Intervalo entre sessões previsto no termo (cerca de 30 a 45 dias). */
export const INTERVALO_SESSOES_DIAS = { min: 30, max: 45 };

/** Avisar que o pacote vai vencer com esta antecedência. */
export const DIAS_AVISO_VALIDADE = 30;

/** Situações que o termo permite descontar do pacote (a critério da clínica). */
export const SITUACOES_DESCONTAVEIS = ["faltou", "desmarcou_em_cima"];

export const CAMPOS_PARAMETROS_SESSAO = [
  { key: "area", label: "Área(s) tratada(s)", placeholder: "Ex.: axilas, virilha completa" },
  { key: "fluencia", label: "Fluência / energia", placeholder: "Ex.: 18 J/cm²" },
  { key: "ponteira", label: "Ponteira", placeholder: "Ex.: 12 mm" },
  { key: "reacao", label: "Reação da pele", placeholder: "Ex.: eritema leve, sem bolha" },
];

const SIM = (v) => String(v || "").toLowerCase() === "sim";
const txt = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Limpa os parâmetros digitados (só texto curto; vazio vira null). */
export function normalizarParametrosSessao(p = {}) {
  const out = {};
  for (const c of CAMPOS_PARAMETROS_SESSAO) {
    const v = txt(p?.[c.key]).slice(0, 200);
    if (v) out[c.key] = v;
  }
  return Object.keys(out).length ? out : null;
}

export function textoParametrosSessao(p) {
  if (!p || typeof p !== "object") return "";
  return CAMPOS_PARAMETROS_SESSAO.filter((c) => txt(p[c.key]))
    .map((c) => `${c.label}: ${txt(p[c.key])}`)
    .join(" · ");
}

/** Data/hora local do horário (YYYY-MM-DD + HH:MM) em Date. */
function inicioDoHorario(row) {
  const d = String(row?.data || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const h = /^\d{2}:\d{2}/.test(String(row?.hora || "")) ? String(row.hora).slice(0, 5) : "00:00";
  const dt = new Date(`${d}T${h}:00`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Classifica um horário da agenda quanto à presença.
 * @returns {"faltou"|"desmarcou_em_cima"|"desmarcou"|"compareceu"|"sem_registro"|"futuro"|null}
 */
export function situacaoPresenca(row, { agora = new Date(), horasAviso = HORAS_AVISO_REMARCAR } = {}) {
  if (!row || row.item_type === "event") return null;
  if (row.faltou_em) return "faltou";
  if (row.cancelled_at) {
    const ini = inicioDoHorario(row);
    const canc = new Date(row.cancelled_at);
    if (ini && !Number.isNaN(canc.getTime())) {
      const horasAntes = (ini.getTime() - canc.getTime()) / 3600000;
      return horasAntes < horasAviso ? "desmarcou_em_cima" : "desmarcou";
    }
    return "desmarcou";
  }
  if (row.arrived_at || row.started_at || row.atendido_em || row.baixa_em) return "compareceu";
  const ini = inicioDoHorario(row);
  if (ini && ini.getTime() > agora.getTime()) return "futuro";
  return "sem_registro";
}

function mesmoTratamento(row, pacote) {
  if (!pacote) return false;
  if (pacote.procedure_id && row.procedure_id) return pacote.procedure_id === row.procedure_id;
  const a = txt(row.procedimento).toLowerCase();
  const b = txt(pacote.procedure_name || pacote.nome_pacote).toLowerCase();
  return !!a && !!b && (a.includes(b) || b.includes(a));
}

/** Conta as faltas de uma lista de horários (todos ou de um tratamento). */
export function contarFaltas(rows = [], opts = {}) {
  const c = { faltou: 0, desmarcou_em_cima: 0, desmarcou: 0, sem_registro: 0, compareceu: 0, itens: [] };
  for (const r of rows || []) {
    const s = situacaoPresenca(r, opts);
    if (!s || s === "futuro") continue;
    c[s] += 1;
    if (s !== "compareceu") c.itens.push({ id: r.id, data: r.data, hora: r.hora, procedimento: r.procedimento || "", situacao: s });
  }
  // Pela regra do termo, falta sem aviso e desmarcação com menos de 24 h contam como falta.
  c.total = c.faltou + c.desmarcou_em_cima;
  c.itens.sort((a, b) => String(b.data).localeCompare(String(a.data)));
  return c;
}

export function rotuloSituacao(s) {
  return {
    faltou: "Não compareceu",
    desmarcou_em_cima: "Desmarcou em cima da hora",
    desmarcou: "Desmarcou com antecedência",
    sem_registro: "Sem registro de chegada",
    compareceu: "Compareceu",
  }[s] || "";
}

/**
 * Sessões por tratamento (pacote): contratadas, feitas, faltam, histórico com parâmetros e faltas.
 * @param pacotes   client_packages enriquecidos (listPacotesByClient)
 * @param consumos  package_consumptions [{ package_id, agenda_id, created_at }]
 * @param agenda    horários da paciente (inclui cancelados)
 * @param aplicados protocolos_aplicados [{ agenda_id, aplicado_em, descricao, parametros_sessao }]
 * @param assinaturas sessao_assinaturas [{ consumo_id, agenda_id, nome_assinante, assinado_em, ... }]
 */
export function resumoSessoesTratamento({ pacotes = [], consumos = [], agenda = [], aplicados = [], assinaturas = [], agora = new Date() } = {}) {
  const agendaById = new Map((agenda || []).map((a) => [a.id, a]));
  const assinPorConsumo = new Map();
  const assinPorAgenda = new Map();
  for (const a of assinaturas || []) {
    if (a?.consumo_id && !assinPorConsumo.has(a.consumo_id)) assinPorConsumo.set(a.consumo_id, a);
    if (a?.agenda_id && !assinPorAgenda.has(a.agenda_id)) assinPorAgenda.set(a.agenda_id, a);
  }
  const agendasConsumidas = new Set((consumos || []).map((c) => c?.agenda_id).filter(Boolean));
  const aplicadoPorAgenda = new Map();
  for (const a of aplicados || []) if (a?.agenda_id && !aplicadoPorAgenda.has(a.agenda_id)) aplicadoPorAgenda.set(a.agenda_id, a);
  // Anotado direto na ficha (sem horário ligado): casa pela data da sessão.
  const aplicadoPorData = new Map();
  for (const a of aplicados || []) {
    const dia = String(a?.aplicado_em || "").slice(0, 10);
    if (!a?.agenda_id && dia && !aplicadoPorData.has(dia)) aplicadoPorData.set(dia, a);
  }
  return (pacotes || []).map((p) => {
    const total = Math.max(0, Number(p.total_sessoes) || 0);
    const feitas = Math.max(0, Number(p.sessoes_utilizadas) || 0);
    const meus = (consumos || [])
      .filter((c) => c.package_id === p.id)
      .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    const sessoes = meus.map((c, i) => {
      const ag = c.agenda_id ? agendaById.get(c.agenda_id) : null;
      const ap = (c.agenda_id ? aplicadoPorAgenda.get(c.agenda_id) : null)
        || (ag?.data ? aplicadoPorData.get(String(ag.data).slice(0, 10)) : null)
        || null;
      const sit = ag ? situacaoPresenca(ag, { agora }) : null;
      return {
        n: i + 1,
        consumo_id: c.id || null,
        data: ag?.data || String(ap?.aplicado_em || c.created_at || "").slice(0, 10),
        agenda_id: c.agenda_id || null,
        parametros: ap?.parametros_sessao || null,
        descricao: txt(ap?.descricao),
        porFalta: SITUACOES_DESCONTAVEIS.includes(sit),
        assinatura: (c.id && assinPorConsumo.get(c.id)) || (c.agenda_id && assinPorAgenda.get(c.agenda_id)) || null,
      };
    });
    const doTratamento = (agenda || []).filter((r) => mesmoTratamento(r, p));
    const faltas = contarFaltas(doTratamento, { agora });
    for (const it of faltas.itens) {
      it.descontada = agendasConsumidas.has(it.id);
      it.descontavel = SITUACOES_DESCONTAVEIS.includes(it.situacao) && !it.descontada;
    }
    const atendidas = sessoes.filter((s) => !s.porFalta);
    const ultimaSessao = atendidas.length ? atendidas[atendidas.length - 1].data : "";
    const validoAte = p.valido_ate ? String(p.valido_ate).slice(0, 10) : "";
    const hoje = agora.toISOString().slice(0, 10);
    const proximo = doTratamento
      .filter((r) => situacaoPresenca(r, { agora }) === "futuro")
      .sort((a, b) => `${a.data}${a.hora}`.localeCompare(`${b.data}${b.hora}`))[0] || null;
    return {
      id: p.id,
      procedure_id: p.procedure_id || null,
      nome: txt(p.nome_pacote) || txt(p.procedure_name) || "Tratamento",
      total,
      feitas,
      faltam: Math.max(0, total - feitas),
      validoAte,
      vencido: !!validoAte && validoAte < hoje && feitas < total,
      sessoes,
      descontadasPorFalta: sessoes.filter((s) => s.porFalta).length,
      semAssinatura: atendidas.filter((s) => !s.assinatura).length,
      ultimaSessao,
      faltas,
      proximo: proximo ? { data: proximo.data, hora: String(proximo.hora || "").slice(0, 5) } : null,
    };
  });
}

function diasEntre(isoA, isoB) {
  const a = new Date(`${String(isoA).slice(0, 10)}T12:00:00Z`);
  const b = new Date(`${String(isoB).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/**
 * Avisos de um tratamento: hora de marcar a próxima sessão e pacote perto de vencer.
 * Só avisa; não marca nem desconta nada.
 * @returns [{ tipo: "proxima"|"validade", nivel: "alta"|"atencao", texto }]
 */
export function avisosTratamento(t, { agora = new Date() } = {}) {
  const out = [];
  if (!t || t.faltam <= 0) return out;
  const hoje = agora.toISOString().slice(0, 10);
  if (!t.proximo && !t.vencido && t.ultimaSessao) {
    const dias = diasEntre(t.ultimaSessao, hoje);
    if (dias != null && dias > INTERVALO_SESSOES_DIAS.max) {
      out.push({ tipo: "proxima", nivel: "alta", texto: `Passou do intervalo: última sessão há ${dias} dias e nenhuma marcada.` });
    } else if (dias != null && dias >= INTERVALO_SESSOES_DIAS.min) {
      out.push({ tipo: "proxima", nivel: "atencao", texto: `Hora de marcar a próxima: última sessão há ${dias} dias.` });
    }
  }
  if (t.validoAte && !t.vencido) {
    const dias = diasEntre(hoje, t.validoAte);
    if (dias != null && dias >= 0 && dias <= DIAS_AVISO_VALIDADE) {
      const quando = dias === 0 ? "vence hoje" : `vence em ${dias} dia${dias > 1 ? "s" : ""}`;
      out.push({ tipo: "validade", nivel: dias <= 7 ? "alta" : "atencao", texto: `Pacote ${quando} e faltam ${t.faltam} ${t.faltam > 1 ? "sessões" : "sessão"}.` });
    }
  }
  return out;
}

function rotuloOpcao(opcoes, v) {
  return opcoes.find((o) => o.value === v)?.label.split(" — ")[0] || v || "";
}

function nomeFicha(r) {
  return r?.anamnesis_funcoes?.nome || "Anamnese";
}

/** O que importa para atender, a partir de uma ficha de anamnese. */
export function pontosDaFicha(registro) {
  const f = registro?.ficha || {};
  const slug = registro?.anamnesis_funcoes?.slug || "";
  const alertas = [
    ...(slug === SLUG_DEPILACAO_LASER ? alertasDepilacaoLaser(f) : []),
    ...alertasContraindicacao(f, { area: slug }),
  ];
  const vistos = new Set();
  const unicos = alertas.filter((a) => (vistos.has(a.chave) ? false : vistos.add(a.chave)));
  const alergias = [];
  if (SIM(f.alergias_cremes)) alergias.push(`Cremes/loções${f.alergias_cremes_complement ? `: ${txt(f.alergias_cremes_complement)}` : ""}`);
  if (SIM(f.alergia_anestesico)) alergias.push(`Anestésico/injetável${f.alergia_anestesico_complement ? `: ${txt(f.alergia_anestesico_complement)}` : ""}`);
  if (txt(f.alergias)) alergias.push(txt(f.alergias));
  return {
    fototipo: f.fototipo ? rotuloOpcao(FOTOTIPO_OPCOES, String(f.fototipo).toUpperCase()) : "",
    corPelo: f.cor_pelo ? rotuloOpcao(COR_PELO_OPCOES, f.cor_pelo) : "",
    areas: txt(f.areas_tratar),
    alergias,
    alertas: unicos,
  };
}

/** Campos que, quando mudam entre uma ficha e outra, a profissional precisa saber. */
const CAMPOS_MUDANCA = [
  ["fototipo", "Fototipo"],
  ["gestante", "Gestante"],
  ["amamentando", "Amamentando"],
  ["isotretinoina", "Isotretinoína"],
  ["medicamento_fotossensibilizante", "Remédio fotossensibilizante"],
  ["exposicao_solar_recente", "Sol recente"],
  ["anticoagulante", "Anticoagulante"],
  ["alergias_cremes", "Alergia a cremes"],
  ["alergia_anestesico", "Alergia a anestésico"],
  ["alergias", "Alergias"],
  ["herpes", "Herpes"],
  ["autoimune", "Doença autoimune"],
  ["tatuagem_mancha_area", "Tatuagem/mancha na área"],
  ["reacoes_anteriores", "Reação anterior"],
  ["medicacao_habitual", "Medicação contínua"],
  ["cor_pelo", "Cor do pelo"],
  ["areas_tratar", "Áreas a tratar"],
];

export function mudancasEntreFichas(atual = {}, anterior = {}) {
  const out = [];
  for (const [k, label] of CAMPOS_MUDANCA) {
    const a = txt(atual?.[k]);
    const b = txt(anterior?.[k]);
    if (a === b || (!a && !b)) continue;
    if (!a) continue; // pergunta não respondida na ficha nova não é mudança
    out.push({ chave: k, label, antes: b || "—", agora: a });
  }
  return out;
}

/**
 * Resumo das fichas: a mais recente de cada tipo (pele, laser, corporal…) e o que mudou
 * em relação à ficha anterior do mesmo tipo. Registros vêm do mais novo para o mais antigo.
 */
export function resumoAnamneses(registros = []) {
  const porTipo = new Map();
  for (const r of registros || []) {
    const k = r?.funcao_id || r?.anamnesis_funcoes?.slug || "geral";
    if (!porTipo.has(k)) porTipo.set(k, []);
    porTipo.get(k).push(r);
  }
  const fichas = [];
  for (const lista of porTipo.values()) {
    const ord = [...lista].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    const [ultima, anterior] = ord;
    fichas.push({
      id: ultima.id,
      nome: nomeFicha(ultima),
      data: String(ultima.created_at || "").slice(0, 10),
      quantidade: ord.length,
      ...pontosDaFicha(ultima),
      mudancas: anterior ? mudancasEntreFichas(ultima.ficha || {}, anterior.ficha || {}) : [],
    });
  }
  return fichas.sort((a, b) => String(b.data).localeCompare(String(a.data)));
}

/** Alertas em aberto, os graves primeiro e os mais novos antes. */
export function alertasAbertos(alertas = []) {
  return (alertas || [])
    .filter((a) => a && !a.encerrado_em)
    .sort((a, b) => {
      if (a.gravidade !== b.gravidade) return a.gravidade === "alta" ? -1 : 1;
      return String(b.criado_em || "").localeCompare(String(a.criado_em || ""));
    });
}

/** Texto curto da jornada para o painel do horário ("Depilação: sessão 4 de 10 · 2 faltas"). */
export function linhaJornadaHorario(tratamentos = [], item = {}, { agora = new Date() } = {}) {
  const t = (tratamentos || []).find((x) => x && item && mesmoTratamento(item, { procedure_id: x.procedure_id, nome_pacote: x.nome }))
    || (tratamentos || []).find((x) => x && x.faltam > 0)
    || null;
  if (!t) return "";
  const proxima = Math.min(t.total, t.feitas + 1);
  const partes = [`${t.nome}: ${t.feitas} de ${t.total} feitas`];
  if (t.faltam > 0) partes.push(`esta seria a ${proxima}ª`);
  if (t.faltas?.total) partes.push(`${t.faltas.total} falta${t.faltas.total > 1 ? "s" : ""}`);
  const validade = avisosTratamento(t, { agora }).find((a) => a.tipo === "validade");
  if (validade) partes.push(validade.texto.replace(/^Pacote /, "pacote ").replace(/\.$/, ""));
  else if (t.vencido) partes.push("pacote vencido");
  return partes.join(" · ");
}

/** Texto do alerta criado automaticamente a partir da intercorrência do Finalizar atendimento. */
export function alertaDaIntercorrencia({ intercorrencia, procedimento, data } = {}) {
  const t = txt(intercorrencia).slice(0, 900);
  if (t.length < 2) return null;
  const quando = data ? ` em ${String(data).slice(8, 10)}/${String(data).slice(5, 7)}/${String(data).slice(0, 4)}` : "";
  const onde = txt(procedimento) ? ` (${txt(procedimento)}${quando})` : quando ? ` (${quando.trim()})` : "";
  return { tipo: "intercorrencia", gravidade: "alta", texto: `${t}${onde}` };
}
