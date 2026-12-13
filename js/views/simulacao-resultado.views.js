/**
 * Simulação de resultado — tela da equipe (ficha da paciente, durante a consulta).
 *   abrirSimulacaoResultado({ client, photos, foto })
 *
 * Passos: foto padronizada → aceite da paciente → área, tipo e intensidade → antes x simulação.
 * Ferramenta de conversa, não promessa nem publicidade:
 *  - o aviso "Simulação ilustrativa — não é promessa de resultado" fica fixo na tela
 *    e é gravado nos pixels de qualquer imagem salva;
 *  - não há botão de baixar e a simulação não entra na montagem antes/depois;
 *  - salvar só no prontuário (marcada como simulação) ou mostrar sem salvar.
 */
import { openModal, closeModal } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { t } from "../i18n/index.js";
import { recursoDisponivel } from "../core/regiao.js";
import { data as fmtData } from "../utils/formato.js";
import { CONSENTIMENTO_IA_SIMULACAO, AVISO_IA_SIMULACAO_CLINICA } from "../utils/avisos-legais.js";
import {
  AVISO_SIMULACAO,
  AVISO_CFM_SIMULACAO,
  TIPOS_SIMULACAO,
  INTENSIDADES_SIMULACAO,
  LADO_RECORTE,
  LADO_MAX_SALVA,
  fotosSimulaveis,
  podeSimularFoto,
  quadroSugerido,
  ajustarQuadro,
  rotuloSimulacao,
} from "../utils/simulacao-resultado.js";
import { carregarImagem, htmlComparacaoDeslizante, ligarComparacaoDeslizante, rotuloAnguloTela } from "./fotos-padronizadas.views.js";
import { simulacaoAcao, simulacoesSalvasDaPaciente } from "../services/simulacao-resultado.service.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataBr = (iso) => {
  try {
    return fmtData(new Date(`${String(iso || "").slice(0, 10)}T12:00:00`));
  } catch (_) {
    return String(iso || "").slice(0, 10).split("-").reverse().join("/");
  }
};

/** Botão para a ficha (ao lado de cada foto padronizada que pode ser simulada). */
export function botaoSimularResultado(foto) {
  if (!podeSimularFoto(foto)) return "";
  return `<button type="button" class="btn-secondary btn-sm btn-simular-resultado" data-foto-id="${esc(foto.id)}">${esc(t("Simular resultado"))}</button>`;
}

/** Faixa fixa da tela: "não é promessa" sempre; CFM só no Brasil. */
function htmlAvisos() {
  const cfm = recursoDisponivel("cfm") ? `<p class="simulacao-aviso-cfm">${esc(t(AVISO_CFM_SIMULACAO))}</p>` : "";
  return `<p class="simulacao-aviso-fixo" role="note">${esc(t(AVISO_SIMULACAO))}</p>${cfm}`;
}

/** Bloqueia o "salvar imagem como" do clique direito e o arrastar (não é trava de segurança, é lembrete). */
function semBaixar(el) {
  el?.addEventListener("contextmenu", (e) => {
    if (e.target?.tagName === "IMG" || e.target?.tagName === "CANVAS") e.preventDefault();
  });
  el?.addEventListener("dragstart", (e) => e.preventDefault());
}

export async function abrirSimulacaoResultado({ client, photos = [], foto = null }) {
  if (!client?.id) return;
  const estado = { client, photos, foto: foto && podeSimularFoto(foto) ? foto : null, registro: null, base: null, quadro: null, resultado: null };
  if (!estado.foto) return telaEscolherFoto(estado);
  return telaAceite(estado);
}

/* ---------- 0. Escolher a foto ---------- */
function telaEscolherFoto(estado) {
  const fotos = fotosSimulaveis(estado.photos);
  openModal(
    t("Simular resultado"),
    `
    <div class="simulacao">
      ${htmlAvisos()}
      ${
        fotos.length
          ? `<p class="client-hint">${esc(t("Escolha a foto padronizada (frente, 45° ou perfil):"))}</p>
             <div class="simulacao-fotos">${fotos
               .map(
                 (f) => `<button type="button" class="simulacao-foto-opcao" data-foto-id="${esc(f.id)}">
                   <img src="${esc(f.photo_url)}" alt="" loading="lazy" draggable="false">
                   <span>${esc(rotuloAnguloTela(f.angulo))} · ${esc(dataBr(f.taken_at))}</span>
                 </button>`
               )
               .join("")}</div>`
          : `<p class="client-hint">${esc(t("Para simular, tire antes uma foto padronizada de frente, 45° ou perfil (botão Foto guiada)."))}</p>`
      }
      <div id="simulacaoSalvas" class="simulacao-salvas"></div>
    </div>`,
    () => {},
    null,
    { hideSubmit: true, cardClass: "modal-card--compare" }
  );
  const raiz = document.querySelector(".simulacao");
  semBaixar(raiz);
  raiz?.querySelectorAll(".simulacao-foto-opcao").forEach((b) =>
    b.addEventListener("click", () => {
      estado.foto = fotos.find((f) => String(f.id) === b.dataset.fotoId) || null;
      if (estado.foto) telaAceite(estado);
    })
  );
  mostrarSalvas(estado);
}

async function mostrarSalvas(estado) {
  const el = document.getElementById("simulacaoSalvas");
  if (!el) return;
  try {
    const { salvas = [] } = await simulacoesSalvasDaPaciente(estado.client.id);
    if (!salvas.length || !document.body.contains(el)) return;
    el.innerHTML = `
      <p class="simulacao-salvas-titulo">${esc(t("Simulações salvas no prontuário"))}</p>
      <div class="simulacao-salvas-grade">${salvas
        .map(
          (s) => `<figure class="simulacao-salva">
            ${s.url ? `<img src="${esc(s.url)}" alt="${esc(t(AVISO_SIMULACAO))}" loading="lazy" draggable="false">` : ""}
            <figcaption>${esc(rotuloSimulacao(s, dataBr, t))}</figcaption>
          </figure>`
        )
        .join("")}</div>
      <p class="client-hint">${esc(t("Ficam só no prontuário. Não entram na montagem antes e depois nem em divulgação."))}</p>`;
  } catch (_) {
    /* sem lista: a simulação segue */
  }
}

/* ---------- 1. Aceite da paciente ---------- */
function telaAceite(estado) {
  openModal(
    t("Simular resultado"),
    `
    <div class="simulacao">
      ${htmlAvisos()}
      <p class="client-hint">${esc(t("Leia para a paciente antes de usar a IA na foto:"))}</p>
      <blockquote class="transc-consentimento">${esc(t(CONSENTIMENTO_IA_SIMULACAO))}</blockquote>
      <div class="transc-acoes">
        <button type="button" class="btn-primary" id="simAceita">${esc(t("Paciente concorda — continuar"))}</button>
        <button type="button" class="btn-secondary" id="simRecusa">${esc(t("Paciente recusa"))}</button>
      </div>
      <div id="simulacaoSalvas" class="simulacao-salvas"></div>
    </div>`,
    () => {},
    null,
    { hideSubmit: true, cardClass: "modal-card--compare" }
  );
  semBaixar(document.querySelector(".simulacao"));
  const responder = async (resposta, botao) => {
    botao.disabled = true;
    try {
      const r = await simulacaoAcao("consentir", { client_id: estado.client.id, foto_id: estado.foto.id, resposta });
      if (resposta === "recusado") {
        toast(t("Recusa registrada. Nada foi enviado para a IA."));
        closeModal();
        return;
      }
      estado.registro = r;
      await telaEditor(estado);
    } catch (e) {
      toast(e.message || t("Não foi possível concluir agora."));
      botao.disabled = false;
    }
  };
  document.getElementById("simAceita")?.addEventListener("click", (e) => responder("aceito", e.currentTarget));
  document.getElementById("simRecusa")?.addEventListener("click", (e) => responder("recusado", e.currentTarget));
  mostrarSalvas(estado);
}

/* ---------- 2. Área, tipo e intensidade ---------- */

/** Foto original num canvas de trabalho (lado maior até LADO_MAX_SALVA). */
async function prepararBase(estado) {
  if (estado.base) return estado.base;
  const img = await carregarImagem(estado.foto.photo_url);
  if (!img) return null;
  const esc1 = Math.min(1, LADO_MAX_SALVA / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * esc1);
  c.height = Math.round(img.naturalHeight * esc1);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  estado.base = c;
  return c;
}

async function telaEditor(estado) {
  const opcoes = (lista) => lista.map((o) => `<option value="${esc(o.chave)}">${esc(t(o.rotulo))}</option>`).join("");
  openModal(
    t("Simular resultado"),
    `
    <div class="simulacao">
      ${htmlAvisos()}
      <p class="client-hint">${esc(t(AVISO_IA_SIMULACAO_CLINICA))}</p>
      <div class="simulacao-campos">
        <label for="simTipo">${esc(t("O que simular"))}</label>
        <select id="simTipo">${opcoes(TIPOS_SIMULACAO)}</select>
        <label for="simIntensidade">${esc(t("Intensidade"))}</label>
        <select id="simIntensidade">${opcoes(INTENSIDADES_SIMULACAO)}</select>
        <label for="simTamanho">${esc(t("Tamanho da área"))}</label>
        <input type="range" id="simTamanho" min="10" max="100" value="60">
      </div>
      <p class="client-hint">${esc(t("Arraste o quadro até a área. Só esse recorte vai para a IA, sem o nome da paciente."))}</p>
      <div class="simulacao-editor"><canvas id="simCanvas" class="simulacao-canvas"></canvas></div>
      <div class="transc-acoes">
        <button type="button" class="btn-primary" id="simGerar">${esc(t("Gerar simulação"))}</button>
      </div>
    </div>`,
    () => {},
    null,
    { hideSubmit: true, cardClass: "modal-card--compare" }
  );
  semBaixar(document.querySelector(".simulacao"));
  const base = await prepararBase(estado);
  const canvas = document.getElementById("simCanvas");
  if (!base || !canvas) {
    toast(t("Não foi possível carregar a foto. Tente de novo."));
    return;
  }
  const W = base.width;
  const H = base.height;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const selTipo = document.getElementById("simTipo");
  const selInt = document.getElementById("simIntensidade");
  const tamanho = document.getElementById("simTamanho");
  if (estado.ultimoPedido) {
    selTipo.value = estado.ultimoPedido.tipo;
    selInt.value = estado.ultimoPedido.intensidade;
  }
  estado.quadro = estado.quadro || quadroSugerido(selTipo.value, W, H);
  tamanho.value = String(Math.round((estado.quadro.lado / Math.min(W, H)) * 100));

  const desenhar = () => {
    const q = estado.quadro;
    ctx.drawImage(base, 0, 0);
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.rect(q.x, q.y, q.lado, q.lado);
    ctx.fill("evenodd");
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = Math.max(2, W / 300);
    ctx.setLineDash([10, 6]);
    ctx.strokeRect(q.x, q.y, q.lado, q.lado);
    ctx.restore();
  };
  const mover = (cx, cy, lado = estado.quadro.lado) => {
    estado.quadro = ajustarQuadro({ cx, cy, lado }, W, H);
    desenhar();
  };
  selTipo.addEventListener("change", () => {
    estado.quadro = quadroSugerido(selTipo.value, W, H);
    tamanho.value = String(Math.round((estado.quadro.lado / Math.min(W, H)) * 100));
    desenhar();
  });
  tamanho.addEventListener("input", () => {
    const q = estado.quadro;
    mover(q.x + q.lado / 2, q.y + q.lado / 2, (Number(tamanho.value) / 100) * Math.min(W, H));
  });
  let arrastando = false;
  const ponto = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  canvas.addEventListener("pointerdown", (e) => {
    arrastando = true;
    canvas.setPointerCapture?.(e.pointerId);
    const p = ponto(e);
    mover(p.x, p.y);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!arrastando) return;
    const p = ponto(e);
    mover(p.x, p.y);
  });
  canvas.addEventListener("pointerup", () => (arrastando = false));
  canvas.addEventListener("pointercancel", () => (arrastando = false));
  desenhar();

  document.getElementById("simGerar")?.addEventListener("click", async (ev) => {
    const botao = ev.currentTarget;
    botao.disabled = true;
    botao.textContent = t("Gerando…");
    try {
      const pedido = { tipo: selTipo.value, intensidade: selInt.value };
      const recorte = recortar(base, estado.quadro);
      const r = await simulacaoAcao("gerar", { id: estado.registro.id, ...pedido, recorte });
      estado.registro = { ...estado.registro, id: r.id };
      estado.ultimoPedido = pedido;
      const aiImg = await imagemDe(r.imagem);
      estado.resultado = { ...r, composta: compor(base, estado.quadro, aiImg) };
      telaResultado(estado);
    } catch (e) {
      toast(e.message || t("Não foi possível gerar a simulação."));
      botao.disabled = false;
      botao.textContent = t("Gerar simulação");
    }
  });
}

/** Recorte quadrado da área, no tamanho que a IA recebe. */
function recortar(base, q) {
  const c = document.createElement("canvas");
  c.width = LADO_RECORTE;
  c.height = LADO_RECORTE;
  c.getContext("2d").drawImage(base, q.x, q.y, q.lado, q.lado, 0, 0, LADO_RECORTE, LADO_RECORTE);
  return c.toDataURL("image/jpeg", 0.92);
}

function imagemDe(dataUrl) {
  return new Promise((ok, erro) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => erro(new Error(t("Não foi possível gerar a simulação.")));
    img.src = dataUrl;
  });
}

/** Devolve o recorte editado ao lugar, com borda suave, e grava o aviso nos pixels. */
function compor(base, q, aiImg) {
  const c = document.createElement("canvas");
  c.width = base.width;
  c.height = base.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(base, 0, 0);

  const pedaco = document.createElement("canvas");
  pedaco.width = q.lado;
  pedaco.height = q.lado;
  const pc = pedaco.getContext("2d");
  pc.drawImage(aiImg, 0, 0, q.lado, q.lado);
  const borda = Math.max(4, Math.round(q.lado * 0.08));
  if ("filter" in pc) {
    const mascara = document.createElement("canvas");
    mascara.width = q.lado;
    mascara.height = q.lado;
    const mc = mascara.getContext("2d");
    mc.filter = `blur(${Math.round(borda / 2)}px)`;
    mc.fillStyle = "#000";
    mc.fillRect(borda, borda, q.lado - 2 * borda, q.lado - 2 * borda);
    pc.globalCompositeOperation = "destination-in";
    pc.drawImage(mascara, 0, 0);
  }
  ctx.drawImage(pedaco, q.x, q.y);
  carimbarAviso(ctx, c.width, c.height);
  return c;
}

/** Faixa fixa embaixo + selo no canto: vai junto em qualquer imagem salva. */
export function carimbarAviso(ctx, W, H) {
  const texto = t(AVISO_SIMULACAO);
  const faixa = Math.max(28, Math.round(H * 0.06));
  ctx.save();
  ctx.fillStyle = "rgba(28,25,23,0.82)";
  ctx.fillRect(0, H - faixa, W, faixa);
  let fonte = Math.round(faixa * 0.5);
  ctx.font = `600 ${fonte}px system-ui, sans-serif`;
  while (fonte > 10 && ctx.measureText(texto).width > W * 0.94) {
    fonte -= 1;
    ctx.font = `600 ${fonte}px system-ui, sans-serif`;
  }
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(texto, W / 2, H - faixa / 2);
  const selo = t("SIMULAÇÃO");
  const fs = Math.max(12, Math.round(faixa * 0.45));
  ctx.font = `700 ${fs}px system-ui, sans-serif`;
  const sw = ctx.measureText(selo).width + fs;
  ctx.fillStyle = "rgba(180,83,9,0.9)";
  ctx.fillRect(W - sw - fs / 2, fs / 2, sw, fs * 1.6);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.fillText(selo, W - sw / 2 - fs / 2, fs / 2 + fs * 0.8);
  ctx.restore();
  return texto;
}

/* ---------- 3. Antes x simulação ---------- */
function telaResultado(estado) {
  const r = estado.resultado;
  const antes = { photo_url: estado.base.toDataURL("image/jpeg", 0.9), taken_at: estado.foto.taken_at };
  const depois = { photo_url: r.composta.toDataURL("image/jpeg", 0.9), taken_at: r.gerado_em };
  const quem = r.gerado_por_nome ? ` · ${t("gerada por")} ${r.gerado_por_nome}` : "";
  openModal(
    t("Simular resultado"),
    `
    <div class="simulacao">
      ${htmlAvisos()}
      <div class="simulacao-comparar">
        ${htmlComparacaoDeslizante(antes, depois, {
          rotuloAntes: `${t("Antes")} · ${dataBr(estado.foto.taken_at)}`,
          rotuloDepois: t("Simulação"),
          dica: t("Arraste para comparar a foto com a simulação"),
          classe: "simulacao-deslizante",
          extra: `<span class="simulacao-aviso-sobre" aria-hidden="true">${esc(t(AVISO_SIMULACAO))}</span>`,
        })}
      </div>
      <p class="client-hint">${esc(rotuloSimulacao({ ...r, gerado_por_nome: null }, dataBr, t))}${esc(quem)}</p>
      <p class="client-hint">${esc(t("Sem botão de baixar: a simulação não pode ir para divulgação nem para a montagem antes e depois."))}</p>
      <div class="transc-acoes">
        <button type="button" class="btn-primary" id="simSalvar">${esc(t("Salvar no prontuário (marcada como simulação)"))}</button>
        <button type="button" class="btn-secondary" id="simOutra">${esc(t("Outra variação"))}</button>
        <button type="button" class="btn-secondary" id="simFechar">${esc(t("Fechar sem salvar"))}</button>
      </div>
    </div>`,
    () => {},
    null,
    { hideSubmit: true, cardClass: "modal-card--compare" }
  );
  const raiz = document.querySelector(".simulacao");
  semBaixar(raiz);
  ligarComparacaoDeslizante(raiz);
  document.getElementById("simOutra")?.addEventListener("click", () => telaEditor(estado));
  document.getElementById("simFechar")?.addEventListener("click", () => closeModal());
  document.getElementById("simSalvar")?.addEventListener("click", async (ev) => {
    const botao = ev.currentTarget;
    botao.disabled = true;
    try {
      await simulacaoAcao("salvar", {
        id: r.id,
        imagem: r.composta.toDataURL("image/jpeg", 0.88),
        aviso_gravado: t(AVISO_SIMULACAO),
      });
      toast(t("Simulação salva no prontuário, marcada como simulação."));
      botao.textContent = t("Salva no prontuário");
    } catch (e) {
      toast(e.message || t("Não foi possível concluir agora."));
      botao.disabled = false;
    }
  });
}
