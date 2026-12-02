/**
 * Portal: contratos para a paciente ler e assinar (nome completo + assinatura com o dedo).
 * O texto mostrado é conferido pelo hash no banco antes de gravar a assinatura.
 */

import { assinarContratoByToken, getContratoByToken, listContratosByToken } from "./client-portal.service.js";
import { toast } from "./ui/toast.client.js";
import { carregando, vazio } from "./ui/icones.client.js";
import { corpoEmHtml, hashContrato, htmlImprimivelContrato, nomeCompletoValido, rotuloStatusContrato } from "../utils/contrato.js";

const app = document.getElementById("app");
let limparQuadro = null;

function esc(s) {
  const div = document.createElement("div");
  div.textContent = s == null ? "" : String(s);
  return div.innerHTML;
}

export async function init() {
  await renderLista();
}

export function destroy() {
  if (limparQuadro) limparQuadro();
  limparQuadro = null;
}

async function renderLista() {
  destroy();
  app.innerHTML = carregando("Carregando seus contratos…");
  let lista = [];
  try {
    lista = await listContratosByToken();
  } catch (err) {
    app.innerHTML = `
      <section class="client-header"><h2>Contratos</h2>
      <p class="client-hint">${esc(err.message)}</p></section>
      <p><a href="#dashboard">← Voltar ao início</a></p>`;
    return;
  }
  const pendentes = lista.filter((c) => c.status === "enviado");
  if (pendentes.length === 1 && lista.length === 1) {
    await renderContrato(pendentes[0].id);
    return;
  }
  const itens = lista.length
    ? lista
        .map(
          (c) => `
      <button type="button" class="portal-contrato-item portal-contrato-item--${esc(c.status)}" data-contrato="${esc(c.id)}">
        <strong>${esc(c.titulo)}</strong>
        <span>${esc(rotuloStatusContrato(c.status))}${c.assinado_em ? ` · ${esc(new Date(c.assinado_em).toLocaleDateString("pt-BR"))}` : ""}</span>
      </button>`
        )
        .join("")
    : vazio({ icon: "contrato", titulo: "Nenhum contrato por aqui", texto: "Quando a clínica enviar um contrato, ele aparece nesta tela." });
  app.innerHTML = `
    <section class="client-header">
      <h2>Contratos</h2>
      <p class="client-hint">${pendentes.length ? `Você tem ${pendentes.length} para assinar.` : "Seus contratos assinados ficam guardados aqui."}</p>
    </section>
    <section class="portal-contratos-lista">${itens}</section>
    <p><a href="#dashboard">← Voltar ao início</a></p>`;
  app.querySelectorAll("[data-contrato]").forEach((b) => b.addEventListener("click", () => renderContrato(b.dataset.contrato)));
}

async function renderContrato(id) {
  destroy();
  app.innerHTML = carregando("Abrindo o contrato…");
  let c;
  try {
    c = await getContratoByToken(id);
  } catch (err) {
    toast(err.message);
    return renderLista();
  }
  if (!c) {
    toast("Contrato não encontrado.");
    return renderLista();
  }
  if (c.status === "assinado") return renderAssinado(c);

  // Confere já na abertura: se o texto recebido não bate com o código guardado, não deixa assinar.
  const hashLido = await hashContrato(c.corpo);
  const confere = hashLido === c.corpo_hash;

  app.innerHTML = `
    <section class="client-header">
      <h2>${esc(c.titulo)}</h2>
      <p class="client-hint">${esc(c.clinica || "")} · Leia com calma até o fim antes de assinar.</p>
    </section>
    <article class="portal-contrato-texto" tabindex="0">${corpoEmHtml(c.corpo)}</article>
    ${confere ? "" : `<p class="form-warning" role="alert">O texto não confere com o que a clínica enviou. Recarregue a página ou fale com a clínica.</p>`}
    <form id="formAssinarContrato" class="portal-contrato-assinar">
      <label for="contratoNome">Seu nome completo, como no documento</label>
      <input type="text" id="contratoNome" autocomplete="name" required>
      <label>Sua assinatura</label>
      <div class="portal-assinatura-quadro">
        <canvas id="quadroAssinatura" aria-label="Quadro para desenhar a assinatura com o dedo ou o mouse"></canvas>
        <button type="button" class="btn-secondary btn-sm" id="btnLimparAssinatura">Limpar</button>
      </div>
      <p class="client-hint">Desenhe com o dedo (ou o mouse) dentro do quadro.</p>
      <label class="client-termo-check">
        <input type="checkbox" id="contratoAceite" required>
        Li o contrato inteiro e concordo com ele.
      </label>
      <button type="submit" class="btn-primary" ${confere ? "" : "disabled"}>Assinar contrato</button>
      <p class="client-hint">Ao assinar, guardamos a data e a hora, o seu aparelho e um código que identifica este texto exato.</p>
    </form>
    <p><a href="#contratos" id="voltarContratos">← Voltar</a></p>`;

  document.getElementById("voltarContratos").addEventListener("click", (e) => {
    e.preventDefault();
    renderLista();
  });
  const quadro = prepararQuadro(document.getElementById("quadroAssinatura"));
  document.getElementById("btnLimparAssinatura").addEventListener("click", quadro.limpar);

  document.getElementById("formAssinarContrato").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nome = document.getElementById("contratoNome").value.trim();
    if (!nomeCompletoValido(nome)) return toast("Escreva seu nome completo (nome e sobrenome).");
    if (!quadro.temTraco()) return toast("Desenhe sua assinatura no quadro.");
    if (!document.getElementById("contratoAceite").checked) return toast("Confirme que leu e concorda com o contrato.");
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "Assinando…";
    try {
      await assinarContratoByToken({ id: c.id, nome, assinatura: quadro.imagem(), hash: hashLido });
      toast("Contrato assinado. A clínica já recebeu.");
      const atualizado = await getContratoByToken(c.id);
      renderAssinado(atualizado || c);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
      btn.textContent = "Assinar contrato";
    }
  });
}

function renderAssinado(c) {
  destroy();
  const img = String(c.assinatura_img || "").startsWith("data:image/png;base64,") ? c.assinatura_img : "";
  app.innerHTML = `
    <section class="client-header">
      <h2>${esc(c.titulo)}</h2>
      <p class="client-hint">Assinado em ${esc(new Date(c.assinado_em).toLocaleString("pt-BR"))}. Esta é a sua cópia.</p>
    </section>
    <article class="portal-contrato-texto">${corpoEmHtml(c.corpo)}</article>
    <div class="portal-contrato-prova">
      ${img ? `<img src="${esc(img)}" alt="Sua assinatura">` : ""}
      <p><strong>${esc(c.assinado_nome)}</strong></p>
    </div>
    <div class="portal-acoes-principais">
      <button type="button" class="btn-primary" id="btnImprimirContrato">Salvar em PDF / imprimir</button>
      <button type="button" class="btn-secondary" id="btnVoltarLista">Ver meus contratos</button>
    </div>`;
  document.getElementById("btnImprimirContrato").addEventListener("click", () => {
    const w = window.open("", "_blank");
    if (!w) return toast("Permita abrir janelas para salvar o PDF.");
    w.document.open();
    w.document.write(htmlImprimivelContrato(c));
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  });
  document.getElementById("btnVoltarLista").addEventListener("click", renderLista);
}

/** Quadro de assinatura com dedo ou mouse (Pointer Events). Fundo branco para o PNG ficar legível. */
function prepararQuadro(canvas) {
  const ctx = canvas.getContext("2d");
  let desenhando = false;
  let tracos = 0;
  let ultimo = null;

  function ajustar() {
    const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const largura = canvas.clientWidth || 320;
    const altura = canvas.clientHeight || 160;
    canvas.width = Math.round(largura * ratio);
    canvas.height = Math.round(altura * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, largura, altura);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1c1917";
    tracos = 0;
  }

  function ponto(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function inicio(e) {
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    desenhando = true;
    ultimo = ponto(e);
  }
  function mover(e) {
    if (!desenhando) return;
    e.preventDefault();
    const p = ponto(e);
    ctx.beginPath();
    ctx.moveTo(ultimo.x, ultimo.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    // Conta o comprimento desenhado, não o número de eventos: um traço rápido gera poucos eventos.
    tracos += Math.hypot(p.x - ultimo.x, p.y - ultimo.y);
    ultimo = p;
  }
  function fim() {
    desenhando = false;
    ultimo = null;
  }

  ajustar();
  // No celular a barra do navegador some ao rolar e dispara "resize" só na altura:
  // redesenhar nesse caso apagaria a assinatura.
  let larguraAtual = canvas.clientWidth;
  const aoRedimensionar = () => {
    if (canvas.clientWidth === larguraAtual) return;
    larguraAtual = canvas.clientWidth;
    ajustar();
  };
  canvas.addEventListener("pointerdown", inicio);
  canvas.addEventListener("pointermove", mover);
  canvas.addEventListener("pointerup", fim);
  canvas.addEventListener("pointercancel", fim);
  canvas.addEventListener("pointerleave", fim);
  window.addEventListener("resize", aoRedimensionar);

  limparQuadro = () => window.removeEventListener("resize", aoRedimensionar);

  return {
    limpar: ajustar,
    // Pelo menos ~60px de traço: evita assinar com um toque ou um risquinho sem querer.
    temTraco: () => tracos >= 60,
    imagem: () => canvas.toDataURL("image/png"),
  };
}
