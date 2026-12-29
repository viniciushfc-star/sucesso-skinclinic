import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { lerTodas } from "../core/paginas.js";
import { signedStorageUrl } from "../core/storage-url.js";
import { custoUnitarioComFrete } from "../utils/estoque-revenda.js";
import { isUnknownColumnError, stripUnknownColumn } from "../utils/supabase-unknown-col.js";
import { userFacingError } from "../core/errors.js";
import { normalizePosse, marcaRepresentada } from "../utils/produto-posse.js";
import { chaveProduto } from "../utils/estoque-chave.js";
import { acharPorNomeOuApelido, classificarNomeEntrada, entradasSemValidadeOuLote, paresParaConferir } from "../utils/produto-parecido.js";

function missingTable(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  return code === "42P01" || code === "PGRST205" || /estoque_produtos|does not exist|schema cache/i.test(msg);
}

function orgIdOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

function money(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function throwProdutoWrite(error) {
  if (missingTable(error)) {
    throw new Error("Rode o SQL supabase-estoque-portfolio-colar.sql no Supabase para cadastrar o portfólio.");
  }
  const code = String(error?.code || "");
  if (code === "PGRST116") {
    throw new Error("Não foi possível salvar o produto. Confira se você pertence a esta clínica.");
  }
  throw new Error(userFacingError(error, "Não foi possível salvar o produto."));
}

async function writeCatalogo(kind, row, filter) {
  const orgId = row.org_id;
  const attempt = async (payload) => {
    if (kind === "insert") {
      return supabase.from("estoque_produtos").insert(payload).select().single();
    }
    let q = supabase.from("estoque_produtos").update(payload).eq("org_id", orgId);
    if (filter?.id) q = q.eq("id", filter.id);
    return q.select().single();
  };
  let payload = { ...row };
  let data;
  let error;
  for (let i = 0; i < 16; i++) {
    ({ data, error } = await attempt(payload));
    if (!error) return { data, error };
    if (missingTable(error)) return { data, error };
    const next = stripUnknownColumn(payload, error, { immutable: ["id", "org_id", "nome"] });
    if (!next) return { data, error };
    payload = next;
  }
  return { data, error };
}

export async function listProdutosCatalogo() {
  const orgId = getActiveOrg();
  if (!orgId) return [];
  const ler = (filtro) =>
    lerTodas((de, ate) =>
      filtro(supabase.from("estoque_produtos").select("*").eq("org_id", orgId)).order("nome", { ascending: true }).order("id").range(de, ate)
    );
  let { data, error } = await ler((q) => q.eq("ativo", true));
  if (error && isUnknownColumnError(error) && /ativo/i.test(String(error.message || ""))) {
    const retry = await ler((q) => q);
    data = retry.data;
    error = retry.error;
  }
  if (error) {
    if (missingTable(error)) return [];
    throw error;
  }
  return data || [];
}

export async function upsertProdutoCatalogo(payload) {
  const orgId = orgIdOrThrow();
  const { data: { user } } = await supabase.auth.getUser();
  const nome = String(payload.nome || "").trim();
  if (!nome) throw new Error("Informe o nome do produto.");

  const row = {
    org_id: orgId,
    nome,
    custo_pago: money(payload.custo_pago),
    preco_profissional: money(payload.preco_profissional),
    preco_cliente: money(payload.preco_cliente),
    frete_padrao: money(payload.frete_padrao),
    validade_referencia: payload.validade_referencia || null,
    unidade: String(payload.unidade || "").trim() || null,
    quantidade_minima: money(payload.quantidade_minima),
    imagem_url: payload.imagem_url ? String(payload.imagem_url).trim() : payload.imagem_url === "" ? null : undefined,
    posse: normalizePosse(payload.posse),
    marca_representada: normalizePosse(payload.posse) === "representacao"
      ? marcaRepresentada(payload.marca_representada)
      : null,
    ativo: payload.ativo === false ? false : true,
    updated_at: new Date().toISOString(),
  };
  if (payload.observacao != null && String(payload.observacao).trim()) {
    row.observacao = String(payload.observacao).trim();
  }
  if (row.imagem_url === undefined) delete row.imagem_url;

  if (payload.id) {
    const { data, error } = await writeCatalogo("update", row, { id: payload.id });
    if (error) throwProdutoWrite(error);
    return data;
  }

  const { data: existing } = await supabase
    .from("estoque_produtos")
    .select("id")
    .eq("org_id", orgId)
    .ilike("nome", nome)
    .maybeSingle();

  if (existing?.id) {
    const { data, error } = await writeCatalogo("update", row, { id: existing.id });
    if (error) throwProdutoWrite(error);
    return data;
  }

  row.created_by = user?.id ?? null;
  const { data, error } = await writeCatalogo("insert", row);
  if (error) throwProdutoWrite(error);
  return data;
}

export async function garantirCatalogoPorNome(nome) {
  const n = String(nome || "").trim();
  if (!n) return null;
  try {
    const lista = await listProdutosCatalogo();
    // Mesmo nome (sem diferença de maiúsculas/acentos) ou apelido confirmado = já cadastrado.
    const hit = acharPorNomeOuApelido(n, lista);
    if (hit) return hit;
    return await upsertProdutoCatalogo({ nome: n });
  } catch {
    return null;
  }
}

export function custoMedioComFreteDasEntradas(entradas) {
  const by = {};
  for (const e of entradas || []) {
    const nome = String(e.produto_nome || "").trim();
    if (!nome) continue;
    if (!by[nome]) by[nome] = { qty: 0, total: 0 };
    const qty = Number(e.quantidade) || 0;
    const unit = custoUnitarioComFrete({
      valorUnitario: e.valor_unitario,
      valorTotal: e.valor_total,
      quantidade: qty,
      valorFrete: e.valor_frete,
    });
    if (qty > 0 && unit != null) {
      by[nome].qty += qty;
      by[nome].total += unit * qty;
    }
  }
  const out = {};
  for (const [nome, v] of Object.entries(by)) {
    out[nome] = v.qty > 0 ? v.total / v.qty : null;
  }
  return out;
}

export async function resolveProdutoImagemUrl(stored) {
  if (!stored) return null;
  if (/^https?:\/\//i.test(String(stored))) return String(stored);
  return signedStorageUrl("client-photos", stored);
}

export async function uploadProdutoImagem(file, produtoId) {
  const orgId = orgIdOrThrow();
  if (!file || !orgId) throw new Error("Arquivo de imagem inválido");
  const id = String(produtoId || crypto.randomUUID());
  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const safe = ["jpg", "jpeg", "png", "webp", "gif"].includes(ext) ? ext : "jpg";
  const path = `${orgId}/produtos/${id}.${safe}`;
  const { error } = await supabase.storage.from("client-photos").upload(path, file, { upsert: true });
  if (error) throw error;
  return path;
}

/* ---------- Produtos parecidos e pendências do estoque ---------- */

const SQL_PARECIDOS = "supabase/supabase-estoque-produtos-parecidos-colar.sql";
function erroSemColunaParecidos(error) {
  return isUnknownColumnError(error) || /apelidos|distintos|controla_validade|estoque_juntar_produtos|schema cache|does not exist/i.test(String(error?.message || ""));
}
function avisoSql() {
  return new Error(`Para usar esta função, a clínica precisa rodar ${SQL_PARECIDOS} no Supabase.`);
}

export { classificarNomeEntrada };

async function anexarNomeNaLista(produtoId, coluna, nome) {
  const orgId = orgIdOrThrow();
  const limpo = String(nome || "").trim();
  if (!produtoId || !limpo) return;
  const { data, error } = await supabase.from("estoque_produtos").select(`id, ${coluna}`).eq("org_id", orgId).eq("id", produtoId).maybeSingle();
  if (error) throw erroSemColunaParecidos(error) ? avisoSql() : error;
  const atual = Array.isArray(data?.[coluna]) ? data[coluna] : [];
  if (atual.some((n) => chaveProduto(n) === chaveProduto(limpo))) return;
  const up = await supabase.from("estoque_produtos").update({ [coluna]: [...atual, limpo], updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", produtoId);
  if (up.error) throw erroSemColunaParecidos(up.error) ? avisoSql() : up.error;
}

/** "É o mesmo produto": o nome novo vira apelido; as próximas entradas com ele vão direto para este produto. */
export function marcarComoApelido(produtoId, nome) {
  return anexarNomeNaLista(produtoId, "apelidos", nome);
}

/** "É outro produto": não pergunta mais sobre este par (marca nos dois lados quando os dois existem). */
export async function marcarProdutosDiferentes(produtoA, nomeOuProdutoB) {
  const nomeB = typeof nomeOuProdutoB === "string" ? nomeOuProdutoB : nomeOuProdutoB?.nome;
  await anexarNomeNaLista(produtoA.id, "distintos", nomeB);
  if (typeof nomeOuProdutoB === "object" && nomeOuProdutoB?.id) {
    await anexarNomeNaLista(nomeOuProdutoB.id, "distintos", produtoA.nome);
  }
}

/** Junta dois produtos do cadastro (entradas, baixas, fichas e protocolos passam para o que fica). */
export async function juntarProdutos(manterId, juntarId) {
  const { data, error } = await supabase.rpc("estoque_juntar_produtos", { p_manter: manterId, p_juntar: juntarId });
  if (error) {
    if (erroSemColunaParecidos(error)) throw avisoSql();
    throw new Error(/[áéíóúãõç]/i.test(error.message || "") ? error.message : "Não foi possível juntar agora. Tente de novo.");
  }
  return data;
}

/** "Este produto não tem validade": deixa de aparecer nas pendências de validade e lote. */
export async function definirControlaValidade(produtoId, controla) {
  const orgId = orgIdOrThrow();
  const { error } = await supabase.from("estoque_produtos").update({ controla_validade: !!controla, updated_at: new Date().toISOString() }).eq("org_id", orgId).eq("id", produtoId);
  if (error) throw erroSemColunaParecidos(error) ? avisoSql() : error;
}

/** Completa validade e lote de uma entrada. */
export async function completarValidadeLote(entradaId, { data_validade, lote }) {
  const orgId = orgIdOrThrow();
  const row = {};
  if (data_validade) row.data_validade = String(data_validade).slice(0, 10);
  if (lote != null && String(lote).trim()) row.lote = String(lote).trim();
  if (!Object.keys(row).length) throw new Error("Informe a validade ou o lote.");
  const { error } = await supabase.from("estoque_entradas").update(row).eq("org_id", orgId).eq("id", entradaId);
  if (error) throw error;
}

/** Pendências do estoque: pares que podem ser o mesmo produto e entradas sem validade ou lote. */
export async function listPendenciasEstoque({ diasEntradas = 365 } = {}) {
  const orgId = orgIdOrThrow();
  const desde = new Date(Date.now() - diasEntradas * 86400000).toISOString().slice(0, 10);
  const [catalogo, entradasRes] = await Promise.all([
    listProdutosCatalogo().catch(() => []),
    supabase
      .from("estoque_entradas")
      .select("id, produto_nome, quantidade, data_entrada, data_validade, lote")
      .eq("org_id", orgId)
      .gte("data_entrada", desde)
      .order("data_entrada", { ascending: false })
      .limit(500),
  ]);
  const entradas = entradasRes.error ? [] : entradasRes.data || [];
  const porNome = new Map(catalogo.map((p) => [chaveProduto(p.nome), p]));
  return {
    parecidos: paresParaConferir(catalogo),
    semValidade: entradasSemValidadeOuLote(entradas, catalogo).map((e) => ({ ...e, produto: porNome.get(chaveProduto(e.produto_nome)) || null })),
  };
}
