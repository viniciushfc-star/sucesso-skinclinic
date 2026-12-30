/**
 * Pedidos de profissionais (etapa 1): servidor.
 * As rotas conferem o login da equipe ou o da compradora (lib/pedidos-login.js) e chamam daqui.
 * Mudança de situação, preço, baixa de estoque e auditoria acontecem nas funções
 * pedprof_* do banco, numa transação só (supabase-pedidos-profissionais-colar.sql).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { juntarHorario, lerHorario, separarHorario } from "../js/utils/horario-entrega.js";
import { hashPortalToken } from "./portal-token.js";
import { chaveProduto } from "../js/utils/estoque-chave.js";
import { lotesComSaldo } from "../js/utils/estoque-lotes.js";
import { compararSeparacao, limparLinhasSeparacao, TIPOS_RECLAMACAO } from "../js/utils/pedido-profissional.js";
import { compararFoto } from "../js/utils/pedido-foto-ia.js";
import { FOTOS_POR_LEITURA, lerCaixaNaFoto } from "./pedidos-foto-ia.js";

export const BUCKET_PEDIDOS = "pedidos-fotos";
/** Link de primeiro acesso: poucos dias e uma vez só. Depois ela entra com a senha. */
export const LINK_COMPRADORA_DIAS = 7;
export const FOTO_MAX_BYTES = 3 * 1024 * 1024;
const FOTO_LINK_SEG = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ehUuid = (v) => UUID.test(String(v ?? ""));

/** Erro com mensagem pronta para a pessoa ler. */
export class ErroPedido extends Error {
  constructor(status, message, codigo = null) {
    super(message);
    this.status = status;
    this.codigo = codigo;
  }
}

const MENSAGENS = {
  nao_autorizada: [403, "Seu acesso não está liberado. Fale com a clínica."],
  link_invalido: [410, "Este link já foi usado ou venceu. Peça um novo para a clínica."],
  email_em_uso: [409, "Este e-mail já está em outro cadastro desta clínica. Use outro ou fale com a clínica."],
  venda_desligada: [409, "A clínica não está recebendo pedidos por aqui no momento."],
  carrinho_invalido: [400, "Confira o carrinho e tente de novo."],
  produto_indisponivel: [409, "Um dos produtos não está mais disponível. Confira o carrinho."],
  preco_mudou: [409, "O preço de um produto mudou. Confira o novo total antes de enviar."],
  pedido_nao_encontrado: [404, "Pedido não encontrado."],
  situacao_invalida: [409, "O pedido já mudou de situação. Atualize a tela."],
  outra_pessoa_mudou: [409, "Outra pessoa mexeu nesta separação. Atualize a tela e confira de novo."],
  item_invalido: [400, "Um dos itens não é deste pedido. Atualize a tela."],
  foto_invalida: [400, "Foto inválida. Tente outra."],
  muitas_fotos: [400, "Este pedido já tem o máximo de fotos."],
  ja_conferido: [409, "Este pedido já foi conferido. O estoque não baixa de novo."],
  nada_separado: [400, "Marque o que foi separado antes de conferir."],
  foto_obrigatoria: [400, "Tire pelo menos uma foto da caixa aberta antes de conferir."],
  motivo_obrigatorio: [400, "Escreva o motivo (pelo menos 5 letras)."],
  ja_reclamado: [409, "A clínica já recebeu seu aviso deste pedido."],
  conte_o_problema: [400, "Conte o que aconteceu (pelo menos 5 letras)."],
  diga_se_voltou: [400, "Diga se os produtos voltaram para o estoque."],
  registro_imutavel: [409, "Este registro não pode ser alterado."],
};

/** Erro do banco → mensagem. O código vem de RAISE EXCEPTION 'pedprof:<codigo>'. */
export function traduzErroBanco(error) {
  const cod = /pedprof:(\w+)/.exec(String(error?.message || ""))?.[1];
  if (cod && MENSAGENS[cod]) return new ErroPedido(MENSAGENS[cod][0], MENSAGENS[cod][1], cod);
  if (/pedprof_|pedidos_profissionais|compradora|liberado_profissional|schema cache/i.test(error?.message || "") && /does not exist|schema cache|could not find/i.test(error?.message || "")) {
    return new ErroPedido(503, "Pedidos de profissionais ainda não está ativo nesta clínica.", "falta_sql");
  }
  return error instanceof Error ? error : new Error(error?.message || "Erro no banco");
}

export async function ler(consulta) {
  const { data, error } = await consulta;
  if (error) throw traduzErroBanco(error);
  return data;
}

export async function rpc(admin, nome, args) {
  return ler(admin.rpc(nome, args));
}

/** O banco devolve no máximo 1000 linhas por vez: busca em páginas. */
async function todas(montar) {
  const saida = [];
  for (let de = 0; de < 50000; de += 1000) {
    const parte = (await ler(montar().range(de, de + 999))) || [];
    saida.push(...parte);
    if (parte.length < 1000) break;
  }
  return saida;
}

const texto = (v, max = 200) => String(v ?? "").trim().slice(0, max) || null;

export async function avisarClinica(admin, orgId, titulo, mensagem) {
  try {
    await admin.from("notificacoes").insert({ org_id: orgId, user_id: null, titulo, mensagem });
  } catch (_) {
    /* o pedido já está gravado; o aviso é extra */
  }
}

/* ===================== Compradora (login em lib/pedidos-login.js) ===================== */

async function fotoProduto(admin, orgId, valor) {
  const v = String(valor || "");
  if (/^https:\/\//i.test(v)) return v;
  if (!v.startsWith(`${orgId}/produtos/`)) return null;
  const { data } = await admin.storage.from("client-photos").createSignedUrl(v, 3600);
  return data?.signedUrl || null;
}

/** Só o que a compradora pode ver. Custo, preço ao cliente e saldo nunca saem daqui. */
export async function vitrine(admin, { orgId, compradoraId, nome, aprovada }) {
  const org = await ler(admin.from("organizations").select("name, logo_url, vende_para_profissional").eq("id", orgId).maybeSingle());
  // Esperando aprovação: nem produto nem preço saem daqui.
  const aberta = aprovada === true && org?.vende_para_profissional === true;
  const produtos = aberta
    ? await ler(
        admin
          .from("estoque_produtos")
          .select("id, nome, unidade, preco_profissional, imagem_url")
          .eq("org_id", orgId)
          .eq("ativo", true)
          .eq("liberado_profissional", true)
          .gt("preco_profissional", 0)
          .order("nome", { ascending: true })
      )
    : [];
  const dela = await ler(admin.from("compradoras_profissionais").select("horario_entrega").eq("id", compradoraId).eq("org_id", orgId).maybeSingle());
  return {
    clinica: org?.name || "",
    logo_url: org?.logo_url || null,
    nome,
    horario_entrega: dela?.horario_entrega || "",
    aberta,
    produtos: await Promise.all(
      (produtos || []).map(async (p) => ({
        id: p.id,
        nome: p.nome,
        unidade: p.unidade || null,
        preco: Math.round(Number(p.preco_profissional) * 100) / 100,
        foto: await fotoProduto(admin, orgId, p.imagem_url),
      }))
    ),
    pedidos: await pedidosDaCompradora(admin, { orgId, compradoraId }),
  };
}

export async function pedidosDaCompradora(admin, { orgId, compradoraId }) {
  const pedidos = (await ler(
    admin
      .from("pedidos_profissionais")
      .select("id, numero, status, total, valor_conferido, observacao, envio_info, created_at, enviado_em, entregue_em, reclamacao_tipo, reclamacao_texto, reclamacao_em, reclamacao_resolvida_em")
      .eq("org_id", orgId)
      .eq("compradora_id", compradoraId)
      .order("created_at", { ascending: false })
      .limit(50)
  )) || [];
  if (!pedidos.length) return [];
  const ids = pedidos.map((p) => p.id);
  const itens = (await ler(admin.from("pedido_profissional_itens").select("id, pedido_id, produto_nome, unidade, preco_unitario, quantidade").eq("org_id", orgId).in("pedido_id", ids))) || [];
  const sep = (await ler(admin.from("pedido_profissional_separacao").select("pedido_id, item_id, quantidade").eq("org_id", orgId).in("pedido_id", ids))) || [];
  return pedidos.map((p) => {
    const naCaixa = ["conferido", "enviado", "entregue"].includes(p.status);
    return {
      ...p,
      itens: itens
        .filter((i) => i.pedido_id === p.id)
        .map((i) => ({
          produto_nome: i.produto_nome,
          unidade: i.unidade,
          preco_unitario: i.preco_unitario,
          quantidade: i.quantidade,
          // Quanto vai na caixa: só depois da conferência.
          separado: naCaixa ? sep.filter((s) => s.item_id === i.id).reduce((n, s) => n + Number(s.quantidade), 0) : null,
        })),
    };
  });
}

/** Do navegador só valem produto e quantidade. `total_visto` serve para avisar se o preço mudou. */
export async function criarPedido(admin, sessao, corpo) {
  const itens = Array.isArray(corpo?.itens) ? corpo.itens : [];
  const limpos = itens.map((i) => ({ produto_id: String(i?.produto_id ?? ""), quantidade: Number(i?.quantidade) }));
  const ok = limpos.length > 0 && limpos.length <= 100 && limpos.every((i) => ehUuid(i.produto_id) && Number.isInteger(i.quantidade) && i.quantidade >= 1 && i.quantidade <= 999);
  if (!ok || !ehUuid(corpo?.chave)) throw new ErroPedido(...MENSAGENS.carrinho_invalido, "carrinho_invalido");
  const horario = texto(corpo?.horario, 30);
  if (horario && !lerHorario(horario)) throw new ErroPedido(400, "Confira o horário para receber: o fim tem de ser depois do começo, até as 22h.", "horario");
  const recado = texto(corpo?.observacao, 900);
  const visto = Number(corpo?.total_visto);
  const r = await rpc(admin, "pedprof_criar", {
    p_org: sessao.orgId,
    p_compradora: sessao.compradoraId,
    p_chave: corpo.chave,
    p_itens: limpos,
    p_total_visto: Number.isFinite(visto) ? Math.round(visto * 100) / 100 : null,
    p_observacao: horario ? juntarHorario(horario, recado) : recado,
  });
  if (!r?.repetido) await avisarClinica(admin, sessao.orgId, "Novo pedido de profissional", `Chegou o pedido nº ${r.numero}. Abra Pedidos de profissionais para separar.`);
  return r;
}

export async function confirmarRecebimento(admin, sessao, pedidoId) {
  exigirId(pedidoId);
  await rpc(admin, "pedprof_entregar", { p_org: sessao.orgId, p_pedido: pedidoId, p_compradora: sessao.compradoraId, p_user: null, p_nome: sessao.nome });
}

export async function reclamar(admin, sessao, pedidoId, tipo, relato) {
  exigirId(pedidoId);
  if (!Object.hasOwn(TIPOS_RECLAMACAO, String(tipo))) throw new ErroPedido(400, "Escolha o que aconteceu.");
  await rpc(admin, "pedprof_reclamar", { p_org: sessao.orgId, p_pedido: pedidoId, p_compradora: sessao.compradoraId, p_nome: sessao.nome, p_tipo: tipo, p_texto: String(relato ?? "") });
  await avisarClinica(admin, sessao.orgId, "Problema em pedido de profissional", "Uma compradora avisou falta ou erro na entrega. Abra Pedidos de profissionais para comparar com as fotos.");
}

function exigirId(id) {
  if (!ehUuid(id)) throw new ErroPedido(...MENSAGENS.pedido_nao_encontrado, "pedido_nao_encontrado");
}

/* ===================== Equipe: cadastro ===================== */

export async function listarCompradoras(admin, orgId) {
  const lista = await todas(() => admin.from("compradoras_profissionais").select("*").eq("org_id", orgId).order("nome", { ascending: true }));
  const links = await todas(() =>
    admin.from("compradora_links").select("compradora_id, expires_at").eq("org_id", orgId).is("revoked_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false })
  );
  const logins = await todas(() => admin.from("compradora_logins").select("compradora_id, email_norm").eq("org_id", orgId).order("compradora_id", { ascending: true }));
  const sessoes = await todas(() => admin.from("compradora_sessoes").select("compradora_id, last_used_at").eq("org_id", orgId).order("last_used_at", { ascending: false }));
  const docs = await todas(() => admin.from("compradora_documentos").select("id, compradora_id, nome_arquivo, situacao, motivo, created_at").eq("org_id", orgId).order("created_at", { ascending: false }).order("id", { ascending: true }));
  return lista.map((c) => {
    const login = logins.find((l) => l.compradora_id === c.id);
    return {
      ...c,
      link: links.find((l) => l.compradora_id === c.id) || null,
      documentos: docs.filter((d) => d.compradora_id === c.id),
      acesso: login ? { email: login.email_norm, ultimo: sessoes.find((s) => s.compradora_id === c.id)?.last_used_at || null } : null,
    };
  });
}

export async function salvarCompradora(admin, orgId, userId, dados) {
  const nome = texto(dados?.nome, 120);
  if (!nome) throw new ErroPedido(400, "Escreva o nome da profissional.");
  const linha = {
    nome,
    telefone: texto(dados.telefone, 40),
    email: texto(dados.email, 160),
    documento: texto(dados.documento, 30),
    rg: texto(dados.rg, 30),
    data_nascimento: /^\d{4}-\d{2}-\d{2}$/.test(dados.data_nascimento || "") ? dados.data_nascimento : null,
    registro_profissional: texto(dados.registro_profissional, 60),
    endereco: texto(dados.endereco, 300),
    horario_entrega: lerHorario(dados.horario_entrega) ? dados.horario_entrega.trim() : null,
    observacao: texto(dados.observacao, 500),
    updated_at: new Date().toISOString(),
  };
  if (dados.id) {
    exigirId(dados.id);
    const c = await ler(admin.from("compradoras_profissionais").update(linha).eq("id", dados.id).eq("org_id", orgId).select("id").maybeSingle());
    if (!c) throw new ErroPedido(404, "Profissional não encontrada.");
    return c;
  }
  return ler(admin.from("compradoras_profissionais").insert({ ...linha, org_id: orgId, created_by: userId }).select("id").single());
}

const revogarLinks = (admin, orgId, compradoraId) =>
  ler(admin.from("compradora_links").update({ revoked_at: new Date().toISOString() }).eq("org_id", orgId).eq("compradora_id", compradoraId).is("revoked_at", null));

/** Aprovar ou bloquear. Bloquear também desconecta os aparelhos e derruba o link na hora. */
export async function mudarCompradora(admin, orgId, userId, compradoraId, situacao) {
  exigirId(compradoraId);
  if (!["aprovada", "bloqueada"].includes(situacao)) throw new ErroPedido(400, "Situação inválida.");
  const linha = { status: situacao, updated_at: new Date().toISOString() };
  if (situacao === "aprovada") Object.assign(linha, { aprovada_por: userId, aprovada_em: new Date().toISOString() });
  else linha.acessos_desde = linha.updated_at;
  const c = await ler(admin.from("compradoras_profissionais").update(linha).eq("id", compradoraId).eq("org_id", orgId).select("id").maybeSingle());
  if (!c) throw new ErroPedido(404, "Profissional não encontrada.");
  if (situacao === "bloqueada") await revogarLinks(admin, orgId, compradoraId);
  // Quem aprova já conferiu o que ela mandou.
  else {
    await ler(
      admin.from("compradora_documentos").update({ situacao: "aceito", motivo: null, avaliado_por: userId, avaliado_em: linha.updated_at }).eq("org_id", orgId).eq("compradora_id", compradoraId).eq("situacao", "enviado")
    );
  }
}

/** Celular com DDD, com ou sem o 55 → só os 10 ou 11 números; "" se não vale. */
function celular(v) {
  const d = String(v ?? "").replace(/\D/g, "");
  const n = d.length > 11 && d.startsWith("55") ? d.slice(2) : d;
  return /^[1-9]\d{9,10}$/.test(n) ? n : "";
}

/** Só com o celular: cria o cadastro em branco e o link para a própria profissional preencher. */
export async function convidarCompradora(admin, orgId, userId, dados, baseUrl) {
  const n = celular(dados?.telefone);
  if (!n) throw new ErroPedido(400, "Confira o celular: DDD e número.");
  const telefone = `(${n.slice(0, 2)}) ${n.slice(2, -4)}-${n.slice(-4)}`;
  let c = (await listarCompradoras(admin, orgId)).find((x) => celular(x.telefone) === n);
  if (c && (c.status !== "pendente" || c.acesso || c.documentos.length)) {
    throw new ErroPedido(409, `Este celular já é de ${c.nome}. Veja em Pedidos de profissionais, na aba Profissionais.`, "ja_cadastrada");
  }
  // O nome é obrigatório no banco: até ela preencher, fica o celular.
  if (!c) c = await ler(admin.from("compradoras_profissionais").insert({ org_id: orgId, nome: telefone, telefone, created_by: userId }).select("id, nome").single());
  const { venda_ligada, produtos } = await listarProdutos(admin, orgId);
  return {
    ...(await gerarLink(admin, orgId, userId, c.id, baseUrl)),
    convidada: { nome: c.nome === telefone ? "" : c.nome, telefone },
    // Sem isto ela entra e encontra a lista vazia.
    loja_pronta: venda_ligada && produtos.some((p) => p.liberado_profissional && Number(p.preco_profissional) > 0),
  };
}

/**
 * Link de primeiro acesso. Serve também para senha esquecida ou celular perdido: a senha antiga,
 * os aparelhos conectados e o link anterior param de funcionar. O código em claro só existe nesta resposta.
 */
export async function gerarLink(admin, orgId, userId, compradoraId, baseUrl) {
  exigirId(compradoraId);
  const c = await ler(admin.from("compradoras_profissionais").select("id, status").eq("id", compradoraId).eq("org_id", orgId).maybeSingle());
  if (!c) throw new ErroPedido(404, "Profissional não encontrada.");
  if (c.status === "bloqueada") throw new ErroPedido(409, "Desbloqueie a profissional antes de gerar o link.");
  const token = randomBytes(32).toString("base64url");
  const expira = new Date(Date.now() + LINK_COMPRADORA_DIAS * 86400000).toISOString();
  await ler(admin.from("compradoras_profissionais").update({ acessos_desde: new Date().toISOString() }).eq("id", compradoraId).eq("org_id", orgId));
  await ler(admin.from("compradora_logins").delete().eq("org_id", orgId).eq("compradora_id", compradoraId));
  await revogarLinks(admin, orgId, compradoraId);
  await ler(admin.from("compradora_links").insert({ org_id: orgId, compradora_id: compradoraId, token_hash: hashPortalToken(token), expires_at: expira, created_by: userId }));
  // Depois do "#" o código não vai para o servidor nem para registros de acesso.
  return { url: `${baseUrl}/pedidos.html#t=${token}`, entrada: `${baseUrl}/pedidos.html`, expira };
}

export async function listarProdutos(admin, orgId) {
  const org = await ler(admin.from("organizations").select("vende_para_profissional").eq("id", orgId).maybeSingle());
  const produtos = await todas(() =>
    admin.from("estoque_produtos").select("id, nome, unidade, preco_profissional, liberado_profissional").eq("org_id", orgId).eq("ativo", true).order("nome", { ascending: true })
  );
  return { venda_ligada: org?.vende_para_profissional === true, produtos };
}

export async function liberarProduto(admin, orgId, produtoId, liberado) {
  exigirId(produtoId);
  const p = await ler(admin.from("estoque_produtos").select("id, preco_profissional").eq("id", produtoId).eq("org_id", orgId).maybeSingle());
  if (!p) throw new ErroPedido(404, "Produto não encontrado.");
  if (liberado === true && !(Number(p.preco_profissional) > 0)) throw new ErroPedido(409, "Preencha o preço para profissional antes de liberar.");
  await ler(admin.from("estoque_produtos").update({ liberado_profissional: liberado === true, updated_at: new Date().toISOString() }).eq("id", produtoId).eq("org_id", orgId));
}

export async function precoProfissional(admin, orgId, produtoId, preco) {
  exigirId(produtoId);
  const v = Math.round(Number(preco) * 100) / 100;
  if (!(v > 0) || v > 1000000) throw new ErroPedido(400, "Preço inválido.");
  const p = await ler(admin.from("estoque_produtos").update({ preco_profissional: v, updated_at: new Date().toISOString() }).eq("id", produtoId).eq("org_id", orgId).select("id").maybeSingle());
  if (!p) throw new ErroPedido(404, "Produto não encontrado.");
}

export async function ligarVenda(admin, orgId, ligada) {
  await ler(admin.from("organizations").update({ vende_para_profissional: ligada === true }).eq("id", orgId));
}

/* ===================== Equipe: pedidos ===================== */

export async function listarPedidos(admin, orgId) {
  const campos = "id, numero, status, total, valor_conferido, compradora_id, created_at, observacao, reclamacao_em, reclamacao_resolvida_em, compradoras_profissionais(nome)";
  const abertos = await todas(() =>
    admin.from("pedidos_profissionais").select(campos).eq("org_id", orgId).in("status", ["recebido", "em_separacao", "conferido", "enviado"]).order("created_at", { ascending: true })
  );
  const fechados = await ler(
    admin.from("pedidos_profissionais").select(campos).eq("org_id", orgId).in("status", ["entregue", "cancelado"]).order("created_at", { ascending: false }).limit(200)
  );
  return [...abertos, ...(fechados || [])].map(({ compradoras_profissionais: c, observacao, ...p }) => ({ ...p, compradora: c?.nome || "", horario: separarHorario(observacao).horario }));
}

/** Saldo por lote com os nomes do cadastro (apelidos e maiúsculas não atrapalham). */
async function estoqueDaOrg(admin, orgId) {
  const [produtos, entradas, consumos] = await Promise.all([
    todas(() => admin.from("estoque_produtos").select("id, nome, apelidos, controla_validade, ativo").eq("org_id", orgId).order("nome", { ascending: true })),
    todas(() => admin.from("estoque_entradas").select("produto_nome, quantidade, lote, data_validade, data_entrada").eq("org_id", orgId).order("id", { ascending: true })),
    todas(() => admin.from("estoque_consumo").select("produto_nome, quantidade, lote").eq("org_id", orgId).order("created_at", { ascending: true }).order("id", { ascending: true })),
  ]);
  const nomes = new Map();
  for (const p of produtos) for (const a of p.apelidos || []) nomes.set(chaveProduto(a), p.nome);
  for (const p of produtos) nomes.set(chaveProduto(p.nome), p.nome);
  const comNome = (l) => ({ ...l, produto_nome: nomes.get(chaveProduto(l.produto_nome)) || l.produto_nome });
  return {
    produtos,
    nomeAtual: (id, nome) => produtos.find((p) => p.id === id)?.nome || nomes.get(chaveProduto(nome)) || nome,
    lotes: lotesComSaldo(entradas.map(comNome), consumos.map(comNome)).filter((l) => l.lote !== "sem_lote"),
    semValidade: produtos.filter((p) => p.controla_validade === false).map((p) => p.nome),
  };
}

const hojeBR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

function diferencasDe(itens, separacao, est) {
  const atual = (l) => ({ ...l, produto_nome: est.nomeAtual(l.produto_id, l.produto_nome) });
  return compararSeparacao(itens.map(atual), separacao.map(atual), { lotes: est.lotes, semValidade: est.semValidade, hoje: hojeBR() });
}

async function lerPedido(admin, orgId, pedidoId) {
  exigirId(pedidoId);
  const pedido = await ler(admin.from("pedidos_profissionais").select("*").eq("id", pedidoId).eq("org_id", orgId).maybeSingle());
  if (!pedido) throw new ErroPedido(...MENSAGENS.pedido_nao_encontrado, "pedido_nao_encontrado");
  const doPedido = (tabela, campos, ordem) => ler(admin.from(tabela).select(campos).eq("org_id", orgId).eq("pedido_id", pedidoId).order(ordem, { ascending: true }));
  const [itens, separacao] = await Promise.all([
    doPedido("pedido_profissional_itens", "id, produto_id, produto_nome, unidade, preco_unitario, quantidade", "produto_nome"),
    doPedido("pedido_profissional_separacao", "id, item_id, produto_id, produto_nome, quantidade, lote", "created_at"),
  ]);
  return { pedido, itens: itens || [], separacao: separacao || [], doPedido };
}

export async function verPedido(admin, orgId, pedidoId) {
  const { pedido, itens, separacao, doPedido } = await lerPedido(admin, orgId, pedidoId);
  const separando = pedido.status === "em_separacao";
  const [fotos, eventos, compradora, conta, est] = await Promise.all([
    doPedido("pedido_profissional_fotos", "id, caminho, created_at", "created_at"),
    doPedido("pedido_profissional_eventos", "id, tipo, de_status, para_status, ator_tipo, ator_nome, detalhes, created_at", "id"),
    ler(admin.from("compradoras_profissionais").select("id, nome, telefone, endereco").eq("id", pedido.compradora_id).eq("org_id", orgId).maybeSingle()),
    ler(admin.from("contas_a_receber").select("status, valor, vencimento").eq("org_id", orgId).eq("pedido_profissional_id", pedidoId).maybeSingle()),
    separando ? estoqueDaOrg(admin, orgId) : null,
  ]);
  const comLink = await Promise.all(
    (fotos || []).map(async (f) => {
      const { data } = await admin.storage.from(BUCKET_PEDIDOS).createSignedUrl(f.caminho, FOTO_LINK_SEG);
      return { id: f.id, created_at: f.created_at, url: data?.signedUrl || null };
    })
  );
  const saida = { pedido, compradora, itens, separacao, fotos: comLink, eventos: eventos || [], conta: conta || null, diferencas: pedido.diferencas || [], leitura: ultimaLeitura(eventos, fotos) };
  if (separando) {
    saida.diferencas = diferencasDe(itens, separacao, est);
    saida.lotes = est.lotes;
    saida.semValidade = est.semValidade;
    saida.produtos = est.produtos.filter((p) => p.ativo !== false).map((p) => ({ id: p.id, nome: p.nome }));
    saida.itens = itens.map((i) => ({ ...i, nome_estoque: est.nomeAtual(i.produto_id, i.produto_nome) }));
  }
  return saida;
}

const base = (orgId, quem, pedidoId) => {
  exigirId(pedidoId);
  return { p_org: orgId, p_pedido: pedidoId, p_user: quem.id, p_nome: quem.nome };
};

export const iniciarSeparacao = (admin, orgId, quem, id) => rpc(admin, "pedprof_iniciar", base(orgId, quem, id));

export async function salvarSeparacao(admin, orgId, quem, id, versao, linhas) {
  const limpas = limparLinhasSeparacao(linhas);
  if (!limpas || !limpas.every((l) => ehUuid(l.item_id || l.produto_id))) throw new ErroPedido(400, "Confira as quantidades separadas.");
  return rpc(admin, "pedprof_separar", { ...base(orgId, quem, id), p_versao: Number(versao) || 0, p_linhas: limpas });
}

/** JPEG em base64, até 3 MB. */
export function conferirFotoPedido(dataUrl) {
  const m = /^data:image\/jpeg;base64,(\/9j\/[A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl ?? ""));
  if (!m) return null;
  const buf = Buffer.from(m[1], "base64");
  return buf.length >= 500 && buf.length <= FOTO_MAX_BYTES ? buf : null;
}

export async function guardarFoto(admin, orgId, quem, id, dataUrl) {
  const args = base(orgId, quem, id);
  const buf = conferirFotoPedido(dataUrl);
  if (!buf) throw new ErroPedido(...MENSAGENS.foto_invalida, "foto_invalida");
  const pedido = await ler(admin.from("pedidos_profissionais").select("id").eq("id", id).eq("org_id", orgId).maybeSingle());
  if (!pedido) throw new ErroPedido(...MENSAGENS.pedido_nao_encontrado, "pedido_nao_encontrado");
  const caminho = `${orgId}/${id}/${randomUUID()}.jpg`;
  const { error } = await admin.storage.from(BUCKET_PEDIDOS).upload(caminho, buf, { contentType: "image/jpeg", upsert: false });
  if (error) throw new ErroPedido(502, "A foto não subiu. Tente de novo.");
  try {
    await rpc(admin, "pedprof_foto", { ...args, p_caminho: caminho });
  } catch (e) {
    await admin.storage.from(BUCKET_PEDIDOS).remove([caminho]); // não entrou no pedido: não deixa sobra
    throw e;
  }
}

const idsLidos = (fotos) => (fotos || []).slice(-FOTOS_POR_LEITURA).map((f) => f.id);

/** Última conferência por IA; `atual` = nenhuma foto entrou depois dela. */
function ultimaLeitura(eventos, fotos) {
  const e = (eventos || []).filter((x) => x.tipo === "foto_ia").at(-1);
  if (!e) return null;
  const { fotos: ids, leitura } = e.detalhes || {};
  return { ...leitura, quando: e.created_at, atual: JSON.stringify(ids) === JSON.stringify(idsLidos(fotos)) };
}

/** A IA conta o que vê nas fotos. Só avisa: não muda a separação, não libera e não barra. */
export async function conferirFotoIA(admin, orgId, quem, id, ler_ = lerCaixaNaFoto) {
  const { pedido, itens, separacao, doPedido } = await lerPedido(admin, orgId, id);
  if (!["em_separacao", "conferido"].includes(pedido.status)) throw new ErroPedido(...MENSAGENS.situacao_invalida, "situacao_invalida");
  const [fotos, eventos] = await Promise.all([
    doPedido("pedido_profissional_fotos", "id, caminho, created_at", "created_at"),
    doPedido("pedido_profissional_eventos", "id, tipo, detalhes, created_at", "id"),
  ]);
  if (!fotos?.length) throw new ErroPedido(400, "Tire uma foto da caixa aberta primeiro.", "foto_obrigatoria");
  if (ultimaLeitura(eventos, fotos)?.atual) return; // mesmas fotos: não gasta outro uso de IA

  const est = await estoqueDaOrg(admin, orgId);
  const doItem = itens.map((i) => ({ ...i, produto_nome: est.nomeAtual(i.produto_id, i.produto_nome) }));
  const nomes = new Set(doItem.map((i) => chaveProduto(i.produto_nome)));
  const usadas = fotos.slice(-FOTOS_POR_LEITURA);
  const imagens = await Promise.all(
    usadas.map(async (f) => {
      const { data, error } = await admin.storage.from(BUCKET_PEDIDOS).download(f.caminho);
      if (error || !data) throw new ErroPedido(502, "Não consegui abrir a foto. Tente de novo.");
      return Buffer.from(await data.arrayBuffer());
    })
  );
  let leitura;
  try {
    leitura = await ler_({
      orgId,
      userId: quem.id,
      itens: doItem.map((i) => ({ id: i.id, nome: i.produto_nome })),
      outros: est.produtos.filter((p) => p.ativo !== false && !nomes.has(chaveProduto(p.nome))).map((p) => ({ id: p.id, nome: p.nome })),
      fotos: imagens,
    });
  } catch (e) {
    if (e?.limiteIA) throw new ErroPedido(e.status, e.message, "limite_ia");
    console.error("[pedidos-profissionais] foto IA:", String(e?.message || e).replace(/sk-[\w-]+/g, "sk-…").slice(0, 200));
    throw new ErroPedido(502, "A IA não respondeu agora. Confira na caixa e siga com o pedido.", "ia_fora");
  }
  if (!leitura) throw new ErroPedido(502, "A IA não conseguiu ler a foto. Tente outra foto ou confira na caixa.", "ia_fora");
  await ler(
    admin.from("pedido_profissional_eventos").insert({
      org_id: orgId,
      pedido_id: id,
      tipo: "foto_ia",
      de_status: pedido.status,
      para_status: pedido.status,
      ator_tipo: "equipe",
      ator_id: quem.id,
      ator_nome: quem.nome,
      detalhes: { fotos: usadas.map((f) => f.id), leitura, pontos: compararFoto(doItem, separacao, leitura) },
    })
  );
}

/** As diferenças são calculadas aqui, sobre o que está gravado; a tela só manda o motivo. */
export async function conferirPedido(admin, orgId, quem, id, { versao, motivo, vencimento } = {}) {
  const args = base(orgId, quem, id);
  const { pedido, itens, separacao } = await lerPedido(admin, orgId, id);
  if (pedido.conferido_em) throw new ErroPedido(...MENSAGENS.ja_conferido, "ja_conferido");
  // A pessoa confere o que está vendo: se outra mudou a separação, precisa olhar de novo.
  if (pedido.versao !== Number(versao)) throw new ErroPedido(...MENSAGENS.outra_pessoa_mudou, "outra_pessoa_mudou");
  const diferencas = diferencasDe(itens, separacao, await estoqueDaOrg(admin, orgId));
  if (diferencas.length && String(motivo ?? "").trim().length < 5) {
    const e = new ErroPedido(400, "Há diferenças. Corrija a separação ou escreva o motivo para liberar.", "motivo_obrigatorio");
    e.diferencas = diferencas;
    throw e;
  }
  return rpc(admin, "pedprof_conferir", {
    ...args,
    p_versao: pedido.versao,
    p_diferencas: diferencas,
    p_motivo: texto(motivo, 1000),
    p_vencimento: /^\d{4}-\d{2}-\d{2}$/.test(String(vencimento || "")) ? vencimento : null,
  });
}

export const enviarPedido = (admin, orgId, quem, id, info) => rpc(admin, "pedprof_enviar", { ...base(orgId, quem, id), p_info: texto(info, 300) });
export const marcarEntregue = (admin, orgId, quem, id) => rpc(admin, "pedprof_entregar", { ...base(orgId, quem, id), p_compradora: null });
export const resolverReclamacao = (admin, orgId, quem, id, relato) => rpc(admin, "pedprof_resolver_reclamacao", { ...base(orgId, quem, id), p_texto: String(relato ?? "") });
export const cancelarPedido = (admin, orgId, quem, id, motivo, voltou) =>
  rpc(admin, "pedprof_cancelar", { ...base(orgId, quem, id), p_motivo: String(motivo ?? ""), p_voltou: typeof voltou === "boolean" ? voltou : null });

/** Resposta de erro das duas rotas: mensagem para a pessoa, detalhe só no registro do servidor. */
export function responderErro(res, e, rotulo) {
  if (e instanceof ErroPedido) {
    return res.status(e.status).json({ error: e.message, codigo: e.codigo, ...(e.diferencas ? { diferencas: e.diferencas } : {}) });
  }
  console.error(rotulo, e?.message || e);
  return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo em instantes." });
}
