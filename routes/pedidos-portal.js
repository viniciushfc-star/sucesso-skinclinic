/**
 * Portal da profissional que compra da clínica (pedidos.html).
 * POST /api/pedidos-portal { acao, ... }
 * Sem estar conectada:
 *   link         { token }                 de qual clínica é o link de primeiro acesso
 *   criar_senha  { token, email, senha }   gasta o link e conecta o aparelho
 *   cadastrar    { token, dados, arquivo } a convidada preenche tudo e manda o certificado
 *   entrar       { email, senha, conta? }  conecta, ou devolve as clínicas para escolher
 *   sair
 * Conectada (cookie que só o servidor lê):
 *   ver          produtos liberados + os próprios pedidos
 *   trocar       { conta }
 *   certificado  { arquivo, nome }
 * Só depois de aprovada pela clínica:
 *   enviar       { chave, itens: [{ produto_id, quantidade }], total_visto, observacao }
 *   recebi       { pedido_id }
 *   problema     { pedido_id, tipo, texto }
 * Clínica e compradora saem sempre da sessão, nunca do corpo da chamada.
 */
import { getAdminClient } from "../lib/api-auth.js";
import { vitrine, criarPedido, confirmarRecebimento, reclamar, responderErro } from "../lib/pedidos-profissionais.js";
import { documentosDela, enviarDocumento } from "../lib/pedidos-certificado.js";
import * as login from "../lib/pedidos-login.js";

export default async function pedidosPortal(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  res.setHeader("Cache-Control", "no-store");
  const ok = (r = {}) => res.status(200).json({ ok: true, ...r });
  try {
    const admin = getAdminClient();
    const b = req.body || {};
    const acao = String(b.acao || "ver");
    const codigo = login.lerCookie(req);

    if (acao === "link") return ok(await login.verLink(admin, b.token));
    if (acao === "criar_senha") {
      login.porCookie(res, await login.criarSenha(admin, b));
      return ok();
    }
    if (acao === "cadastrar") {
      login.porCookie(res, await login.autocadastro(admin, b));
      return ok();
    }
    if (acao === "entrar") {
      const r = await login.entrar(admin, b);
      if (r.codigo) login.porCookie(res, r.codigo);
      return ok(r.escolher ? { escolher: r.escolher } : {});
    }
    if (acao === "sair") {
      await login.sair(admin, codigo);
      login.porCookie(res, "");
      return ok();
    }

    const sessao = await login.sessaoCompradora(admin, codigo);
    if (!sessao) return res.status(401).json({ error: "Entre com seu e-mail e senha.", codigo: "entrar" });
    switch (acao) {
      case "ver": {
        const [v, clinicas, documentos] = await Promise.all([vitrine(admin, sessao), login.clinicasDe(admin, sessao.contas), documentosDela(admin, sessao)]);
        login.porCookie(res, codigo); // renova o prazo no aparelho
        return ok({ ...v, conta: sessao.compradoraId, clinicas, documentos, aprovada: sessao.aprovada });
      }
      case "trocar":
        await login.trocarClinica(admin, sessao, b.conta);
        return ok();
      case "certificado":
        await enviarDocumento(admin, sessao, b);
        return ok();
    }
    if (!sessao.aprovada) return res.status(403).json({ error: "A clínica ainda vai aprovar seu cadastro." });
    switch (acao) {
      case "enviar":
        return ok({ pedido: await criarPedido(admin, sessao, b) });
      case "recebi":
        await confirmarRecebimento(admin, sessao, b.pedido_id);
        return ok();
      case "problema":
        await reclamar(admin, sessao, b.pedido_id, b.tipo, b.texto);
        return ok();
      default:
        return res.status(400).json({ error: "Ação inválida." });
    }
  } catch (e) {
    return responderErro(res, e, "[pedidos-portal]");
  }
}
