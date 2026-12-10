/**
 * Revisão de segurança do plano de injetáveis + texto automático do prontuário.
 *
 * Camada 1 (sempre, sem IA, sem custo): regras fixas sobre o plano, a anamnese e
 * o histórico. Camada 2 (opcional): segunda opinião da IA com um resumo SEM nome,
 * SEM foto e SEM pontos do rosto — só regiões, produtos, técnica e respostas sim/não.
 * A IA nunca sugere dose nem prescreve; quem decide é o profissional.
 */
import { formatarDose, produtoEstudio, riscoDaMarca, expandirLandmarks, totaisDoPlano, VISTAS_ESTUDIO } from "./estudio-injetaveis.js";
import { data as fmtData, hora as fmtHora } from "./formato.js";

const SIM = (v) => String(v || "").toLowerCase() === "sim";
const DIA = 24 * 60 * 60 * 1000;

/** Intervalo mínimo usual entre sessões de toxina (risco de resistência). */
export const INTERVALO_TOXINA_DIAS = 90;

const NIVEIS = ["bloqueio", "alto", "atencao", "info"];
const PROFUNDOS = new Set(["Supraperiosteal", "Subcutâneo profundo"]);
const REGIOES_ALTO_RISCO = /nariz|glabela/i;
const PERMANENTE = /permanente|pmma|polimetilmetacrilato|silicone|biopol[ií]mero|hidrogel/i;

const ativas = (plano) => (plano?.marcas || []).filter((m) => m && m.status !== "cancelado");

function dataDe(item) {
  const d = new Date(item?.data || item?.plano?.atualizado_em || 0);
  return Number.isFinite(d.getTime()) && d.getTime() > 0 ? d : null;
}

function riscoComVista(plano, m) {
  const v = plano?.vistas?.[m.vista];
  const lm = expandirLandmarks(v?.lm);
  return lm ? riscoDaMarca(m, lm, v.w, v.h) : null;
}

/**
 * @param {object} o
 * @param {object} o.plano      plano do estúdio (ficha.planejamento_foto)
 * @param {object} [o.ficha]    respostas da anamnese
 * @param {Array<{data:string, plano:object}>} [o.historico] sessões anteriores
 * @param {Date}   [o.hoje]
 * @returns {Array<{nivel:string, codigo:string, texto:string, marca_id?:string}>}
 */
export function revisarPlanoInjetaveis({ plano, ficha = {}, historico = [], hoje = new Date() } = {}) {
  const out = [];
  const add = (nivel, codigo, texto, marca_id) => out.push({ nivel, codigo, texto, ...(marca_id ? { marca_id } : {}) });
  const marcas = ativas(plano);
  const n = (m) => (plano.marcas || []).indexOf(m) + 1;
  const tem = (cam) => marcas.some((m) => m.camada === cam);
  if (!marcas.length) return out;

  // Gestação e amamentação: injetáveis costumam ser adiados.
  if (SIM(ficha.gestante)) add("bloqueio", "gestante", "Gestante: toxina, preenchimento e bioestimulador costumam ser adiados. Não aplique sem a decisão da responsável técnica.");
  if (SIM(ficha.amamentando)) add("alto", "amamentando", "Amamentando: injetáveis costumam ser adiados. Confirme a conduta antes de aplicar.");
  if (SIM(ficha.alergia_anestesico)) add("alto", "alergia", "Alergia a anestésico ou injetável: confira a composição de cada produto (muitos ácidos hialurônicos têm lidocaína).");

  // Toxina: intervalo desde a última sessão aplicada.
  if (tem("toxina")) {
    const ultima = (historico || [])
      .filter((h) => ativas(h.plano).some((m) => m.camada === "toxina" && m.status === "aplicado"))
      .map(dataDe)
      .filter(Boolean)
      .sort((a, b) => b - a)[0];
    if (ultima) {
      const dias = Math.floor((hoje - ultima) / DIA);
      if (dias < INTERVALO_TOXINA_DIAS) {
        add("alto", "toxina_intervalo", `Última toxina aplicada há ${dias} dia${dias === 1 ? "" : "s"}. O intervalo usual é de pelo menos ${INTERVALO_TOXINA_DIAS} dias (menos risco de resistência). Se for retoque, registre como retoque.`);
      }
    }
  }

  // Preenchimento permanente relatado na anamnese.
  if ((tem("preenchimento") || tem("bioestimulador")) && PERMANENTE.test(String(ficha.historico_preenchimentos || ""))) {
    add("alto", "permanente", "A anamnese cita preenchimento permanente (PMMA, silicone ou similar). Avalie as áreas antes: aplicar por cima aumenta o risco de reação e nódulo.");
  }

  // Preenchimento anterior nas mesmas regiões.
  const regioesAntes = new Map();
  for (const h of historico || []) {
    for (const m of ativas(h.plano)) {
      if (m.camada !== "preenchimento" || m.status !== "aplicado" || !m.regiao) continue;
      if (!regioesAntes.has(m.regiao)) regioesAntes.set(m.regiao, { data: dataDe(h), nome: m.nome_produto, lote: m.lote });
    }
  }
  const avisadas = new Set();
  for (const m of marcas) {
    if (m.camada !== "preenchimento" || !m.regiao || avisadas.has(m.regiao) || !regioesAntes.has(m.regiao)) continue;
    avisadas.add(m.regiao);
    const a = regioesAntes.get(m.regiao);
    const quando = a.data ? fmtData(a.data) : "sessão anterior";
    add("info", "preench_anterior", `${m.regiao}: já recebeu preenchimento em ${quando}${a.nome ? ` (${a.nome}${a.lote ? `, lote ${a.lote}` : ""})` : ""}. Avalie o que ainda está presente antes de somar volume.`, m.id);
  }

  // Marcação por marcação.
  for (const m of marcas) {
    const r = riscoComVista(plano, m);
    const p = produtoEstudio(m.camada);
    if (m.camada === "preenchimento" && m.regiao && REGIOES_ALTO_RISCO.test(m.regiao)) {
      add("alto", "regiao_risco", `#${n(m)} ${m.regiao}: área com maior risco de oclusão vascular para preenchedor. Pouco volume, injeção lenta, aspirar e hialuronidase à mão.`, m.id);
    }
    if (r?.nivel === "alto" && m.camada !== "toxina") {
      if (m.tecnica === "Agulha" && (PROFUNDOS.has(m.profundidade) || m.aplicacao === "Bolus")) {
        add("alto", "agulha_risco", `#${n(m)}: a ≈ ${String(r.mm).replace(".", ",")} mm de ${r.label} (estimado), com agulha e plano profundo/bolus. Considere cânula ou reposicionar o ponto.`, m.id);
      } else if (!m.tecnica) {
        add("atencao", "tecnica_falta", `#${n(m)}: perto de ${r.label} (estimado) e sem técnica definida. Defina agulha ou cânula.`, m.id);
      }
    }
    if (SIM(ficha.herpes) && m.regiao && /l[aá]bio/i.test(m.regiao) && !avisadas.has("herpes")) {
      avisadas.add("herpes");
      add("atencao", "herpes_labios", "Herpes labial frequente e aplicação nos lábios: avalie a prevenção conforme o protocolo da clínica.", m.id);
    }
    if (m.status === "aplicado" && (m.dose == null || m.dose === "")) add("atencao", "dose_falta", `#${n(m)}: marcado como aplicado sem dose registrada (${p.unidade}).`, m.id);
    if (m.status === "aplicado" && !m.lote) add("atencao", "lote_falta", `#${n(m)}: aplicado sem lote. O lote é o que permite rastrear uma intercorrência.`, m.id);
  }

  if (SIM(ficha.anticoagulante)) add("atencao", "anticoagulante", "Anticoagulante ou AAS: mais risco de hematoma. Prefira cânula onde fizer sentido e faça compressão.");

  // Checklist.
  const aplicou = marcas.some((m) => m.status === "aplicado");
  const ck = plano.checklist || {};
  const faltam = ["termo", "fotos", "produto", "assepsia"].filter((k) => !ck[k]);
  if (tem("preenchimento") && !ck.emergencia) add(aplicou ? "alto" : "atencao", "hialuronidase", "Plano com ácido hialurônico: confirme hialuronidase e kit de intercorrência à mão.");
  if (aplicou && faltam.length) add("atencao", "checklist", `Há aplicações registradas com o checklist incompleto (${faltam.length} ${faltam.length === 1 ? "item" : "itens"}).`);

  return out.sort((a, b) => NIVEIS.indexOf(a.nivel) - NIVEIS.indexOf(b.nivel));
}

/* ---------- texto do prontuário (sem IA) ---------- */

function detalhe(m) {
  const p = produtoEstudio(m.camada);
  const partes = [];
  if (m.dose != null && m.dose !== "") partes.push(formatarDose(m.dose, p.unidade));
  const tec = [m.profundidade, m.tecnica && m.tecnica.toLowerCase(), m.aplicacao && m.aplicacao.toLowerCase()].filter(Boolean).join(", ");
  if (tec) partes.push(tec);
  return partes.join(" · ");
}

/**
 * Evolução pronta para o prontuário a partir do plano (determinística).
 * Só o que foi APLICADO entra como procedimento; o planejado vai à parte.
 */
export function textoProntuarioInjetaveis(plano, { data = new Date() } = {}) {
  const marcas = ativas(plano);
  if (!marcas.length) return "";
  const linhas = [`Injetáveis — ${fmtData(data)}`];
  const bloco = (lista, titulo) => {
    if (!lista.length) return;
    linhas.push("", titulo);
    const porProduto = new Map();
    for (const m of lista) {
      const p = produtoEstudio(m.camada);
      const chave = `${p.label}${m.nome_produto ? ` (${m.nome_produto}${m.lote ? `, lote ${m.lote}` : ""})` : m.lote ? ` (lote ${m.lote})` : ""}`;
      if (!porProduto.has(chave)) porProduto.set(chave, []);
      porProduto.get(chave).push(m);
    }
    for (const [prod, ms] of porProduto) {
      linhas.push(`• ${prod}`);
      for (const m of ms) {
        const tipo = m.tipo === "vetor" ? "vetor" : m.tipo === "area" ? "área" : "ponto";
        const vista = VISTAS_ESTUDIO.find((v) => v.id === m.vista)?.label || "";
        const d = detalhe(m);
        linhas.push(`  – ${m.regiao || vista} (${tipo})${d ? ": " + d : ""}${m.obs ? `. ${m.obs}` : ""}`);
      }
    }
    const tot = totaisDoPlano(lista).filter((t) => t.semDose < t.marcas);
    if (tot.length) linhas.push(`Total: ${tot.map((t) => `${t.label} ${formatarDose(t.total, t.unidade)}`).join("; ")}.`);
  };
  bloco(marcas.filter((m) => m.status === "aplicado"), "Aplicado nesta sessão:");
  bloco(marcas.filter((m) => m.status !== "aplicado"), "Planejado (não aplicado nesta sessão):");
  const ck = plano.checklist || {};
  const feitos = [ck.termo && "termo assinado", ck.fotos && "fotos do antes", ck.produto && "produto/lote/validade conferidos", ck.assepsia && "assepsia", ck.emergencia && "hialuronidase à mão"].filter(Boolean);
  if (feitos.length) linhas.push("", `Conferido: ${feitos.join(", ")}.`);
  for (const i of plano.intercorrencias || []) {
    const quando = i.inicio ? fmtHora(new Date(i.inicio), { hour: "2-digit", minute: "2-digit" }) : "";
    linhas.push("", `Intercorrência (suspeita de oclusão vascular)${quando ? ` às ${quando}` : ""}: protocolo seguido em ${i.passos?.length || 0} passo(s).${i.obs ? " " + i.obs : ""}`);
  }
  return linhas.join("\n");
}

/* ---------- segunda opinião da IA ---------- */

/**
 * Resumo enviado à IA: sem nome, sem foto, sem pontos do rosto, sem datas exatas.
 */
export function payloadRevisaoIa({ plano, ficha = {}, historico = [], alertas = [], hoje = new Date() } = {}) {
  const marcas = ativas(plano).map((m, i) => {
    const r = riscoComVista(plano, m);
    return {
      n: i + 1,
      tipo: m.tipo,
      regiao: m.regiao || null,
      produto: produtoEstudio(m.camada).label,
      dose: m.dose ?? null,
      unidade: produtoEstudio(m.camada).unidade,
      profundidade: m.profundidade || null,
      tecnica: m.tecnica || null,
      aplicacao: m.aplicacao || null,
      status: m.status,
      distancia_trajeto_mm: r ? r.mm : null,
      trajeto_proximo: r ? r.label : null,
    };
  });
  const respostas = {};
  for (const k of ["gestante", "amamentando", "anticoagulante", "herpes", "autoimune", "queloide", "alergia_anestesico", "medicacao_habitual"]) {
    if (ficha[k] != null && ficha[k] !== "") respostas[k] = SIM(ficha[k]) ? "sim" : "não";
  }
  const sessoes = (historico || [])
    .map((h) => ({ d: dataDe(h), produtos: [...new Set(ativas(h.plano).filter((m) => m.status === "aplicado").map((m) => `${produtoEstudio(m.camada).label}${m.regiao ? " – " + m.regiao : ""}`))] }))
    .filter((h) => h.d && h.produtos.length)
    .slice(0, 5)
    .map((h) => ({ ha_dias: Math.floor((hoje - h.d) / DIA), aplicado: h.produtos.slice(0, 12) }));
  return {
    queixa: String(ficha.queixa_principal || "").slice(0, 300),
    historico_relatado: String(ficha.historico_preenchimentos || "").slice(0, 300),
    respostas_seguranca: respostas,
    marcas: marcas.slice(0, 80),
    sessoes_anteriores: sessoes,
    alertas_ja_mostrados: alertas.map((a) => a.texto).slice(0, 20),
  };
}

export const SISTEMA_REVISAO_IA =
  "Você revisa a SEGURANÇA de um plano de injetáveis faciais (toxina, ácido hialurônico, bioestimulador) para uma profissional de estética no Brasil. " +
  "Responda em português do Brasil, frases curtas e práticas. NÃO sugira doses, NÃO prescreva medicamentos, NÃO dê diagnóstico. " +
  "Não repita os alertas já mostrados. Aponte só o que for relevante: combinações de risco, regiões e técnicas, coerência do plano com a queixa, o que conferir antes de aplicar e o que orientar no pós. " +
  "Retorne APENAS JSON: {\"consideracoes\":[{\"nivel\":\"alto|atencao|info\",\"texto\":\"\"}],\"perguntas\":[\"\"]}. No máximo 6 considerações e 3 perguntas.";

const RX_DOSE = /\b\d+([.,]\d+)?\s*(u|ui|unidades?|ml|mg|cc)\b/i;

/** Limpa a resposta da IA: só os campos esperados, sem doses, sem HTML, tamanho limitado. */
export function lerRevisaoIa(conteudo) {
  let j;
  try {
    j = typeof conteudo === "string" ? JSON.parse(conteudo) : conteudo;
  } catch (_) {
    return { consideracoes: [], perguntas: [] };
  }
  const limpa = (s) => String(s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 280);
  const consideracoes = (Array.isArray(j?.consideracoes) ? j.consideracoes : [])
    .map((c) => ({ nivel: ["alto", "atencao", "info"].includes(c?.nivel) ? c.nivel : "info", texto: limpa(c?.texto) }))
    .filter((c) => c.texto && !RX_DOSE.test(c.texto))
    .slice(0, 6);
  const perguntas = (Array.isArray(j?.perguntas) ? j.perguntas : []).map(limpa).filter((t) => t && !RX_DOSE.test(t)).slice(0, 3);
  return { consideracoes, perguntas };
}
