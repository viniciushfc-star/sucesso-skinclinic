/**
 * Portal da profissional que compra da clínica (pedidos.html).
 * O link (#t=…) serve só para o primeiro acesso: cadastro com certificado (convidada) ou só a senha. Depois ela entra com e-mail e senha e continua conectada.
 * Mostra só o que o servidor manda: produtos liberados e os próprios pedidos.
 */
import { getApiBase } from "../core/api-base.js";
import { initPwa } from "../core/pwa-install.js";
import { dinheiro, data as fmtData } from "../utils/formato.js";
import { fotoParaEnviar } from "../utils/foto-jpeg.js";
import { buscarCep, maskCepInput } from "../utils/cep.service.js";
import { camposHorario, textoHorario } from "../utils/horario-entrega.js";
import { totalCarrinho, SITUACOES_PEDIDO, TIPOS_RECLAMACAO, ETAPAS_PEDIDO } from "../utils/pedido-profissional.js";

const app = document.getElementById("pedidosApp");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const BR = { idioma: "pt-BR", pais: "BR", moeda: "BRL" };
const brl = (v) => dinheiro(v, { moeda: "BRL" }, BR);
const dia = (iso) => fmtData(iso, undefined, BR);
const token = new URLSearchParams(window.location.hash.slice(1)).get("t") || "";
/** E-mail e senha digitados, só enquanto ela escolhe a clínica. */
let digitado = null;

let dados = null;
const carrinho = new Map();
let observacao = "";
/** Horário escolhido neste pedido; vazio = o do cadastro dela. */
let horario = "";
/** Mesma chave enquanto o carrinho não muda: tocar duas vezes não cria dois pedidos. */
let chave = null;
let enviando = false;
let recado = null;

async function api(acao, corpo = {}) {
  let res;
  try {
    res = await fetch(`${getApiBase()}/api/pedidos-portal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...corpo, acao }) });
  } catch (_) {
    throw new Error("Sem internet. Tente de novo.");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(json.error || "Não foi possível concluir agora. Tente de novo.");
    e.status = res.status;
    if (res.status === 413) e.message = "O arquivo é grande demais. Mande uma foto do certificado.";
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
    } else if (e.status === 401) telaEntrar(dados ? "Sua conexão terminou. Entre de novo." : "");
    else app.innerHTML = `<div class="pd-card"><p role="alert">${esc(e.message)}</p><button type="button" class="btn-primary" data-a="de-novo">Tentar de novo</button></div>`;
  }
}

/* ---------- Primeiro acesso e entrada ---------- */

const alerta = (t) => (t ? `<p class="pd-card pd-erro" role="alert">${esc(t)}</p>` : "");
const campoSenha = (id, rotulo, auto) =>
  `<label for="${id}">${rotulo}</label><input type="password" id="${id}" name="${id}" required minlength="8" maxlength="72" autocomplete="${auto}">`;

function telaEntrar(aviso = "", email = "") {
  dados = null;
  carrinho.clear();
  document.title = "Pedidos · Entrar";
  app.innerHTML = `<header class="pd-topo"><h1>Pedidos</h1><p class="pd-hint">Para profissionais que compram da clínica.</p></header>
    ${alerta(aviso)}
    <form class="pd-card pd-entrada" data-form="entrar">
      <label for="pdEmail">E-mail</label><input type="email" id="pdEmail" name="email" required maxlength="160" autocomplete="username" value="${esc(email)}">
      ${campoSenha("senha", "Senha", "current-password")}
      <button type="submit" class="btn-primary">Entrar</button>
      <p class="pd-hint">Primeiro acesso ou esqueceu a senha? Peça um link novo para a clínica.</p>
    </form>`;
}

function telaCriarSenha(l) {
  document.title = `Pedidos · ${l.clinica}`;
  app.innerHTML = `<header class="pd-topo"><h1>${esc(l.clinica)}</h1><p class="pd-hint">Olá, ${esc(l.nome)}. Crie sua senha para pedir produtos.</p></header>
    <div id="pdAlerta"></div>
    <form class="pd-card pd-entrada" data-form="criar">
      <label for="pdEmail">Seu e-mail</label><input type="email" id="pdEmail" name="email" required maxlength="160" autocomplete="username" value="${esc(l.email)}">
      ${campoSenha("senha", "Crie uma senha (8 letras ou números, no mínimo)", "new-password")}
      ${campoSenha("repita", "Repita a senha", "new-password")}
      <button type="submit" class="btn-primary">Criar senha e entrar</button>
      <p class="pd-hint">Compra de mais de uma clínica por aqui? Use o mesmo e-mail e a mesma senha para ver todas em um só lugar.</p>
    </form>`;
}

const campo = (id, rotulo, auto, max, extra = "") => `<label for="pd_${id}">${rotulo}</label><input id="pd_${id}" name="${id}" required maxlength="${max}" autocomplete="${auto}" ${extra}>`;
const campoArquivo = `<label for="pdArquivo">Certificado ou carteira de estudante (foto ou PDF)</label><input type="file" id="pdArquivo" name="arquivo" accept="image/*,application/pdf" required>
  <p class="pd-hint">Pode ser o diploma, o certificado do curso, a carteira do conselho ou a carteira de estudante da área. O nome e o número precisam dar para ler.</p>`;

function telaCadastro(l) {
  document.title = `Cadastro · ${l.clinica}`;
  app.innerHTML = `<header class="pd-topo"><h1>${esc(l.clinica)}</h1><p class="pd-hint">Cadastro para comprar produtos de uso profissional.</p></header>
    <div id="pdAlerta"></div>
    <form class="pd-entrada" data-form="cadastrar">
      <div class="pd-card"><h2>1. Seus dados</h2>
        ${campo("nome", "Nome completo", "name", 120, `value="${esc(l.nome)}"`)}
        ${campo("telefone", "WhatsApp", "tel", 40, `type="tel" value="${esc(l.telefone)}"`)}
        ${campo("documento", "CPF", "off", 14, 'inputmode="numeric"')}
        ${campo("rg", "RG", "off", 30)}
        ${campo("data_nascimento", "Data de nascimento", "bday", 10, 'type="date" min="1900-01-01"')}
        ${campo("registro_profissional", "Profissão e registro, ou curso que você faz", "off", 60, 'placeholder="Ex.: Biomédica, CRBM 12345"')}</div>
      <div class="pd-card"><h2>2. Endereço de entrega</h2>
        ${campo("cep", "CEP", "postal-code", 9, 'inputmode="numeric" placeholder="00000-000"')}
        ${campo("endereco", "Endereço e número", "address-line1", 120)}
        <label for="pd_complemento">Complemento (opcional)</label><input id="pd_complemento" name="complemento" maxlength="40" autocomplete="address-line2" placeholder="Apto, bloco, sala, portaria">
        ${campo("bairro", "Bairro", "address-level3", 60)}
        ${campo("cidade", "Cidade e estado", "address-level2", 60)}
        <h3>Horário para receber</h3>${camposHorario("", "pdCad")}
        <p class="pd-hint">Nossas entregas vão até as 22h. Você pode mudar em cada pedido.</p></div>
      <div class="pd-card"><h2>3. Seu certificado</h2>${campoArquivo}
        <label class="pd-declara"><input type="checkbox" name="declara" required> Declaro que sou profissional ou estudante da área e que os produtos são para uso profissional.</label></div>
      <div class="pd-card"><h2>4. Seu acesso</h2>
        <label for="pdEmail">E-mail</label><input type="email" id="pdEmail" name="email" required maxlength="160" autocomplete="username" value="${esc(l.email)}">
        ${campoSenha("senha", "Crie uma senha (8 letras ou números, no mínimo)", "new-password")}
        ${campoSenha("repita", "Repita a senha", "new-password")}</div>
      <button type="submit" class="btn-primary">Enviar para a clínica</button>
      <p class="pd-hint">A clínica usa estes dados para conferir seu cadastro e entregar seus pedidos. <a href="privacidade.html" target="_blank" rel="noopener">Privacidade</a></p>
    </form>`;
  const f = app.querySelector("form");
  // O CEP só adianta a digitação: se a busca falhar, ela escreve à mão.
  f.elements.cep.addEventListener("input", async () => {
    maskCepInput(f.elements.cep);
    const cep = f.elements.cep.value;
    const r = await buscarCep(cep);
    if (!r || f.elements.cep.value !== cep) return;
    const achado = { endereco: r.logradouro, bairro: r.bairro, cidade: [r.localidade, r.uf].filter(Boolean).join("/") };
    for (const k in achado) if (!f.elements[k].value.trim()) f.elements[k].value = achado[k];
  });
}

/** Arquivo escolhido → texto para enviar. Foto vira JPEG menor; PDF vai como está, até 3 MB. */
async function arquivoParaEnviar(arq) {
  if (!arq) throw new Error("Anexe uma foto ou o PDF do seu certificado.");
  if (arq.type !== "application/pdf") return fotoParaEnviar(arq, 2000);
  if (arq.size > 3 * 1024 * 1024) throw new Error("O PDF passa de 3 MB. Mande uma foto do certificado.");
  return new Promise((ok, erro) => {
    const l = new FileReader();
    l.onload = () => ok(String(l.result));
    l.onerror = () => erro(new Error("Não consegui abrir este arquivo. Tente outro."));
    l.readAsDataURL(arq);
  });
}

async function cadastrar(f) {
  const mostrar = (t) => {
    document.getElementById("pdAlerta").innerHTML = alerta(t);
    window.scrollTo({ top: 0 });
  };
  if (f.senha.value !== f.repita.value) return mostrar("As duas senhas estão diferentes.");
  try {
    const arq = f.arquivo.files[0];
    const corpo = { token, declara: f.declara.checked, arquivo: await arquivoParaEnviar(arq), nome_arquivo: arq.name };
    for (const k of ["nome", "telefone", "documento", "rg", "data_nascimento", "registro_profissional", "cep", "endereco", "complemento", "bairro", "cidade", "email", "senha"]) corpo[k] = f.elements[k].value;
    corpo.horario_entrega = textoHorario(f.receber_de.value, f.receber_ate.value);
    await api("cadastrar", corpo);
  } catch (e) {
    return mostrar(e.message);
  }
  esquecerLink();
  recado = { texto: "Cadastro enviado! Guarde sua senha: é com ela que você volta aqui." };
  await carregar();
  window.scrollTo({ top: 0 });
}

const DOC = { enviado: "a clínica vai conferir", aceito: "aceito", recusado: "a clínica pediu outro" };

/** Área do certificado: some da frente quando já está aceito, mas continua à mão. */
function certificadoHtml() {
  const docs = dados.documentos;
  const ultimo = docs[0];
  const lista = docs.map((d) => `<li>${esc(d.nome_arquivo)} · ${dia(d.created_at)} · <strong>${DOC[d.situacao]}</strong>${d.motivo ? `: ${esc(d.motivo)}` : ""}</li>`).join("");
  const form = `<form class="pd-entrada" data-form="certificado">${campoArquivo}<button type="submit" class="btn-primary">Enviar certificado</button></form>`;
  const falta = !ultimo || ultimo.situacao === "recusado";
  return `<div class="pd-card"><h2>Meu certificado</h2>
    ${falta ? `<p>${ultimo ? `A clínica pediu outro: <strong>${esc(ultimo.motivo)}</strong>` : "Os produtos são de uso profissional. Mande seu certificado para a clínica."}</p>` : ""}
    ${lista ? `<ul>${lista}</ul>` : ""}
    ${falta ? form : `<details><summary>Mandar outro certificado</summary>${form}</details>`}</div>`;
}

function telaEscolher(clinicas) {
  app.innerHTML = `<header class="pd-topo"><h1>Qual clínica?</h1></header>
    <div class="pd-lista">${clinicas.map((c) => `<button type="button" class="btn-secondary" data-a="escolher" data-id="${esc(c.id)}">${esc(c.clinica)}</button>`).join("")}</div>`;
}

async function abrirLink() {
  try {
    const l = await api("link", { token });
    if (l.cadastro) telaCadastro(l);
    else telaCriarSenha(l);
  } catch (e) {
    if (e.status !== 410) {
      app.innerHTML = `<div class="pd-card"><p role="alert">${esc(e.message)}</p><button type="button" class="btn-primary" data-a="de-novo">Tentar de novo</button></div>`;
      return;
    }
    // Link já usado: se este aparelho está conectado, só abre os pedidos.
    esquecerLink();
    try {
      dados = await api("ver");
      desenhar();
    } catch (_) {
      telaEntrar(e.message);
    }
  }
}

/** Tira o código do endereço: não fica no histórico nem no atalho. */
const esquecerLink = () => window.history.replaceState(null, "", window.location.pathname);

async function criarSenha(f) {
  const mostrar = (t) => (document.getElementById("pdAlerta").innerHTML = alerta(t));
  if (f.senha.value !== f.repita.value) return mostrar("As duas senhas estão diferentes.");
  try {
    await api("criar_senha", { token, email: f.email.value, senha: f.senha.value });
  } catch (e) {
    return mostrar(e.message);
  }
  esquecerLink();
  recado = { texto: "Senha criada. Na próxima vez, é só abrir esta página ou o app instalado no celular." };
  await carregar();
}

async function entrar(corpo) {
  try {
    const r = await api("entrar", corpo);
    if (r.escolher) {
      digitado = corpo;
      return telaEscolher(r.escolher);
    }
  } catch (e) {
    digitado = null;
    return telaEntrar(e.message, corpo.email);
  }
  digitado = null;
  recado = null;
  await carregar();
}

function desenhar() {
  // Certificado já mandado: a loja vem primeiro e ele fica no fim da página.
  const temCertificado = dados.aprovada && dados.documentos[0] && dados.documentos[0].situacao !== "recusado";
  document.title = `Pedidos · ${dados.clinica}`;
  app.innerHTML = `
    <header class="pd-topo">
      ${/^https:\/\//.test(dados.logo_url || "") ? `<img class="pd-logo" src="${esc(dados.logo_url)}" alt="">` : ""}
      <h1>${esc(dados.clinica)}</h1><p class="pd-hint">Olá, ${esc(dados.nome)}. <button type="button" class="btn-secondary btn-sm" data-a="sair">Sair</button></p>
      ${dados.clinicas.length > 1 ? `<label for="pdClinica">Clínica</label> <select id="pdClinica">${dados.clinicas.map((c) => `<option value="${esc(c.id)}"${c.id === dados.conta ? " selected" : ""}>${esc(c.clinica)}</option>`).join("")}</select>` : ""}
    </header>
    ${recado ? `<p class="${recado.erro ? "pd-card pd-erro" : "pd-aviso"}" role="alert">${esc(recado.texto)}</p>` : ""}
    ${dados.aprovada ? "" : `<div class="pd-card"><h2>Cadastro em análise</h2><p>A clínica vai conferir seus dados e seu certificado. Quando aprovar, os produtos aparecem aqui.</p><button type="button" class="btn-secondary" data-a="de-novo">Ver se já aprovou</button></div>`}
    ${temCertificado ? "" : certificadoHtml()}
    ${dados.aprovada ? lojaHtml() : ""}
    ${temCertificado ? certificadoHtml() : ""}`;
  if (dados.aprovada) atualizarBarra();
}

function lojaHtml() {
  return `<h2>Produtos</h2>
    ${dados.aberta ? "" : `<p class="pd-card">A clínica não está recebendo pedidos por aqui no momento.</p>`}
    ${dados.aberta && !dados.produtos.length ? `<p class="pd-card">Nenhum produto disponível agora.</p>` : ""}
    ${dados.produtos.map(produtoHtml).join("")}
    ${dados.produtos.length ? `<div class="pd-card"><h2>Horário para receber</h2>${camposHorario(horario || dados.horario_entrega, "pdPed")}
      <p class="pd-hint">Nossas entregas vão até as 22h.</p>
      <label for="pdObs">Recado para a clínica (opcional)</label><textarea id="pdObs" rows="2" maxlength="900">${esc(observacao)}</textarea>
      <p class="pd-hint">O pagamento é combinado direto com a clínica.</p></div>` : ""}
    <h2>Meus pedidos</h2>
    ${dados.pedidos.length ? dados.pedidos.map(pedidoHtml).join("") : `<p class="pd-card pd-hint">Você ainda não fez pedidos.</p>`}
    <div class="pd-barra" id="pdBarra" hidden><div><strong id="pdTotal"></strong><button type="button" class="btn-primary" data-a="enviar">Enviar pedido</button></div></div>`;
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
      horario: textoHorario(document.getElementById("pdPedDe").value, document.getElementById("pdPedAte").value),
    });
    carrinho.clear();
    observacao = "";
    horario = "";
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
  if (a === "de-novo") window.location.reload();
  if (a === "escolher" && digitado) {
    b.disabled = true;
    await entrar({ ...digitado, conta: id });
  }
  if (a === "sair") {
    try {
      await api("sair");
      recado = null;
      telaEntrar();
    } catch (err) {
      recado = { erro: true, texto: err.message };
      desenhar();
    }
  }
  if (a === "abrir-problema") app.querySelector(`[data-problema="${CSS.escape(id)}"]`).hidden = false;
  if (a === "enviar" || a === "recebi") {
    b.disabled = true;
    if (a === "enviar") await enviar();
    else await executar("recebi", { pedido_id: id }, "Recebimento confirmado. Obrigada!");
  }
});
app.addEventListener("input", (e) => {
  if (e.target.id === "pdObs") observacao = e.target.value;
  if (e.target.id === "pdPedDe" || e.target.id === "pdPedAte") horario = textoHorario(document.getElementById("pdPedDe").value, document.getElementById("pdPedAte").value);
});
app.addEventListener("change", async (e) => {
  if (e.target.id === "pdClinica") {
    const conta = e.target.value;
    e.target.disabled = true;
    recado = null;
    try {
      await api("trocar", { conta });
      carrinho.clear();
      observacao = "";
      horario = "";
      chave = null;
    } catch (err) {
      recado = { erro: true, texto: err.message };
    }
    await carregar();
  }
  if (e.target.dataset?.qtd) mudarQtd(e.target.dataset.qtd, e.target.value);
});
app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.dataset.form) {
    const botao = f.querySelector('button[type="submit"]');
    botao.disabled = true;
    const rotulo = botao.textContent;
    if (f.arquivo) botao.textContent = "Enviando…";
    if (f.dataset.form === "criar") await criarSenha(f);
    else if (f.dataset.form === "cadastrar") await cadastrar(f);
    else if (f.dataset.form === "certificado") {
      try {
        const arq = f.arquivo.files[0];
        await executar("certificado", { arquivo: await arquivoParaEnviar(arq), nome: arq.name }, "Certificado enviado. A clínica vai conferir.");
      } catch (err) {
        recado = { erro: true, texto: err.message };
        desenhar();
        window.scrollTo({ top: 0 });
      }
    }
    else await entrar({ email: f.email.value, senha: f.senha.value });
    botao.disabled = false;
    botao.textContent = rotulo;
    return;
  }
  f.querySelector("button").disabled = true;
  await executar("problema", { pedido_id: f.dataset.problema, tipo: f.tipo.value, texto: f.texto.value }, "A clínica foi avisada e vai conferir com as fotos da separação.");
});
// Abrir outro link na mesma aba só muda o "#": recarrega com o código novo.
window.addEventListener("hashchange", () => window.location.reload());

initPwa();
if (token) abrirLink();
else carregar();
