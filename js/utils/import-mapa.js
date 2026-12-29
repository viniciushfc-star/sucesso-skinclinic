/**
 * Mapa de colunas da planilha → campos do SkinClinic.
 * Humano confirma. Sem IA, sem WhatsApp, sem gravar na leitura.
 */

export function normalizarCabecalho(h) {
  return String(h ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\w]+/g, "_")
    .replace(/^_|_$/g, "");
}

export function detectarSeparador(primeiraLinha) {
  const line = String(primeiraLinha || "");
  const tabs = (line.match(/\t/g) || []).length;
  const semi = (line.match(/;/g) || []).length;
  const comma = (line.match(/,/g) || []).length;
  if (tabs >= semi && tabs >= comma && tabs > 0) return "\t";
  if (semi >= comma && semi > 0) return ";";
  if (comma > 0) return ",";
  return ";";
}

/** Campos que o lote entende, por tipo. */
export function camposDestino(tipo) {
  const t = String(tipo || "clientes");
  if (t === "procedimentos") {
    return [
      { id: "nome", label: "Nome do procedimento", required: true, aliases: ["nome", "name", "procedimento", "servico", "tratamento"] },
      { id: "descricao", label: "Descrição", required: false, aliases: ["descricao", "description", "obs"] },
      { id: "duracao_minutos", label: "Duração (min)", required: false, aliases: ["duracao_minutos", "duration_minutes", "duracao", "minutos", "tempo"] },
      { id: "valor_cobrado", label: "Preço cobrado", required: false, aliases: ["valor_cobrado", "valor", "preco", "preco_venda", "price"] },
      { id: "custo_material_estimado", label: "Custo material", required: false, aliases: ["custo_material_estimado", "custo_material", "custo"] },
      { id: "margem_minima_desejada", label: "Margem mínima (%)", required: false, aliases: ["margem_minima_desejada", "margem_minima", "margem"] },
      { id: "codigo", label: "Código", required: false, aliases: ["codigo", "cod"] },
      { id: "tipo_procedimento", label: "Tipo", required: false, aliases: ["tipo_procedimento", "tipo"] },
    ];
  }
  if (t === "estoque") {
    return [
      { id: "produto", label: "Produto", required: true, aliases: ["produto", "nome", "nome_do_produto", "produto_nome", "item", "material", "mercadoria", "descricao", "descricao_do_produto"] },
      { id: "quantidade", label: "Quantidade atual", required: false, aliases: ["quantidade", "quantidade_atual", "qtd", "qtde", "qtd_atual", "saldo", "saldo_atual", "estoque", "estoque_atual", "em_estoque"] },
      { id: "lote", label: "Lote", required: false, aliases: ["lote", "numero_do_lote", "n_lote", "batch"] },
      { id: "validade", label: "Validade", required: false, aliases: ["validade", "data_validade", "data_de_validade", "vencimento", "vence_em"] },
      { id: "custo", label: "Custo por unidade", required: false, aliases: ["custo", "custo_unitario", "preco_de_custo", "preco_custo", "valor_de_custo", "valor_custo", "custo_pago", "preco_de_compra", "preco_compra", "valor_unitario"] },
      { id: "preco_cliente", label: "Preço para paciente", required: false, aliases: ["preco_cliente", "preco_para_paciente", "preco_paciente", "preco_de_venda", "preco_venda", "valor_de_venda", "valor_venda", "venda", "preco"] },
      { id: "preco_profissional", label: "Preço para profissional", required: false, aliases: ["preco_profissional", "preco_para_profissional", "preco_revenda", "revenda", "atacado"] },
      { id: "unidade", label: "Unidade (caixa, ml…)", required: false, aliases: ["unidade", "unidade_de_medida", "un", "und", "medida"] },
      { id: "quantidade_minima", label: "Quantidade mínima", required: false, aliases: ["quantidade_minima", "qtd_minima", "qtde_minima", "estoque_minimo", "minimo", "ponto_de_pedido"] },
      { id: "fornecedor", label: "Fornecedor", required: false, aliases: ["fornecedor", "distribuidor"] },
    ];
  }
  if (t === "financeiro" || t === "custo_fixo") {
    return [
      { id: "data", label: "Data", required: true, aliases: ["data", "date", "dt", "competencia"] },
      { id: "valor", label: "Valor", required: true, aliases: ["valor", "value", "quantia", "rs"] },
      { id: "tipo", label: "Tipo (entrada/saída)", required: false, aliases: ["tipo", "type", "natureza"] },
      { id: "descricao", label: "Descrição", required: false, aliases: ["descricao", "historico", "desc", "memo", "lancamento"] },
      { id: "categoria_saida", label: "Categoria", required: false, aliases: ["categoria_saida", "categoria", "category"] },
      { id: "conta_origem", label: "Conta", required: false, aliases: ["conta_origem", "conta", "banco"] },
    ];
  }
  if (t === "agenda") {
    return [
      { id: "data", label: "Data", required: true, aliases: ["data", "date", "dia"] },
      { id: "hora", label: "Hora", required: true, aliases: ["hora", "horario", "time", "inicio"] },
      { id: "cliente", label: "Paciente", required: false, aliases: ["cliente", "client", "nome_cliente", "paciente", "nome"] },
      { id: "telefone", label: "Telefone da paciente", required: false, aliases: ["telefone", "celular", "whatsapp", "phone", "fone", "contato"] },
      { id: "procedimento", label: "Procedimento", required: false, aliases: ["procedimento", "procedure", "servico", "tratamento"] },
      { id: "duracao_minutos", label: "Duração (min)", required: false, aliases: ["duracao_minutos", "duration", "duracao"] },
    ];
  }
  return [
    { id: "nome", label: "Nome", required: true, aliases: ["nome", "name", "cliente", "paciente", "nome_completo", "full_name"] },
    { id: "telefone", label: "Telefone / WhatsApp", required: false, aliases: ["telefone", "phone", "celular", "whatsapp", "tel", "fone", "contato"] },
    { id: "email", label: "E-mail", required: false, aliases: ["email", "e_mail", "mail"] },
    { id: "cpf", label: "CPF", required: false, aliases: ["cpf", "documento"] },
    { id: "data_nascimento", label: "Nascimento", required: false, aliases: ["data_nascimento", "nascimento", "birth_date", "aniversario"] },
    { id: "sexo", label: "Sexo", required: false, aliases: ["sexo", "genero"] },
    { id: "observacoes", label: "Observações", required: false, aliases: ["observacoes", "notes", "obs", "anotacao"] },
  ];
}

/** O cabeçalho começa uma palavra com o apelido? "telefone_1" sim; "media" não vira "dia". */
const contemPalavra = (frase, palavra) => palavra.length >= 3 && `_${frase}`.includes(`_${palavra}`);

/**
 * Nome igual vence; depois o apelido mais específico ("estoque_minimo" ganha de "estoque").
 * Cada coluna da planilha vai para um campo só.
 */
export function sugerirMapa(headers, tipo) {
  const campos = camposDestino(tipo);
  const pares = [];
  campos.forEach((c, ordem) => {
    for (const raw of headers || []) {
      const n = normalizarCabecalho(raw);
      let pontos = 0;
      c.aliases.forEach((a, i) => {
        if (n === a) pontos = Math.max(pontos, 1000 - i);
        else if (contemPalavra(n, a)) pontos = Math.max(pontos, a.length);
        else if (contemPalavra(a, n)) pontos = Math.max(pontos, n.length - 0.5);
      });
      if (pontos) pares.push({ id: c.id, raw, pontos, ordem });
    }
  });
  pares.sort((x, y) => y.pontos - x.pontos || x.ordem - y.ordem);
  const mapa = Object.fromEntries(campos.map((c) => [c.id, ""]));
  const usadas = new Set();
  for (const p of pares) {
    if (mapa[p.id] || usadas.has(p.raw)) continue;
    mapa[p.id] = p.raw;
    usadas.add(p.raw);
  }
  return mapa;
}

export function faltandoObrigatorios(mapa, tipo) {
  return camposDestino(tipo)
    .filter((c) => c.required && !String(mapa?.[c.id] || "").trim())
    .map((c) => c.label);
}

export function aplicarMapa(rowsBrutas, mapa) {
  const m = mapa || {};
  return (rowsBrutas || []).map((row) => {
    const out = {};
    for (const dest of Object.keys(m)) {
      const src = m[dest];
      if (!src) continue;
      out[dest] = row[src] ?? row[normalizarCabecalho(src)] ?? "";
    }
    return out;
  });
}

/**
 * Separa em linhas e células respeitando aspas: o texto entre aspas pode ter
 * ponto e vírgula e quebra de linha (observações exportadas de outros sistemas).
 */
function lerCelulas(texto, sep) {
  const linhas = [];
  let linha = [];
  let cel = "";
  let aspas = false;
  let tinhaAspas = false;
  const fechaCel = () => {
    let v = tinhaAspas ? cel : cel.trim();
    // Apóstrofo que protege de fórmula no Excel ("'+55 11…").
    if (/^'[=+@-]/.test(v)) v = v.slice(1);
    linha.push(v.trim());
    cel = "";
    tinhaAspas = false;
  };
  const fechaLinha = () => {
    fechaCel();
    if (linha.some((c) => c !== "")) linhas.push(linha);
    linha = [];
  };
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aspas) {
      if (ch !== '"') cel += ch;
      else if (texto[i + 1] === '"') { cel += '"'; i++; }
      else aspas = false;
    } else if (ch === '"' && !cel.trim() && !tinhaAspas) {
      cel = "";
      aspas = true;
      tinhaAspas = true;
    } else if (ch === sep) fechaCel();
    else if (ch === "\n") fechaLinha();
    else if (ch !== "\r") cel += ch;
  }
  // Aspas que nunca fecham (ex.: 5" no meio do texto): relê sem tratar aspas.
  if (aspas) return texto.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, "").trim()));
  fechaLinha();
  return linhas;
}

/** Cabeçalho vazio ou repetido ganha nome próprio, para nenhuma coluna sumir nem trocar de lugar. */
export function nomesDeColunas(celulas) {
  const lista = [...(celulas || [])].map((h) => String(h ?? "").trim());
  while (lista.length && !lista[lista.length - 1]) lista.pop();
  const vistos = new Set();
  return lista.map((h, i) => {
    const base = h || `coluna_${i + 1}`;
    let nome = base;
    for (let n = 2; vistos.has(nome); n++) nome = `${base} (${n})`;
    vistos.add(nome);
    return nome;
  });
}

/**
 * CSV, planilha colada do Excel/Sheets (tab) ou ; ,
 * Não grava. Primeira linha = cabeçalho original.
 */
export function parsePlanilhaTexto(texto) {
  const limpo = String(texto || "").replace(/^\uFEFF/, "").replace(/^\s*\n/, "");
  const sep = detectarSeparador(limpo.split(/\r?\n/, 1)[0]);
  const linhas = lerCelulas(limpo, sep);
  const headers = nomesDeColunas(linhas[0]);
  if (!headers.length) return { headers: [], rows: [], sep };
  const rows = linhas.slice(1).map((cels) => Object.fromEntries(headers.map((h, j) => [h, cels[j] ?? ""])));
  return { headers, rows, sep };
}

/** Arquivo de texto → string. O Excel no Brasil costuma salvar CSV em Windows-1252: "João" não pode virar "Jo�o". */
export function decodificarTexto(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch (_) {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

export function htmlMapaColunas(tipo, headers, mapa) {
  const campos = camposDestino(tipo);
  const m = mapa || sugerirMapa(headers, tipo);
  const linhas = campos
    .map((c) => {
      const sel = m[c.id] || "";
      const req = c.required ? " *" : "";
      const opts = (headers || [])
        .map((h) => `<option value="${escapeAttr(h)}"${h === sel ? " selected" : ""}>${escapeHtml(h)}</option>`)
        .join("");
      return `<label class="import-mapa-row">
        <span>${escapeHtml(c.label)}${req}</span>
        <select data-dest="${escapeAttr(c.id)}" aria-label="${escapeAttr(c.label)}">
          <option value="">— ignorar —</option>
          ${opts}
        </select>
      </label>`;
    })
    .join("");
  return `<div class="import-mapa" id="importMapa">
    <p class="import-mapa-title">Esta coluna da planilha é…</p>
    <p class="view-hint">Confira o mapa. Nada grava até Importar. WhatsApp não sai daqui.</p>
    ${linhas}
  </div>`;
}

export function lerMapaDoDom(root) {
  const mapa = {};
  (root?.querySelectorAll("select[data-dest]") || []).forEach((el) => {
    mapa[el.dataset.dest] = el.value || "";
  });
  return mapa;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s);
}
