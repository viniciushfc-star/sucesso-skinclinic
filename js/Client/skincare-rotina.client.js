/**
 * Minha rotina de skincare — portal do cliente.
 * Só aparece se a clínica tiver liberado a rotina para o cliente.
 * Rotina com "Manhã / Noite / Semanal" vira checklist; o que a paciente marca fica no aparelho dela.
 */

import { getSkincareRotinaByToken } from "./client-portal.service.js";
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
      <button type="button" class="btn-primary" id="btnVoltarSkincare">Voltar ao início</button>
    </section>
  `;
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
    <button type="button" class="btn-secondary" id="btnVoltarSkincare">Voltar ao início</button>
  `;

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
