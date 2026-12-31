/**
 * Pedidos de profissionais: tela da equipe.
 * Lista → pedido → separar (item, quantidade e lote) → foto → conferir → enviar.
 * As regras valem no servidor; aqui a comparação aparece na hora só para ajudar.
 */
import { pedidosApi, fotoParaEnviar } from "../services/pedidos-profissionais.service.js";
import { compararSeparacao, SITUACOES_PEDIDO, TIPOS_RECLAMACAO, MOTIVO_MINIMO } from "../utils/pedido-profissional.js";
import { compararFoto } from "../utils/pedido-foto-ia.js";
import { separarHorario } from "../utils/horario-entrega.js";
import { chaveProduto } from "../utils/estoque-chave.js";
import { checkPermission } from "../core/permissions.js";
import { openModal, closeModal, confirmar } from "../ui/modal.js";
import { abrirConvite, mostrarLink } from "../ui/convite-profissional.js";
import { abrirListaDePrecos } from "./estoque-lista-precos.js";
import { perguntar } from "../ui/pergunta.js";
import { toast, toastErro } from "../ui/toast.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js";
import { mensagemDeErro } from "../core/errors.js";
import { dinheiro, data as fmtData, dataHora } from "../utils/formato.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const $ = (sel) => raiz.querySelector(sel);
const valor = (id) => document.getElementById(id)?.value ?? "";

let raiz = null;
let aba = "pedidos";
let filtro = "abertos";
let podeCadastro = false;
/** Pedido aberto: { d: dados do servidor, linhas: separação na tela, mudou: bool }. */
let atual = null;

const EVENTOS = {
  criado: "Pedido recebido",
  separacao_iniciada: "Começou a separar",
  separacao_salva: "Salvou a separação",
  foto: "Tirou foto",
  foto_ia: "Conferiu a foto com IA",
  conferido: "Conferiu e liberou",
  enviado: "Enviou",
  entregue: "Entrega confirmada",
  reclamacao: "Compradora avisou um problema",
  reclamacao_resolvida: "Problema resolvido",
  cancelado: "Cancelou",
};

export async function init() {
  raiz = document.getElementById("pedidosProfApp");
  if (!raiz) return;
  raiz.onclick = aoClicar;
  raiz.onchange = aoMudar;
  raiz.oninput = aoDigitar;
  podeCadastro = await checkPermission("pedidos:cadastro").catch(() => false);
  if (!podeCadastro) aba = "pedidos";
  atual = null;
  await desenhar();
}

async function desenhar() {
  const abas = podeCadastro
    ? `<div class="gestao-abas-nav" role="tablist">${[["pedidos", "Pedidos"], ["compradoras", "Profissionais"], ["produtos", "Produtos liberados"]]
        .map(([k, r]) => `<button type="button" role="tab" class="gestao-abas-tab${aba === k ? " is-active" : ""}" aria-selected="${aba === k}" data-pp="aba" data-aba="${k}">${r}</button>`)
        .join("")}</div>`
    : "";
  raiz.innerHTML = `${abas}<div id="ppCorpo">${carregandoHtml()}</div>`;
  const corpo = $("#ppCorpo");
  try {
    const html = aba === "compradoras" ? await htmlCompradoras() : aba === "produtos" ? await htmlProdutos() : await htmlLista();
    if (corpo.isConnected) corpo.innerHTML = html;
  } catch (e) {
    if (corpo.isConnected) corpo.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(e))}</p>`;
  }
}

/* ---------- Lista de pedidos ---------- */

const temProblema = (p) => p.reclamacao_em && !p.reclamacao_resolvida_em;
const selo = (s) => `<span class="pp-selo pp-selo--${esc(s)}">${esc(SITUACOES_PEDIDO[s] || s)}</span>`;

async function htmlLista() {
  const { pedidos } = await pedidosApi("lista");
  const grupos = {
    abertos: pedidos.filter((p) => !["entregue", "cancelado"].includes(p.status) || temProblema(p)),
    fechados: pedidos.filter((p) => ["entregue", "cancelado"].includes(p.status) && !temProblema(p)),
  };
  // Problema primeiro; depois o que chegou antes.
  grupos.abertos.sort((a, b) => Number(!!temProblema(b)) - Number(!!temProblema(a)));
  const lista = grupos[filtro];
  return `<div class="pp-filtros">
      <button type="button" class="btn-secondary btn-sm" data-pp="filtro" data-filtro="abertos" aria-pressed="${filtro === "abertos"}">Para resolver (${grupos.abertos.length})</button>
      <button type="button" class="btn-secondary btn-sm" data-pp="filtro" data-filtro="fechados" aria-pressed="${filtro === "fechados"}">Encerrados (${grupos.fechados.length})</button>
    </div>
    ${lista.length
      ? lista.map((p) => `<button type="button" class="pp-linha" data-pp="abrir" data-id="${esc(p.id)}">
          <span class="pp-linha-info"><strong>Nº ${p.numero} · ${esc(p.compradora)}</strong><small>${esc([dataHora(p.created_at), p.horario && `receber ${p.horario}`].filter(Boolean).join(" · "))}</small></span>
          ${temProblema(p) ? `<span class="pp-selo pp-selo--problema">Problema na entrega</span>` : ""}
          ${selo(p.status)}<span class="pp-valor">${dinheiro(p.valor_conferido ?? p.total)}</span>
        </button>`).join("")
      : vazioHtml({ icone: "caixa", titulo: filtro === "abertos" ? "Nenhum pedido para resolver" : "Nenhum pedido encerrado", texto: filtro === "abertos" ? "Quando uma profissional pedir, aparece aqui." : "" })}`;
}

/* ---------- Pedido ---------- */

async function abrirPedido(id) {
  raiz.innerHTML = carregandoHtml("Abrindo o pedido…");
  try {
    const d = await pedidosApi("pedido", { id });
    atual = { d, linhas: linhasDaTela(d), mudou: false };
    desenharPedido();
  } catch (e) {
    toastErro(e);
    atual = null;
    await desenhar();
  }
}

/** Cada item tem pelo menos uma linha para preencher. */
function linhasDaTela(d) {
  const linhas = d.separacao.map((s) => ({ item_id: s.item_id, produto_id: s.produto_id, produto_nome: s.produto_nome, quantidade: String(s.quantidade), lote: s.lote || "" }));
  for (const i of d.itens) {
    if (!linhas.some((l) => l.item_id === i.id)) linhas.push({ item_id: i.id, produto_id: i.produto_id, produto_nome: i.produto_nome, quantidade: "", lote: "" });
  }
  return linhas;
}

function desenharPedido() {
  const { d } = atual;
  const p = d.pedido;
  const separando = p.status === "em_separacao";
  const c = d.compradora || {};
  const { horario, recado } = separarHorario(p.observacao);
  raiz.innerHTML = `
    <button type="button" class="btn-secondary btn-sm" data-pp="voltar">← Todos os pedidos</button>
    <div class="view-card pp-topo">
      <h3>Pedido nº ${p.numero} · ${esc(c.nome)} ${selo(p.status)}</h3>
      <p class="view-hint">${esc(dataHora(p.created_at))} · Total do pedido ${dinheiro(p.total)}${p.valor_conferido != null && Number(p.valor_conferido) !== Number(p.total) ? ` · A cobrar ${dinheiro(p.valor_conferido)}` : ""}</p>
      ${c.telefone ? `<p class="view-hint">Telefone: ${esc(c.telefone)}</p>` : ""}
      ${c.endereco ? `<p class="view-hint">Entrega: ${esc(c.endereco)}</p>` : ""}
      ${horario ? `<p><strong>Horário para receber:</strong> ${esc(horario)}</p>` : ""}
      ${recado ? `<p><strong>Recado:</strong> ${esc(recado)}</p>` : ""}
      ${p.envio_info ? `<p><strong>Envio:</strong> ${esc(p.envio_info)}</p>` : ""}
      ${p.cancelado_motivo ? `<p><strong>Cancelado:</strong> ${esc(p.cancelado_motivo)}</p>` : ""}
    </div>
    ${p.reclamacao_em ? htmlReclamacao(p) : ""}
    ${separando ? htmlSeparar() : htmlItens()}
    ${p.status === "recebido" ? "" : htmlFotos()}
    ${separando ? htmlConferir() : htmlAcoes(p)}
    ${["recebido", "em_separacao", "conferido", "enviado"].includes(p.status) ? `<button type="button" class="btn-secondary btn-sm pp-cancelar" data-pp="cancelar">Cancelar pedido</button>` : ""}
    <details class="view-card"><summary>Histórico (não pode ser alterado)</summary>${htmlHistorico()}</details>`;
  if (separando) atualizarComparacao();
  else atualizarIa();
}

function htmlReclamacao(p) {
  return `<div class="view-card pp-problema">
    <h3>${esc(TIPOS_RECLAMACAO[p.reclamacao_tipo] || "Problema na entrega")}</h3>
    <p>${esc(p.reclamacao_texto)}</p>
    <p class="view-hint">Avisado em ${esc(dataHora(p.reclamacao_em))}. Compare com as fotos e a separação abaixo.</p>
    ${p.reclamacao_resolvida_em ? `<p class="view-hint">Resolvido em ${esc(dataHora(p.reclamacao_resolvida_em))}.</p>` : `<button type="button" class="btn-primary btn-sm" data-pp="resolver">Marcar como resolvido</button>`}
  </div>`;
}

const separadoDe = (id) => atual.d.separacao.filter((s) => s.item_id === id);

function htmlItens() {
  const { d } = atual;
  const jaSeparado = d.separacao.length > 0;
  const lotes = (ls) => ls.map((s) => `${s.quantidade}${s.lote ? ` do lote ${esc(s.lote)}` : " sem lote"}`).join(", ") || "nada";
  return `<div class="view-card"><h3>Itens</h3><ul class="pp-itens">
    ${d.itens.map((i) => `<li><strong>${i.quantidade} × ${esc(i.produto_nome)}</strong> <span>${dinheiro(i.preco_unitario)} cada</span>${jaSeparado ? `<small>Separado: ${lotes(separadoDe(i.id))}</small>` : ""}</li>`).join("")}
    ${d.separacao.filter((s) => !s.item_id).map((s) => `<li class="pp-dif"><strong>${s.quantidade} × ${esc(s.produto_nome)}</strong><small>Fora do pedido${s.lote ? ` · lote ${esc(s.lote)}` : ""}</small></li>`).join("")}
  </ul>
  ${d.diferencas.length ? `<p><strong>Diferenças na conferência:</strong></p><ul class="pp-difs">${d.diferencas.map((x) => `<li>${esc(x.texto)}</li>`).join("")}</ul><p><strong>Motivo:</strong> ${esc(d.pedido.motivo_liberacao)}</p>` : ""}</div>`;
}

function linhaHtml(l, n, nomeEstoque) {
  const k = chaveProduto(nomeEstoque);
  const lotes = (atual.d.lotes || []).filter((x) => chaveProduto(x.produto_nome) === k && x.saldo > 0);
  return `<div class="pp-sep-linha">
    <label>Quantidade<input type="number" inputmode="numeric" min="0" max="9999" step="1" value="${esc(l.quantidade)}" data-pp-campo="quantidade" data-n="${n}"></label>
    <label>Lote<input type="text" maxlength="80" value="${esc(l.lote)}" list="ppLotes${n}" autocomplete="off" data-pp-campo="lote" data-n="${n}"></label>
    <datalist id="ppLotes${n}">${lotes.map((x) => `<option value="${esc(x.lote)}">tem ${x.saldo}${x.data_validade ? `, vence ${esc(String(x.data_validade).slice(0, 10).split("-").reverse().join("/"))}` : ""}</option>`).join("")}</datalist>
  </div>`;
}

function htmlSeparar() {
  const { d, linhas } = atual;
  const item = (i) => {
    const minhas = linhas.map((l, n) => [l, n]).filter(([l]) => l.item_id === i.id);
    return `<div class="pp-sep-item">
      <p><strong>${i.quantidade} × ${esc(i.produto_nome)}</strong></p>
      ${minhas.map(([l, n]) => linhaHtml(l, n, i.nome_estoque || i.produto_nome)).join("")}
      <button type="button" class="btn-secondary btn-sm" data-pp="completo" data-id="${esc(i.id)}">Peguei ${i.quantidade}</button>
      <button type="button" class="btn-secondary btn-sm" data-pp="mais-lote" data-id="${esc(i.id)}">Outro lote</button>
    </div>`;
  };
  const fora = linhas.map((l, n) => [l, n]).filter(([l]) => !l.item_id);
  return `<div class="view-card"><h3>1. Separar</h3>
    <p class="view-hint">Marque o que você colocou na caixa, com o lote que está na embalagem.</p>
    ${d.itens.map(item).join("")}
    ${fora.map(([l, n]) => `<div class="pp-sep-item pp-dif"><p><strong>${esc(l.produto_nome)}</strong> (fora do pedido)</p>${linhaHtml(l, n, l.produto_nome)}<button type="button" class="btn-secondary btn-sm" data-pp="tirar" data-n="${n}">Tirar</button></div>`).join("")}
    <label class="pp-fora">Foi junto algo que não está no pedido?
      <select data-pp-fora><option value="">Escolher produto…</option>${(d.produtos || []).map((x) => `<option value="${esc(x.id)}">${esc(x.nome)}</option>`).join("")}</select></label>
    <div id="ppComparacao" role="status"></div>
    <button type="button" class="btn-secondary" data-pp="salvar">Salvar separação</button></div>`;
}

function htmlFotos() {
  const { d } = atual;
  const podeTirar = ["em_separacao", "conferido"].includes(d.pedido.status);
  return `<div class="view-card"><h3>${d.pedido.status === "em_separacao" ? "2. Foto antes de fechar a caixa" : "Fotos da separação"}</h3>
    ${podeTirar ? `<p class="view-hint">Mostre todos os produtos e, se der, os lotes. A foto não pode ser apagada depois.</p>
    <label class="btn-secondary pp-foto-btn">Tirar foto<input type="file" accept="image/*" capture="environment" data-pp-foto class="sr-only"></label>` : ""}
    <div class="pp-fotos">${d.fotos.map((f) => (f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="Foto da separação de ${esc(dataHora(f.created_at))}" loading="lazy"></a>` : "")).join("") || `<p class="view-hint">Nenhuma foto ainda.</p>`}</div>
    ${podeTirar && d.fotos.length && !d.leitura?.atual ? `<button type="button" class="btn-secondary" data-pp="foto-ia">Conferir a foto com IA</button>` : ""}
    <div id="ppIa" role="status"></div></div>`;
}

function htmlConferir() {
  return `<div class="view-card"><h3>3. Conferir e liberar</h3>
    <div id="ppMotivoBox" hidden><label for="ppMotivo">Por que vai liberar com diferença? (obrigatório)</label>
      <textarea id="ppMotivo" rows="2" maxlength="1000"></textarea></div>
    <label for="ppVencimento">Vencimento da cobrança (combinado com a compradora)</label>
    <input type="date" id="ppVencimento" value="${new Date().toLocaleDateString("en-CA")}">
    <p class="view-hint">Ao liberar, os produtos saem do estoque e a cobrança entra em Contas a receber. Só o que estava no pedido é cobrado.</p>
    <button type="button" class="btn-primary" data-pp="conferir">Conferi, pode fechar a caixa</button></div>`;
}

function htmlAcoes(p) {
  if (p.status === "recebido") return `<button type="button" class="btn-primary" data-pp="iniciar">Começar a separar</button>`;
  if (p.status === "conferido") return `<div class="view-card"><h3>Enviar</h3><label for="ppEnvio">Como vai? (transportadora, rastreio, retirada…)</label><input type="text" id="ppEnvio" maxlength="300"><button type="button" class="btn-primary" data-pp="enviar">Marcar como enviado</button></div>`;
  if (p.status === "enviado") return `<div class="view-card"><p>Esperando a compradora confirmar pelo app.</p><button type="button" class="btn-secondary" data-pp="entregue">Ela já me avisou que recebeu</button></div>`;
  return "";
}

function htmlHistorico() {
  return `<ol class="pp-historico">${atual.d.eventos
    .map((e) => {
      const x = e.detalhes || {};
      const extra = [
        x.motivo && `Motivo: ${x.motivo}`,
        x.texto,
        x.info,
        ...(x.diferencas || []).map((f) => f.texto),
        e.tipo === "foto_ia" && !x.leitura?.foto_boa && x.leitura?.problema,
        e.tipo === "foto_ia" && x.leitura?.foto_boa && !x.pontos?.length && "A foto batia com o que estava marcado.",
        ...(x.pontos || []).map((f) => f.texto),
        e.tipo === "separacao_salva" && (x.linhas || []).map((l) => `${l.quantidade} × ${l.produto}${l.lote ? ` (lote ${l.lote})` : ""}`).join("; "),
        x.estoque_devolvido && "Os produtos voltaram para o estoque.",
        x.conta_ja_paga && "A cobrança já estava paga: combine a devolução do dinheiro.",
      ].filter(Boolean);
      return `<li><strong>${esc(EVENTOS[e.tipo] || e.tipo)}</strong> · ${esc(e.ator_nome)} · ${esc(dataHora(e.created_at))}${extra.map((t) => `<small>${esc(t)}</small>`).join("")}</li>`;
    })
    .join("")}</ol>`;
}

/* ---------- Separação na tela ---------- */

const preenchidas = () =>
  atual.linhas.filter((l) => Number(l.quantidade) > 0).map((l) => ({ item_id: l.item_id || null, produto_id: l.item_id ? null : l.produto_id, quantidade: Number(l.quantidade), lote: l.lote.trim() }));

function diferencasAgora() {
  const { d, linhas } = atual;
  const nomeDe = new Map(d.itens.map((i) => [i.id, i.nome_estoque || i.produto_nome]));
  return compararSeparacao(
    d.itens.map((i) => ({ ...i, produto_nome: nomeDe.get(i.id) })),
    linhas.filter((l) => Number(l.quantidade) > 0).map((l) => ({ ...l, lote: l.lote.trim(), quantidade: Number(l.quantidade), produto_nome: nomeDe.get(l.item_id) || l.produto_nome })),
    { lotes: d.lotes, semValidade: d.semValidade, hoje: new Date().toLocaleDateString("en-CA") }
  );
}

function atualizarComparacao() {
  const el = $("#ppComparacao");
  if (!el) return;
  const dif = diferencasAgora();
  el.innerHTML = dif.length
    ? `<div class="pp-aviso"><strong>Ainda não bate com o pedido:</strong><ul>${dif.map((x) => `<li>${esc(x.texto)}</li>`).join("")}</ul></div>`
    : `<p class="pp-ok">Tudo certo: igual ao pedido.</p>`;
  $("#ppMotivoBox").hidden = dif.length === 0;
  atualizarIa();
}

/** O que a IA viu na foto, contra o que está marcado agora. */
function pontosDaFoto() {
  const { d } = atual;
  if (!d.leitura?.foto_boa) return [];
  const linhas = d.pedido.status === "em_separacao" ? atual.linhas : d.separacao;
  return compararFoto(d.itens.map((i) => ({ ...i, produto_nome: i.nome_estoque || i.produto_nome })), linhas, d.leitura);
}

function atualizarIa() {
  const el = $("#ppIa");
  const l = atual.d.leitura;
  if (!el || !l) return;
  const pontos = pontosDaFoto();
  const velha = l.atual ? "" : `<p class="view-hint">Entrou foto nova depois desta conferência.</p>`;
  el.innerHTML = !l.foto_boa
    ? `<div class="pp-aviso"><strong>A IA não conseguiu conferir:</strong> ${esc(l.problema)}</div>${velha}`
    : pontos.length
      ? `<div class="pp-aviso"><strong>Olhe de novo na caixa:</strong><ul>${pontos.map((x) => `<li>${esc(x.texto)}</li>`).join("")}</ul></div><p class="view-hint">A IA pode errar, e não vê o que está embaixo. Quem decide é você.</p>${velha}`
      : `<p class="pp-ok">Tudo o que era esperado apareceu na foto.</p><p class="view-hint">A IA pode errar. Dê a última olhada antes de fechar.</p>${velha}`;
}

async function garantirSalvo() {
  if (!atual.mudou) return;
  const ruim = atual.linhas.find((l) => l.quantidade !== "" && !(Number.isInteger(Number(l.quantidade)) && Number(l.quantidade) >= 0));
  if (ruim) throw new Error("Use só números inteiros na quantidade.");
  const { versao } = await pedidosApi("separar", { id: atual.d.pedido.id, versao: atual.d.pedido.versao, linhas: preenchidas() });
  atual.d.pedido.versao = versao;
  atual.mudou = false;
}

/** Redesenha sem perder o motivo e o vencimento já escritos. */
function redesenharSeparacao() {
  const guardar = ["ppMotivo", "ppVencimento"].map((id) => [id, valor(id)]);
  desenharPedido();
  for (const [id, v] of guardar) if (v) document.getElementById(id).value = v;
}

async function recarregarMantendo() {
  const motivo = valor("ppMotivo");
  const venc = valor("ppVencimento");
  await abrirPedido(atual.d.pedido.id);
  if (atual && document.getElementById("ppMotivo")) {
    document.getElementById("ppMotivo").value = motivo;
    if (venc) document.getElementById("ppVencimento").value = venc;
  }
}

/* ---------- Profissionais e produtos ---------- */

let compradoras = [];

function textoAcesso({ acesso, link }) {
  if (acesso) return `Entra com ${acesso.email}${acesso.ultimo ? ` · último acesso ${dataHora(acesso.ultimo)}` : ""}`;
  return link ? `Ainda não criou a senha · link vale até ${fmtData(link.expires_at)}` : "Sem acesso: gere o link";
}

const SITUACAO_DOC = { enviado: "para conferir", aceito: "aceito", recusado: "pedimos outro" };

function htmlDocumentos(c) {
  if (!c.documentos.length) return c.acesso ? `<small>Ainda não mandou certificado.</small>` : "";
  return c.documentos
    .map((d) => `<div class="pp-doc"><button type="button" class="btn-secondary btn-sm" data-pp="ver-doc" data-id="${esc(d.id)}">Ver certificado</button>
      <small>${esc(d.nome_arquivo)} · ${esc(fmtData(d.created_at))} · <strong>${SITUACAO_DOC[d.situacao]}</strong>${d.motivo ? `: ${esc(d.motivo)}` : ""}</small>
      ${d.situacao === "enviado" ? `${c.status === "aprovada" ? `<button type="button" class="btn-primary btn-sm" data-pp="aceitar-doc" data-id="${esc(d.id)}">Aceitar</button>` : ""}<button type="button" class="btn-secondary btn-sm" data-pp="recusar-doc" data-id="${esc(d.id)}">Pedir outro</button>` : ""}</div>`)
    .join("");
}

async function htmlCompradoras() {
  ({ compradoras } = await pedidosApi("compradoras"));
  // Quem espera uma resposta da clínica vem primeiro.
  const espera = (c) => c.documentos.some((d) => d.situacao === "enviado");
  compradoras.sort((a, b) => espera(b) - espera(a));
  const rot = { pendente: "Esperando aprovação", aprovada: "Aprovada", bloqueada: "Bloqueada" };
  return `<div class="pp-comp-acoes"><button type="button" class="btn-primary" data-pp="convidar">Convidar pelo celular</button>
    <button type="button" class="btn-secondary" data-pp="nova-compradora">Eu mesma preencho</button></div>
    ${compradoras.length
      ? compradoras.map((c) => `<div class="view-card pp-comp">
          <div><strong>${esc(c.nome)}</strong> <span class="pp-selo pp-selo--${esc(c.status)}">${rot[c.status]}</span>
          <small>${esc([c.telefone, c.registro_profissional, c.documento, c.rg && `RG ${c.rg}`, c.data_nascimento && `Nasc. ${c.data_nascimento.split("-").reverse().join("/")}`].filter(Boolean).join(" · "))}</small>
          ${c.endereco ? `<small>${esc([c.endereco, c.horario_entrega && `recebe ${c.horario_entrega}`].filter(Boolean).join(" · "))}</small>` : ""}
          <small>${esc(textoAcesso(c))}</small>${htmlDocumentos(c)}</div>
          <div class="pp-comp-acoes">
            <button type="button" class="btn-secondary btn-sm" data-pp="editar-compradora" data-id="${esc(c.id)}">Editar</button>
            ${c.status === "aprovada"
              ? `<button type="button" class="btn-primary btn-sm" data-pp="link" data-id="${esc(c.id)}">${c.link || c.acesso ? "Novo link de acesso" : "Gerar link"}</button><button type="button" class="btn-secondary btn-sm" data-pp="bloquear" data-id="${esc(c.id)}">Bloquear</button>`
              : `${c.status === "pendente" && !c.acesso ? `<button type="button" class="btn-secondary btn-sm" data-pp="link" data-id="${esc(c.id)}">${c.link ? "Novo link" : "Gerar link"}</button>` : ""}<button type="button" class="btn-primary btn-sm" data-pp="aprovar" data-id="${esc(c.id)}">${c.status === "bloqueada" ? "Desbloquear" : "Aprovar"}</button>`}
          </div></div>`).join("")
      : vazioHtml({ icone: "equipe", titulo: "Nenhuma profissional cadastrada", texto: "Só compra quem você cadastrar e aprovar." })}`;
}

function formCompradora(c = {}) {
  const campo = (id, rot, v, extra = "") => `<label for="pp_${id}">${rot}</label><input type="text" id="pp_${id}" value="${esc(v)}" ${extra}>`;
  openModal(
    c.id ? "Editar profissional" : "Cadastrar profissional",
    `${campo("nome", "Nome", c.nome, 'required maxlength="120"')}
     ${campo("telefone", "WhatsApp", c.telefone, 'inputmode="tel" maxlength="40"')}
     ${campo("email", "E-mail (opcional)", c.email, 'maxlength="160"')}
     ${campo("documento", "CPF ou CNPJ (opcional)", c.documento, 'maxlength="30"')}
     ${campo("rg", "RG (opcional)", c.rg, 'maxlength="30"')}
     <label for="pp_data_nascimento">Data de nascimento (opcional)</label><input type="date" id="pp_data_nascimento" min="1900-01-01" value="${esc(c.data_nascimento)}">
     ${campo("registro_profissional", "Registro profissional (opcional)", c.registro_profissional, 'maxlength="60"')}
     ${campo("endereco", "Endereço de entrega (opcional)", c.endereco, 'maxlength="300"')}
     ${campo("horario_entrega", "Horário para receber (opcional, até 22h)", c.horario_entrega, 'maxlength="30" placeholder="das 18h às 22h" pattern="das [0-9]{1,2}h às [0-9]{1,2}h" title="Escreva assim: das 18h às 22h"')}
     ${campo("observacao", "Observação interna (ela não vê)", c.observacao, 'maxlength="500"')}`,
    async () => {
      const dados = { id: c.id || undefined };
      for (const k of ["nome", "telefone", "email", "documento", "rg", "data_nascimento", "registro_profissional", "endereco", "horario_entrega", "observacao"]) dados[k] = valor(`pp_${k}`);
      try {
        await pedidosApi("compradora_salvar", { dados });
        closeModal();
        toast(c.id ? "Cadastro atualizado." : "Cadastrada. Agora aprove para ela poder comprar.");
        await desenhar();
      } catch (e) {
        toastErro(e);
      }
    }
  );
}

async function htmlProdutos() {
  const { venda_ligada, produtos } = await pedidosApi("produtos");
  return `<div class="view-card">
      <label class="pp-chave"><input type="checkbox" data-pp-venda${venda_ligada ? " checked" : ""}> Receber pedidos de profissionais</label>
      <p class="pp-aviso">Antes de liberar toxina, preenchedores e medicamentos, confirme com seu contador e com a vigilância sanitária se a clínica pode revender.</p>
    </div>
    <p class="view-hint">Só aparece para elas o que você marcar aqui. Tudo começa desligado.</p>
    <p><button type="button" class="btn-secondary" data-pp="lista-precos">Cadastrar pela lista de preços (PDF)</button></p>
    ${produtos.length
      ? produtos.map((p) => `<div class="pp-produto" data-id="${esc(p.id)}">
          <label class="pp-chave"><input type="checkbox" data-pp-liberar${p.liberado_profissional ? " checked" : ""}> ${esc(p.nome)}</label>
          <label class="pp-preco">Preço para profissional (R$)<input type="number" min="0.01" step="0.01" value="${p.preco_profissional ?? ""}" data-pp-preco></label>
        </div>`).join("")
      : vazioHtml({ icone: "caixa", titulo: "Nenhum produto no estoque", acao: { rotulo: "Abrir estoque", view: "estoque" } })}`;
}

/* ---------- Eventos ---------- */

function aoDigitar(e) {
  const campo = e.target.dataset?.ppCampo;
  if (!campo || !atual) return;
  atual.linhas[Number(e.target.dataset.n)][campo] = e.target.value;
  atual.mudou = true;
  atualizarComparacao();
}

async function aoMudar(e) {
  const el = e.target;
  try {
    if (el.matches("[data-pp-fora]") && el.value) {
      const p = atual.d.produtos.find((x) => x.id === el.value);
      atual.linhas.push({ item_id: null, produto_id: p.id, produto_nome: p.nome, quantidade: "1", lote: "" });
      atual.mudou = true;
      redesenharSeparacao();
    } else if (el.matches("[data-pp-foto]") && el.files?.[0]) {
      const arquivo = el.files[0];
      el.disabled = true;
      toast("Enviando a foto…");
      if (atual.d.pedido.status === "em_separacao") await garantirSalvo();
      await pedidosApi("foto", { id: atual.d.pedido.id, foto: await fotoParaEnviar(arquivo) });
      toast("Foto guardada.", "success");
      await recarregarMantendo();
    } else if (el.matches("[data-pp-venda]")) {
      await pedidosApi("ligar_venda", { ligada: el.checked });
      toast(el.checked ? "Pedidos de profissionais ligados." : "Pedidos de profissionais desligados.");
    } else if (el.matches("[data-pp-preco]")) {
      await pedidosApi("produto_preco", { id: el.closest(".pp-produto").dataset.id, preco: el.value });
      toast("Preço salvo.");
    } else if (el.matches("[data-pp-liberar]")) {
      await pedidosApi("produto_liberar", { id: el.closest(".pp-produto").dataset.id, liberado: el.checked });
      toast(el.checked ? "Produto liberado para profissionais." : "Produto não aparece mais para profissionais.");
    }
  } catch (err) {
    if (el.type === "checkbox") el.checked = !el.checked;
    el.disabled = false;
    if (el.type === "file") el.value = "";
    toastErro(err);
  }
}

async function aoClicar(e) {
  const btn = e.target.closest("[data-pp]");
  if (!btn || btn.disabled) return;
  const id = btn.dataset.id;
  const acoes = {
    aba: () => { aba = btn.dataset.aba; return desenhar(); },
    filtro: () => { filtro = btn.dataset.filtro; return desenhar(); },
    abrir: () => abrirPedido(id),
    voltar: async () => {
      if (atual?.mudou && !(await confirmar("A separação que você marcou ainda não foi salva. Sair assim mesmo?", { titulo: "Sair sem salvar", ok: "Sair" }))) return;
      atual = null;
      await desenhar();
    },
    iniciar: () => fazer("iniciar"),
    completo: () => {
      const i = atual.d.itens.find((x) => x.id === id);
      const minhas = atual.linhas.filter((l) => l.item_id === id);
      minhas.forEach((l, n) => { l.quantidade = n === 0 ? String(i.quantidade) : ""; });
      atual.mudou = true;
      redesenharSeparacao();
    },
    "mais-lote": () => {
      const i = atual.d.itens.find((x) => x.id === id);
      atual.linhas.push({ item_id: id, produto_id: i.produto_id, produto_nome: i.produto_nome, quantidade: "", lote: "" });
      redesenharSeparacao();
    },
    tirar: () => { atual.linhas.splice(Number(btn.dataset.n), 1); atual.mudou = true; redesenharSeparacao(); },
    salvar: async () => { await garantirSalvo(); toast("Separação salva.", "success"); },
    "foto-ia": async () => {
      btn.textContent = "Olhando a foto…";
      try {
        await garantirSalvo();
        await pedidosApi("foto_ia", { id: atual.d.pedido.id });
        await recarregarMantendo();
      } finally {
        btn.textContent = "Conferir a foto com IA";
      }
    },
    conferir,
    enviar: () => fazer("enviar", { info: valor("ppEnvio") }, "Pedido enviado."),
    entregue: async () => {
      if (await confirmar("Marcar como entregue? Use só se a compradora já confirmou com você.", { titulo: "Entregue" })) await fazer("entregue", {}, "Marcado como entregue.");
    },
    cancelar,
    resolver: () => pedirTexto("Problema resolvido", "Como foi resolvido?", (texto) => fazer("resolver", { texto }, "Registrado no histórico.")),
    "nova-compradora": () => formCompradora(),
    "editar-compradora": () => formCompradora(compradoras.find((c) => c.id === id)),
    "lista-precos": () => abrirListaDePrecos({ depois: desenhar }),
    convidar: () => abrirConvite({ depois: desenhar }),
    "ver-doc": async () => {
      const janela = window.open("", "_blank"); // aberta no toque: o celular não bloqueia
      try {
        const { url } = await pedidosApi("documento_abrir", { id });
        if (janela) {
          janela.opener = null;
          janela.location.href = url;
        } else window.location.href = url;
      } catch (err) {
        janela?.close();
        throw err;
      }
    },
    "aceitar-doc": async () => { await pedidosApi("documento_avaliar", { id, aceito: true }); toast("Certificado aceito."); await desenhar(); },
    "recusar-doc": () => pedirTexto("Pedir outro certificado", "O que falta? (ela vai ler)", async (motivo) => {
      await pedidosApi("documento_avaliar", { id, aceito: false, motivo });
      toast("Pronto. Ela vê o recado quando abrir a página.");
      await desenhar();
    }),
    aprovar: async () => {
      const c = compradoras.find((x) => x.id === id);
      const semDoc = !c.documentos.some((d) => d.situacao !== "recusado");
      if (c.status === "pendente" && semDoc && !(await confirmar("Ela ainda não tem certificado válido aqui. Aprove só se você já conferiu por fora.", { titulo: "Aprovar sem certificado?", ok: "Aprovar assim mesmo" }))) return;
      await pedidosApi("compradora_situacao", { id, situacao: "aprovada" });
      toast(c.acesso ? "Aprovada. Ela já pode comprar." : "Aprovada. Agora gere o link.");
      await desenhar();
    },
    bloquear: async () => {
      if (!(await confirmar("Ela sai de todos os aparelhos agora e não consegue mais entrar. Os pedidos já feitos continuam com a equipe.", { titulo: "Bloquear profissional", ok: "Bloquear" }))) return;
      await pedidosApi("compradora_situacao", { id, situacao: "bloqueada" });
      await desenhar();
    },
    link: async () => {
      const c = compradoras.find((x) => x.id === id);
      const aviso = c.acesso
        ? "Use se ela esqueceu a senha ou perdeu o celular. A senha atual e os aparelhos conectados param de funcionar agora, e ela cria outra senha pelo link novo."
        : "O link que ela tem hoje para de funcionar. Gerar outro?";
      if ((c.link || c.acesso) && !(await confirmar(aviso, { titulo: "Novo link de acesso", ok: "Gerar" }))) return;
      const r = await pedidosApi("compradora_link", { id });
      await desenhar();
      mostrarLink(c, r, { convite: c.status === "pendente" });
    },
  };
  const acao = acoes[btn.dataset.pp];
  if (!acao) return;
  btn.disabled = true;
  try {
    await acao();
  } catch (err) {
    toastErro(err);
  } finally {
    btn.disabled = false;
  }
}

async function fazer(acao, corpo = {}, msg = "") {
  const r = await pedidosApi(acao, { ...corpo, id: atual.d.pedido.id });
  if (msg) toast(msg, "success");
  await abrirPedido(atual.d.pedido.id);
  return r;
}

async function conferir() {
  const motivo = valor("ppMotivo").trim();
  if (!preenchidas().length) throw new Error("Marque o que foi separado antes de conferir.");
  if (!atual.d.fotos.length) throw new Error("Tire pelo menos uma foto da caixa aberta antes de conferir.");
  const dif = diferencasAgora();
  if (dif.length && motivo.length < MOTIVO_MINIMO) {
    document.getElementById("ppMotivo")?.focus();
    throw new Error("Há diferenças. Corrija a separação ou escreva o motivo para liberar.");
  }
  const daFoto = pontosDaFoto().length;
  const pergunta = (daFoto ? `A IA apontou ${daFoto === 1 ? "1 ponto" : `${daFoto} pontos`} na foto. Você já olhou na caixa? ` : "") +
    (dif.length ? `Liberar com ${dif.length} diferença(s)? O motivo fica no histórico.` : "A separação está igual ao pedido. Liberar e baixar do estoque?");
  if (!(await confirmar(pergunta, { titulo: "Conferir pedido", ok: "Liberar" }))) return;
  await garantirSalvo();
  await fazer("conferir", { versao: atual.d.pedido.versao, motivo: dif.length ? motivo : "", vencimento: valor("ppVencimento") }, "Conferido. O estoque já baixou.");
}

function pedirTexto(titulo, rotulo, aoSalvar) {
  openModal(titulo, `<label for="ppTexto">${esc(rotulo)}</label><textarea id="ppTexto" rows="3" maxlength="1000" required></textarea>`, async () => {
    const texto = valor("ppTexto").trim();
    if (texto.length < MOTIVO_MINIMO) return toast("Escreva um pouco mais.", "error");
    try {
      await aoSalvar(texto);
      closeModal();
    } catch (e) {
      toastErro(e);
    }
  });
}

async function cancelar() {
  let voltou = null;
  if (atual.d.pedido.conferido_em) {
    voltou = await perguntar({
      titulo: "Os produtos voltaram para a clínica?",
      texto: "Este pedido já saiu do estoque.",
      opcoes: [
        { valor: true, rotulo: "Sim, estão aqui", detalhe: "Volta para o estoque, no mesmo lote", principal: true },
        { valor: false, rotulo: "Não voltaram", detalhe: "O estoque continua baixado" },
      ],
    });
    if (voltou === null) return;
  }
  pedirTexto("Cancelar pedido", "Por que está cancelando?", async (motivo) => {
    const r = await fazer("cancelar", { motivo, voltou }, "Pedido cancelado.");
    if (r.conta_ja_paga) toast("A cobrança deste pedido já estava paga. Combine a devolução do dinheiro.", "info", 8000);
  });
}
