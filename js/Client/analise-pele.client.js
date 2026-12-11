/**
 * Análise de Pele por IA (MVP) — fluxo no portal do cliente.
 * Etapas: consentimento → fotos → perguntas → envio → "recebido" (sem texto da IA).
 * Devolutiva ao cliente só após validação da clínica (evita ansiedade e autoatuação).
 */

import { CONSENTIMENTO_IA_FOTOS } from "../utils/avisos-legais.js";
import { submitAnalisePele, getAnalisesPeleByToken, getAnaliseLiberadaByToken } from "./client-portal.service.js";
import { toast } from "./ui/toast.client.js";
import { carregando, vazio } from "./ui/icones.client.js";
import { DICAS_FOTO_PELE, QUALIDADE_JPEG, avisosFotoPele, brilhoMedio, dimensoesReduzidas } from "../utils/foto-pele.js";
import { data as fmtData } from "../utils/formato.js";

/** "Etapa 2 de 3" com barra: a paciente sabe quanto falta. */
function progresso(n, total = 3) {
  const nomes = ["Autorização", "Fotos", "Perguntas"];
  return `<div class="portal-etapas" role="progressbar" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${n}" aria-label="Etapa ${n} de ${total}">
    <div class="portal-etapas-barra"><span style="width:${Math.round((n / total) * 100)}%"></span></div>
    <p class="portal-etapas-texto">Etapa ${n} de ${total} · ${nomes[n - 1] || ""}</p>
  </div>`;
}

/**
 * Lê a foto, reduz para no máximo 1600 px (JPEG) e mede o brilho.
 * Devolve a imagem pronta para enviar e avisos de qualidade (não bloqueiam).
 */
async function prepararFoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, falha) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => falha(new Error("Não foi possível abrir esta foto. Tente outra."));
      i.src = url;
    });
    const { largura, altura } = dimensoesReduzidas(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = largura;
    canvas.height = altura;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, largura, altura);
    // Brilho numa amostra pequena (rápido mesmo em celular simples).
    const amostra = document.createElement("canvas");
    amostra.width = 64;
    amostra.height = 64;
    const actx = amostra.getContext("2d");
    actx.drawImage(canvas, 0, 0, 64, 64);
    const brilho = brilhoMedio(actx.getImageData(0, 0, 64, 64).data);
    return {
      dataUrl: canvas.toDataURL("image/jpeg", QUALIDADE_JPEG),
      avisos: avisosFotoPele({ largura: img.naturalWidth, altura: img.naturalHeight, brilho }),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const app = document.getElementById("app");
let step = 0;
let state = {
  consentimento: false,
  sou_menor: false,
  menor_responsavel: "",
  imagens: [],
  respostas: {},
};

/** Perguntas objetivas para ação palpável: além da imagem, a clínica tem dados estruturados (gestante, alergias, medicação) para maior acertividade. */
const PERGUNTAS = [
  { id: "queixa_principal", label: "Qual é a principal queixa em relação à sua pele?", type: "text", placeholder: "Ex.: manchas, acne, ressecamento" },
  { id: "quando_comecou", label: "Quando começou ou quando percebeu?", type: "text", placeholder: "Ex.: há alguns meses, após o verão" },
  { id: "o_que_incomoda", label: "O que mais incomoda no dia a dia?", type: "text", placeholder: "Ex.: aparência, coceira, sensibilidade" },
  { id: "tipo_pele_autopercepcao", label: "Como você percebe sua pele?", type: "select", options: [
    { value: "", label: "—" },
    { value: "seca", label: "Seca" },
    { value: "oleosa", label: "Oleosa" },
    { value: "mista", label: "Mista" },
    { value: "sensivel", label: "Sensível" },
    { value: "nao_sei", label: "Não sei" }
  ] },
  { id: "o_que_ja_tentou", label: "O que você já tentou (produtos ou cuidados)?", type: "text", placeholder: "Ex.: hidratante X, limpeza" },
  { id: "filtro_solar", label: "Usa filtro solar diariamente?", type: "select", options: [
    { value: "", label: "—" },
    { value: "sim", label: "Sim" },
    { value: "nao", label: "Não" },
    { value: "as_vezes", label: "Às vezes" }
  ] },
  { id: "gestante", label: "Está grávida ou suspeita de gestação?", type: "select", options: [
    { value: "", label: "—" },
    { value: "nao", label: "Não" },
    { value: "sim", label: "Sim" },
    { value: "suspeita", label: "Suspeita" }
  ] },
  { id: "alergias", label: "Tem alergia a algum produto ou substância (cremes, ácidos, anestésico)?", type: "text", placeholder: "Ex.: nenhuma; ácido; látex" },
  { id: "medicacao_habitual", label: "Usa algum medicamento de uso contínuo?", type: "text", placeholder: "Ex.: anticoncepcional, anti-hipertensivo; nenhum" },
  { id: "uso_acidos", label: "Usa ácidos ou fez peeling recentemente?", type: "select", options: [
    { value: "", label: "—" },
    { value: "nao", label: "Não" },
    { value: "sim", label: "Sim" }
  ] },
  { id: "como_se_sente", label: "Como você se sente em relação à sua pele?", type: "text", placeholder: "Ex.: incomodado, quer melhorar" },
];

/** Análises liberadas pela clínica e ainda não enviadas (cada uma vale um envio). */
let liberadas = 0;

export async function init() {
  step = 0;
  state = { consentimento: false, sou_menor: false, menor_responsavel: "", imagens: [], respostas: {} };
  if (app) app.innerHTML = carregando("Abrindo sua análise de pele…");
  let anteriores = [];
  [anteriores, liberadas] = await Promise.all([
    getAnalisesPeleByToken().catch(() => []),
    getAnaliseLiberadaByToken(),
  ]);
  // Quem já enviou abre na lista: é lá que a devolutiva validada aparece.
  if (anteriores.length) step = 5;
  else if (!liberadas) return renderNaoLiberada();
  render();
}

function renderNaoLiberada() {
  app.innerHTML = `
    <section class="client-header"><h2>Análise de pele</h2></section>
    ${vazio({
      icon: "pele",
      titulo: "A clínica libera a análise na hora certa",
      texto: "Quando a clínica liberar, você envia suas fotos e respostas por aqui. Se quiser fazer agora, fale com a clínica.",
      acao: `<a href="#dashboard" class="btn-secondary">Voltar ao início</a>`,
    })}
  `;
}

function render() {
  if (!app) return;
  if (step === 0) renderConsent();
  else if (step === 1) renderFotos();
  else if (step === 2) renderPerguntas();
  else if (step === 3) renderEnviando();
  else if (step === 4) renderResultado();
  else if (step === 5) renderListaAnalises();
}

function renderConsent() {
  app.innerHTML = `
    <section class="client-header">
      <h2>Análise de pele</h2>
      ${progresso(1)}
      <p class="client-hint">Uma pré-anamnese visual para organizar suas queixas e preparar o cuidado com um profissional. A IA organiza; o profissional valida.</p>
    </section>
    <section class="analise-pele-consent">
      <p class="analise-pele-instruction">Para continuar, precisamos das suas fotos e respostas. As imagens serão usadas apenas para análise preliminar e validação pela clínica.</p>
      <label class="analise-pele-checkbox">
        <input type="checkbox" id="consentimentoImagens" required>
        ${CONSENTIMENTO_IA_FOTOS}
      </label>
      <label class="analise-pele-checkbox">
        <input type="checkbox" id="souMenor">
        Sou menor de idade
      </label>
      <div id="menorWrap" class="hidden">
        <label class="analise-pele-optional" for="menorResponsavel">Nome do responsável legal</label>
        <input type="text" id="menorResponsavel" placeholder="Nome do responsável" class="analise-pele-input">
        <label class="analise-pele-checkbox">
          <input type="checkbox" id="menorAutoriza">
          O responsável legal autoriza esta análise e o uso das imagens.
        </label>
      </div>
      <button type="button" id="btnAvancarConsent" class="btn-primary">Continuar</button>
    </section>
  `;
  const souMenorEl = document.getElementById("souMenor");
  const menorWrap = document.getElementById("menorWrap");
  const syncMenor = () => {
    if (!menorWrap || !souMenorEl) return;
    menorWrap.classList.toggle("hidden", !souMenorEl.checked);
  };
  souMenorEl?.addEventListener("change", syncMenor);
  syncMenor();
  document.getElementById("btnAvancarConsent").onclick = () => {
    const cb = document.getElementById("consentimentoImagens");
    if (!cb?.checked) {
      toast("Marque que autoriza o uso das imagens para continuar.");
      return;
    }
    const souMenor = !!souMenorEl?.checked;
    const nomeResp = document.getElementById("menorResponsavel")?.value?.trim() || "";
    const autoriza = !!document.getElementById("menorAutoriza")?.checked;
    if (souMenor && nomeResp.length < 3) {
      toast("Informe o nome do responsável legal.");
      return;
    }
    if (souMenor && !autoriza) {
      toast("O responsável legal precisa autorizar a análise.");
      return;
    }
    state.consentimento = true;
    state.sou_menor = souMenor;
    state.menor_responsavel = souMenor ? nomeResp : "";
    step = 1;
    render();
  };
}

function renderFotos() {
  app.innerHTML = `
    <section class="client-header">
      <h2>Fotos da pele</h2>
      ${progresso(2)}
      <p class="client-hint">São duas fotos: de frente e de lado. Pode tirar de novo quantas vezes quiser.</p>
    </section>
    <section class="analise-pele-fotos">
      <ul class="analise-pele-dicas" aria-label="Dicas para uma boa foto">
        ${DICAS_FOTO_PELE.map((d) => `<li><strong>${escapeHtml(d.titulo)}</strong><span>${escapeHtml(d.texto)}</span></li>`).join("")}
      </ul>
      <div class="analise-pele-foto-slots">
        <div class="analise-pele-slot" data-tipo="frontal">
          <span class="analise-pele-slot-label">De frente</span>
          <div id="previewFrontal" class="analise-pele-preview"></div>
          <p id="avisoFrontal" class="analise-pele-aviso" aria-live="polite"></p>
          <input type="file" id="fileFrontal" accept="image/*" capture="user" class="hidden">
          <button type="button" id="btnFrontal" class="btn-secondary">Tirar ou escolher foto</button>
        </div>
        <div class="analise-pele-slot" data-tipo="lateral">
          <span class="analise-pele-slot-label">De lado</span>
          <div id="previewLateral" class="analise-pele-preview"></div>
          <p id="avisoLateral" class="analise-pele-aviso" aria-live="polite"></p>
          <input type="file" id="fileLateral" accept="image/*" capture="user" class="hidden">
          <button type="button" id="btnLateral" class="btn-secondary">Tirar ou escolher foto</button>
        </div>
      </div>
      <button type="button" id="btnAvancarFotos" class="btn-primary">Continuar para as perguntas</button>
    </section>
  `;

  function setupSlot(tipo, fileId, previewId, btnId) {
    const file = document.getElementById(fileId);
    const preview = document.getElementById(previewId);
    const btn = document.getElementById(btnId);
    if (!file || !preview || !btn) return;
    btn.onclick = () => file.click();
    const aviso = document.getElementById(tipo === "frontal" ? "avisoFrontal" : "avisoLateral");
    file.onchange = async (e) => {
      const f = e.target?.files?.[0];
      if (!f) return;
      btn.disabled = true;
      try {
        const { dataUrl, avisos } = await prepararFoto(f);
        const idx = tipo === "frontal" ? 0 : 1;
        state.imagens[idx] = dataUrl;
        preview.innerHTML = `<img src="${dataUrl}" alt="Foto ${tipo === "frontal" ? "de frente" : "de lado"}" class="analise-pele-preview-img">`;
        if (aviso) aviso.textContent = avisos.join(" ");
        btn.textContent = "Tirar de novo";
      } catch (err) {
        toast(err?.message || "Não foi possível abrir esta foto. Tente outra.");
      } finally {
        btn.disabled = false;
        file.value = "";
      }
    };
  }
  setupSlot("frontal", "fileFrontal", "previewFrontal", "btnFrontal");
  setupSlot("lateral", "fileLateral", "previewLateral", "btnLateral");

  document.getElementById("btnAvancarFotos").onclick = () => {
    const hasFrontal = state.imagens[0];
    const hasLateral = state.imagens[1];
    if (!hasFrontal || !hasLateral) {
      toast("Adicione as duas fotos (de frente e de lado) para continuar.");
      return;
    }
    step = 2;
    render();
  };
}

function renderPerguntas() {
  const fields = PERGUNTAS.map((p) => {
    const value = state.respostas[p.id] || "";
    if (p.type === "select" && Array.isArray(p.options)) {
      const opts = p.options.map((o) => `<option value="${escapeHtml(o.value)}"${o.value === value ? " selected" : ""}>${escapeHtml(o.label)}</option>`).join("");
      return `
    <label class="analise-pele-label">${p.label}</label>
    <select id="resposta_${p.id}" class="analise-pele-input analise-pele-select">${opts}</select>
  `;
    }
    return `
    <label class="analise-pele-label">${p.label}</label>
    <input type="text" id="resposta_${p.id}" placeholder="${escapeHtml(p.placeholder || "")}" class="analise-pele-input" value="${escapeHtml(value)}">
  `;
  }).join("");
  app.innerHTML = `
    <section class="client-header">
      <h2>Algumas perguntas</h2>
      ${progresso(3)}
      <p class="client-hint">Suas respostas (incluindo gestação, alergias e medicamentos) ajudam a clínica a dar um retorno mais seguro e preciso, além da análise das fotos.</p>
    </section>
    <section class="analise-pele-perguntas">
      ${fields}
      <button type="button" id="btnEnviarAnalise" class="btn-primary">Enviar análise</button>
    </section>
  `;
  PERGUNTAS.forEach((p) => {
    const el = document.getElementById(`resposta_${p.id}`);
    if (!el) return;
    const update = () => (state.respostas[p.id] = (el.value || "").trim());
    el.oninput = update;
    el.onchange = update;
    update();
  });
  document.getElementById("btnEnviarAnalise").onclick = () => {
    step = 3;
    render();
    doSubmit();
  };
}

function escapeHtml(s) {
  if (s == null) return "";
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

async function doSubmit() {
  try {
    const payload = {
      consentimento_imagens: state.consentimento,
      sou_menor: !!state.sou_menor,
      menor_responsavel: state.menor_responsavel || null,
      imagens: state.imagens.filter(Boolean),
      respostas: state.respostas,
    };
    const json = await submitAnalisePele(payload);
    liberadas = Math.max(0, liberadas - 1);
    state.resultado = json;
    step = 4;
    render();
  } catch (err) {
    console.error(err);
    toast(err.message || "Erro ao enviar análise.");
    step = 2;
    render();
  }
}

function renderEnviando() {
  app.innerHTML = `
    <section class="client-header">
      <h2>Enviando sua análise</h2>
      <p class="client-hint">Aguarde enquanto organizamos as informações. Isso não substitui a avaliação de um profissional.</p>
    </section>
    <section class="analise-pele-enviando">
      <p>Processando…</p>
    </section>
  `;
}

function renderResultado() {
  // Cliente NÃO vê texto preliminar da IA. Só vê devolutiva após a clínica validar (evita ansiedade e autoatuação).
  app.innerHTML = `
    <section class="client-header">
      <h2>Análise recebida</h2>
      <p class="client-hint">Sua análise foi recebida. A clínica validará e você receberá o retorno em breve.</p>
    </section>
    <section class="analise-pele-resultado">
      <div class="analise-pele-recebido">
        <p><strong>Próximo passo:</strong> Um profissional da clínica validará sua análise e entrará em contato com a devolutiva. Isso não é um diagnóstico; o profissional orientará com segurança.</p>
        <p class="analise-pele-remoto">Se preferir, entre em contato com a clínica pelo canal que você já usa.</p>
      </div>
      <button type="button" id="btnVerAnalises" class="btn-secondary">Ver minhas análises</button>
      <button type="button" id="btnVoltarDashboard" class="btn-primary">Voltar ao início</button>
    </section>
  `;
  document.getElementById("btnVerAnalises").onclick = () => {
    step = 5;
    render();
  };
  document.getElementById("btnVoltarDashboard").onclick = () => {
    window.location.hash = "#dashboard";
  };
}

async function renderListaAnalises() {
  app.innerHTML = carregando("Carregando suas análises…");
  try {
    const list = await getAnalisesPeleByToken();
    const items = list.length
      ? list.map((a) => {
          const statusLabel = (a.status === "pending_validation" || a.status === "pendente") ? "Aguardando validação" : a.status === "validated" || a.status === "incorporated" ? "Validada pela clínica" : a.status;
          const devolutiva = (a.status === "validated" || a.status === "incorporated")
            ? (a.texto_validado || "").trim()
            : "";
          const temDevolutiva = devolutiva.length > 0;
          return `
        <div class="analise-pele-item ${temDevolutiva ? "analise-pele-item--com-devolutiva" : ""}">
          <div class="analise-pele-item-header">
            <small>${fmtData(new Date(a.created_at))}</small>
            <span class="analise-pele-status">${statusLabel}</span>
          </div>
          ${temDevolutiva ? `<div class="analise-pele-devolutiva">${devolutiva.split("\n").map((p) => `<p>${escapeHtml(p)}</p>`).join("")}</div>` : ""}
          ${!temDevolutiva && (a.status === "pending_validation" || a.status === "pendente" || !a.status) ? '<p class="analise-pele-aguardando">Aguardando validação da clínica.</p>' : ""}
          ${!temDevolutiva && (a.status === "validated" || a.status === "incorporated") ? '<p class="analise-pele-sem-texto">Devolutiva disponível em contato com a clínica.</p>' : ""}
        </div>
      `;
        }).join("")
      : vazio({ icon: "pele", titulo: "Nenhuma análise ainda", texto: "Envie fotos e respostas; a clínica valida e devolve aqui." });
    app.innerHTML = `
      <section class="client-header">
        <h2>Suas análises</h2>
        <p class="client-hint">Acompanhe o status. A devolutiva aparece aqui somente após a clínica validar.</p>
      </section>
      <section class="analise-pele-lista">
        ${items}
        ${liberadas ? `<button type="button" id="btnNovaAnalise" class="btn-primary">Nova análise de pele</button>` : `<p class="client-hint">Para uma nova análise, a clínica precisa liberar. Fale com a clínica quando quiser refazer.</p>`}
        <button type="button" id="btnVoltarDashboard2" class="btn-secondary">Voltar ao início</button>
      </section>
    `;
    const btnNova = document.getElementById("btnNovaAnalise");
    if (btnNova) btnNova.onclick = () => {
      step = 0;
      state = { consentimento: false, sou_menor: false, menor_responsavel: "", imagens: [], respostas: {} };
      render();
    };
    document.getElementById("btnVoltarDashboard2").onclick = () => {
      window.location.hash = "#dashboard";
    };
  } catch (err) {
    toast(err.message || "Erro ao carregar análises.");
    app.innerHTML = `<p>Erro ao carregar. <button type="button" id="btnRetry">Tentar de novo</button></p>`;
    document.getElementById("btnRetry").onclick = () => { step = 5; render(); };
  }
}
