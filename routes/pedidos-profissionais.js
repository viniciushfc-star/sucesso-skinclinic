/**
 * Pedidos de profissionais (equipe).
 * POST /api/pedidos-profissionais { org_id, acao, ... } com login.
 * pedidos:manage   = ver, separar, conferir, enviar e cancelar.
 * pedidos:cadastro = cadastrar e aprovar compradoras, gerar link, liberar produtos.
 */
import { requireStaffAccess, sendAuthError, getAdminClient } from "../lib/api-auth.js";
import * as pp from "../lib/pedidos-profissionais.js";
import { abrirDocumento, avaliarDocumento } from "../lib/pedidos-certificado.js";

const ver = "pedidos:manage";
const cadastro = "pedidos:cadastro";

/** acao → [permissão, o que faz]. */
export const ACOES = {
  lista: [ver, async (c) => ({ pedidos: await pp.listarPedidos(c.admin, c.orgId) })],
  pedido: [ver, (c, b) => pp.verPedido(c.admin, c.orgId, b.id)],
  iniciar: [ver, (c, b) => pp.iniciarSeparacao(c.admin, c.orgId, c.quem, b.id)],
  separar: [ver, async (c, b) => ({ versao: await pp.salvarSeparacao(c.admin, c.orgId, c.quem, b.id, b.versao, b.linhas) })],
  foto: [ver, (c, b) => pp.guardarFoto(c.admin, c.orgId, c.quem, b.id, b.foto)],
  foto_ia: [ver, (c, b) => pp.conferirFotoIA(c.admin, c.orgId, c.quem, b.id)],
  conferir: [ver, (c, b) => pp.conferirPedido(c.admin, c.orgId, c.quem, b.id, b)],
  enviar: [ver, (c, b) => pp.enviarPedido(c.admin, c.orgId, c.quem, b.id, b.info)],
  entregue: [ver, (c, b) => pp.marcarEntregue(c.admin, c.orgId, c.quem, b.id)],
  cancelar: [ver, (c, b) => pp.cancelarPedido(c.admin, c.orgId, c.quem, b.id, b.motivo, b.voltou)],
  resolver: [ver, (c, b) => pp.resolverReclamacao(c.admin, c.orgId, c.quem, b.id, b.texto)],
  compradoras: [cadastro, async (c) => ({ compradoras: await pp.listarCompradoras(c.admin, c.orgId) })],
  compradora_salvar: [cadastro, (c, b) => pp.salvarCompradora(c.admin, c.orgId, c.quem.id, b.dados)],
  compradora_situacao: [cadastro, (c, b) => pp.mudarCompradora(c.admin, c.orgId, c.quem.id, b.id, b.situacao)],
  compradora_link: [cadastro, (c, b) => pp.gerarLink(c.admin, c.orgId, c.quem.id, b.id, c.baseUrl)],
  compradora_convidar: [cadastro, (c, b) => pp.convidarCompradora(c.admin, c.orgId, c.quem.id, b, c.baseUrl)],
  documento_abrir: [cadastro, (c, b) => abrirDocumento(c.admin, c.orgId, b.id)],
  documento_avaliar: [cadastro, (c, b) => avaliarDocumento(c.admin, c.orgId, c.quem.id, b.id, b.aceito, b.motivo)],
  produtos: [cadastro, (c) => pp.listarProdutos(c.admin, c.orgId)],
  produto_liberar: [cadastro, (c, b) => pp.liberarProduto(c.admin, c.orgId, b.id, b.liberado)],
  produto_preco: [cadastro, (c, b) => pp.precoProfissional(c.admin, c.orgId, b.id, b.preco)],
  ligar_venda: [cadastro, (c, b) => pp.ligarVenda(c.admin, c.orgId, b.ligada)],
};

export default async function pedidosProfissionais(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  res.setHeader("Cache-Control", "no-store");
  const acao = String(req.body?.acao || "");
  if (!Object.hasOwn(ACOES, acao)) return res.status(400).json({ error: "Ação inválida." });
  const [permission, fazer] = ACOES[acao];

  let auth;
  try {
    auth = await requireStaffAccess(req, { permission });
  } catch (e) {
    return sendAuthError(res, e);
  }
  try {
    const admin = getAdminClient();
    const { data: perfil } = await admin.from("profiles").select("nome").eq("id", auth.user.id).maybeSingle();
    const quem = { id: auth.user.id, nome: perfil?.nome || auth.user.user_metadata?.full_name || auth.user.email || "Equipe" };
    const baseUrl = (process.env.BASE_URL || req.headers.origin || "http://localhost:3000").replace(/\/$/, "");
    const r = await fazer({ admin, orgId: auth.orgId, quem, baseUrl }, req.body);
    return res.status(200).json({ ok: true, ...(r && typeof r === "object" ? r : {}) });
  } catch (e) {
    return responder(res, e);
  }
}

const responder = (res, e) => pp.responderErro(res, e, "[pedidos-profissionais]");
