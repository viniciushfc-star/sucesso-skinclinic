/**
 * P2-8 — OCR/XML sugerem; humano confere. Não fecha verdade fiscal.
 */

export function strOrNull(v) {
  const s = String(v ?? "").trim();
  return s && s !== "null" ? s : null;
}

export function numOrNull(v) {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export function dateOrNull(v) {
  const s = String(v ?? "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

const ultimoDiaDoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

/** Validade: aceita AAAA-MM-DD, DD/MM/AAAA e MM/AAAA (vale até o último dia do mês). Data que não existe → null. */
export function validadeOrNull(v) {
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let p = m && [+m[1], +m[2], +m[3]];
  if (!p && (m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) p = [+m[3], +m[2], +m[1]];
  if (!p && (m = s.match(/^(\d{1,2})[/.-](\d{4})$/))) p = [+m[2], +m[1], ultimoDiaDoMes(+m[2], +m[1])];
  if (!p) return null;
  const [ano, mes, dia] = p;
  if (ano < 2000 || ano > 2100 || mes < 1 || mes > 12 || dia < 1 || dia > ultimoDiaDoMes(ano, mes)) return null;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Código de barras (GTIN) com o dígito final certo. "SEM GTIN", zeros e código torto → null. */
export function codigoBarrasOrNull(v) {
  const s = String(v ?? "").replace(/\s/g, "");
  if (!/^(\d{8}|\d{12,14})$/.test(s) || /^0+$/.test(s)) return null;
  const d = [...s].map(Number);
  const dv = d.pop();
  const soma = d.reverse().reduce((t, n, i) => t + n * (i % 2 ? 1 : 3), 0);
  return (10 - (soma % 10)) % 10 === dv ? s : null;
}

const FORMATO_CHAVE = /^\d{6}[0-9A-Z]{12}\d{26}$/;

/** Chave de acesso da nota: 44 posições (o CNPJ pode ter letras desde 2026). */
export function chaveAcessoOrNull(v) {
  const s = String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^NFE/, "");
  return FORMATO_CHAVE.test(s) ? s : null;
}

/** Confere estado, mês, modelo e dígito verificador: serve para achar a chave no meio do texto de uma foto. */
export function chaveConfere(chave) {
  const s = chaveAcessoOrNull(chave);
  if (!s) return false;
  const uf = Number(s.slice(0, 2));
  const mes = Number(s.slice(4, 6));
  if (uf < 11 || uf > 53 || mes < 1 || mes > 12) return false;
  if (!["55", "65"].includes(s.slice(20, 22))) return false;
  let soma = 0;
  for (let i = 42, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += (s.charCodeAt(i) - 48) * peso;
  const resto = soma % 11;
  return (resto < 2 ? 0 : 11 - resto) === Number(s[43]);
}

export function chaveDoTexto(texto) {
  const re = /\d(?:[\s.]?[0-9A-Z]){43}/g;
  const s = String(texto || "").toUpperCase();
  let m;
  while ((m = re.exec(s))) {
    const c = m[0].replace(/[\s.]/g, "");
    if (chaveConfere(c)) return c;
    re.lastIndex = m.index + 1;
  }
  return null;
}

/** CNPJ (14) ou CPF (11), só letras e números. */
export function documentoOrNull(v) {
  const s = String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  return /^(\d{11}|[0-9A-Z]{12}\d{2})$/.test(s) ? s : null;
}

function numeroNotaOrNull(v) {
  return String(v ?? "").replace(/\D/g, "").replace(/^0+/, "") || null;
}

export function normalizeOcrItem(item) {
  const row = item && typeof item === "object" ? item : {};
  const qty = numOrNull(row.quantidade);
  const unit = numOrNull(row.valor_unitario);
  const total = numOrNull(row.valor_total);
  const sugerido = numOrNull(row.fator_sugerido);
  return {
    produto_nome: strOrNull(row.produto_nome || row.xProd || row.nome),
    quantidade: qty != null && qty > 0 ? qty : null,
    valor_unitario: unit,
    valor_total: total,
    lote: strOrNull(row.lote),
    data_validade: validadeOrNull(row.data_validade || row.validade),
    codigo_barras: codigoBarrasOrNull(row.codigo_barras),
    codigo_fornecedor: strOrNull(row.codigo_fornecedor),
    unidade: strOrNull(row.unidade)?.toUpperCase() ?? null,
    fator_sugerido: sugerido != null && sugerido > 1 ? sugerido : null,
    aviso: strOrNull(row.aviso),
  };
}

export function normalizeParsedNota(parsed) {
  const p = parsed && typeof parsed === "object" ? parsed : {};
  const itens = Array.isArray(p.itens) ? p.itens.map(normalizeOcrItem).filter((i) => i.produto_nome) : [];
  const parcelas = (Array.isArray(p.parcelas) ? p.parcelas : [])
    .map((x) => ({ vencimento: validadeOrNull(x?.vencimento), valor: numOrNull(x?.valor) }))
    .filter((x) => x.valor > 0);
  return {
    fornecedor: strOrNull(p.fornecedor),
    fornecedor_doc: documentoOrNull(p.fornecedor_doc),
    numero: numeroNotaOrNull(p.numero),
    chave_acesso: chaveAcessoOrNull(p.chave_acesso),
    data: dateOrNull(p.data),
    valor_total: numOrNull(p.valor_total),
    parcelas,
    itens,
  };
}

/** Foto ou texto colado: a chave só vale se estiver escrita na nota e conferir. Dela saem o CNPJ e o número. */
export function completarPelaChave(nota, texto) {
  const chave = chaveDoTexto(texto);
  if (!chave) return { ...nota, chave_acesso: null };
  return {
    ...nota,
    chave_acesso: chave,
    fornecedor_doc: chave.slice(6, 20),
    numero: numeroNotaOrNull(chave.slice(25, 34)),
  };
}

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decodificar(s) {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (tudo, dec, hex, nome) => {
    const n = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0;
    if (n > 0 && n <= 0x10ffff) return String.fromCodePoint(n);
    return ENTIDADES[String(nome || "").toLowerCase()] ?? tudo;
  });
}

function xmlTag(src, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const m = String(src || "").match(re);
  return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim() : null;
}

const xmlTexto = (src, tag) => {
  const v = xmlTag(src, tag);
  return v == null ? null : decodificar(v);
};

function xmlTags(src, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gi");
  const out = [];
  let m;
  const s = String(src || "");
  while ((m = re.exec(s))) out.push(m[1]);
  return out;
}

const arred = (n, casas) => Math.round(n * 10 ** casas) / 10 ** casas;
const UNIDADE_AVULSA = /^(UN|UND|UNID|UNIDADES?|PC|PCS|PÇ|PÇS|PECA|PEÇA|PAR|PARES|AMP|FR|SER)$/i;

/**
 * Um item com vários lotes vira uma linha por lote. O valor total é dividido
 * pela quantidade e a última linha leva os centavos que sobram.
 */
function linhasPorLote(item, lotes, qTrib) {
  if (!lotes.length) return [item];
  const qtd = item.quantidade;
  if (lotes.length === 1 && (lotes[0].quantidade == null || !(qtd > 0))) {
    return [{ ...item, lote: lotes[0].lote, data_validade: lotes[0].data_validade, quantidade: qtd ?? lotes[0].quantidade }];
  }
  let linhas = lotes.map((l) => ({ ...l }));
  const soma = linhas.reduce((t, l) => t + (l.quantidade || 0), 0);
  const igual = (a, b) => Math.abs(a - b) < 0.0005;
  let aviso = null;
  if (qtd > 0 && !igual(soma, qtd)) {
    if (qTrib > 0 && igual(soma, qTrib)) {
      // Lotes contados em unidades e item em caixas: traz os lotes para a unidade do item.
      linhas = linhas.map((l) => ({ ...l, quantidade: l.quantidade == null ? null : arred((l.quantidade * qtd) / qTrib, 4) }));
    } else {
      aviso = `A nota diz ${qtd} no item, mas os lotes somam ${arred(soma, 4)}. Confira as quantidades.`;
      if (soma < qtd) linhas.push({ lote: null, data_validade: null, quantidade: arred(qtd - soma, 4) });
    }
  }
  const base = linhas.reduce((t, l) => t + (l.quantidade || 0), 0);
  let resto = item.valor_total;
  return linhas.map((l, i) => {
    let total = null;
    if (item.valor_total != null && base > 0) {
      total = i === linhas.length - 1 ? arred(resto, 2) : arred((item.valor_total * (l.quantidade || 0)) / base, 2);
      resto -= total;
    }
    return { ...item, ...l, valor_total: total, aviso };
  });
}

/** NF-e / NFS-e: extrai emitente, chave, número, data, itens, lotes e parcelas. Sem inventar produto. */
export function parseNfeXml(xml) {
  const src = String(xml || "");
  const emitBlock = xmlTag(src, "emit") || "";
  const fornecedor = xmlTexto(emitBlock, "xNome") || xmlTexto(src, "xNome");
  const dh = xmlTag(src, "dhEmi") || xmlTag(src, "dhServico") || xmlTag(src, "dEmi") || "";
  const data = dateOrNull(dh.replace("T", " ").slice(0, 10));
  const dets = xmlTags(src, "det");
  const itens = (dets.length ? dets : xmlTags(src, "prod")).flatMap((block) => {
    const prod = xmlTag(block, "prod") || block;
    const uCom = xmlTexto(prod, "uCom");
    const uTrib = xmlTexto(prod, "uTrib");
    const qTrib = numOrNull(xmlTag(prod, "qTrib"));
    const q = numOrNull(xmlTag(prod, "qCom")) ?? qTrib;
    // "1 CX" vendida e "100 UN" para o imposto: a própria nota diz quantas vêm na caixa.
    const unidadesDiferentes = uCom && uTrib && uCom.toUpperCase() !== uTrib.toUpperCase() && UNIDADE_AVULSA.test(uTrib);
    const razao = unidadesDiferentes && q > 0 && qTrib > 0 ? arred(qTrib / q, 3) : null;
    const item = {
      produto_nome: xmlTexto(prod, "xProd"),
      quantidade: q,
      valor_unitario: numOrNull(xmlTag(prod, "vUnCom") || xmlTag(prod, "vUnTrib")),
      valor_total: numOrNull(xmlTag(prod, "vProd")),
      codigo_barras: xmlTag(prod, "cEAN"),
      codigo_fornecedor: xmlTexto(prod, "cProd"),
      unidade: uCom || uTrib,
      fator_sugerido: razao > 1 && Number.isInteger(razao) ? razao : null,
    };
    const lotes = xmlTags(prod, "rastro").map((r) => ({
      lote: strOrNull(xmlTexto(r, "nLote")),
      data_validade: validadeOrNull(xmlTag(r, "dVal")),
      quantidade: numOrNull(xmlTag(r, "qLote")),
    }));
    return linhasPorLote(item, lotes, qTrib);
  });
  const idNfe = src.match(/<infNFe\b[^>]*\bId\s*=\s*["']([^"']+)["']/i)?.[1];
  return normalizeParsedNota({
    fornecedor,
    fornecedor_doc: xmlTag(emitBlock, "CNPJ") || xmlTag(emitBlock, "CPF"),
    numero: xmlTag(xmlTag(src, "ide") || "", "nNF"),
    chave_acesso: chaveAcessoOrNull(idNfe) || xmlTag(src, "chNFe"),
    data,
    valor_total: xmlTag(xmlTag(src, "total") || "", "vNF"),
    parcelas: xmlTags(xmlTag(src, "cobr") || "", "dup").map((d) => ({ vencimento: xmlTag(d, "dVenc"), valor: xmlTag(d, "vDup") })),
    itens,
  });
}
