/**
 * Rotina de skincare no portal: a paciente conta como está indo e pede produtos.
 * Tudo vira recado na ficha (client_events, pelo report_client_event) e aviso no Hoje.
 * Nada é vendido nem cobrado pelo app: a clínica responde pelo canal de sempre.
 */

export const TIPO_RETORNO_ROTINA = "Retorno da rotina";
export const TIPO_PEDIDO_PRODUTO = "Pedido de produto";
export const TIPO_MENSAGEM = "Mensagem";

export const RETORNO_OPCOES = [
  { valor: "bem", rotulo: "Está indo bem" },
  { valor: "irritou", rotulo: "Ardeu, coçou ou irritou" },
  { valor: "dificil", rotulo: "Não estou conseguindo seguir" },
];

/** Texto que a clínica lê na ficha. */
export function descricaoRetorno({ opcao, texto = "" } = {}) {
  const o = RETORNO_OPCOES.find((x) => x.valor === opcao);
  if (!o) return "";
  const extra = String(texto || "").trim();
  return extra ? `${o.rotulo}. ${extra}` : `${o.rotulo}.`;
}

/** Orientação imediata quando a pele reage (enquanto a clínica não responde). */
export function orientacaoRetorno(opcao) {
  if (opcao === "irritou") {
    return "Pare o passo que irritou e lave o rosto só com água. A clínica foi avisada e vai orientar você.";
  }
  if (opcao === "dificil") return "Tudo bem. A clínica foi avisada e pode simplificar sua rotina.";
  if (opcao === "bem") return "Que bom! A clínica recebeu seu retorno.";
  return "";
}

export function descricaoPedido({ itens = [], texto = "" } = {}) {
  const lista = (itens || []).map((i) => String(i || "").trim()).filter(Boolean);
  const extra = String(texto || "").trim();
  if (!lista.length && !extra) return "";
  const partes = [];
  if (lista.length) partes.push(`Quer comprar: ${lista.join("; ")}.`);
  if (extra) partes.push(extra);
  return partes.join(" ");
}

/** Link do WhatsApp da clínica com a mensagem pronta (Brasil: acrescenta 55). */
export function linkWhatsappClinica(telefone, texto = "") {
  let d = String(telefone || "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  if (d.length < 12) return "";
  return `https://wa.me/${d}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
}

/**
 * Recados recentes do portal agrupados para o Hoje.
 * eventos: [{ event_type, description, created_by_client, clients: { name } }]
 */
export function agruparRecadosPortal(eventos = []) {
  const out = { irritou: [], pedidos: [], outros: [] };
  for (const e of eventos || []) {
    if (!e?.created_by_client) continue;
    const nome = e.clients?.name || e.nome || "Paciente";
    const item = { nome, texto: String(e.description || "") };
    if (e.event_type === TIPO_RETORNO_ROTINA && /^Ardeu, coçou ou irritou/.test(item.texto)) out.irritou.push(item);
    else if (e.event_type === TIPO_PEDIDO_PRODUTO) out.pedidos.push(item);
    else out.outros.push(item);
  }
  return out;
}
