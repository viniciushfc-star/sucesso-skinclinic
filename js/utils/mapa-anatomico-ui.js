import { ANATOMIA_CAMADAS, ANGULOS_MANEQUIM, CONDICOES_CLINICAS, camadaPorProduto, regioesToolbarHtml } from "./anatomia-modelo.js";
import { detalheLegenda, labelCamada, labelStatus, serializarMarcacoes } from "./anatomia-marcacoes.js";
import { mountMapaAnatomicoEstatico } from "./mapa-anatomico-estatico.js";
import { PRODUTOS_APLICACAO } from "./injetaveis-mapas.js";
import { legendaDeMarcacao } from "./anatomia-marcacoes.js";
import { dataHora as fmtDataHora } from "./formato.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

export function htmlMapaAnatomico() {
  const produtos = PRODUTOS_APLICACAO.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("");
  const condicoes = CONDICOES_CLINICAS.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("");
  const camadas = ANATOMIA_CAMADAS.map(
    (c) =>
      `<label class="mapa-anatomico-camada"><input type="checkbox" data-camada="${esc(c.id)}" checked/> <span class="mapa-anatomico-swatch" style="background:${esc(c.cor)}"></span> ${esc(c.label)}</label>`
  ).join("");
  const toolsMain = [
    { id: "injetavel", label: "Injetável", extra: "" },
    { id: "mancha", label: "Mancha", extra: "" },
    { id: "acne", label: "Acne", extra: "" },
    { id: "area", label: "Área", extra: " mapa-anatomico-tool-sec" },
    { id: "desenho", label: "Traço", extra: " mapa-anatomico-tool-sec" },
    { id: "obs", label: "Nota", extra: " mapa-anatomico-tool-sec" },
  ];
  const tools = toolsMain
    .map((t) => `<button type="button" class="mapa-anatomico-tool${t.extra}" data-tool="${esc(t.id)}">${esc(t.label)}</button>`)
    .join("");
  const angulos = ANGULOS_MANEQUIM.map(
    (v) => `<button type="button" class="mapa-anatomico-regiao" data-vista="${esc(v.id)}">${esc(v.label)}</button>`
  ).join("");
  return `
    <div class="mapa-anatomico" id="anamneseMapaAnatomico">
      <div class="mapa-anatomico-head">
        <p class="mapa-anatomico-kicker">Prontuário visual</p>
        <h3 class="mapa-anatomico-title">Carta clínica</h3>
        <p class="mapa-anatomico-lead">Clique na foto da mulher para marcar. Frente e costas são cartas estáticas — o 3D volta quando o manequim estiver pronto.</p>
      </div>
      <div class="mapa-anatomico-layout">
        <div class="mapa-anatomico-col">
        <div class="mapa-anatomico-regioes" role="toolbar" aria-label="Áreas de tratamento">${regioesToolbarHtml()}</div>
        <div class="mapa-anatomico-stage">
          <div class="mapa-anatomico-hud" data-angulos-manequim role="toolbar" aria-label="Vista da carta">${angulos}</div>
          <div class="mapa-anatomico-carta" data-mapa-carta data-mapa-anatomico="1">
            <img class="mapa-anatomico-foto" data-mapa-img alt="Carta clínica" src="/img/mapas/corpo-frente.jpg"/>
            <svg class="mapa-anatomico-svg" data-mapa-svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
            <div class="mapa-anatomico-labels" data-mapa-labels></div>
          </div>
          <div class="mapa-anatomico-zoom">
            <button type="button" class="mapa-anatomico-tool" data-act="zoom-in" title="Aproximar">+</button>
            <button type="button" class="mapa-anatomico-tool" data-act="zoom-out" title="Afastar">−</button>
          </div>
          <p class="mapa-anatomico-status" data-mapa-anatomico-status>Carta clínica</p>
        </div>
        <div class="mapa-anatomico-tools" role="toolbar" aria-label="O que marcar">
          <span class="mapa-anatomico-tools-label">Marcar</span>
          ${tools}
          <button type="button" class="mapa-anatomico-tool hidden" data-act="concluir">Concluir área</button>
          <label class="mapa-anatomico-raio" title="Tamanho da mancha ou da área">
            Tamanho
            <input type="range" min="0.008" max="0.06" step="0.002" value="0.028" data-mapa-raio/>
          </label>
        </div>
        </div>
        <div class="mapa-anatomico-side">
          <p class="anamnese-mapa-lista-title">Registro deste estado</p>
          <p class="mapa-anatomico-meta">Cada número é o que existe nesta área neste momento.</p>
          <div class="anamnese-mapa-lista-itens mapa-anatomico-legenda" data-mapa-lista></div>
          <div class="anamnese-ponto-detalhes hidden" data-mapa-form>
            <p class="anamnese-ponto-detalhes-title">Este ponto</p>
            <p data-mapa-form-regiao class="mapa-anatomico-meta"></p>
            <label for="mapaAnaProduto">Procedimento ou condição</label>
            <select id="mapaAnaProduto">
              <option value="">— Selecione —</option>
              <optgroup label="Injetáveis">${produtos}</optgroup>
              <optgroup label="Condições da pele">${condicoes}</optgroup>
            </select>
            <label for="mapaAnaNome">Nome da área</label>
            <input type="text" id="mapaAnaNome" placeholder="Ex.: malar direito, glabela"/>
            <label for="mapaAnaQty">Quantidade <span data-mapa-un>(un)</span></label>
            <input type="number" id="mapaAnaQty" min="0" step="0.01" placeholder="só se houver dose"/>
            <label for="mapaAnaTec">Técnica (opcional)</label>
            <input type="text" id="mapaAnaTec" placeholder="Ex.: intramuscular"/>
            <label for="mapaAnaObs">Observações</label>
            <input type="text" id="mapaAnaObs" placeholder="O que havia nesta área"/>
            <label for="mapaAnaStatus">Status</label>
            <select id="mapaAnaStatus">
              <option value="planejado">Planejado</option>
              <option value="aplicado">Realizado</option>
              <option value="cancelado">Cancelado</option>
            </select>
            <p class="mapa-anatomico-meta" data-mapa-form-meta></p>
            <button type="button" class="btn-small" data-mapa-remover>Remover</button>
          </div>
          <details class="mapa-anatomico-camadas-box">
            <summary>Camadas visíveis</summary>
            <div class="mapa-anatomico-camadas" role="group" aria-label="Camadas clínicas">${camadas}</div>
          </details>
        </div>
      </div>
    </div>
  `;
}

export async function bindMapaAnatomicoFicha(wrap, { canEdit = true, onChange } = {}) {
  const host = wrap.querySelector("#anamneseMapaAnatomico");
  if (!host) return { getPontos: () => [], setPontos: () => {} };
  const listaEl = host.querySelector("[data-mapa-lista]");
  const form = host.querySelector("[data-mapa-form]");
  let api = null;
  let selected = null;

  function camadasMap() {
    const map = {};
    host.querySelectorAll("[data-camada]").forEach((el) => {
      map[el.getAttribute("data-camada")] = el.checked;
    });
    return map;
  }

  function daAreaAtual(marks) {
    const region = api?.getRegion?.() || "corpo";
    if (region === "corpo") return marks.slice();
    return marks.filter((pt) => !pt.region || pt.region === region);
  }

  function renderLista(marks) {
    if (!listaEl) return;
    const daArea = daAreaAtual(marks);
    if (!daArea.length) {
      listaEl.innerHTML =
        "<p class=\"anamnese-mapa-lista-vazio\">Nada nesta área. Clique na pele para criar o ponto 1.</p>";
      return;
    }
    listaEl.innerHTML = daArea
      .map((pt, i) => {
        const n = i + 1;
        const st = labelStatus(pt);
        const extra = detalheLegenda(pt);
        return `<button type="button" class="mapa-anatomico-legenda-item ${selected?.id === pt.id ? "selected" : ""}" data-ponto-id="${esc(pt.id)}">
          <span class="mapa-anatomico-legenda-n" aria-hidden="true">${n}</span>
          <span class="mapa-anatomico-legenda-txt">
            <strong>${esc(legendaDeMarcacao(pt))}</strong>
            <small>${esc(labelCamada(pt.camada))} · ${esc(pt.region || "")} · ${esc(st)}</small>
            ${extra ? `<small>${esc(extra)}</small>` : ""}
          </span>
        </button>`;
      })
      .join("");
    listaEl.querySelectorAll("[data-ponto-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mk = api?.select(btn.getAttribute("data-ponto-id"));
        if (mk) showForm(mk);
      });
    });
  }

  function showForm(pt) {
    selected = pt;
    if (!form) return;
    form.classList.remove("hidden");
    form.querySelector("[data-mapa-form-regiao]").textContent =
      "Ponto " +
      (daAreaAtual(api?.getMarks() || []).findIndex((x) => x.id === pt.id) + 1) +
      " · " +
      (pt.region || "—") +
      " · " +
      labelCamada(pt.camada);
    const prod = form.querySelector("#mapaAnaProduto");
    const nome = form.querySelector("#mapaAnaNome");
    const qty = form.querySelector("#mapaAnaQty");
    const tec = form.querySelector("#mapaAnaTec");
    const obs = form.querySelector("#mapaAnaObs");
    const st = form.querySelector("#mapaAnaStatus");
    const un = form.querySelector("[data-mapa-un]");
    if (prod) prod.value = pt.produto || "";
    if (nome) nome.value = pt.nome || "";
    if (qty) qty.value = pt.quantidade != null ? pt.quantidade : "";
    if (tec) tec.value = pt.tecnica || "";
    if (obs) obs.value = pt.observacao || "";
    if (st) st.value = pt.status === "planejado" || pt.status === "cancelado" ? pt.status : "aplicado";
    const pr = PRODUTOS_APLICACAO.find((p) => p.id === pt.produto);
    if (un) un.textContent = "(" + (pr?.unidade || pt.unidade || "un") + ")";
    form.querySelector("[data-mapa-form-meta]").textContent = pt.created_at
      ? "Registrado em " + fmtDataHora(new Date(pt.created_at))
      : "";
    renderLista(api?.getMarks() || []);
  }

  function syncForm() {
    if (!selected || !api) return;
    const marks = api.getMarks();
    const p = marks.find((x) => x.id === selected.id);
    if (!p) return;
    p.produto = form.querySelector("#mapaAnaProduto")?.value || null;
    p.nome = form.querySelector("#mapaAnaNome")?.value?.trim() || null;
    const q = form.querySelector("#mapaAnaQty")?.value;
    p.quantidade = q !== "" && q != null ? Number(q) || null : null;
    const pr = PRODUTOS_APLICACAO.find((x) => x.id === p.produto);
    p.unidade = pr?.unidade || p.unidade;
    p.tecnica = form.querySelector("#mapaAnaTec")?.value?.trim() || null;
    p.observacao = form.querySelector("#mapaAnaObs")?.value?.trim() || null;
    p.status = form.querySelector("#mapaAnaStatus")?.value || "planejado";
    if (p.produto) p.camada = camadaPorProduto(p.produto);
    api.setMarks(marks);
    selected = p;
    renderLista(marks);
  }

  form?.querySelectorAll("input, select").forEach((el) => {
    el.addEventListener("change", syncForm);
    el.addEventListener("input", syncForm);
  });
  form?.querySelector("[data-mapa-remover]")?.addEventListener("click", () => {
    if (!selected || !api || !canEdit) return;
    api.setMarks(api.getMarks().filter((p) => p.id !== selected.id));
    selected = null;
    form.classList.add("hidden");
    renderLista(api.getMarks());
  });

  host.querySelectorAll("[data-camada]").forEach((el) => {
    el.addEventListener("change", () => {
      api?.setCamadas(camadasMap());
      renderLista(api?.getMarks() || []);
    });
  });
  host.querySelectorAll("[data-regiao]").forEach((btn) => {
    btn.addEventListener("click", () => {
      host.querySelectorAll("[data-regiao]").forEach((b) => b.classList.toggle("is-active", b === btn));
      const id = btn.getAttribute("data-regiao");
      api?.focusRegion(id);
      const vista = id === "costas" || id === "gluteos" ? "costas" : id === "flancos" ? "dir" : "frente";
      host.querySelectorAll("[data-vista]").forEach((b) => b.classList.toggle("is-active", b.getAttribute("data-vista") === vista));
      renderLista(api?.getMarks() || []);
    });
  });
  host.querySelectorAll("[data-vista]").forEach((btn) => {
    btn.addEventListener("click", () => {
      host.querySelectorAll("[data-vista]").forEach((b) => b.classList.toggle("is-active", b === btn));
      api?.setVista(btn.getAttribute("data-vista"));
    });
  });
  const concluir = host.querySelector("[data-act=concluir]");
  host.querySelectorAll("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      host.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("is-active", b === btn));
      const id = btn.getAttribute("data-tool");
      api?.setTool(id);
      concluir?.classList.toggle("hidden", id !== "area" && id !== "desenho");
    });
  });
  host.querySelector("[data-act=concluir]")?.addEventListener("click", () => api?.finishDraft());
  host.querySelector("[data-act=zoom-in]")?.addEventListener("click", () => api?.dolly(-1));
  host.querySelector("[data-act=zoom-out]")?.addEventListener("click", () => api?.dolly(1));
  host.querySelector("[data-mapa-raio]")?.addEventListener("input", (e) => api?.setRaio(e.target.value));

  api = mountMapaAnatomicoEstatico(host, {
    canEdit,
    region: "corpo",
    camadasOn: camadasMap(),
    onChange: (marks) => {
      renderLista(marks);
      onChange?.(marks);
    },
    onSelect: (mk) => {
      showForm(mk);
    },
    onRegion: () => {
      renderLista(api?.getMarks() || []);
    },
    onError: () => {
      wrap.querySelector("[data-mapa-2d-fallback]")?.removeAttribute("hidden");
    },
  });
  host.querySelector("[data-tool=injetavel]")?.classList.add("is-active");
  host.querySelector('[data-regiao="corpo"]')?.classList.add("is-active");
  host.querySelector('[data-vista="frente"]')?.classList.add("is-active");
  renderLista(api?.getMarks() || []);

  return {
    getPontos: () => serializarMarcacoes(api?.getMarks() || []),
    setPontos(arr) {
      api?.setMarks(arr);
      renderLista(api?.getMarks() || []);
    },
    dispose: () => api?.dispose(),
  };
}
