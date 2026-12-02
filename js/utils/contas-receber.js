/**
 * Contas a receber: dividir uma venda em parcelas, saber o que está vencido
 * e quanto da clínica está parado com pacientes (inadimplência).
 * Funções puras (sem banco), usadas pela tela e pelos testes.
 */

/** "2026-01-31" + 1 mês → "2026-02-28" (fica no último dia quando o mês é menor). */
export function somarMeses(iso, meses) {
  const [a, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  if (!a || !m || !d) return null;
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return alvo.toISOString().slice(0, 10);
}

/**
 * Divide o total em parcelas mensais. Os centavos que sobram vão na 1ª parcela,
 * para a soma bater exatamente com o total.
 * @returns {{ parcela_num:number, parcelas_total:number, valor:number, vencimento:string }[]}
 */
export function dividirEmParcelas({ total, parcelas, primeiroVencimento }) {
  const n = Math.floor(Number(parcelas));
  const centavos = Math.round(Number(total) * 100);
  if (!(n >= 1 && n <= 48)) throw new Error("Escolha de 1 a 48 parcelas.");
  if (!(centavos > 0)) throw new Error("Informe o valor total.");
  if (centavos < n) throw new Error("Valor pequeno demais para tantas parcelas.");
  if (!somarMeses(primeiroVencimento, 0)) throw new Error("Informe o 1º vencimento.");
  const base = Math.floor(centavos / n);
  const sobra = centavos - base * n;
  return Array.from({ length: n }, (_, i) => ({
    parcela_num: i + 1,
    parcelas_total: n,
    valor: (base + (i === 0 ? sobra : 0)) / 100,
    vencimento: somarMeses(primeiroVencimento, i),
  }));
}

function diasEntre(deIso, ateIso) {
  const de = Date.parse(String(deIso).slice(0, 10) + "T00:00:00Z");
  const ate = Date.parse(String(ateIso).slice(0, 10) + "T00:00:00Z");
  return Math.round((ate - de) / 86400000);
}

/**
 * Situação de uma parcela no dia de hoje.
 * @returns {{ chave: "paga"|"cancelada"|"vencida"|"vence_hoje"|"a_vencer", diasAtraso:number, texto:string }}
 */
export function situacaoParcela(p, hoje) {
  if (p?.status === "pago") return { chave: "paga", diasAtraso: 0, texto: "Paga" };
  if (p?.status === "cancelado") return { chave: "cancelada", diasAtraso: 0, texto: "Cancelada" };
  const d = diasEntre(p?.vencimento, hoje);
  if (d > 0) return { chave: "vencida", diasAtraso: d, texto: d === 1 ? "Venceu ontem" : `Vencida há ${d} dias` };
  if (d === 0) return { chave: "vence_hoje", diasAtraso: 0, texto: "Vence hoje" };
  return { chave: "a_vencer", diasAtraso: 0, texto: -d === 1 ? "Vence amanhã" : `Vence em ${-d} dias` };
}

const r2 = (n) => Math.round(n * 100) / 100;

/**
 * Totais da tela "A receber".
 * inadimplencia = vencido em aberto ÷ tudo que já venceu (pago ou não), sem as canceladas.
 */
export function resumoReceber(lista, hoje) {
  let aVencer = 0;
  let venceHoje = 0;
  let vencido = 0;
  let recebidoMes = 0;
  let jaVenceu = 0;
  const mes = String(hoje).slice(0, 7);
  const devedores = new Map();
  for (const p of lista || []) {
    const s = situacaoParcela(p, hoje);
    const valor = Number(p.valor) || 0;
    if (s.chave === "paga") {
      if (String(p.pago_em || "").slice(0, 7) === mes) recebidoMes += Number(p.valor_pago ?? valor) || 0;
      if (diasEntre(p.vencimento, hoje) >= 0) jaVenceu += valor;
    } else if (s.chave === "vencida") {
      vencido += valor;
      jaVenceu += valor;
      const k = p.client_id || p.cliente_nome || "sem-paciente";
      const d = devedores.get(k) || { client_id: p.client_id || null, nome: p.cliente_nome || "Sem paciente", valor: 0, parcelas: 0, maiorAtraso: 0 };
      d.valor += valor;
      d.parcelas += 1;
      d.maiorAtraso = Math.max(d.maiorAtraso, s.diasAtraso);
      devedores.set(k, d);
    } else if (s.chave === "vence_hoje") {
      venceHoje += valor;
      jaVenceu += valor;
    } else if (s.chave === "a_vencer") {
      aVencer += valor;
    }
  }
  return {
    aVencer: r2(aVencer),
    venceHoje: r2(venceHoje),
    vencido: r2(vencido),
    recebidoMes: r2(recebidoMes),
    inadimplenciaPct: jaVenceu > 0 ? Math.round((vencido / jaVenceu) * 1000) / 10 : 0,
    devedores: [...devedores.values()].map((d) => ({ ...d, valor: r2(d.valor) })).sort((a, b) => b.maiorAtraso - a.maiorAtraso || b.valor - a.valor),
  };
}

const brl = (n) => "R$ " + Number(n || 0).toFixed(2).replace(".", ",");
const dataBr = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join("/");

/** Mensagem pronta de cobrança, gentil, para mandar pelo WhatsApp da clínica. */
export function textoCobranca({ nome, clinica, parcelas = [], pix = "" }) {
  const primeiro = String(nome || "").trim().split(/\s+/)[0] || "";
  const linhas = parcelas.map((p) => `• ${p.parcelas_total > 1 ? `Parcela ${p.parcela_num}/${p.parcelas_total}` : p.descricao || "Pagamento"}: ${brl(p.valor)} (venceu em ${dataBr(p.vencimento)})`);
  const total = parcelas.reduce((s, p) => s + (Number(p.valor) || 0), 0);
  return [
    `Oi${primeiro ? `, ${primeiro}` : ""}! Aqui é da ${clinica || "clínica"}.`,
    parcelas.length > 1 ? "Passando para lembrar destes pagamentos em aberto:" : "Passando para lembrar deste pagamento em aberto:",
    ...linhas,
    parcelas.length > 1 ? `Total: ${brl(total)}.` : "",
    pix ? `Se preferir, pode pagar pelo Pix: ${pix}` : "",
    "Se já pagou, é só me avisar que eu dou baixa. Obrigada!",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Link wa.me com o texto pronto. Sem telefone válido devolve "". */
export function linkWhatsappCobranca(telefone, texto) {
  let tel = String(telefone || "").replace(/\D/g, "");
  if (tel.length === 10 || tel.length === 11) tel = "55" + tel;
  if (tel.length < 12) return "";
  return `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
}
