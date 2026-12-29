/**
 * Importação em lote — traz pacientes, procedimentos, estoque, agenda e financeiro de outro sistema.
 *
 * Caminho: ler a planilha → carregarContexto (o que a clínica já tem) → analisarPreviaImportacao
 * (nada grava) → importarLote (grava em partes, com número de importação) → relatório.
 * Cada importação pode ser desfeita: desfazerImportacao tira só o que ainda não foi usado.
 * As regras de cada linha ficam em js/utils/import-linhas.js; o banco, em supabase-importacoes-colar.sql.
 */

/** Teto de segurança por arquivo. O arquivo grande vai em partes, então 2000 já não é limite. */
export const MAX_IMPORT_ROWS = 50000;
/** Linhas por parte: pequena para não estourar o tempo do banco. */
export const LINHAS_POR_PARTE = 200;

import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { lerTodas } from "../core/paginas.js";
import { ERRO_PT, userFacingError } from "../core/errors.js";
import { setCache } from "../utils/cache.js";
import { marcarComoApelido, marcarProdutosDiferentes } from "./estoque-produtos.service.js";
import { getLimits } from "./limits.service.js";
import { financeFingerprint } from "../utils/backup-restore.js";
import { aplicarMapa, decodificarTexto, parsePlanilhaTexto, sugerirMapa } from "../utils/import-mapa.js";
import { indicePacientes, preparar } from "../utils/import-linhas.js";
import { gravarEmPartes } from "../utils/import-partes.js";

export { financeFingerprint };

function getOrgOrThrow() {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  return orgId;
}

/** Função ou tabela da importação ainda não criada no banco. */
function erroDoBanco(error, fallback) {
  const msg = String(error?.message || "");
  if (/PGRST202|42883|42P01|PGRST205/.test(String(error?.code || "")) || /importac(ao|oes).*(schema cache|does not exist)/i.test(msg)) {
    return new Error(ERRO_PT.bancoDesatualizado);
  }
  if (/[áéíóúãõçê]/i.test(msg) && msg.length < 200) return new Error(msg);
  return new Error(userFacingError(error, fallback));
}

async function rpc(nome, params, fallback) {
  const { data, error } = await supabase.rpc(nome, params);
  if (error) throw erroDoBanco(error, fallback);
  return data;
}

async function ler(tabela, colunas, filtro = (q) => q) {
  const orgId = getOrgOrThrow();
  const { data, error } = await lerTodas((de, ate) =>
    filtro(supabase.from(tabela).select(colunas).eq("org_id", orgId)).order("id").range(de, ate)
  );
  if (error) throw new Error(userFacingError(error, "Não foi possível ler o que a clínica já tem. Tente de novo."));
  return data;
}

/**
 * O que a clínica já tem, para achar repetidos e ligar cada linha à pessoa ou ao produto certo.
 * Se não der para ler, a importação para aqui: seguir às cegas duplicaria dados.
 */
export async function carregarContexto(tipo) {
  if (tipo === "clientes") {
    const [clientes, limites] = await Promise.all([
      ler("clients", "id, name, email, phone, cpf"),
      getLimits().catch(() => null),
    ]);
    return { clientes, limiteClientes: limites?.limite_clientes || null };
  }
  if (tipo === "procedimentos") return { procedimentos: await ler("procedures", "id, name") };
  if (tipo === "financeiro" || tipo === "custo_fixo") {
    return { financeiro: await ler("financeiro", "id, data, valor, tipo, descricao") };
  }
  if (tipo === "agenda") {
    const [todas, procedimentos, agenda] = await Promise.all([
      ler("clients", "id, name, email, phone, cpf, state"),
      ler("procedures", "id, name"),
      ler("agenda", "id, data, hora, cliente_id, procedimento"),
    ]);
    const clientes = todas.filter((c) => c.state !== "arquivado");
    return { clientes, procedimentos, agenda, indicePacientes: indicePacientes(clientes) };
  }
  if (tipo === "estoque") {
    const [produtos, entradasImportadas] = await Promise.all([
      ler("estoque_produtos", "*"),
      ler("estoque_entradas", "id, produto_nome, quantidade, lote, data_validade", (q) => q.eq("origem", "importacao")),
    ]);
    return { produtos, entradasImportadas };
  }
  throw new Error("Tipo de importação não suportado: " + tipo);
}

/**
 * Grava. opts: { rows (já mapeadas), ctx, escolhas, pularDuplicados, pontoDecimal, semFichaPadrao,
 *   arquivo, aoProgresso({feitas, total}), sinal: { parar } }
 * Devolve { id, numero, inseridos, ignorados_duplicados, ignorados, erros, avisos, interrompida }.
 */
export async function importarLote(tipo, fileOrText, opts = {}) {
  const orgId = getOrgOrThrow();
  let rows = Array.isArray(opts.rows) ? opts.rows : null;
  if (!rows) {
    const text = typeof fileOrText === "string" ? fileOrText : decodificarTexto(await fileOrText.arrayBuffer());
    const parsed = parsePlanilhaTexto(text);
    rows = aplicarMapa(parsed.rows, sugerirMapa(parsed.headers, tipo));
  }
  if (rows.length === 0) throw new Error("Nenhuma linha válida na planilha");
  if (rows.length > MAX_IMPORT_ROWS) throw new Error(`O arquivo passa de ${MAX_IMPORT_ROWS} linhas. Divida em dois.`);

  const ctx = opts.ctx || (await carregarContexto(tipo));
  const p = preparar(tipo, rows, ctx, opts.escolhas, opts);
  const result = {
    id: null, numero: null, inseridos: 0, ignorados_duplicados: p.ignorados.length,
    ignorados: p.ignorados, erros: p.erros, avisos: p.avisos, interrompida: false,
  };
  if (!p.prontas) return result;

  const imp = await rpc(
    "importacao_abrir",
    { p_org: orgId, p_tipo: tipo, p_arquivo: opts.arquivo || null, p_total: rows.length },
    "Não foi possível começar a importação."
  );
  result.id = imp.id;
  result.numero = imp.numero;

  const g = await gravarEmPartes(p.lotes, {
    porParte: LINHAS_POR_PARTE,
    aoProgresso: opts.aoProgresso,
    sinal: opts.sinal,
    enviar: (tabela, linhas) =>
      rpc("importacao_gravar", { p_importacao: imp.id, p_tabela: tabela, p_linhas: linhas }, "Não foi possível gravar."),
    explicar: motivoDoBanco,
  });
  result.inseridos = g.inseridos;
  result.interrompida = g.interrompida;
  result.erros = [...p.erros, ...g.erros].sort((a, b) => a.linha - b.linha);
  if (tipo === "estoque" && g.inseridos) await guardarRespostasProdutos(p.perguntas.produtos, opts.escolhas?.produtos);
  // Se o fechamento falhar, os dados estão lá e o desfazer continua valendo.
  await rpc("importacao_fechar", { p_importacao: imp.id, p_ignorados: p.ignorados.length, p_nao_entraram: new Set(result.erros.map((e) => e.linha)).size }).catch(() => {});
  if (tipo === "clientes") setCache(`clientes:${orgId}`, null);
  return result;
}

/** "É o mesmo" vira apelido e "é outro" não é perguntado de novo (igual à entrada pela nota). */
async function guardarRespostasProdutos(perguntas, respostas = {}) {
  for (const q of perguntas) {
    const resp = respostas[q.chave];
    if (!resp) continue;
    try {
      if (resp === "outro") for (const c of q.candidatos) await marcarProdutosDiferentes(c, q.nome);
      else await marcarComoApelido(resp, q.nome);
    } catch (_) { /* só deixa de lembrar a resposta; a importação já foi gravada */ }
  }
}

function motivoDoBanco({ codigo, motivo }) {
  if (codigo === "23505") return "Já existe um cadastro igual a este.";
  if (codigo === "P0001") return motivo;
  if (codigo === "42501") return "Seu acesso não permite gravar isto. Peça à dona da clínica.";
  if (/^22/.test(codigo || "") || codigo === "23514" || codigo === "23502") return "Algum valor desta linha não serve. Confira datas e números.";
  return userFacingError({ code: codigo, message: motivo }, "Não foi possível gravar esta linha.");
}

/* ---------- Histórico e desfazer ---------- */

export async function listarImportacoes(limite = 20) {
  const { data, error } = await supabase
    .from("importacoes")
    .select("id, numero, tipo, arquivo, total, inseridos, ignorados, nao_entraram, status, created_at, desfeita_em")
    .eq("org_id", getOrgOrThrow())
    .order("numero", { ascending: false })
    .limit(limite);
  if (error) throw erroDoBanco(error, "Não foi possível ler as importações.");
  return data || [];
}

/** O que sai e o que fica (e por quê). Não apaga nada. */
export function conferirDesfazer(id) {
  return rpc("importacao_conferir", { p_importacao: id }, "Não foi possível conferir a importação.");
}

/** Desfaz em partes. Devolve { saiu, ficou }. Se cair no meio, é só pedir de novo: continua de onde parou. */
export async function desfazerImportacao(id, aoProgresso) {
  const soma = { saiu: 0, ficou: 0 };
  let antes = null;
  for (;;) {
    const r = await rpc("importacao_desfazer", { p_importacao: id, p_antes: antes, p_limite: LINHAS_POR_PARTE }, "Não foi possível desfazer.");
    soma.saiu += r.saiu;
    soma.ficou += r.ficou;
    aoProgresso?.(soma);
    if (r.fim) break;
    antes = r.proximo;
  }
  setCache(`clientes:${getOrgOrThrow()}`, null);
  return soma;
}

/** Quanto a clínica já tem de cada coisa (roteiro "Vim de outro sistema"). null = não deu para ler. */
export async function contarParaRoteiro() {
  const orgId = getOrgOrThrow();
  const conta = async (tabela) => {
    const { count, error } = await supabase.from(tabela).select("id", { count: "exact", head: true }).eq("org_id", orgId);
    return error ? null : count || 0;
  };
  const [procedimentos, clientes, estoque, agenda, financeiro] = await Promise.all(
    ["procedures", "clients", "estoque_entradas", "agenda", "financeiro"].map((t) => conta(t).catch(() => null))
  );
  return { procedimentos, clientes, estoque, agenda, financeiro };
}

/**
 * Retorna cabeçalhos de exemplo para download do template CSV por tipo.
 */
export function getTemplateHeaders(tipo) {
  switch (tipo) {
    case "clientes":
      return [
        "nome",
        "email",
        "telefone",
        "cpf",
        "data_nascimento",
        "sexo",
        "observacoes",
        "estado",
      ];
    case "procedimentos":
      return [
        "nome",
        "descricao",
        "duracao_minutos",
        "valor_cobrado",
        "codigo",
        "custo_material_estimado",
        "margem_minima_desejada",
        "tipo_procedimento",
      ];
    case "financeiro":
    case "custo_fixo":
      return ["data", "valor", "tipo", "descricao", "categoria_saida", "conta_origem"];
    case "agenda":
      return [
        "data",
        "hora",
        "cliente",
        "procedimento",
        "duracao_minutos",
        "telefone",
      ];
    case "estoque":
      return [
        "produto",
        "quantidade",
        "lote",
        "validade",
        "custo",
        "preco_cliente",
        "preco_profissional",
        "unidade",
        "quantidade_minima",
        "fornecedor",
      ];
    default:
      return [];
  }
}

/**
 * Prévia obrigatória antes de gravar. Não altera o banco.
 */
export function analisarPreviaImportacao(tipo, rows, ctx = {}, escolhas = {}, opts = {}) {
  const total = (rows || []).length;
  const tooBig = total > MAX_IMPORT_ROWS;
  const p = tooBig ? { erros: [], ignorados: [], avisos: [], perguntas: { pacientes: [], produtos: [] }, prontas: 0 } : preparar(tipo, rows, ctx, escolhas, opts);
  const issues = tooBig ? [{ nivel: "erro", msg: `O arquivo tem ${total} linhas; o máximo é ${MAX_IMPORT_ROWS}. Divida em dois.` }] : [];
  for (const e of p.erros.slice(0, 12)) issues.push({ nivel: "erro", msg: `Linha ${e.linha}: ${e.msg}` });
  if (p.erros.length > 12) issues.push({ nivel: "erro", msg: `… e mais ${p.erros.length - 12} linha(s) que não entram. A lista completa sai no arquivo para corrigir.` });
  for (const a of p.avisos.slice(0, 8)) issues.push({ nivel: "aviso", msg: `Linha ${a.linha}: ${a.msg}` });
  if (p.avisos.length > 8) issues.push({ nivel: "aviso", msg: `… e mais ${p.avisos.length - 8} aviso(s).` });
  const okEstimado = p.prontas;
  return {
    total,
    headers: total ? Object.keys(rows[0] || {}) : [],
    sample: (rows || []).slice(0, 8),
    issues,
    okEstimado,
    problemas: p.erros.length,
    ignorados: p.ignorados.length,
    perguntas: p.perguntas,
    erros: p.erros,
    tooBig,
    podeImportar: total > 0 && !tooBig && okEstimado > 0,
  };
}

/**
 * Importa um backup único (arquivo JSON com todas as seções).
 * Formato: { clientes: [...], procedimentos: [...], estoque: [...], financeiro: [...], custo_fixo: [...], agenda: [...] }
 * Cada seção vira uma importação com número próprio e pode ser desfeita. A agenda vem por último:
 * precisa das pacientes. Horário sem paciente encontrada entra sem ficha, com o nome escrito.
 */
export async function importarBackupUnico(fileOrText) {
  const text = typeof fileOrText === "string" ? fileOrText : decodificarTexto(await fileOrText.arrayBuffer());
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error("Arquivo inválido: esperado JSON com chaves clientes, procedimentos, financeiro, agenda");
  }
  if (!data || typeof data !== "object") throw new Error("Arquivo JSON inválido");

  const out = {};
  for (const tipo of ["clientes", "procedimentos", "estoque", "financeiro", "custo_fixo", "agenda"]) {
    if (!Array.isArray(data[tipo]) || !data[tipo].length) continue;
    out[tipo] = await importarLote(tipo, "", { rows: data[tipo], pontoDecimal: true, semFichaPadrao: true, arquivo: "Backup" });
  }
  return out;
}
