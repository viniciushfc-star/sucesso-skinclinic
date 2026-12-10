/**
 * Estúdio de injetáveis — tela cheia sobre a foto do paciente.
 * Foto padronizada (guia de câmera) → pontos do rosto detectados no aparelho →
 * pontos, vetores e áreas ancorados ao rosto, zonas de risco e músculos
 * estimados, medidas, plano anterior, comparação alinhada, checklist e
 * protocolo de intercorrência. O resultado volta para a ficha de anamnese.
 */
import { toast } from "./toast.js";
import { getCameraStream } from "../utils/camera.js";
import { uploadFotoAnamnese } from "../services/anamnesis.service.js";
import { signedStorageUrl } from "../core/storage-url.js";
import { preCarregarRosto, detectarRosto, detectarRostoVideo } from "../utils/face-landmarks.js";
import { apiFetch } from "../core/api-fetch.js";
import { payloadRevisaoIa, revisarPlanoInjetaveis, textoProntuarioInjetaveis } from "../utils/revisao-injetaveis.js";
import {
  APLICACOES,
  PRODUTOS_ESTUDIO,
  PROTOCOLO_OCLUSAO,
  TECNICAS,
  VISTAS_ESTUDIO,
  alinhamentoPorOlhos,
  analiseFacial,
  ancorar,
  checklistPadrao,
  expandirLandmarks,
  formatarDose,
  mmPorPx,
  musculosEstimados,
  orientacaoPose,
  pontosDaMarca,
  poseDoRosto,
  produtoEstudio,
  regiaoDoPonto,
  riscoDaMarca,
  serializarPlano,
  totaisDoPlano,
  zonasDeRisco,
} from "../utils/estudio-injetaveis.js";
import { dataHora as fmtDataHora } from "../utils/formato.js";

const BUCKET = "anamnese-fotos";
const FOTO_MAX = 1600;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function garantirCss() {
  if (document.getElementById("estudioInjCss")) return;
  const l = document.createElement("link");
  l.id = "estudioInjCss";
  l.rel = "stylesheet";
  l.href = new URL("../css/estudio-injetaveis.css?v=1", import.meta.url).href;
  document.head.appendChild(l);
}

function novoId() {
  return (crypto.randomUUID?.() || Math.random().toString(36).slice(2)).slice(0, 12);
}

function planoInterno(p) {
  const vistas = {};
  for (const [id, v] of Object.entries(p?.vistas || {})) {
    vistas[id] = { ...v, lm: expandirLandmarks(v.lm), url: v.url || null };
  }
  return {
    vistas,
    marcas: (p?.marcas || []).map((m) => ({ ...m, pts: (m.pts || []).map((q) => ({ ...q })) })),
    checklist: { ...(p?.checklist || {}) },
    intercorrencias: [...(p?.intercorrencias || [])],
  };
}

/**
 * @param {object} o
 * @param {string} o.clientId
 * @param {string} [o.clienteNome]
 * @param {object} [o.plano]     plano salvo (ficha.planejamento_foto)
 * @param {object} [o.anterior]  plano da sessão anterior, para sobrepor/comparar
 * @param {Array}  [o.alertas]   alertas da anamnese ({nivel, texto})
 * @param {boolean}[o.somenteLeitura]
 * @param {object} [o.ficha]     respostas da anamnese (para a revisão)
 * @param {Array}  [o.historico] sessões anteriores [{data, plano}]
 * @param {(plano:object)=>void} [o.onSalvar]
 * @param {(texto:string)=>void} [o.onTexto]  coloca o texto do prontuário na ficha
 */
export function abrirEstudioInjetaveis(o = {}) {
  garantirCss();
  preCarregarRosto();
  const st = {
    plano: planoInterno(o.plano),
    anterior: o.anterior ? planoInterno(o.anterior) : null,
    ro: !!o.somenteLeitura,
    vista: "frontal",
    ferramenta: "ponto",
    camada: "toxina",
    camadas: { risco: true, musculos: false, analise: false, anterior: false, comparar: false },
    consulta: false,
    sel: null,
    aba: "marca",
    comparar: 50,
    desenho: null,
    mudou: false,
    ocupado: "",
    ia: null,
  };
  const firstWithPhoto = VISTAS_ESTUDIO.find((v) => st.plano.vistas[v.id]);
  if (firstWithPhoto) st.vista = firstWithPhoto.id;

  const root = document.createElement("div");
  root.className = "ei";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Estúdio de injetáveis");
  root.innerHTML = `
    <header class="ei-top">
      <div class="ei-titulo"><span class="ei-kicker">Estúdio de injetáveis</span><strong>${esc(o.clienteNome || "Paciente")}</strong></div>
      <div class="ei-top-acoes">
        <button type="button" class="ei-btn" data-acao="consulta" aria-pressed="false">Modo consulta</button>
        ${st.ro ? "" : `<button type="button" class="ei-btn ei-btn--alerta" data-acao="emergencia">Intercorrência</button>`}
        <button type="button" class="ei-btn" data-acao="fechar">${st.ro ? "Fechar" : "Cancelar"}</button>
        ${st.ro ? "" : `<button type="button" class="ei-btn ei-btn--primario" data-acao="concluir">Levar para a ficha</button>`}
      </div>
    </header>
    <div class="ei-corpo">
      <aside class="ei-ferr" data-ferr></aside>
      <main class="ei-centro">
        <nav class="ei-vistas" data-vistas aria-label="Vistas da foto"></nav>
        <div class="ei-palco-box" data-box>
          <div class="ei-palco" data-palco></div>
        </div>
        <p class="ei-status" data-status aria-live="polite"></p>
      </main>
      <aside class="ei-painel" data-painel></aside>
    </div>
    <input type="file" accept="image/*" class="ei-hidden" data-arquivo>
  `;
  document.body.appendChild(root);
  document.body.classList.add("ei-aberto");

  const $ = (s) => root.querySelector(s);
  const box = $("[data-box]");
  const palco = $("[data-palco]");
  let disp = { w: 0, h: 0 };
  const ro = new ResizeObserver(() => ajustarPalco());
  ro.observe(box);

  /* ---------- helpers de estado ---------- */
  const vistaAtual = () => st.plano.vistas[st.vista] || null;
  const lmAtual = () => vistaAtual()?.lm || null;
  const marcasDaVista = () => st.plano.marcas.filter((m) => m.vista === st.vista);
  const numero = (m) => st.plano.marcas.indexOf(m) + 1;
  const marcaSel = () => st.plano.marcas.find((m) => m.id === st.sel) || null;
  const status = (t) => {
    $("[data-status]").textContent = t || "";
  };
  const mudou = () => {
    st.mudou = true;
  };

  async function assinarFotos(plano) {
    if (!plano) return;
    await Promise.all(
      Object.values(plano.vistas).map(async (v) => {
        if (!v.url && v.foto_path) v.url = await signedStorageUrl(BUCKET, v.foto_path).catch(() => null);
      })
    );
  }

  /* ---------- layout do palco ---------- */
  function ajustarPalco() {
    const v = vistaAtual();
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    if (!v || !v.w || !v.h || !bw || !bh) {
      palco.style.width = "";
      palco.style.height = "";
      disp = { w: 0, h: 0 };
      return;
    }
    const k = Math.min(bw / v.w, bh / v.h);
    disp = { w: Math.floor(v.w * k), h: Math.floor(v.h * k) };
    palco.style.width = disp.w + "px";
    palco.style.height = disp.h + "px";
    posicionarComparacao();
  }

  /* ---------- render ---------- */
  function renderFerramentas() {
    const el = $("[data-ferr]");
    const tools = [
      ["selecionar", "Selecionar e mover"],
      ["ponto", "Ponto"],
      ["vetor", "Vetor (direção)"],
      ["area", "Área"],
    ];
    const camadas = [
      ["risco", "Zonas de risco vascular"],
      ["musculos", "Músculos (toxina)"],
      ["analise", "Linhas de análise"],
      ["anterior", "Plano da sessão anterior"],
      ["comparar", "Comparar com a foto anterior"],
    ];
    const temAnterior = !!st.anterior && (st.anterior.marcas.length || Object.keys(st.anterior.vistas).length);
    el.innerHTML = `
      ${st.ro || st.consulta ? "" : `
      <div class="ei-grupo">
        <span class="ei-rotulo">Ferramenta</span>
        ${tools.map(([id, l]) => `<button type="button" class="ei-op${st.ferramenta === id ? " is-on" : ""}" data-ferramenta="${id}" aria-pressed="${st.ferramenta === id}">${l}</button>`).join("")}
      </div>
      <div class="ei-grupo">
        <span class="ei-rotulo">Produto da próxima marcação</span>
        ${PRODUTOS_ESTUDIO.map((p) => `<button type="button" class="ei-op ei-op--prod${st.camada === p.id ? " is-on" : ""}" data-camada="${p.id}" aria-pressed="${st.camada === p.id}" style="--cor:${p.cor}"><span class="ei-dot"></span>${esc(p.label)}</button>`).join("")}
      </div>`}
      <div class="ei-grupo">
        <span class="ei-rotulo">Camadas</span>
        ${camadas
          .filter(([id]) => (id === "anterior" || id === "comparar" ? temAnterior : true))
          .filter(([id]) => !(st.consulta && id === "risco"))
          .map(([id, l]) => `<label class="ei-check"><input type="checkbox" data-camada-vis="${id}"${st.camadas[id] ? " checked" : ""}> ${l}</label>`)
          .join("")}
      </div>
      <p class="ei-nota">Zonas de risco, músculos e medidas são <strong>estimativas</strong> a partir da superfície do rosto. A anatomia varia; não substituem o conhecimento de quem aplica.</p>
    `;
  }

  function renderVistas() {
    $("[data-vistas]").innerHTML = VISTAS_ESTUDIO.map((v) => {
      const tem = !!st.plano.vistas[v.id];
      const n = st.plano.marcas.filter((m) => m.vista === v.id).length;
      return `<button type="button" class="ei-vista${st.vista === v.id ? " is-on" : ""}" data-vista="${v.id}" aria-pressed="${st.vista === v.id}">${esc(v.label)}${tem ? "" : " ·"}${n ? ` <span class="ei-badge">${n}</span>` : ""}</button>`;
    }).join("");
  }

  function renderPalco() {
    const v = vistaAtual();
    if (!v) {
      palco.innerHTML = st.ro
        ? `<div class="ei-vazio"><p>Sem foto nesta vista.</p></div>`
        : `<div class="ei-vazio">
            <p class="ei-vazio-titulo">Foto ${esc(VISTAS_ESTUDIO.find((x) => x.id === st.vista)?.label || "")}</p>
            <p>Fundo neutro, luz de frente, sem maquiagem, cabelo preso. O guia mostra quando a posição está certa.</p>
            <div class="ei-vazio-acoes">
              <button type="button" class="ei-btn ei-btn--primario" data-acao="camera">Tirar foto com guia</button>
              <button type="button" class="ei-btn" data-acao="enviar">Enviar foto</button>
            </div>
          </div>`;
      palco.style.width = "";
      palco.style.height = "";
      return;
    }
    palco.innerHTML = `
      <img class="ei-foto" alt="Foto ${esc(st.vista)} do paciente" src="${esc(v.url || "")}" draggable="false">
      <div class="ei-comp hidden" data-comp><img class="ei-foto-ant" alt="Foto da sessão anterior" draggable="false" data-ant></div>
      <svg class="ei-svg" data-svg viewBox="0 0 ${v.w} ${v.h}" preserveAspectRatio="none" aria-label="Marcações sobre a foto" role="img"></svg>
      <div class="ei-comp-ctrl hidden" data-comp-ctrl>
        <label>Antes <input type="range" min="0" max="100" value="${st.comparar}" data-comp-range aria-label="Comparar foto anterior e atual"> Hoje</label>
      </div>
      ${st.ro || st.consulta ? "" : `<button type="button" class="ei-btn ei-refazer" data-acao="refazer">Refazer foto</button>`}
    `;
    ajustarPalco();
    renderSvg();
  }

  function svgMarca(m, lm, u, { fantasma = false } = {}) {
    const v = vistaAtual();
    const p = produtoEstudio(m.camada);
    const pts = pontosDaMarca(m, lm).map((q) => ({ x: q.x * v.w, y: q.y * v.h }));
    if (!pts.length) return "";
    const on = !fantasma && m.id === st.sel;
    const cor = fantasma ? "#5c534c" : p.cor;
    const cls = `ei-m${on ? " is-sel" : ""}${fantasma ? " is-fantasma" : ""}${m.status === "cancelado" ? " is-cancelado" : ""}${m.status === "aplicado" ? " is-aplicado" : ""}`;
    const attr = fantasma ? "" : ` data-marca="${esc(m.id)}"`;
    const dash = fantasma || m.status === "planejado" ? ` stroke-dasharray="${4 * u} ${3 * u}"` : "";
    if (m.tipo === "ponto") {
      const r = (st.consulta ? 5 : 9) * u;
      const lbl = st.consulta || fantasma ? "" : `<text x="${pts[0].x}" y="${pts[0].y + 3.6 * u}" text-anchor="middle" font-size="${10 * u}" class="ei-m-num">${numero(m)}</text>`;
      return `<g class="${cls}"${attr}><circle cx="${pts[0].x}" cy="${pts[0].y}" r="${r}" fill="${fantasma ? "none" : cor}" stroke="${on ? "#1a1614" : fantasma ? cor : "#fff"}" stroke-width="${(on ? 3 : 2) * u}"${fantasma ? dash : ""}/>${lbl}<circle cx="${pts[0].x}" cy="${pts[0].y}" r="${r + 8 * u}" fill="transparent"/></g>`;
    }
    if (m.tipo === "vetor") {
      const [a, b] = pts;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const s = 9 * u;
      const h1 = `${b.x - s * Math.cos(ang - 0.45)},${b.y - s * Math.sin(ang - 0.45)}`;
      const h2 = `${b.x - s * Math.cos(ang + 0.45)},${b.y - s * Math.sin(ang + 0.45)}`;
      return `<g class="${cls}"${attr}><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${on ? "#1a1614" : "#fff"}" stroke-width="${6 * u}" stroke-linecap="round" opacity=".7"/><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${cor}" stroke-width="${3 * u}" stroke-linecap="round"${dash}/><polygon points="${b.x},${b.y} ${h1} ${h2}" fill="${cor}"/>${st.consulta || fantasma ? "" : `<text x="${a.x}" y="${a.y - 6 * u}" font-size="${10 * u}" class="ei-m-tag" fill="${cor}">${numero(m)}</text>`}<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="transparent" stroke-width="${16 * u}"/></g>`;
    }
    const d = pts.map((q) => `${q.x},${q.y}`).join(" ");
    const c = pts.reduce((acc, q) => ({ x: acc.x + q.x / pts.length, y: acc.y + q.y / pts.length }), { x: 0, y: 0 });
    return `<g class="${cls}"${attr}><polygon points="${d}" fill="${cor}" fill-opacity="${fantasma ? 0.08 : 0.28}" stroke="${on ? "#1a1614" : cor}" stroke-width="${2 * u}"${dash}/>${st.consulta || fantasma ? "" : `<text x="${c.x}" y="${c.y}" text-anchor="middle" font-size="${10 * u}" class="ei-m-tag" fill="#1a1614">${numero(m)}</text>`}</g>`;
  }

  function renderSvg() {
    const svg = $("[data-svg]");
    const v = vistaAtual();
    if (!svg || !v) return;
    const lm = v.lm;
    const u = v.w / 400;
    const out = [];
    const P = (q) => `${q.x * v.w},${q.y * v.h}`;
    if (lm && st.camadas.musculos) {
      for (const m of musculosEstimados(lm, v.w, v.h)) {
        if (m.forma === "poligono") out.push(`<polygon class="ei-musc" points="${m.pts.map(P).join(" ")}"/>`);
        else out.push(`<ellipse class="ei-musc" cx="${m.c.x * v.w}" cy="${m.c.y * v.h}" rx="${m.rx}" ry="${m.ry}" transform="rotate(${m.rot} ${m.c.x * v.w} ${m.c.y * v.h})"/>`);
        if (!m.id.endsWith("_E")) {
          const c = m.forma === "poligono" ? m.pts.reduce((a, q) => ({ x: a.x + q.x / m.pts.length, y: a.y + q.y / m.pts.length }), { x: 0, y: 0 }) : m.c;
          out.push(`<text class="ei-musc-lbl" x="${c.x * v.w}" y="${c.y * v.h}" font-size="${8.5 * u}" text-anchor="middle">${esc(m.label)}</text>`);
        }
      }
    }
    if (lm && st.camadas.analise && st.vista === "frontal") {
      const a = analiseFacial(lm, v.w, v.h);
      if (a) {
        const [t, b] = a.linhas.media;
        out.push(`<line class="ei-ana" x1="${t.x * v.w}" y1="${t.y * v.h}" x2="${b.x * v.w}" y2="${b.y * v.h}" stroke-width="${1.2 * u}"/>`);
        const [o1, o2] = a.linhas.olhos;
        out.push(`<line class="ei-ana ei-ana--forte" x1="${o1.x * v.w - 40 * u}" y1="${o1.y * v.h}" x2="${o2.x * v.w + 40 * u}" y2="${o2.y * v.h}" stroke-width="${1.2 * u}"/>`);
        const xs = [lm[234].x * v.w, lm[454].x * v.w];
        for (const y of [...a.linhas.tercos, a.linhas.estomio]) out.push(`<line class="ei-ana" x1="${xs[0]}" y1="${y * v.h}" x2="${xs[1]}" y2="${y * v.h}" stroke-width="${1 * u}" stroke-dasharray="${5 * u} ${4 * u}"/>`);
      }
    }
    if (lm && st.camadas.risco && !st.consulta) {
      const k = mmPorPx(lm, v.w, v.h) || 1;
      const rotulados = new Set();
      for (const z of zonasDeRisco(lm)) {
        if (z.tipo === "arteria") {
          out.push(`<polyline class="ei-art" points="${z.pts.map(P).join(" ")}" stroke-width="${2.4 * u}" stroke-dasharray="${6 * u} ${4 * u}"/>`);
        } else {
          out.push(`<circle class="ei-for" cx="${z.c.x * v.w}" cy="${z.c.y * v.h}" r="${z.rMm / k}" stroke-width="${1.6 * u}"/>`);
        }
        if (!st.camadas.musculos && !rotulados.has(z.id) && z.lado !== "E") {
          rotulados.add(z.id);
          const q = z.tipo === "arteria" ? z.pts[Math.floor(z.pts.length / 2)] : z.c;
          out.push(`<text class="ei-art-lbl" x="${q.x * v.w + 6 * u}" y="${q.y * v.h}" font-size="${8 * u}">${esc(z.label)}</text>`);
        }
      }
    }
    if (st.camadas.anterior && st.anterior) {
      for (const m of st.anterior.marcas.filter((x) => x.vista === st.vista)) {
        if (lm || !m.pts?.[0]?.anc) out.push(svgMarca(m, lm, u, { fantasma: true }));
      }
    }
    for (const m of marcasDaVista()) out.push(svgMarca(m, lm, u));
    if (st.desenho) {
      const d = st.desenho;
      const cor = produtoEstudio(st.camada).cor;
      if (d.tipo === "vetor" && d.pts.length === 2) out.push(`<line x1="${d.pts[0].x * v.w}" y1="${d.pts[0].y * v.h}" x2="${d.pts[1].x * v.w}" y2="${d.pts[1].y * v.h}" stroke="${cor}" stroke-width="${3 * u}" stroke-linecap="round"/>`);
      if (d.tipo === "area") out.push(`<polyline points="${d.pts.map(P).join(" ")}" fill="${cor}" fill-opacity=".2" stroke="${cor}" stroke-width="${2 * u}"/>`);
    }
    svg.innerHTML = out.join("");
    svg.classList.toggle("is-editavel", !st.ro && !st.consulta);
    svg.dataset.ferramenta = st.ferramenta;
    if (!lm && v) status("Rosto não reconhecido nesta foto: as marcações funcionam, mas sem âncoras, zonas e medidas.");
  }

  function posicionarComparacao() {
    const comp = $("[data-comp]");
    const ctrl = $("[data-comp-ctrl]");
    const img = $("[data-ant]");
    if (!comp || !img) return;
    const ant = st.anterior?.vistas?.[st.vista];
    const ativo = st.camadas.comparar && ant?.url && disp.w;
    comp.classList.toggle("hidden", !ativo);
    ctrl?.classList.toggle("hidden", !ativo);
    if (!ativo) return;
    if (img.getAttribute("src") !== ant.url) img.src = ant.url;
    img.style.width = ant.w + "px";
    img.style.height = ant.h + "px";
    const t = alinhamentoPorOlhos(lmAtual(), disp, ant.lm, { w: ant.w, h: ant.h });
    if (t) img.style.transform = `matrix(${t.a},${t.b},${t.c},${t.d},${t.e},${t.f})`;
    else {
      const k = Math.min(disp.w / ant.w, disp.h / ant.h);
      img.style.transform = `matrix(${k},0,0,${k},${(disp.w - ant.w * k) / 2},${(disp.h - ant.h * k) / 2})`;
    }
    comp.style.clipPath = `inset(0 ${100 - st.comparar}% 0 0)`;
  }

  function campoPills(nome, opcoes, atual) {
    return `<div class="ei-pills">${opcoes.map((x) => `<button type="button" class="ei-pill${atual === x ? " is-on" : ""}" data-campo="${nome}" data-valor="${esc(x)}" aria-pressed="${atual === x}"${st.ro ? " disabled" : ""}>${esc(x)}</button>`).join("")}</div>`;
  }

  function painelMarca() {
    const m = marcaSel();
    if (!m) {
      return `<p class="ei-vazio-txt">${st.ro ? "Toque numa marcação para ver os detalhes." : "Toque na foto para marcar. Toque numa marcação para editar dose, profundidade, técnica e lote."}</p>`;
    }
    const p = produtoEstudio(m.camada);
    const v = st.plano.vistas[m.vista];
    const risco = v?.lm ? riscoDaMarca(m, v.lm, v.w, v.h) : null;
    const tipoTxt = { ponto: "Ponto", vetor: "Vetor", area: "Área" }[m.tipo];
    const dis = st.ro ? " disabled" : "";
    return `
      <div class="ei-sel-top">
        <strong>#${numero(m)} · ${tipoTxt}${m.regiao ? " · " + esc(m.regiao) : ""}</strong>
        ${st.ro ? "" : `<button type="button" class="ei-btn ei-btn--perigo" data-acao="remover">Remover</button>`}
      </div>
      ${risco?.nivel ? `<p class="ei-risco ei-risco--${risco.nivel}">≈ ${String(risco.mm).replace(".", ",")} mm de <strong>${esc(risco.label)}</strong> (posição estimada). ${risco.nivel === "alto" ? "Considere cânula, aspirar, injetar devagar e pouco volume. Hialuronidase à mão." : "Atenção à profundidade e ao volume."}</p>` : ""}
      <label class="ei-rotulo" for="eiProd">Produto</label>
      <select id="eiProd" data-campo-sel="camada"${dis}>${PRODUTOS_ESTUDIO.map((x) => `<option value="${x.id}"${x.id === m.camada ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select>
      <label class="ei-rotulo" for="eiDose">Dose (${p.unidade})</label>
      <div class="ei-dose">
        <button type="button" class="ei-btn ei-btn--q" data-acao="dose-" aria-label="Diminuir dose"${dis}>−</button>
        <input id="eiDose" type="number" inputmode="decimal" min="0" step="${p.passo}" value="${m.dose ?? ""}" placeholder="—" data-campo-in="dose"${dis}>
        <button type="button" class="ei-btn ei-btn--q" data-acao="dose+" aria-label="Aumentar dose"${dis}>+</button>
      </div>
      <span class="ei-rotulo">Profundidade</span>${campoPills("profundidade", p.profundidades, m.profundidade)}
      <span class="ei-rotulo">Técnica</span>${campoPills("tecnica", TECNICAS, m.tecnica)}
      ${m.camada === "toxina" ? "" : `<span class="ei-rotulo">Aplicação</span>${campoPills("aplicacao", APLICACOES, m.aplicacao)}`}
      <div class="ei-duas">
        <div><label class="ei-rotulo" for="eiNome">Nome comercial</label><input id="eiNome" type="text" maxlength="80" value="${esc(m.nome_produto || "")}" data-campo-in="nome_produto"${dis}></div>
        <div><label class="ei-rotulo" for="eiLote">Lote</label><input id="eiLote" type="text" maxlength="40" value="${esc(m.lote || "")}" data-campo-in="lote"${dis}></div>
      </div>
      <span class="ei-rotulo">Nesta sessão</span>
      <div class="ei-pills">${[["planejado", "Planejado"], ["aplicado", "Aplicado"], ["cancelado", "Cancelado"]].map(([id, l]) => `<button type="button" class="ei-pill${m.status === id ? " is-on" : ""}" data-campo="status" data-valor="${id}" aria-pressed="${m.status === id}"${dis}>${l}</button>`).join("")}</div>
      <label class="ei-rotulo" for="eiObs">Observação</label>
      <textarea id="eiObs" rows="2" maxlength="300" data-campo-in="obs"${dis}>${esc(m.obs || "")}</textarea>
    `;
  }

  function painelPlano() {
    const tot = totaisDoPlano(st.plano.marcas);
    const lista = st.plano.marcas
      .map((m) => {
        const p = produtoEstudio(m.camada);
        const vl = VISTAS_ESTUDIO.find((x) => x.id === m.vista)?.label || "";
        return `<li><button type="button" class="ei-item${m.id === st.sel ? " is-on" : ""}" data-ir="${esc(m.id)}" style="--cor:${p.cor}"><span class="ei-dot"></span><span>#${numero(m)} ${esc(m.regiao || vl)}</span><span class="ei-item-dose">${m.status === "cancelado" ? "cancelado" : formatarDose(m.dose, p.unidade)}</span></button></li>`;
      })
      .join("");
    const v = st.plano.vistas.frontal;
    const a = v?.lm ? analiseFacial(v.lm, v.w, v.h) : null;
    const br = (n) => (n == null ? "—" : String(n).replace(".", ","));
    const texto = textoProntuarioInjetaveis(st.plano);
    return `
      <div class="ei-bloco">
        <span class="ei-rotulo">Totais</span>
        ${tot.length ? tot.map((t) => `<div class="ei-tot" style="--cor:${t.cor}"><span class="ei-dot"></span><span>${esc(t.label)} <small>(${t.marcas})</small></span><strong>${t.semDose === t.marcas ? "—" : formatarDose(t.total, t.unidade)}</strong></div>${t.semDose ? `<p class="ei-mini">${t.semDose} marcação(ões) sem dose definida.</p>` : ""}${t.lotes.map((l) => `<p class="ei-mini">${esc(l.nome || "—")} · lote ${esc(l.lote || "—")}: ${formatarDose(l.total, t.unidade)}</p>`).join("")}`).join("") : `<p class="ei-mini">Nenhuma marcação ainda.</p>`}
      </div>
      <div class="ei-bloco"><span class="ei-rotulo">Marcações</span><ul class="ei-lista">${lista || ""}</ul></div>
      ${a ? `<div class="ei-bloco">
        <span class="ei-rotulo">Medidas (foto frontal, estimadas)</span>
        <dl class="ei-medidas">
          <dt>Inclinação dos olhos</dt><dd>${br(a.inclinacaoOlhos)}°</dd>
          <dt>Terço médio ÷ inferior</dt><dd>${br(a.tercoMedioInferior)} <small>(ref. ≈ 1)</small></dd>
          <dt>Lábio inferior ÷ superior</dt><dd>${br(a.labioSupInf)} <small>(ref. ≈ 1,6)</small></dd>
          <dt>Queixo ÷ lábio superior</dt><dd>${br(a.subnasalEstomioMento)} <small>(ref. ≈ 2)</small></dd>
          <dt>Largura da boca</dt><dd>≈ ${br(a.larguraBocaMm)} mm</dd>
          <dt>Assimetria olhos / boca / mandíbula</dt><dd>${a.assimetria.olhos}% / ${a.assimetria.boca}% / ${a.assimetria.mandibula}%</dd>
        </dl>
        <p class="ei-mini">Referências de proporção são guias, não metas. Medidas em mm partem de uma distância média entre os olhos.</p>
      </div>` : ""}
      ${texto ? `<div class="ei-bloco">
        <span class="ei-rotulo">Texto para o prontuário</span>
        <pre class="ei-texto">${esc(texto)}</pre>
        <div class="ei-pills">
          <button type="button" class="ei-btn" data-acao="copiar-texto">Copiar</button>
          ${!st.ro && o.onTexto ? `<button type="button" class="ei-btn" data-acao="texto-ficha">Colocar na anotação da ficha</button>` : ""}
        </div>
        <p class="ei-mini">Montado a partir das marcações, sem IA. Confira antes de salvar.</p>
      </div>` : ""}
    `;
  }

  function painelSeguranca() {
    const temPreench = st.plano.marcas.some((m) => m.camada === "preenchimento" && m.status !== "cancelado");
    const itens = checklistPadrao({ temPreenchimento: temPreench });
    const ok = itens.every((i) => st.plano.checklist[i.id]);
    const riscos = st.plano.marcas
      .map((m) => {
        const v = st.plano.vistas[m.vista];
        const r = v?.lm ? riscoDaMarca(m, v.lm, v.w, v.h) : null;
        return r?.nivel ? { m, r } : null;
      })
      .filter(Boolean);
    const revisao = revisao_();
    const cobertos = new Set(revisao.length ? ["gestante", "amamentando", "anticoagulante", "alergia_anestesico", "herpes"] : []);
    const anamnese = (o.alertas || []).filter((a) => !cobertos.has(a.chave));
    const rotuloNivel = { bloqueio: "Não aplicar", alto: "Alto", atencao: "Atenção", info: "Info" };
    return `
      <div class="ei-bloco">
        <span class="ei-rotulo">Revisão do plano</span>
        ${revisao.length
          ? `<ul class="ei-revisao">${revisao.map((a) => `<li class="ei-rev ei-rev--${a.nivel}">${a.marca_id ? `<button type="button" class="ei-rev-btn" data-ir="${esc(a.marca_id)}">` : "<span>"}<span class="ei-risco-tag ei-risco-tag--${a.nivel === "bloqueio" ? "alto" : a.nivel}">${rotuloNivel[a.nivel]}</span> ${esc(a.texto)}${a.marca_id ? "</button>" : "</span>"}</li>`).join("")}</ul>`
          : `<p class="ei-mini">${st.plano.marcas.length ? "Nenhum ponto de atenção pelas regras de segurança." : "Marque o plano para a revisão começar."}</p>`}
        ${st.ro || !st.plano.marcas.length ? "" : `
        <button type="button" class="ei-btn" data-acao="ia-revisar"${st.ia?.carregando ? " disabled" : ""}>${st.ia?.carregando ? "Revisando…" : "Segunda opinião da IA"}</button>
        <p class="ei-mini">Vai para a IA só: regiões, produtos, doses, técnica, distâncias e respostas sim/não. Sem nome e sem foto. A IA não sugere dose.</p>`}
        ${st.ia?.erro ? `<p class="ei-risco ei-risco--atencao">${esc(st.ia.erro)}</p>` : ""}
        ${st.ia?.consideracoes ? `<div class="ei-ia">
          <span class="ei-rotulo">Segunda opinião (IA)</span>
          ${st.ia.consideracoes.length ? `<ul class="ei-revisao">${st.ia.consideracoes.map((c) => `<li class="ei-rev ei-rev--${c.nivel}"><span><span class="ei-risco-tag ei-risco-tag--${c.nivel}">${rotuloNivel[c.nivel]}</span> ${esc(c.texto)}</span></li>`).join("")}</ul>` : `<p class="ei-mini">Nada a acrescentar às regras.</p>`}
          ${st.ia.perguntas?.length ? `<span class="ei-rotulo">Vale perguntar ao paciente</span><ul class="ei-alertas">${st.ia.perguntas.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>` : ""}
          <p class="ei-mini">Sugestão de apoio. A decisão é de quem aplica.</p>
        </div>` : ""}
      </div>
      ${anamnese.length ? `<div class="ei-bloco"><span class="ei-rotulo">Da anamnese</span><ul class="ei-alertas">${anamnese.map((a) => `<li class="ei-alerta ei-alerta--${esc(a.nivel)}">${esc(a.texto)}</li>`).join("")}</ul></div>` : ""}
      <div class="ei-bloco">
        <span class="ei-rotulo">Antes de aplicar</span>
        ${itens.map((i) => `<label class="ei-check"><input type="checkbox" data-check="${i.id}"${st.plano.checklist[i.id] ? " checked" : ""}${st.ro ? " disabled" : ""}> ${esc(i.texto)}</label>`).join("")}
        <p class="ei-pronto${ok ? " is-ok" : ""}">${ok ? "Pronto para aplicar." : "Complete a lista antes de começar."}</p>
      </div>
      <div class="ei-bloco">
        <span class="ei-rotulo">Marcações perto de trajetos estimados</span>
        ${riscos.length ? `<ul class="ei-lista">${riscos.map(({ m, r }) => `<li><button type="button" class="ei-item" data-ir="${esc(m.id)}"><span class="ei-risco-tag ei-risco-tag--${r.nivel}">${r.nivel === "alto" ? "Alto" : "Atenção"}</span><span>#${numero(m)} ${esc(r.label)}</span><span class="ei-item-dose">≈ ${String(r.mm).replace(".", ",")} mm</span></button></li>`).join("")}</ul>` : `<p class="ei-mini">Nenhuma marcação a menos de 8 mm de um trajeto estimado.</p>`}
      </div>
      ${st.plano.intercorrencias.length ? `<div class="ei-bloco"><span class="ei-rotulo">Intercorrências registradas</span>${st.plano.intercorrencias.map((i) => `<p class="ei-mini">${esc(fmtDataHora(new Date(i.inicio)))} · ${i.passos.length}/${PROTOCOLO_OCLUSAO.length} passos${i.obs ? " · " + esc(i.obs) : ""}</p>`).join("")}</div>` : ""}
    `;
  }

  function revisao_() {
    return revisarPlanoInjetaveis({ plano: st.plano, ficha: o.ficha || {}, historico: o.historico || [] });
  }

  async function pedirRevisaoIa() {
    st.ia = { carregando: true };
    renderPainel();
    try {
      const resumo = payloadRevisaoIa({ plano: st.plano, ficha: o.ficha || {}, historico: o.historico || [], alertas: revisao_() });
      const r = await apiFetch("/api/injetaveis-revisao", { method: "POST", json: { resumo } });
      const j = await r.json().catch(() => ({}));
      st.ia = r.ok ? { consideracoes: j.consideracoes || [], perguntas: j.perguntas || [] } : { erro: j.error || "A IA não respondeu agora." };
    } catch (_) {
      st.ia = { erro: "A IA não respondeu agora. As regras de segurança continuam valendo." };
    }
    if (st.aba === "seguranca") renderPainel();
  }

  function painelConsulta() {
    const porArea = new Map();
    for (const m of st.plano.marcas.filter((x) => x.status !== "cancelado")) {
      const chave = `${m.regiao || "Outras áreas"}|${m.camada}`;
      porArea.set(chave, (porArea.get(chave) || 0) + 1);
    }
    const explica = {
      toxina: "relaxa a musculatura que forma a ruga",
      preenchimento: "repõe volume e contorno",
      bioestimulador: "estimula o colágeno aos poucos",
      enzima: "ajusta ou dissolve preenchimento",
    };
    return `
      <div class="ei-bloco">
        <span class="ei-rotulo">O que vamos tratar</span>
        ${porArea.size ? `<ul class="ei-consulta">${[...porArea.keys()].map((k) => {
          const [reg, cam] = k.split("|");
          const p = produtoEstudio(cam);
          return `<li style="--cor:${p.cor}"><span class="ei-dot"></span><span><strong>${esc(reg)}</strong><br><small>${esc(p.label)}: ${explica[cam] || ""}</small></span></li>`;
        }).join("")}</ul>` : `<p class="ei-mini">Ainda sem áreas marcadas.</p>`}
      </div>
      <p class="ei-mini">Planejamento ilustrativo. O resultado depende de cada organismo e não é garantido.</p>
    `;
  }

  function renderPainel() {
    const el = $("[data-painel]");
    if (st.consulta) {
      el.innerHTML = painelConsulta();
      return;
    }
    const abas = [
      ["marca", "Marcação"],
      ["plano", "Plano"],
      ["seguranca", "Segurança"],
    ];
    const corpo = st.aba === "plano" ? painelPlano() : st.aba === "seguranca" ? painelSeguranca() : painelMarca();
    el.innerHTML = `<div class="ei-abas" role="tablist">${abas.map(([id, l]) => `<button type="button" role="tab" class="ei-aba${st.aba === id ? " is-on" : ""}" aria-selected="${st.aba === id}" data-aba="${id}">${l}</button>`).join("")}</div><div class="ei-painel-corpo">${corpo}</div>`;
  }

  function renderTudo() {
    root.classList.toggle("is-consulta", st.consulta);
    $('[data-acao="consulta"]')?.setAttribute("aria-pressed", String(st.consulta));
    renderFerramentas();
    renderVistas();
    renderPalco();
    renderPainel();
  }

  /* ---------- foto ---------- */
  async function processarFoto(blobOuArquivo) {
    st.ocupado = "foto";
    status("Preparando a foto…");
    const url0 = URL.createObjectURL(blobOuArquivo);
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = url0;
      });
      const k = Math.min(1, FOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.naturalWidth * k);
      cv.height = Math.round(img.naturalHeight * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      const blob = await new Promise((res) => cv.toBlob(res, "image/jpeg", 0.9));
      status("Reconhecendo o rosto (no próprio aparelho)…");
      const lm = await detectarRosto(cv);
      status("Enviando a foto para o prontuário…");
      const file = new File([blob], `inj_${st.vista}.jpg`, { type: "image/jpeg" });
      const path = await uploadFotoAnamnese(file, o.clientId, `inj_${st.vista}`);
      const antigas = st.plano.marcas.filter((m) => m.vista === st.vista);
      st.plano.vistas[st.vista] = { foto_path: path, w: cv.width, h: cv.height, lm, url: URL.createObjectURL(blob), tirada_em: new Date().toISOString() };
      if (lm) {
        // Marcações já feitas nesta vista passam a seguir o novo rosto.
        for (const m of antigas) for (const q of m.pts) if (!q.anc) q.anc = ancorar(q, lm, cv.width, cv.height);
      }
      mudou();
      status(lm ? "Rosto reconhecido. Marque os pontos na foto." : "");
      if (!lm) toast("Não reconheci o rosto nesta foto. Dá para marcar normalmente, sem zonas de risco e medidas.", "warn");
    } catch (e) {
      console.error("[ESTUDIO] foto", e);
      toast("Não consegui salvar a foto. Confira a internet e tente de novo.", "error");
      status("");
    } finally {
      URL.revokeObjectURL(url0);
      st.ocupado = "";
      renderTudo();
    }
  }

  function abrirCamera() {
    const ov = document.createElement("div");
    ov.className = "ei-cam";
    ov.innerHTML = `
      <div class="ei-cam-box">
        <video playsinline muted autoplay class="ei-cam-video"></video>
        <svg class="ei-cam-guia" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><ellipse cx="50" cy="47" rx="23" ry="33"/><line x1="50" y1="8" x2="50" y2="86"/><line x1="22" y1="40" x2="78" y2="40"/></svg>
        <p class="ei-cam-msg" aria-live="polite">Abrindo a câmera…</p>
      </div>
      <div class="ei-cam-acoes">
        <button type="button" class="ei-btn" data-cam="trocar">Trocar câmera</button>
        <button type="button" class="ei-btn" data-cam="cancelar">Cancelar</button>
        <button type="button" class="ei-btn ei-btn--primario" data-cam="foto">Tirar foto</button>
      </div>`;
    root.appendChild(ov);
    const video = ov.querySelector("video");
    const msg = ov.querySelector(".ei-cam-msg");
    let stream = null;
    let facing = "environment";
    let vivo = true;
    let ultimo = 0;
    const parar = () => {
      vivo = false;
      stream?.getTracks().forEach((t) => t.stop());
      ov.remove();
    };
    const iniciar = async () => {
      stream?.getTracks().forEach((t) => t.stop());
      try {
        stream = await getCameraStream(facing);
        video.srcObject = stream;
        video.classList.toggle("is-espelho", facing === "user");
        msg.textContent = "Centralize o rosto na moldura.";
      } catch (_) {
        msg.textContent = "Câmera indisponível. Use “Enviar foto”.";
      }
    };
    const loop = async (ts) => {
      if (!vivo) return;
      if (ts - ultimo > 160 && video.readyState >= 2) {
        ultimo = ts;
        const lm = await detectarRostoVideo(video, ts);
        const g = orientacaoPose(lm ? poseDoRosto(lm, video.videoWidth, video.videoHeight) : null, st.vista);
        msg.textContent = g.texto;
        ov.classList.toggle("is-ok", g.ok);
      }
      requestAnimationFrame(loop);
    };
    ov.addEventListener("click", async (e) => {
      const a = e.target.closest("[data-cam]")?.dataset.cam;
      if (a === "cancelar") parar();
      if (a === "trocar") {
        facing = facing === "user" ? "environment" : "user";
        iniciar();
      }
      if (a === "foto" && video.videoWidth) {
        const cv = document.createElement("canvas");
        cv.width = video.videoWidth;
        cv.height = video.videoHeight;
        cv.getContext("2d").drawImage(video, 0, 0);
        const blob = await new Promise((res) => cv.toBlob(res, "image/jpeg", 0.92));
        parar();
        if (blob) processarFoto(blob);
      }
    });
    iniciar().then(() => requestAnimationFrame(loop));
  }

  /* ---------- intercorrência ---------- */
  function abrirEmergencia() {
    const inicio = new Date();
    const marcados = new Set();
    const ov = document.createElement("div");
    ov.className = "ei-emerg";
    ov.setAttribute("role", "alertdialog");
    ov.setAttribute("aria-label", "Protocolo de intercorrência vascular");
    ov.innerHTML = `
      <div class="ei-emerg-box">
        <div class="ei-emerg-top"><strong>Suspeita de oclusão vascular</strong><span class="ei-emerg-tempo" data-tempo>00:00</span></div>
        <p class="ei-mini">Siga o protocolo da sua clínica. Esta lista é um apoio e um registro.</p>
        <ol class="ei-emerg-passos">${PROTOCOLO_OCLUSAO.map((t, i) => `<li><label class="ei-check"><input type="checkbox" data-passo="${i}"> ${esc(t)}</label></li>`).join("")}</ol>
        <label class="ei-rotulo" for="eiEmergObs">O que foi feito (horários, doses, quem acionou)</label>
        <textarea id="eiEmergObs" rows="3" maxlength="500"></textarea>
        <div class="ei-cam-acoes">
          <button type="button" class="ei-btn" data-em="fechar">Fechar sem registrar</button>
          <button type="button" class="ei-btn ei-btn--alerta" data-em="registrar">Registrar no plano</button>
        </div>
      </div>`;
    root.appendChild(ov);
    const tempo = ov.querySelector("[data-tempo]");
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - inicio.getTime()) / 1000);
      tempo.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    }, 1000);
    ov.addEventListener("change", (e) => {
      const i = e.target.dataset?.passo;
      if (i != null) e.target.checked ? marcados.add(Number(i)) : marcados.delete(Number(i));
    });
    ov.addEventListener("click", (e) => {
      const a = e.target.closest("[data-em]")?.dataset.em;
      if (!a) return;
      if (a === "registrar") {
        st.plano.intercorrencias.push({ inicio: inicio.toISOString(), marca_id: st.sel, passos: [...marcados].sort(), obs: ov.querySelector("#eiEmergObs").value.trim() });
        mudou();
        st.aba = "seguranca";
        toast("Intercorrência registrada no plano. Leve para a ficha e salve.");
      }
      clearInterval(timer);
      ov.remove();
      renderPainel();
    });
  }

  /* ---------- interação na foto ---------- */
  function ponto(e) {
    const svg = $("[data-svg]");
    const r = svg.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  }

  function criarMarca(tipo, pts) {
    const v = vistaAtual();
    const lm = v.lm;
    const anteriorMesmoProduto = [...st.plano.marcas].reverse().find((m) => m.camada === st.camada);
    const p = produtoEstudio(st.camada);
    const centro = pts.reduce((a, q) => ({ x: a.x + q.x / pts.length, y: a.y + q.y / pts.length }), { x: 0, y: 0 });
    const m = {
      id: novoId(),
      tipo,
      vista: st.vista,
      camada: st.camada,
      dose: anteriorMesmoProduto?.dose ?? null,
      profundidade: anteriorMesmoProduto?.profundidade || p.profundidades[0],
      tecnica: anteriorMesmoProduto?.tecnica || null,
      aplicacao: tipo === "vetor" ? "Retroinjeção linear" : tipo === "area" ? "Leque" : null,
      nome_produto: anteriorMesmoProduto?.nome_produto || null,
      lote: anteriorMesmoProduto?.lote || null,
      regiao: lm ? regiaoDoPonto(centro, lm, v.w, v.h) : null,
      status: "planejado",
      pts: pts.map((q) => ({ x: q.x, y: q.y, anc: lm ? ancorar(q, lm, v.w, v.h) : null })),
    };
    if (p.id === "toxina") m.aplicacao = null;
    st.plano.marcas.push(m);
    st.sel = m.id;
    st.aba = "marca";
    mudou();
  }

  let arrasto = null;
  palco.addEventListener("pointerdown", (e) => {
    const svg = e.target.closest("[data-svg]");
    if (!svg || st.ocupado) return;
    const alvo = e.target.closest("[data-marca]");
    if (alvo) {
      st.sel = alvo.dataset.marca;
      st.aba = "marca";
      if (!st.ro && !st.consulta && (st.ferramenta === "selecionar" || st.ferramenta === "ponto")) {
        const m = marcaSel();
        if (m?.tipo === "ponto") {
          arrasto = { id: m.id };
          svg.setPointerCapture(e.pointerId);
        }
      }
      renderSvg();
      renderPainel();
      return;
    }
    if (st.ro || st.consulta) return;
    const p = ponto(e);
    if (st.ferramenta === "selecionar") {
      st.sel = null;
      renderSvg();
      renderPainel();
      return;
    }
    if (st.ferramenta === "ponto") {
      criarMarca("ponto", [p]);
      renderSvg();
      renderVistas();
      renderPainel();
      return;
    }
    st.desenho = { tipo: st.ferramenta, pts: st.ferramenta === "vetor" ? [p, p] : [p] };
    svg.setPointerCapture(e.pointerId);
  });
  palco.addEventListener("pointermove", (e) => {
    if (arrasto) {
      const m = st.plano.marcas.find((x) => x.id === arrasto.id);
      const v = vistaAtual();
      const p = ponto(e);
      m.pts[0] = { x: p.x, y: p.y, anc: v.lm ? ancorar(p, v.lm, v.w, v.h) : null };
      arrasto.moveu = true;
      renderSvg();
      return;
    }
    if (!st.desenho) return;
    const p = ponto(e);
    const d = st.desenho;
    if (d.tipo === "vetor") d.pts[1] = p;
    else {
      const ult = d.pts[d.pts.length - 1];
      const v = vistaAtual();
      if (Math.hypot((p.x - ult.x) * v.w, (p.y - ult.y) * v.h) > v.w / 120) d.pts.push(p);
    }
    renderSvg();
  });
  const fimDesenho = () => {
    if (arrasto) {
      const m = st.plano.marcas.find((x) => x.id === arrasto.id);
      if (arrasto.moveu && m) {
        const v = vistaAtual();
        if (v.lm) m.regiao = regiaoDoPonto(m.pts[0], v.lm, v.w, v.h);
        mudou();
        renderPainel();
      }
      arrasto = null;
      return;
    }
    const d = st.desenho;
    if (!d) return;
    st.desenho = null;
    const v = vistaAtual();
    if (d.tipo === "vetor" && Math.hypot((d.pts[1].x - d.pts[0].x) * v.w, (d.pts[1].y - d.pts[0].y) * v.h) > v.w / 40) criarMarca("vetor", d.pts);
    if (d.tipo === "area" && d.pts.length >= 3) criarMarca("area", d.pts.filter((_, i) => i % 2 === 0 || i === d.pts.length - 1));
    renderSvg();
    renderVistas();
    renderPainel();
  };
  palco.addEventListener("pointerup", fimDesenho);
  palco.addEventListener("pointercancel", fimDesenho);

  /* ---------- eventos gerais ---------- */
  root.addEventListener("click", (e) => {
    const t = e.target;
    const acao = t.closest("[data-acao]")?.dataset.acao;
    if (acao === "fechar") return fechar();
    if (acao === "concluir") {
      o.onSalvar?.(serializarPlano({ ...st.plano, atualizado_em: new Date().toISOString() }));
      st.mudou = false;
      return fechar();
    }
    if (acao === "consulta") {
      st.consulta = !st.consulta;
      return renderTudo();
    }
    if (acao === "emergencia") return abrirEmergencia();
    if (acao === "ia-revisar") return pedirRevisaoIa();
    if (acao === "copiar-texto") {
      navigator.clipboard?.writeText(textoProntuarioInjetaveis(st.plano)).then(() => toast("Texto copiado."), () => toast("Não consegui copiar.", "warn"));
      return;
    }
    if (acao === "texto-ficha") {
      o.onTexto?.(textoProntuarioInjetaveis(st.plano));
      toast("Texto colocado na anotação da ficha.");
      return;
    }
    if (acao === "camera") return abrirCamera();
    if (acao === "enviar") return $("[data-arquivo]").click();
    if (acao === "refazer") {
      if (!window.confirm("Trocar a foto desta vista? As marcações continuam, presas ao rosto da nova foto.")) return;
      return $("[data-arquivo]").click();
    }
    const m = marcaSel();
    if (acao === "remover" && m) {
      st.plano.marcas = st.plano.marcas.filter((x) => x !== m);
      st.sel = null;
      mudou();
      renderSvg();
      renderVistas();
      return renderPainel();
    }
    if ((acao === "dose+" || acao === "dose-") && m) {
      const p = produtoEstudio(m.camada);
      const cur = Number(m.dose) || 0;
      const nv = Math.max(0, Math.round((cur + (acao === "dose+" ? p.passo : -p.passo)) * 100) / 100);
      m.dose = nv || null;
      mudou();
      const inp = root.querySelector("#eiDose");
      if (inp) inp.value = m.dose ?? "";
      return;
    }
    const f = t.closest("[data-ferramenta]")?.dataset.ferramenta;
    if (f) {
      st.ferramenta = f;
      return renderFerramentas(), renderSvg();
    }
    const c = t.closest("[data-camada]")?.dataset.camada;
    if (c) {
      st.camada = c;
      if (c === "toxina" && !st.camadas.musculos) st.camadas.musculos = true;
      return renderFerramentas(), renderSvg();
    }
    const vista = t.closest("[data-vista]")?.dataset.vista;
    if (vista) {
      st.vista = vista;
      st.sel = null;
      status("");
      return renderTudo();
    }
    const aba = t.closest("[data-aba]")?.dataset.aba;
    if (aba) {
      st.aba = aba;
      return renderPainel();
    }
    const ir = t.closest("[data-ir]")?.dataset.ir;
    if (ir) {
      const alvo = st.plano.marcas.find((x) => x.id === ir);
      if (alvo) {
        st.sel = ir;
        st.aba = "marca";
        if (alvo.vista !== st.vista) {
          st.vista = alvo.vista;
          return renderTudo();
        }
        renderSvg();
        return renderPainel();
      }
    }
    const pill = t.closest("[data-campo]");
    if (pill && m && !st.ro) {
      const campo = pill.dataset.campo;
      m[campo] = m[campo] === pill.dataset.valor && campo !== "status" ? null : pill.dataset.valor;
      mudou();
      renderSvg();
      return renderPainel();
    }
  });

  root.addEventListener("input", (e) => {
    const t = e.target;
    if (t.matches("[data-comp-range]")) {
      st.comparar = Number(t.value);
      return posicionarComparacao();
    }
    const m = marcaSel();
    const campo = t.dataset.campoIn;
    if (campo && m && !st.ro) {
      m[campo] = campo === "dose" ? (t.value === "" ? null : Number(t.value)) : t.value;
      mudou();
    }
  });

  root.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.matches("[data-arquivo]")) {
      const f = t.files?.[0];
      t.value = "";
      if (f) processarFoto(f);
      return;
    }
    if (t.dataset.camadaVis) {
      st.camadas[t.dataset.camadaVis] = t.checked;
      if (t.dataset.camadaVis === "comparar" || t.dataset.camadaVis === "anterior") await assinarFotos(st.anterior);
      renderSvg();
      return posicionarComparacao();
    }
    if (t.dataset.check) {
      st.plano.checklist[t.dataset.check] = t.checked;
      mudou();
      return renderPainel();
    }
    const m = marcaSel();
    if (t.dataset.campoSel === "camada" && m && !st.ro) {
      m.camada = t.value;
      const p = produtoEstudio(m.camada);
      if (!p.profundidades.includes(m.profundidade)) m.profundidade = p.profundidades[0];
      mudou();
      renderSvg();
      renderPainel();
    }
  });

  function onKey(e) {
    if (e.key === "Escape" && !root.querySelector(".ei-cam, .ei-emerg")) fechar();
    const emCampo = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "");
    if ((e.key === "Delete" || e.key === "Backspace") && !emCampo && st.sel && !st.ro && !st.consulta) {
      st.plano.marcas = st.plano.marcas.filter((x) => x.id !== st.sel);
      st.sel = null;
      mudou();
      renderSvg();
      renderVistas();
      renderPainel();
    }
  }
  document.addEventListener("keydown", onKey);

  function fechar() {
    if (st.mudou && !st.ro && !window.confirm("Sair sem levar as mudanças para a ficha?")) return;
    ro.disconnect();
    document.removeEventListener("keydown", onKey);
    document.body.classList.remove("ei-aberto");
    root.remove();
  }

  renderTudo();
  assinarFotos(st.plano).then(() => renderPalco());
  return { fechar };
}
