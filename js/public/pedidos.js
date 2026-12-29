/**
 * Portal da profissional que compra da clínica (pedidos.html#t=…). Sem login: o link é a chave.
 * Mostra só o que o servidor manda: produtos liberados e os próprios pedidos.
 */
import { getApiBase } from "../core/api-base.js";
import { dinheiro, data as fmtData } from "../utils/formato.js";
import { totalCarrinho, SITUACOES_PEDIDO, TIPOS_RECLAMACAO, ETAPAS_PEDIDO } from "../utils/pedido-profissional.js";

const app = document.getElementById("pedidosApp");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const BR = { idioma: "pt-BR", pais: "BR", moeda: "BRL" };
const brl = (v) => dinheiro(v, { moeda: "BRL" }, BR);
const dia = (iso) => fmtData(iso, undefined, BR);
const token = new URLSearchParams(window.location.hash.slice(1)).get("t") || "";

let dados = null;
const carrinho = new Map();
let observacao = "";
/** Mesma chave enquanto o carrinho não muda: tocar duas vezes não cria dois pedidos. */
let chave = null;
let enviando = false;
let recado = null;

async function api(acao, corpo = {}) {
  let res;
  try {
    res = await fetch(`${getApiBase()}/api/pedidos-portal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...corpo, token, acao }) });
  } catch (_) {
    throw new Error("Sem internet. Tente de novo.");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(json.error || "Não foi possível concluir agora. Tente de novo.");
    e.status = res.status;
    throw e;
  }
  return json;
}

const itensDoCarrinho = () => dados.produtos.filter((p) => carrinho.get(p.id) > 0).map((p) => ({ produto_id: p.id, preco: p.preco, quantidade: carrinho.get(p.id) }));

async function carregar() {
  try {
    dados = await api("ver");
    // Produto que saiu da lista sai do carrinho.
    for (const id of carrinho.keys()) if (!dados.produtos.some((p) => p.id === id)) carrinho.delete(id);
    desenhar();
  } catch (e) {
    if (dados && e.status !== 401) {
      recado = { erro: true, texto: e.message };
      desenhar();
    } else app.innerHTML = `<div class="pd-card"><p>${esc(e.message)}</p></div>`;
  }
}

function desenhar() {
  document.title = `Pedidos · ${dados.clinica}`;
  app.innerHTML = `
    <header class="pd-topo">
      ${/^https:\/\//.test(dados.logo_url || "") ? `<img class="pd-logo" src="${esc(dados.logo_url)}" alt="">` : ""}
      <h1>${esc(dados.clinica)}</h1><p class="pd-hint">Olá, ${esc(dados.nome)}. Este link é só seu.</p>
    </header>
    ${recado ? `<p class="${recado.erro ? "pd-card pd-erro" : "pd-aviso"}" role="alert">${esc(recado.texto)}</p>` : ""}
    <h2>Produtos</h2>
    ${dados.aberta ? "" : `<p class="pd-card">A clínica não está recebendo pedidos por aqui no momento.</p>`}
    ${dados.aberta && !dados.produtos.length ? `<p class="pd-card">Nenhum produto disponível agora.</p>` : ""}
    ${dados.produtos.map(produtoHtml).join("")}
    ${dados.produtos.length ? `<div class="pd-card"><label for="pdObs">Recado para a clínica (opcional)</label><textarea id="pdObs" rows="2" maxlength="1000">${esc(observacao)}</textarea>
      <p class="pd-hint">O pagamento é combinado direto com a clínica.</p></div>` : ""}
    <h2>Meus pedidos</h2>
    ${dados.pedidos.length ? dados.pedidos.map(pedidoHtml).join("") : `<p class="pd-card pd-hint">Você ainda não fez pedidos.</p>`}
    <div class="pd-barra" id="pdBarra" hidden><div><strong id="pdTotal"></strong><button type="button" class="btn-primary" data-a="enviar">Enviar pedido</button></div></div>`;
  atualizarBarra();
}

function produtoHtml(p) {
  return `<div class="pd-card pd-produto">
    ${p.foto ? `<img src="${esc(p.foto)}" alt="" loading="lazy">` : `<span class="pd-semfoto" aria-hidden="true"></span>`}
    <div class="pd-info"><strong>${esc(p.nome)}</strong><span>${brl(p.preco)}${p.unidade ? ` · ${esc(p.unidade)}` : ""}</span></div>
    <div class="pd-qtd"><button type="button" data-a="menos" data-id="${esc(p.id)}" aria-label="Tirar um de ${esc(p.nome)}">−</button>
      <input type="number" inputmode="numeric" min="0" max="999" value="${carrinho.get(p.id) || 0}" data-qtd="${esc(p.id)}" aria-label="Quantidade de ${esc(p.nome)}">
      <button type="button" data-a="mais" data-id="${esc(p.id)}" aria-label="Pôr mais um de ${esc(p.nome)}">+</button></div>
  </div>`;
}

function pedidoHtml(p) {
  const passo = ETAPAS_PEDIDO.indexOf(p.status);
  const mudouValor = p.valor_conferido != null && Number(p.valor_conferido) !== Number(p.total);
  const aberta = p.reclamacao_em && !p.reclamacao_resolvida_em;
  return `<div class="pd-card">
    <p><strong>Pedido nº ${p.numero}</strong> <span class="pd-selo">${esc(SITUACOES_PEDIDO[p.status])}</span></p>
    <p class="pd-hint">${dia(p.created_at)}${passo >= 0 ? ` · etapa ${passo + 1} de ${ETAPAS_PEDIDO.length}` : ""}${p.envio_info ? ` · ${esc(p.envio_info)}` : ""}</p>
    <ul>${p.itens.map((i) => `<li>${i.quantidade} × ${esc(i.produto_nome)} · ${brl(i.preco_unitario)}${i.separado != null && i.separado !== i.quantidade ? ` <strong>(na caixa: ${i.separado})</strong>` : ""}</li>`).join("")}</ul>
    <p><strong>Total ${brl(mudouValor ? p.valor_conferido : p.total)}</strong>${mudouValor ? ` <span class="pd-hint">(pedido: ${brl(p.total)})</span>` : ""}</p>
    ${p.reclamacao_em ? `<p class="pd-hint">${esc(TIPOS_RECLAMACAO[p.reclamacao_tipo] || "Problema")}: ${esc(p.reclamacao_texto)} ${aberta ? "· a clínica já foi avisada" : "· resolvido pela clínica"}</p>` : ""}
    ${["enviado", "entregue"].includes(p.status) && !aberta ? `<div class="pd-acoes">
      ${p.status === "enviado" ? `<button type="button" class="btn-primary" data-a="recebi" data-id="${esc(p.id)}">Recebi tudo certo</button>` : ""}
      <button type="button" class="btn-secondary" data-a="abrir-problema" data-id="${esc(p.id)}">Faltou ou veio errado</button></div>
      <form data-problema="${esc(p.id)}" hidden>
        <label>O que aconteceu?<select name="tipo">${Object.entries(TIPOS_RECLAMACAO).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
        <label>Conte com detalhes<textarea name="texto" rows="3" minlength="5" maxlength="1000" required></textarea></label>
        <button type="submit" class="btn-primary">Avisar a clínica</button>
      </form>` : ""}
  </div>`;
}

function atualizarBarra() {
  const itens = itensDoCarrinho();
  document.getElementById("pdBarra").hidden = !itens.length;
  document.getElementById("pdTotal").textContent = `Total ${brl(totalCarrinho(itens))}`;
}

function mudarQtd(id, n) {
  const q = Math.min(999, Math.max(0, Math.trunc(Number(n)) || 0));
  carrinho.set(id, q);
  chave = null;
  const campo = app.querySelector(`[data-qtd="${CSS.escape(id)}"]`);
  if (campo) campo.value = q;
  atualizarBarra();
}

async function enviar() {
  if (enviando) return;
  enviando = true;
  chave ||= crypto.randomUUID();
  const itens = itensDoCarrinho();
  try {
    const { pedido } = await api("enviar", {
      chave,
      itens: itens.map(({ produto_id, quantidade }) => ({ produto_id, quantidade })),
      total_visto: totalCarrinho(itens),
      observacao,
    });
    carrinho.clear();
    observacao = "";
    chave = null;
    recado = { texto: `Pedido nº ${pedido.numero} enviado. Você acompanha a situação aqui.` };
  } catch (e) {
    recado = { erro: true, texto: e.message };
  } finally {
    enviando = false;
  }
  await carregar();
  window.scrollTo({ top: 0 });
}

async function executar(acao, corpo, ok) {
  try {
    await api(acao, corpo);
    recado = { texto: ok };
  } catch (e) {
    recado = { erro: true, texto: e.message };
  }
  await carregar();
  window.scrollTo({ top: 0 });
}

app.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-a]");
  if (!b || b.disabled) return;
  const { a, id } = b.dataset;
  if (a === "mais") mudarQtd(id, (carrinho.get(id) || 0) + 1);
  if (a === "menos") mudarQtd(id, (carrinho.get(id) || 0) - 1);
  if (a === "abrir-problema") app.querySelector(`[data-problema="${CSS.escape(id)}"]`).hidden = false;
  if (a === "enviar" || a === "recebi") {
    b.disabled = true;
    if (a === "enviar") await enviar();
    else await executar("recebi", { pedido_id: id }, "Recebimento confirmado. Obrigada!");
  }
});
app.addEventListener("input", (e) => {
  if (e.target.id === "pdObs") observacao = e.target.value;
});
app.addEventListener("change", (e) => {
  if (e.target.dataset?.qtd) mudarQtd(e.target.dataset.qtd, e.target.value);
});
app.addEventListener("submit", async (e) => {
  const f = e.target.closest("[data-problema]");
  if (!f) return;
  e.preventDefault();
  f.querySelector("button").disabled = true;
  await executar("problema", { pedido_id: f.dataset.problema, tipo: f.tipo.value, texto: f.texto.value }, "A clínica foi avisada e vai conferir com as fotos da separação.");
});
// Abrir outro link na mesma aba só muda o "#": recarrega com o código novo.
window.addEventListener("hashchange", () => window.location.reload());

if (token) carregar();
else app.innerHTML = `<div class="pd-card"><p>Abra pelo link que a clínica mandou para você.</p></div>`;
