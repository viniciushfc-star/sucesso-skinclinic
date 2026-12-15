/**
 * SkinClinic Intelligence (P2-1): prioriza o que merece atenção.
 * IA não dispara WhatsApp nem muda preço. Humano clica e age.
 * Teto anti-spam: 5 cards por coluna.
 */

export const INTEL_MAX_CARDS = 5;

export function scoreInsight({ urgency = 0, impact = 0, actionable = 0 } = {}) {
  const u = clamp01(urgency);
  const i = clamp01(impact);
  const a = clamp01(actionable);
  return Math.round(u * i * a * 1000) / 1000;
}

function clamp01(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x));
}

/**
 * Um card por tema (o de maior score). Depois ordena e corta no teto.
 */
export function prioritizeInsights(insights, limit = INTEL_MAX_CARDS) {
  const list = Array.isArray(insights) ? insights : [];
  const byTheme = new Map();
  for (const raw of list) {
    if (!raw) continue;
    const item = {
      ...raw,
      theme: raw.theme || raw.id || "outro",
      count: Number(raw.count) > 0 ? Number(raw.count) : 1,
      score: Number.isFinite(Number(raw.score)) ? Number(raw.score) : scoreInsight(raw),
    };
    const prev = byTheme.get(item.theme);
    if (!prev) {
      byTheme.set(item.theme, item);
      continue;
    }
    prev.count += item.count;
    if (item.score > prev.score) {
      prev.score = item.score;
      prev.title = item.title;
      prev.reason = item.reason;
      prev.view = item.view;
      prev.action = item.action;
      prev.causa = item.causa;
      prev.impacto = item.impacto;
      prev.fonte = item.fonte;
    }
  }
  return [...byTheme.values()]
    .sort((a, b) => b.score - a.score || String(a.theme).localeCompare(String(b.theme)))
    .slice(0, Math.max(0, limit))
    .map((c) => ({
      ...c,
      action: c.action || "Abrir a tela indicada",
    }));
}

/** Causa → impacto → ação, com fonte. Não inventa número. */
export function montarInsightCausa({
  theme,
  title,
  causa,
  impacto,
  acao,
  fonte,
  view,
  financeiroTab = "",
  urgency = 0,
  impact = 0,
  actionable = 0,
  count = 1,
} = {}) {
  const action = acao || "Abrir a tela indicada";
  const causaTxt = String(causa || "").trim();
  const impactoTxt = String(impacto || "").trim();
  const fonteTxt = String(fonte || "").trim();
  const reason = [causaTxt, impactoTxt ? `Impacto: ${impactoTxt}` : "", fonteTxt ? `Fonte: ${fonteTxt}` : ""]
    .filter(Boolean)
    .join(" ");
  return {
    theme,
    title,
    causa: causaTxt,
    impacto: impactoTxt,
    fonte: fonteTxt,
    action,
    view: view || "dashboard",
    ...(financeiroTab ? { financeiroTab } : {}),
    urgency,
    impact,
    actionable,
    count,
    reason,
    score: scoreInsight({ urgency, impact, actionable }),
  };
}

export function buildAttentionInsights({
  atrasos = 0,
  contasVencidas = 0,
  analisesPendentes = 0,
  inativos = 0,
  produtosRisco = 0,
  margemLinha = "",
  contratosAssinados = [],
  contratosAguardando = [],
  recadosPortal = { irritou: [], pedidos: [], outros: [] },
  estoquePendencias = { parecidos: 0, semValidade: 0 },
  receberAtrasado = { valor: 0, parcelas: 0, pacientes: [] },
} = {}) {
  const out = [];
  if (atrasos > 0) {
    out.push(
      montarInsightCausa({
        theme: "atraso",
        title: atrasos === 1 ? "1 atendimento em atraso" : `${atrasos} atendimentos em atraso`,
        causa: "O horário da agenda de hoje já passou e ainda não houve confirmação ou baixa.",
        impacto: "Sala e profissional ficam ociosos; o previsto do dia não vira recebido.",
        acao: "Abrir a agenda de hoje",
        fonte: "agenda de hoje",
        view: "agenda",
        urgency: 1,
        impact: 0.75,
        actionable: 1,
        count: atrasos,
      })
    );
  }
  if (contasVencidas > 0) {
    out.push(
      montarInsightCausa({
        theme: "contas",
        title: contasVencidas === 1 ? "1 conta vencida" : `${contasVencidas} contas vencidas`,
        causa: "Há conta a pagar com vencimento até hoje e status em aberto.",
        impacto: "Saída em atraso. O sistema não paga sozinho.",
        acao: "Abrir contas a pagar",
        fonte: "contas a pagar",
        view: "financeiro",
        urgency: 0.9,
        impact: 0.8,
        actionable: 1,
        count: contasVencidas,
      })
    );
  }
  const nAtr = Number(receberAtrasado?.parcelas) || 0;
  if (nAtr > 0) {
    const primeiros = (receberAtrasado.pacientes || []).map((c) => String(c.nome || "").trim().split(/\s+/)[0]).filter(Boolean);
    const quem = primeiros.length > 3 ? `${primeiros.slice(0, 3).join(", ")} e mais ${primeiros.length - 3}` : primeiros.join(", ");
    const valorTxt = "R$ " + Number(receberAtrasado.valor || 0).toFixed(2).replace(".", ",");
    out.push(
      montarInsightCausa({
        theme: "receber_atrasado",
        title: `${valorTxt} a receber em atraso`,
        causa: `${nAtr === 1 ? "1 parcela venceu" : `${nAtr} parcelas venceram`} e não teve baixa${quem ? `: ${quem}` : ""}.`,
        impacto: "Dinheiro da clínica parado com pacientes; quanto mais tempo, mais difícil receber.",
        acao: "Cobrar com mensagem pronta",
        fonte: "contas a receber",
        view: "financeiro",
        financeiroTab: "receber",
        urgency: 0.85,
        impact: 0.8,
        actionable: 1,
        count: nAtr,
      })
    );
  }
  if (analisesPendentes > 0) {
    out.push(
      montarInsightCausa({
        theme: "pele",
        title:
          analisesPendentes === 1
            ? "1 análise de pele aguardando validação"
            : `${analisesPendentes} análises de pele aguardando validação`,
        causa: "O paciente enviou fotos/respostas no portal e o status ainda é pendente de validação.",
        impacto: "Sem olho clínico, a devolutiva não aparece no portal.",
        acao: "Validar a análise de pele",
        fonte: "análises com status pendente",
        view: "analise-pele",
        urgency: 0.55,
        impact: 0.45,
        actionable: 1,
        count: analisesPendentes,
      })
    );
  }
  const nomesCurtos = (lista) => {
    const nomes = lista.map((c) => String(c.nome || "").trim().split(/\s+/)[0]).filter(Boolean);
    return nomes.length > 3 ? `${nomes.slice(0, 3).join(", ")} e mais ${nomes.length - 3}` : nomes.join(", ");
  };
  if (contratosAguardando.length > 0) {
    const n = contratosAguardando.length;
    out.push(
      montarInsightCausa({
        theme: "contrato",
        title: n === 1 ? `Contrato sem assinatura há 3 dias ou mais: ${nomesCurtos(contratosAguardando)}` : `${n} contratos sem assinatura há 3 dias ou mais`,
        causa: n === 1 ? "O link foi enviado e a paciente ainda não assinou." : `Pacientes: ${nomesCurtos(contratosAguardando)}.`,
        impacto: "Procedimento sem contrato assinado fica sem respaldo.",
        acao: "Lembrar a paciente pela ficha",
        fonte: "contratos com status enviado",
        view: "clientes",
        urgency: 0.5,
        impact: 0.5,
        actionable: 1,
        count: n,
      })
    );
  }
  // Recados do portal (últimos 3 dias): pele irritada vem antes de tudo.
  const irritou = recadosPortal?.irritou || [];
  const pedidos = recadosPortal?.pedidos || [];
  const outros = recadosPortal?.outros || [];
  if (irritou.length > 0) {
    const n = irritou.length;
    out.push(
      montarInsightCausa({
        theme: "portal_irritou",
        title: n === 1 ? `Pele irritou com a rotina: ${nomesCurtos(irritou)}` : `${n} pacientes com a pele irritada pela rotina`,
        causa: n === 1 ? irritou[0].texto : `Pacientes: ${nomesCurtos(irritou)}.`,
        impacto: "A paciente foi orientada a parar o passo que irritou e espera a orientação da clínica.",
        acao: "Abrir a ficha e responder",
        fonte: "retorno da rotina pelo portal",
        view: "clientes",
        urgency: 1,
        impact: 0.8,
        actionable: 1,
        count: n,
      })
    );
  }
  if (pedidos.length > 0) {
    const n = pedidos.length;
    out.push(
      montarInsightCausa({
        theme: "portal_pedido",
        title: n === 1 ? `Pedido de produto: ${nomesCurtos(pedidos)}` : `${n} pedidos de produto pelo portal`,
        causa: n === 1 ? pedidos[0].texto : `Pacientes: ${nomesCurtos(pedidos)}.`,
        impacto: "Venda pronta: a paciente espera o valor e como receber.",
        acao: "Responder pelo WhatsApp",
        fonte: "pedido pelo portal",
        view: "clientes",
        urgency: 0.6,
        impact: 0.5,
        actionable: 1,
        count: n,
      })
    );
  }
  if (outros.length > 0) {
    const n = outros.length;
    out.push(
      montarInsightCausa({
        theme: "portal_recado",
        title: n === 1 ? `Recado pelo portal: ${nomesCurtos(outros)}` : `${n} recados pelo portal`,
        causa: n === 1 ? (outros[0].texto || "Mensagem sem texto.") : `Pacientes: ${nomesCurtos(outros)}.`,
        impacto: "Fica na linha do tempo da ficha (filtro Portal).",
        acao: "Ver na ficha da paciente",
        fonte: "recados pelo portal",
        view: "clientes",
        urgency: 0.4,
        impact: 0.3,
        actionable: 0.8,
        count: n,
      })
    );
  }
  // Pendências do estoque: validade/lote faltando e produtos que podem ser o mesmo.
  const nVal = Number(estoquePendencias?.semValidade) || 0;
  const nPar = Number(estoquePendencias?.parecidos) || 0;
  if (nVal + nPar > 0) {
    const partes = [];
    if (nVal) partes.push(nVal === 1 ? "1 entrada sem validade ou lote" : `${nVal} entradas sem validade ou lote`);
    if (nPar) partes.push(nPar === 1 ? "1 par de produtos que pode ser o mesmo" : `${nPar} pares de produtos que podem ser o mesmo`);
    out.push(
      montarInsightCausa({
        theme: "estoque_pendencias",
        title: `Estoque: ${nVal + nPar} pendência${nVal + nPar > 1 ? "s" : ""} para conferir`,
        causa: partes.join(" e ") + ".",
        impacto: "Sem validade e lote, o vencimento não avisa; produto em dobro bagunça o saldo.",
        acao: "Abrir o estoque",
        fonte: "entradas e cadastro do estoque",
        view: "estoque",
        urgency: 0.5,
        impact: 0.45,
        actionable: 1,
        count: nVal + nPar,
      })
    );
  }
  if (contratosAssinados.length > 0) {
    const n = contratosAssinados.length;
    out.push(
      montarInsightCausa({
        theme: "contrato",
        title: n === 1 ? `Contrato assinado: ${nomesCurtos(contratosAssinados)}` : `${n} contratos assinados nas últimas 48 horas`,
        causa: n === 1 ? "A paciente assinou pelo portal nas últimas 48 horas." : `Pacientes: ${nomesCurtos(contratosAssinados)}.`,
        impacto: "A cópia assinada já está na ficha, com as provas.",
        acao: "Ver na ficha da paciente",
        fonte: "contratos assinados pelo portal",
        view: "clientes",
        urgency: 0.25,
        impact: 0.3,
        actionable: 0.6,
        count: n,
      })
    );
  }
  if (produtosRisco > 0) {
    out.push(
      montarInsightCausa({
        theme: "margem",
        title:
          produtosRisco === 1
            ? "1 produto com custo em alta"
            : `${produtosRisco} produtos com custo em alta`,
        causa: "Auditoria registrou aumento de custo de insumo nos últimos 30 dias.",
        impacto: margemLinha
          ? `${margemLinha} O sistema não altera preço.`
          : "Margem do procedimento aperta. O sistema não altera preço.",
        acao: "Revisar o procedimento",
        fonte: "auditoria estoque.custo_aumentou",
        view: "procedimento",
        urgency: 0.4,
        impact: 0.9,
        actionable: 0.85,
        count: produtosRisco,
      })
    );
  }
  if (inativos > 0) {
    out.push(
      montarInsightCausa({
        theme: "inativos",
        title: inativos === 1 ? "1 pessoa sem retorno recente" : `${inativos} pessoas sem retorno recente`,
        causa: "Cadastro sem visita há 90 dias ou mais.",
        impacto: "Risco de perda de ritmo. Sem disparo automático.",
        acao: "Abrir Chamar de volta (um clique)",
        fonte: "Chamar de volta: sem visita há 90 dias ou mais",
        view: "chamar-de-volta",
        urgency: 0.35,
        impact: 0.5,
        actionable: 0.7,
        count: inativos,
      })
    );
  }
  return prioritizeInsights(out);
}

export function buildOpportunityInsights({ espera = 0, radar = 0, lucroHora = null } = {}) {
  const out = [];
  if (espera > 0) {
    out.push(
      montarInsightCausa({
        theme: "espera",
        title: espera === 1 ? "1 pessoa na lista de espera" : `${espera} pessoas na lista de espera`,
        causa: "Há pedido aberto na lista de espera da clínica.",
        impacto: "Horário vago pode ser oferecido. Intelligence não preenche sozinha.",
        acao: "Encaixar na agenda ou avisar na espera",
        fonte: "lista de espera aberta",
        view: "chamar-de-volta",
        urgency: 0.5,
        impact: 0.65,
        actionable: 1,
        count: espera,
      })
    );
  }
  if (radar > 0) {
    out.push(
      montarInsightCausa({
        theme: "radar",
        title: radar === 1 ? "1 pessoa no radar de retorno" : `${radar} pessoas no radar de retorno`,
        causa: "Pacote, segunda sessão, ritmo ou falta de próximo horário no radar.",
        impacto: "Retorno atrasado. Mensagem só se você clicar.",
        acao: "Abrir Chamar de volta (um clique)",
        fonte: "radar de retorno",
        view: "chamar-de-volta",
        urgency: 0.45,
        impact: 0.7,
        actionable: 1,
        count: radar,
      })
    );
  }
  if (lucroHora && lucroHora.theme) {
    out.push(lucroHora);
  }
  return prioritizeInsights(out.map((i) => ({ ...i, score: Number.isFinite(Number(i.score)) ? Number(i.score) : scoreInsight(i) })));
}
