/**
 * Pesquisa de satisfação (avaliacao.html?t=…). A paciente dá de 1 a 5 estrelas.
 *   4 ou 5: botão "Avaliar no Google" em destaque.
 *   1 a 3: pede um comentário (a clínica recebe um aviso). O link do Google continua
 *          disponível, discreto: nada é escondido, só não insistimos.
 * Sem prêmio aqui: recompensa só existe para indicação (CFM 2.336/2023).
 */
import { getApiBase } from "../core/api-base.js";
import { t, usarIdioma, idiomaDoNavegador } from "../i18n/index.js";
import { destinoDaNota } from "../utils/avaliacoes-indicacao.js";

const app = document.getElementById("avaliacaoApp");
const token = new URLSearchParams(window.location.search).get("t") || "";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function api(acao, corpo = {}) {
  const res = await fetch(`${getApiBase()}/api/avaliacao-publica`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...corpo, t: token, acao }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || t("Não foi possível enviar agora. Tente de novo."));
  return json;
}

let dados = null;

async function boot() {
  usarIdioma(idiomaDoNavegador() || "pt-BR");
  try {
    dados = await api("ver");
  } catch (err) {
    app.innerHTML = `<p>${esc(err.message)}</p>`;
    return;
  }
  usarIdioma(dados.idioma || idiomaDoNavegador() || "pt-BR");
  document.title = t("Como foi seu atendimento?");
  if (dados.respondida) return obrigado(dados.nota, null);
  desenharPergunta();
}

function topo() {
  return `${dados.logo_url ? `<img class="av-logo" src="${esc(dados.logo_url)}" alt="">` : ""}
    <h1>${esc(dados.nome ? t("{nome}, como foi seu atendimento?", { nome: dados.nome }) : t("Como foi seu atendimento?"))}</h1>
    <p class="av-hint">${esc(dados.clinica || "")}</p>`;
}

function estrelasHtml(nota = 0) {
  return `<div class="av-estrelas" role="radiogroup" aria-label="${esc(t("Nota de 1 a 5"))}">${[1, 2, 3, 4, 5]
    .map((n) => `<button type="button" class="av-estrela${n <= nota ? " on" : ""}" data-n="${n}" role="radio" aria-checked="${n === nota}" aria-label="${esc(t("{n} de 5", { n }))}">★</button>`)
    .join("")}</div>`;
}

function desenharPergunta(nota = 0) {
  app.innerHTML = `${topo()}
    <p class="av-hint">${esc(t("Toque nas estrelas para dar sua nota."))}</p>
    ${estrelasHtml(nota)}
    <div id="avDepois"></div>`;
  app.querySelectorAll(".av-estrela").forEach((b) => b.addEventListener("click", () => escolher(Number(b.dataset.n))));
}

async function escolher(nota) {
  const destino = destinoDaNota(nota);
  if (!destino) return;
  desenharPergunta(nota);
  const depois = document.getElementById("avDepois");
  if (destino.pedeComentario) {
    // Pede o comentário antes de enviar: a clínica recebe um aviso só, já com o texto.
    depois.innerHTML = `
      <p>${esc(t("Sentimos muito. Conte o que aconteceu para a clínica poder resolver:"))}</p>
      <textarea id="avComentario" maxlength="1000" placeholder="${esc(t("Seu comentário (opcional)"))}"></textarea>
      <button type="button" class="btn-primary" id="avEnviar">${esc(t("Enviar"))}</button>
      <p class="av-hint" id="avMsg" role="alert"></p>`;
    document.getElementById("avEnviar").addEventListener("click", async (ev) => {
      ev.target.disabled = true;
      try {
        await api("responder", { nota, comentario: document.getElementById("avComentario").value });
        obrigado(nota, destino);
      } catch (err) {
        ev.target.disabled = false;
        document.getElementById("avMsg").textContent = err.message;
      }
    });
    return;
  }
  depois.innerHTML = `<p class="av-hint">${esc(t("Enviando…"))}</p>`;
  try {
    await api("responder", { nota });
    obrigado(nota, destino);
  } catch (err) {
    depois.innerHTML = `<p class="av-hint" role="alert">${esc(err.message)}</p>`;
  }
}

function obrigado(nota, destino) {
  const d = destino || destinoDaNota(nota) || { destaqueGoogle: false };
  const google = dados.google_url;
  let blocoGoogle = "";
  if (google && d.destaqueGoogle) {
    blocoGoogle = `<p>${esc(t("Que bom! Se puder, conte também no Google. Ajuda outras pessoas a conhecer a clínica."))}</p>
      <a class="btn-primary av-google" id="avGoogle" href="${esc(google)}" target="_blank" rel="noopener">${esc(t("Avaliar no Google"))}</a>`;
  } else if (google) {
    blocoGoogle = `<a class="av-link" id="avGoogle" href="${esc(google)}" target="_blank" rel="noopener">${esc(t("Se quiser, você também pode avaliar no Google"))}</a>`;
  }
  app.innerHTML = `${topo()}
    ${estrelasHtml(nota)}
    <div class="av-ok"><strong>${esc(t("Obrigada pela sua resposta!"))}</strong>
      ${d.destaqueGoogle ? "" : `<p class="av-hint">${esc(t("A clínica recebeu sua mensagem e vai entrar em contato."))}</p>`}</div>
    ${blocoGoogle}`;
  document.getElementById("avGoogle")?.addEventListener("click", () => {
    api("google").catch(() => {});
  });
}

boot();
