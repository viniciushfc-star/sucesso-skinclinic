/**
 * Conferência do pedido por foto: regras puras, usadas na tela e no servidor.
 * A leitura diz só o que a IA viu; aqui comparamos com o que foi separado (ou pedido).
 */
const inteiro = (v) => (Number.isInteger(v) && v >= 0 && v <= 9999 ? v : null);
const chaveLote = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Resposta da IA → { foto_boa, problema, itens, extras }. Códigos inventados caem fora. null = não serviu. */
export function limparLeituraFoto(conteudo, itens, outros = []) {
  let r;
  try {
    r = JSON.parse(String(conteudo ?? "").replace(/^\s*```(?:json)?|```\s*$/g, ""));
  } catch (_) {
    return null;
  }
  if (!r || typeof r !== "object" || !Array.isArray(r.itens)) return null;
  if (r.foto_boa === false) {
    return { foto_boa: false, problema: String(r.problema || "").trim().slice(0, 200) || "Tire outra foto, de cima e com mais luz.", itens: [], extras: [] };
  }
  const porCodigo = new Map(r.itens.map((i) => [String(i?.codigo), i]));
  return {
    foto_boa: true,
    problema: null,
    itens: itens.map((p, n) => {
      const i = porCodigo.get(`P${n + 1}`) || {};
      const lotes = (Array.isArray(i.lotes) ? i.lotes : []).map((l) => String(l ?? "").trim().slice(0, 40)).filter((l) => chaveLote(l).length >= 3);
      return { item_id: p.id, visto: inteiro(i.visto), certeza: i.certeza === "alta" ? "alta" : "baixa", lotes: [...new Set(lotes)].slice(0, 10) };
    }),
    extras: (Array.isArray(r.extras) ? r.extras : [])
      .map((x) => {
        const p = outros[Number(/^E(\d+)$/.exec(String(x?.codigo))?.[1]) - 1];
        return { produto_id: p?.id || null, nome: p?.nome || String(x?.nome ?? "").trim().slice(0, 120), visto: inteiro(x?.visto) || 1 };
      })
      .filter((x) => x.nome)
      .slice(0, 30),
  };
}

/**
 * itens:  [{ id, produto_nome, quantidade }]
 * linhas: o que está marcado: [{ item_id | null, produto_id, quantidade, lote }]
 * Item marcado compara com o marcado; ainda em branco, com o pedido.
 * Devolve os pontos para a pessoa olhar. Lista vazia = a foto bate.
 */
export function compararFoto(itens, linhas, leitura) {
  if (!leitura?.foto_boa) return [];
  const pontos = [];
  const lidos = new Map(leitura.itens.map((i) => [i.item_id, i]));
  for (const i of itens || []) {
    const v = lidos.get(i.id);
    const nome = i.produto_nome;
    const minhas = (linhas || []).filter((l) => l.item_id === i.id && Number(l.quantidade) > 0);
    const marcado = minhas.reduce((s, l) => s + Number(l.quantidade), 0);
    const ref = marcado || Number(i.quantidade);
    const base = `${marcado ? "marcado" : "pedido"} ${ref}`;
    const duvida = v?.certeza === "alta" ? "" : " Não tenho certeza.";
    if (!v || v.visto == null) {
      pontos.push({ tipo: "nao_contei", item_id: i.id, texto: `Não consegui contar ${nome} (${base}).` });
    } else if (v.visto === 0) {
      pontos.push({ tipo: "nao_vi", item_id: i.id, texto: `Não vi ${nome} na foto (${base}).${duvida}` });
    } else if (v.visto < ref) {
      pontos.push({ tipo: "falta", item_id: i.id, texto: `Vi só ${v.visto} de ${nome} (${base}).${duvida}` });
    } else if (v.visto > ref) {
      pontos.push({ tipo: "sobra", item_id: i.id, texto: `Vi ${v.visto} de ${nome}, mais do que o ${base}.${duvida}` });
    } else if (duvida) {
      pontos.push({ tipo: "duvida", item_id: i.id, texto: `Parece haver ${v.visto} de ${nome}, mas não tenho certeza.` });
    }
    const marcados = minhas.map((l) => l.lote).filter((l) => chaveLote(l));
    const outros = (v?.lotes || []).filter((l) => !marcados.some((m) => chaveLote(m) === chaveLote(l)));
    if (marcados.length && outros.length) {
      pontos.push({ tipo: "lote", item_id: i.id, texto: `Li o lote ${outros.join(", ")} em ${nome}, mas está marcado ${[...new Set(marcados)].join(", ")}.` });
    }
  }
  const foraMarcado = new Set((linhas || []).filter((l) => !l.item_id && Number(l.quantidade) > 0).map((l) => l.produto_id));
  for (const x of leitura.extras) {
    if (x.produto_id && foraMarcado.has(x.produto_id)) continue;
    pontos.push({ tipo: "errado", item_id: null, texto: `Parece haver ${x.visto} de ${x.nome}, que não está no pedido.` });
  }
  return pontos;
}
