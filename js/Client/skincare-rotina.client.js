/**
 * Minha rotina de skincare — portal do cliente.
 * Só aparece se a clínica tiver liberado a rotina para o cliente.
 * Rotina com "Manhã / Noite / Semanal" vira checklist; o que a paciente marca fica no aparelho dela.
 */

import { getSkincareRotinaByToken, getClinicaByToken, reportClientEvent } from "./client-portal.service.js";
import {
  RETORNO_OPCOES,
  TIPO_PEDIDO_PRODUTO,
  TIPO_RETORNO_ROTINA,
  descricaoPedido,
  descricaoRetorno,
  linkWhatsappClinica,
  orientacaoRetorno,
} from "../utils/rotina-retorno.js";
import { toast } from "./ui/toast.client.js";
import { carregando, icone, vazio } from "./ui/icones.client.js";
import { ROTULOS_SECAO, chaveDia, chaveSemana, progressoDoDia, rotinaParaChecklist } from "../utils/rotina-checklist.js";

const app = document.getElementById("app");

function escapeHtml(s) {
  if (s == null) return "";
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

function lerMarcados(chave) {
  try {
    return JSON.parse(localStorage.getItem(chave) || "[]");
  } catch {
    return [];
  }
}

function gravarMarcados(chave, ids) {
  try {
    localStorage.setItem(chave, JSON.stringify(ids));
  } catch {
    /* modo privado: a marcação vale só nesta visita */
  }
}

export async function init() {
  if (!app) return;
  app.innerHTML = carregando("Carregando sua rotina…");
  try {
    const rotina = await getSkincareRotinaByToken();
    if (!rotina || !rotina.conteudo?.trim()) {
      app.innerHTML = `
        <section class="client-header"><h2>Minha rotina de skincare</h2></section>
        ${vazio({
          icon: "skincare",
          titulo: "Nenhuma rotina liberada ainda",
          texto: "A clínica libera a sua rotina depois de validar a análise ou a consulta.",
          acao: `<a href="#dashboard" class="btn-secondary">Voltar ao início</a>`,
        })}
      `;
      return;
    }
    const texto = rotina.conteudo.trim();
    const checklist = rotinaParaChecklist(texto);
    if (!checklist) return renderTexto(texto);
    renderChecklist(rotina, checklist);
  } catch (err) {
    console.error(err);
    // A mensagem do banco vem em inglês e técnica; a paciente vê só o próximo passo.
    toast("Não foi possível carregar sua rotina agora. Tente de novo em instantes.");
    app.innerHTML = `
      <section class="client-header">
        <h2>Minha rotina de skincare</h2>
        <p class="client-hint">Erro ao carregar. <button type="button" id="btnRetrySkincare">Tentar de novo</button></p>
      </section>
    `;
    document.getElementById("btnRetrySkincare")?.addEventListener("click", () => init());
  }
}

function renderTexto(texto) {
  app.innerHTML = `
    <section class="client-header">
      <h2>Minha rotina de skincare</h2>
      <p class="client-hint">Rotina liberada pela clínica para você acompanhar em casa.</p>
    </section>
    <section class="skincare-rotina-portal">
      <div class="skincare-rotina-conteudo">${texto.split("\n").map((p) => `<p>${escapeHtml(p)}</p>`).join("")}</div>
    </section>
    ${htmlRetornoEPedido([])}
    <button type="button" class="btn-secondary" id="btnVoltarSkincare">Voltar ao início</button>
  `;
  ligarRetornoEPedido();
  document.getElementById("btnVoltarSkincare").onclick = () => {
    window.location.hash = "#dashboard";
  };
}

function renderChecklist(rotina, checklist) {
  const base = `sc_rotina_${rotina.id || "x"}`;
  const chaveHoje = `${base}_${chaveDia()}`;
  const chaveSem = `${base}_${chaveSemana()}`;
  const marcadosDia = new Set(lerMarcados(chaveHoje));
  const marcadosSem = new Set(lerMarcados(chaveSem));

  const bloco = (sec, iconeNome, itens, marcados) =>
    itens.length
      ? `<section class="rotina-bloco">
          <h3 class="rotina-bloco-titulo">${icone(iconeNome, { tamanho: 20 })}${escapeHtml(ROTULOS_SECAO[sec])}</h3>
          <ul class="rotina-lista">
            ${itens
              .map(
                (i) => `<li>
                <label class="rotina-item">
                  <input type="checkbox" data-sec="${sec}" value="${escapeHtml(i.id)}" ${marcados.has(i.id) ? "checked" : ""}>
                  <span class="rotina-marca" aria-hidden="true">${icone("check", { tamanho: 16 })}</span>
                  <span class="rotina-texto">${escapeHtml(i.texto)}</span>
                </label>
              </li>`
              )
              .join("")}
          </ul>
        </section>`
      : "";

  app.innerHTML = `
    <section class="client-header">
      <h2>Minha rotina de skincare</h2>
      <p class="client-hint">Marque cada passo quando fizer. Manhã e noite começam de novo todo dia.</p>
    </section>
    <p class="rotina-progresso" id="rotinaProgresso" aria-live="polite"></p>
    ${bloco("manha", "sol", checklist.manha, marcadosDia)}
    ${bloco("noite", "lua", checklist.noite, marcadosDia)}
    ${bloco("semanal", "semana", checklist.semanal, marcadosSem)}
    ${checklist.notas.length
      ? `<section class="rotina-notas"><h3 class="rotina-bloco-titulo">Orientações da clínica</h3>${checklist.notas.map((n) => `<p>${escapeHtml(n)}</p>`).join("")}</section>`
      : ""}
    ${htmlRetornoEPedido([...checklist.manha, ...checklist.noite, ...checklist.semanal].map((i) => i.texto))}
    <button type="button" class="btn-secondary" id="btnVoltarSkincare">Voltar ao início</button>
  `;
  ligarRetornoEPedido();

  const atualizarProgresso = () => {
    const p = progressoDoDia(checklist, [...marcadosDia]);
    const el = document.getElementById("rotinaProgresso");
    if (!el || !p.total) return;
    el.textContent = p.feitos === p.total ? `Tudo feito hoje (${p.total} de ${p.total}). Sua pele agradece.` : `Hoje: ${p.feitos} de ${p.total} passos.`;
    el.classList.toggle("rotina-progresso--completo", p.feitos === p.total);
  };

  app.querySelectorAll(".rotina-item input").forEach((cb) =>
    cb.addEventListener("change", () => {
      const semanal = cb.dataset.sec === "semanal";
      const set = semanal ? marcadosSem : marcadosDia;
      if (cb.checked) set.add(cb.value);
      else set.delete(cb.value);
      gravarMarcados(semanal ? chaveSem : chaveHoje, [...set]);
      atualizarProgresso();
    })
  );
  document.getElementById("btnVoltarSkincare").onclick = () => {
    window.location.hash = "#dashboard";
  };
  atualizarProgresso();
}

/* ---------- Como está indo + pedir produtos ---------- */

/** Passos da rotina que a paciente pode pedir (texto de cada passo). */
let itensPedido = [];

function htmlRetornoEPedido(passos) {
  const itens = [...new Set((passos || []).map((p) => String(p || "").trim()).filter(Boolean))];
  itensPedido = itens;
  return `
    <section class="rotina-retorno" aria-labelledby="rotinaRetornoTitulo">
      <h3 class="rotina-bloco-titulo" id="rotinaRetornoTitulo">Como está indo?</h3>
      <div class="rotina-retorno-opcoes" role="radiogroup" aria-labelledby="rotinaRetornoTitulo">
        ${RETORNO_OPCOES.map((o) => `<button type="button" class="rotina-retorno-btn" role="radio" aria-checked="false" data-retorno="${o.valor}">${escapeHtml(o.rotulo)}</button>`).join("")}
      </div>
      <label for="rotinaRetornoTexto" class="rotina-retorno-label">Quer contar mais? (opcional)</label>
      <textarea id="rotinaRetornoTexto" rows="2" placeholder="Ex.: o sérum ardeu na segunda noite"></textarea>
      <button type="button" class="btn-primary" id="btnEnviarRetorno">Enviar para a clínica</button>
      <p class="rotina-retorno-msg" id="rotinaRetornoMsg" aria-live="polite"></p>
    </section>
    <section class="rotina-pedido" aria-labelledby="rotinaPedidoTitulo">
      <h3 class="rotina-bloco-titulo" id="rotinaPedidoTitulo">Precisa de algum produto?</h3>
      <p class="client-hint">Marque o que quer comprar. A clínica confirma o valor e como retirar ou receber.</p>
      ${itens.length
        ? `<ul class="rotina-pedido-lista">${itens.map((t, i) => `<li><label class="rotina-pedido-item"><input type="checkbox" value="${i}"> <span>${escapeHtml(t)}</span></label></li>`).join("")}</ul>`
        : ""}
      <label for="rotinaPedidoTexto" class="rotina-retorno-label">${itens.length ? "Outro produto ou observação (opcional)" : "Qual produto você quer?"}</label>
      <input type="text" id="rotinaPedidoTexto" placeholder="Ex.: protetor solar com cor">
      <div class="rotina-pedido-acoes">
        <button type="button" class="btn-primary" id="btnEnviarPedido">Pedir à clínica</button>
        <a class="btn-secondary hidden" id="linkPedidoWhatsapp" target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a>
      </div>
      <p class="rotina-retorno-msg" id="rotinaPedidoMsg" aria-live="polite"></p>
    </section>
  `;
}

function ligarRetornoEPedido() {
  let opcao = "";
  const botoes = [...app.querySelectorAll(".rotina-retorno-btn")];
  botoes.forEach((b) =>
    b.addEventListener("click", () => {
      opcao = opcao === b.dataset.retorno ? "" : b.dataset.retorno;
      botoes.forEach((x) => {
        const on = x.dataset.retorno === opcao;
        x.classList.toggle("is-on", on);
        x.setAttribute("aria-checked", String(on));
      });
    })
  );

  document.getElementById("btnEnviarRetorno")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const texto = document.getElementById("rotinaRetornoTexto")?.value || "";
    if (!opcao) return toast("Escolha como está indo.");
    btn.disabled = true;
    try {
      await reportClientEvent(TIPO_RETORNO_ROTINA, descricaoRetorno({ opcao, texto }));
      document.getElementById("rotinaRetornoMsg").textContent = orientacaoRetorno(opcao);
      document.getElementById("rotinaRetornoTexto").value = "";
    } catch (err) {
      console.error("[ROTINA] retorno", err);
      toast("Não foi possível enviar agora. Tente de novo em instantes.");
    } finally {
      btn.disabled = false;
    }
  });

  const itens = itensPedido;
  const pedidoAtual = () => {
    const marcados = [...app.querySelectorAll(".rotina-pedido-item input:checked")].map((c) => itens[Number(c.value)]);
    return descricaoPedido({ itens: marcados, texto: document.getElementById("rotinaPedidoTexto")?.value || "" });
  };

  // WhatsApp da clínica, se ela tiver telefone cadastrado: a mensagem já vai escrita.
  const linkWa = document.getElementById("linkPedidoWhatsapp");
  getClinicaByToken()
    .then((c) => {
      if (!linkWa || !linkWhatsappClinica(c?.telefone)) return;
      linkWa.dataset.telefone = c.telefone;
      linkWa.classList.remove("hidden");
    })
    .catch(() => {});
  linkWa?.addEventListener("click", (e) => {
    const texto = pedidoAtual() || "Olá! Quero saber sobre os produtos da minha rotina.";
    const href = linkWhatsappClinica(linkWa.dataset.telefone, texto);
    if (!href) return e.preventDefault();
    linkWa.href = href;
  });

  document.getElementById("btnEnviarPedido")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    const descricao = pedidoAtual();
    if (!descricao) return toast("Marque um produto ou escreva qual quer.");
    btn.disabled = true;
    try {
      await reportClientEvent(TIPO_PEDIDO_PRODUTO, descricao);
      document.getElementById("rotinaPedidoMsg").textContent = "Pedido enviado. A clínica vai responder com o valor e como receber.";
      app.querySelectorAll(".rotina-pedido-item input").forEach((c) => { c.checked = false; });
      document.getElementById("rotinaPedidoTexto").value = "";
    } catch (err) {
      console.error("[ROTINA] pedido", err);
      toast("Não foi possível enviar agora. Tente de novo em instantes.");
    } finally {
      btn.disabled = false;
    }
  });
}
