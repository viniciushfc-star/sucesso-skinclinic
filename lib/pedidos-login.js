/**
 * Login da profissional que compra da clínica (pedidos.html).
 * O link da clínica serve só para o primeiro acesso: cria a senha e é gasto.
 * Depois ela entra com e-mail e senha, e o aparelho continua conectado enquanto for usado.
 * Senha por cadastro: cada clínica é separada; a mesma senha em duas deixa escolher a clínica.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { hashPortalToken } from "./portal-token.js";
import { avisarClinica, ErroPedido, ler, rpc } from "./pedidos-profissionais.js";
import { documentosDela, nomeArquivo, subirArquivo } from "./pedidos-certificado.js";
import { cpfValido, dataNascimentoOk } from "../js/utils/cadastro-publico.js";
import { lerHorario } from "../js/utils/horario-entrega.js";
import { emailPortalNorm, senhaPortalOk } from "../js/utils/portal-login.js";

const scrypt = promisify(scryptCb);
const CUSTO = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const COOKIE = "sc_pedidos";
const CAMINHO = "/api/pedidos-portal";
/** O prazo recomeça a cada uso: só sai sozinho o aparelho parado há seis meses. */
export const SESSAO_DIAS = 180;
const HORA = 3600000;
const TENTATIVAS = 5;
const JANELA_MIN = 15;

const novoCodigo = () => randomBytes(32).toString("base64url");
const codigoOk = (t) => typeof t === "string" && t.length >= 32 && t.length <= 200;
const expira = () => new Date(Date.now() + SESSAO_DIAS * 24 * HORA).toISOString();

export async function hashSenha(senha) {
  const sal = randomBytes(16);
  return `scrypt$${sal.toString("base64")}$${(await scrypt(senha, sal, 32, CUSTO)).toString("base64")}`;
}

export async function senhaConfere(senha, guardado) {
  const [tipo, sal, hash] = String(guardado || "").split("$");
  if (tipo !== "scrypt" || !sal || !hash) return false;
  const certo = Buffer.from(hash, "base64");
  const dado = await scrypt(String(senha), Buffer.from(sal, "base64"), 32, CUSTO);
  return certo.length === dado.length && timingSafeEqual(certo, dado);
}

/* ---------- Cookie: o código da sessão nunca fica ao alcance do JavaScript da página ---------- */

export function lerCookie(req) {
  for (const parte of String(req.headers?.cookie || "").split(";")) {
    const i = parte.indexOf("=");
    if (parte.slice(0, i).trim() === COOKIE) return parte.slice(i + 1).trim();
  }
  return "";
}
export const porCookie = (res, codigo) =>
  res.setHeader("Set-Cookie", `${COOKIE}=${codigo}; Path=${CAMINHO}; HttpOnly; Secure; SameSite=Strict; Max-Age=${codigo ? SESSAO_DIAS * 86400 : 0}`);

/* ---------- Sessão ---------- */

/** Cadastros não bloqueados (quem espera aprovação entra só para ver a situação) cujos acessos não foram derrubados depois que este aparelho entrou. */
async function contasValidas(admin, ids, desde) {
  const lista = (await ler(admin.from("compradoras_profissionais").select("id, org_id, nome, status, acessos_desde").in("id", ids))) || [];
  return lista.filter((c) => ["aprovada", "pendente"].includes(c.status) && Date.parse(desde) >= Date.parse(c.acessos_desde));
}

/** Código do aparelho → compradora. Vencido, desconectado ou bloqueada = null. */
export async function sessaoCompradora(admin, codigo) {
  if (!codigoOk(codigo)) return null;
  const s = await ler(
    admin
      .from("compradora_sessoes")
      .select("id, org_id, compradora_id, contas, created_at, last_used_at")
      .eq("token_hash", hashPortalToken(codigo))
      .gt("expires_at", new Date().toISOString())
      .maybeSingle()
  );
  if (!s) return null;
  const contas = await contasValidas(admin, s.contas, s.created_at);
  const c = contas.find((x) => x.id === s.compradora_id && x.org_id === s.org_id);
  if (!c) return null;
  if (Date.now() - Date.parse(s.last_used_at) > HORA) {
    await ler(admin.from("compradora_sessoes").update({ last_used_at: new Date().toISOString(), expires_at: expira() }).eq("id", s.id));
  }
  return { id: s.id, orgId: c.org_id, compradoraId: c.id, nome: c.nome, aprovada: c.status === "aprovada", contas };
}

/** Só id e nome da clínica: o que a tela precisa para ela escolher. */
export async function clinicasDe(admin, contas) {
  const orgs = (await ler(admin.from("organizations").select("id, name").in("id", contas.map((c) => c.org_id)))) || [];
  return contas.map((c) => ({ id: c.id, clinica: orgs.find((o) => o.id === c.org_id)?.name || "Clínica" }));
}

export async function trocarClinica(admin, sessao, conta) {
  const c = sessao.contas.find((x) => x.id === conta);
  if (!c) throw new ErroPedido(403, "Entre de novo para abrir esta clínica.");
  await ler(admin.from("compradora_sessoes").update({ org_id: c.org_id, compradora_id: c.id }).eq("id", sessao.id));
}

export async function sair(admin, codigo) {
  if (codigoOk(codigo)) await ler(admin.from("compradora_sessoes").delete().eq("token_hash", hashPortalToken(codigo)));
}

/* ---------- Primeiro acesso ---------- */

const linkInvalido = () => new ErroPedido(410, "Este link já foi usado ou venceu. Entre com seu e-mail e senha, ou peça um novo link para a clínica.", "link_invalido");

async function donaDoLink(admin, token) {
  if (!codigoOk(token)) throw linkInvalido();
  const link = await ler(
    admin.from("compradora_links").select("org_id, compradora_id").eq("token_hash", hashPortalToken(token)).is("revoked_at", null).gt("expires_at", new Date().toISOString()).maybeSingle()
  );
  const c = link && (await ler(admin.from("compradoras_profissionais").select("nome, email, telefone, status").eq("id", link.compradora_id).eq("org_id", link.org_id).maybeSingle()));
  if (!c || !["aprovada", "pendente"].includes(c.status)) throw linkInvalido();
  const ids = { orgId: link.org_id, compradoraId: link.compradora_id };
  // Convidada pelo celular e ainda sem certificado: preenche o próprio cadastro.
  return { ...c, ...ids, cadastro: c.status === "pendente" && !(await documentosDela(admin, ids)).length };
}

/** Abrir o link não gasta: só mostra de qual clínica é e o que falta fazer. */
export async function verLink(admin, token) {
  const c = await donaDoLink(admin, token);
  const org = await ler(admin.from("organizations").select("name").eq("id", c.orgId).maybeSingle());
  return { clinica: org?.name || "", nome: [c.email, c.telefone].includes(c.nome) ? "" : c.nome, email: c.email || "", cadastro: c.cadastro, ...(c.cadastro && { telefone: c.telefone || "" }) };
}

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 160;

/** Cria a senha e devolve o código do aparelho. */
export async function criarSenha(admin, { token, email, senha } = {}) {
  if (!codigoOk(token)) throw linkInvalido();
  const e = emailPortalNorm(email);
  if (!emailOk(e)) throw new ErroPedido(400, "Confira o e-mail.");
  if (!senhaPortalOk(senha)) throw new ErroPedido(400, "A senha precisa ter de 8 a 72 caracteres, sem espaço.");
  const codigo = novoCodigo();
  await rpc(admin, "pedprof_primeiro_acesso", {
    p_token_hash: hashPortalToken(token),
    p_email: e,
    p_senha_hash: await hashSenha(senha),
    p_sessao_hash: hashPortalToken(codigo),
    p_expira: expira(),
  });
  return codigo;
}

/** Ela preenche os dados, manda o certificado e cria a senha. Fica esperando a clínica aprovar. */
export async function autocadastro(admin, b = {}) {
  const dona = await donaDoLink(admin, b.token);
  if (!dona.cadastro) throw linkInvalido();
  const e = emailPortalNorm(b.email);
  const campo = (v, max, oque) => {
    const s = String(v ?? "").trim().slice(0, max);
    if (!s) throw new ErroPedido(400, `Preencha ${oque}.`);
    return s;
  };
  const dados = {
    nome: campo(b.nome, 120, "seu nome"),
    telefone: campo(b.telefone, 40, "seu WhatsApp"),
    documento: campo(b.documento, 30, "seu CPF"),
    rg: campo(b.rg, 30, "seu RG"),
    data_nascimento: campo(b.data_nascimento, 10, "sua data de nascimento"),
    registro_profissional: campo(b.registro_profissional, 60, "sua profissão ou o curso que você faz"),
    endereco: [
      campo(b.endereco, 120, "o endereço, com número"),
      String(b.complemento ?? "").trim().slice(0, 40), // casa não tem
      campo(b.bairro, 60, "o bairro"),
      campo(b.cidade, 60, "a cidade"),
      `CEP ${campo(b.cep, 9, "o CEP")}`,
    ].filter(Boolean).join(" · "),
    horario_entrega: campo(b.horario_entrega, 30, "o horário para receber"),
  };
  if (!cpfValido(dados.documento)) throw new ErroPedido(400, "Confira o CPF: os números não batem.");
  if (!dataNascimentoOk(dados.data_nascimento, new Date().toISOString().slice(0, 10))) throw new ErroPedido(400, "Confira a data de nascimento.");
  if (String(b.cep).replace(/\D/g, "").length !== 8) throw new ErroPedido(400, "Confira o CEP: são 8 números.");
  if (!lerHorario(dados.horario_entrega)) throw new ErroPedido(400, "Confira o horário para receber: o fim tem de ser depois do começo, até as 22h.");
  if (!emailOk(e)) throw new ErroPedido(400, "Confira o e-mail.");
  if (!senhaPortalOk(b.senha)) throw new ErroPedido(400, "A senha precisa ter de 8 a 72 caracteres, sem espaço.");
  if (b.declara !== true) throw new ErroPedido(400, "Marque a declaração de uso profissional.");
  const codigo = novoCodigo();
  await subirArquivo(admin, dona.orgId, dona.compradoraId, b.arquivo, async (caminho) =>
    rpc(admin, "pedprof_autocadastro", {
      p_token_hash: hashPortalToken(b.token),
      p_email: e,
      p_senha_hash: await hashSenha(b.senha),
      p_sessao_hash: hashPortalToken(codigo),
      p_expira: expira(),
      p_dados: dados,
      p_caminho: caminho,
      p_nome_arquivo: nomeArquivo(b.nome_arquivo),
    })
  );
  await avisarClinica(admin, dona.orgId, "Profissional esperando aprovação", `${dados.nome} fez o cadastro e mandou o certificado. Confira em Pedidos de profissionais, na aba Profissionais.`);
  return codigo;
}

/* ---------- Entrar ---------- */

/** Devolve { codigo } ou, se a senha vale em mais de uma clínica, { escolher }. */
export async function entrar(admin, { email, senha, conta } = {}) {
  const e = emailPortalNorm(email);
  const naoConfere = () => new ErroPedido(401, "E-mail ou senha não conferem.", "senha_errada");
  if (!emailOk(e) || !senhaPortalOk(senha)) throw naoConfere();

  // Mesma tabela do portal da paciente, com prefixo: uma não trava a outra.
  const chave = `prof:${e}`;
  const erros = await ler(
    admin.from("portal_login_tentativas").select("id").eq("email_norm", chave).gt("created_at", new Date(Date.now() - JANELA_MIN * 60000).toISOString()).limit(TENTATIVAS)
  );
  if (erros.length >= TENTATIVAS) throw new ErroPedido(429, `Muitas tentativas com este e-mail. Espere ${JANELA_MIN} minutos e tente de novo.`);
  await ler(admin.from("portal_login_tentativas").insert({ email_norm: chave }));

  const logins = (await ler(admin.from("compradora_logins").select("compradora_id, senha_hash").eq("email_norm", e).limit(20))) || [];
  // E-mail desconhecido leva o mesmo tempo: não dá para descobrir quem tem cadastro.
  if (!logins.length) await scrypt(senha, "sem cadastro", 32, CUSTO);
  const certas = [];
  for (const l of logins) if (await senhaConfere(senha, l.senha_hash)) certas.push(l.compradora_id);
  if (!certas.length) throw naoConfere();
  await ler(admin.from("portal_login_tentativas").delete().eq("email_norm", chave));

  const contas = await contasValidas(admin, certas, new Date(Date.now() + HORA).toISOString());
  if (!contas.length) throw new ErroPedido(403, "Seu acesso não está liberado. Fale com a clínica.", "nao_autorizada");
  const escolhida = conta ? contas.find((c) => c.id === conta) : contas.length === 1 ? contas[0] : null;
  if (!escolhida) return { escolher: await clinicasDe(admin, contas) };

  const codigo = novoCodigo();
  await ler(
    admin.from("compradora_sessoes").insert({ org_id: escolhida.org_id, compradora_id: escolhida.id, contas: contas.map((c) => c.id), token_hash: hashPortalToken(codigo), expires_at: expira() })
  );
  return { codigo };
}

