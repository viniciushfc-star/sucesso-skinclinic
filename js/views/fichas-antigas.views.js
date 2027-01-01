/**
 * Fichas antigas na ficha da paciente: guardar foto ou PDF, ver, e passar alergias e remédios para os alertas.
 */
import { icone } from "../ui/icones.js";
import { openModal, closeModal } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { mensagemParaTela } from "../core/errors.js";
import {
  MAX_ARQUIVOS, PERGUNTAS_SAUDE, TITULO_PADRAO,
  alertasDaFichaAntiga, dataDaFichaValida, diaCurto, ehPdf, linhaDaFicha, problemaDoArquivo, temResposta,
} from "../utils/fichas-antigas.js";
import { abrirArquivos, anotarSaudeDaFicha, guardarFichaAntiga, listarFichasAntigas, retirarFichaAntiga } from "../services/fichas-antigas.service.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const el = (id) => document.getElementById(id);

export function htmlFichasAntigas(fichas, canEdit) {
  const ativas = fichas.filter((f) => !f.retirado_em);
  const fora = fichas.filter((f) => f.retirado_em);
  const itens = ativas.map((f) => `<li class="fa-item">
      <div class="fa-item-texto">
        <strong>${esc(f.titulo)}</strong>
        <span>${esc(linhaDaFicha(f))}</span>
        <small>Guardada por ${esc(f.criado_por_nome || "alguém da equipe")} em ${esc(diaCurto(f.criado_em))}</small>
        ${f.saude_lida_em ? "" : `<span class="fa-falta">${icone("alerta", { tamanho: 16 })} Falta anotar alergias e remédios</span>`}
      </div>
      <div class="fa-item-acoes">
        <button type="button" class="btn-secondary btn-sm" data-fa="ver" data-id="${esc(f.id)}">Ver ficha</button>
        ${canEdit && !f.saude_lida_em ? `<button type="button" class="btn-primary btn-sm" data-fa="saude" data-id="${esc(f.id)}">Anotar agora</button>` : ""}
        ${canEdit ? `<button type="button" class="btn-link" data-fa="retirar" data-id="${esc(f.id)}">Retirar</button>` : ""}
      </div>
    </li>`).join("");
  return `<section class="fa-box" aria-labelledby="faTitulo">
    <div class="fa-topo">
      <h3 id="faTitulo">Fichas antigas</h3>
      ${canEdit ? `<button type="button" class="btn-secondary btn-sm" data-fa="nova">${icone("camera")} Guardar ficha antiga</button>` : ""}
    </div>
    ${itens ? `<ul class="fa-lista">${itens}</ul>` : `<p class="client-hint">Tem ficha de papel ou de outro sistema? Guarde aqui a foto ou o PDF.</p>`}
    ${fora.length ? `<details class="fa-fora"><summary>Retiradas (${fora.length})</summary><ul>${fora
      .map((f) => `<li>${esc(f.titulo)}: ${esc(f.retirado_motivo)} (${esc(f.retirado_por_nome || "alguém da equipe")}, ${esc(diaCurto(f.retirado_em))})</li>`).join("")}</ul></details>` : ""}
  </section>`;
}

const htmlSaude = () => `<fieldset class="fa-saude">
    <legend>O que está escrito na ficha sobre a saúde?</legend>
    <p class="client-hint">Vira alerta no topo da ficha e na Agenda, para ninguém esquecer.</p>
    ${PERGUNTAS_SAUDE.map((p) => `<label for="fa_${p.chave}">${p.rotulo}</label><input type="text" id="fa_${p.chave}" maxlength="800" placeholder="${esc(p.exemplo)}" autocomplete="off">`).join("")}
    <label class="fa-check"><input type="checkbox" id="faNada"> Li a ficha e não tem nada disso</label>
  </fieldset>`;

const lerSaude = () => Object.fromEntries(PERGUNTAS_SAUDE.map((p) => [p.chave, el(`fa_${p.chave}`)?.value || ""]));

/** null = ninguém leu ainda; lista (pode ser vazia) = leu. */
function saudeInformada(dataFicha) {
  const r = lerSaude();
  const alertas = alertasDaFichaAntiga(r, dataFicha);
  if (el("faNada")?.checked) {
    if (alertas.length) throw new Error("Você marcou que não tem nada, mas escreveu um cuidado. Desmarque ou apague o texto.");
    return [];
  }
  return temResposta(r) ? alertas : null;
}

function travar(texto) {
  const b = document.querySelector('#modalForm button[type="submit"]');
  if (!b) return;
  b.disabled = Boolean(texto);
  b.textContent = texto || "Guardar";
}

function abrirNova(client, depois) {
  let arquivos = [];
  let previas = [];
  let salvando = false;
  const soltar = () => previas.forEach((u) => u && URL.revokeObjectURL(u));

  openModal(
    "Guardar ficha antiga",
    `<p class="client-hint">Paciente: <strong>${esc(client.name || "")}</strong></p>
    <div class="fa-escolher">
      <label class="btn-primary">${icone("camera")} Tirar foto<input type="file" id="faCamera" accept="image/*" capture="environment" class="sr-only"></label>
      <label class="btn-secondary">Escolher foto ou PDF<input type="file" id="faArquivo" accept="image/*,application/pdf,.pdf" multiple class="sr-only"></label>
    </div>
    <p class="client-hint">Ficha com frente e verso ou várias folhas? Junte todas aqui.</p>
    <ul id="faPrevias" class="fa-previas" aria-live="polite"></ul>
    <label for="faData">Data que está na ficha (se tiver)</label>
    <input type="date" id="faData">
    <label for="faNome">Nome para achar depois</label>
    <input type="text" id="faNome" maxlength="120" value="${TITULO_PADRAO}">
    ${htmlSaude()}
    <p class="client-hint">Sem tempo agora? Pode guardar assim mesmo: fica o aviso de que falta anotar.</p>`,
    async () => {
      if (salvando) return;
      const dataFicha = el("faData").value;
      try {
        if (!arquivos.length) throw new Error("Tire a foto ou escolha o arquivo da ficha.");
        if (!dataDaFichaValida(dataFicha)) throw new Error("Confira a data da ficha.");
        const alertas = saudeInformada(dataFicha);
        salvando = true;
        travar("Guardando…");
        const fichaId = await guardarFichaAntiga({
          clientId: client.id, arquivos, titulo: el("faNome").value, dataFicha,
          aoProgresso: (n, total) => total > 1 && travar(`Guardando ${n} de ${total}…`),
        });
        let aviso = "Ficha antiga guardada.";
        if (alertas) {
          await anotarSaudeDaFicha({ fichaId, clientId: client.id, alertas })
            .then(() => { if (alertas.length) aviso = "Ficha guardada e alertas anotados."; })
            .catch(() => { aviso = "A ficha foi guardada, mas os alertas não. Toque em \"Anotar agora\" e tente de novo."; });
        }
        closeModal();
        toast(aviso);
        depois();
      } catch (e) {
        toast(mensagemParaTela(e));
      } finally {
        salvando = false;
        travar("");
      }
    },
    soltar,
    { submitLabel: "Guardar" }
  );

  const desenhar = () => {
    soltar();
    previas = arquivos.map((a) => (ehPdf(a) ? null : URL.createObjectURL(a)));
    el("faPrevias").innerHTML = arquivos.map((a, i) => `<li>
      ${previas[i] ? `<img src="${previas[i]}" alt="Página ${i + 1}">` : `<span class="fa-pdf">${icone("documento", { tamanho: 28 })}<small>${esc(a.name)}</small></span>`}
      <button type="button" data-i="${i}" aria-label="Tirar o arquivo ${i + 1}">${icone("x", { tamanho: 16 })}</button></li>`).join("");
  };
  const juntar = (e) => {
    const novos = [...e.target.files];
    e.target.value = "";
    if (salvando) return;
    const problema = novos.map(problemaDoArquivo).find(Boolean);
    arquivos = arquivos.concat(novos.filter((a) => !problemaDoArquivo(a)));
    if (arquivos.length > MAX_ARQUIVOS) {
      arquivos = arquivos.slice(0, MAX_ARQUIVOS);
      toast(`São no máximo ${MAX_ARQUIVOS} arquivos por ficha.`);
    } else if (problema) toast(problema);
    desenhar();
  };
  el("faCamera").addEventListener("change", juntar);
  el("faArquivo").addEventListener("change", juntar);
  el("faPrevias").addEventListener("click", (e) => {
    const b = e.target.closest("[data-i]");
    if (!b || salvando) return;
    arquivos = arquivos.filter((_, i) => i !== Number(b.dataset.i));
    desenhar();
  });
}

const htmlArquivos = (arquivos) => arquivos.map((a, i) => !a.url
  ? `<p class="fa-falta">Não consegui abrir o arquivo ${i + 1}. Tente de novo.</p>`
  : a.pdf
    ? `<a class="btn-secondary" href="${esc(a.url)}" target="_blank" rel="noopener">${icone("documento")} Abrir PDF${arquivos.length > 1 ? ` (arquivo ${i + 1})` : ""}</a>`
    : `<a href="${esc(a.url)}" target="_blank" rel="noopener" title="Abrir em tamanho grande"><img src="${esc(a.url)}" alt="Página ${i + 1} da ficha antiga"></a>`).join("");

async function verFicha(f) {
  const arquivos = await abrirArquivos(f.arquivos);
  openModal(f.titulo, `<p class="client-hint">${esc(linhaDaFicha(f))}${f.arquivos.some((c) => !ehPdf(c)) ? ". Toque na foto para ampliar." : ""}</p><div class="fa-ver">${htmlArquivos(arquivos)}</div>`, () => closeModal(), null, { hideSubmit: true });
}

async function anotarSaude(f, client, depois) {
  const arquivos = await abrirArquivos(f.arquivos);
  let salvando = false;
  openModal("Anotar alergias e remédios", `<div class="fa-ver">${htmlArquivos(arquivos)}</div>${htmlSaude()}`, async () => {
    if (salvando) return;
    try {
      const alertas = saudeInformada(f.data_ficha);
      if (!alertas) throw new Error("Escreva o que está na ficha ou marque que não tem nada disso.");
      salvando = true;
      travar("Guardando…");
      await anotarSaudeDaFicha({ fichaId: f.id, clientId: client.id, alertas });
      closeModal();
      toast(alertas.length ? "Alertas anotados na ficha." : "Anotado: nada de saúde nesta ficha.");
      depois();
    } catch (e) {
      toast(mensagemParaTela(e));
    } finally {
      salvando = false;
      travar("");
    }
  }, null, { submitLabel: "Guardar" });
}

function retirar(f, client, depois) {
  openModal("Retirar ficha antiga", `<p class="client-hint">Use se o arquivo é de outra paciente ou saiu errado. Ele some daqui, e ficam anotados o motivo e quem retirou. Os alertas já anotados continuam: encerre-os na Jornada do tratamento, se for o caso.</p>
    <label for="faMotivo">Por que retirar?</label>
    <textarea id="faMotivo" rows="2" maxlength="500" placeholder="Ex.: ficha de outra paciente"></textarea>`, async () => {
    try {
      await retirarFichaAntiga({ fichaId: f.id, clientId: client.id, motivo: el("faMotivo").value });
      closeModal();
      toast("Ficha retirada.");
      depois();
    } catch (e) {
      toast(mensagemParaTela(e));
    }
  }, null, { submitLabel: "Retirar" });
}

/** aoMudarAlertas: redesenha a faixa de alertas do topo. */
export async function montarFichasAntigas(caixa, client, { canEdit = false, aoMudarAlertas } = {}) {
  if (!caixa || !client?.id) return;
  let fichas;
  try {
    fichas = await listarFichasAntigas(client.id);
  } catch (e) {
    caixa.innerHTML = `<p class="client-hint">Não consegui carregar as fichas antigas. ${esc(mensagemParaTela(e))}</p>`;
    return;
  }
  if (!fichas) return void (caixa.innerHTML = "");
  caixa.innerHTML = htmlFichasAntigas(fichas, canEdit);
  const depois = () => {
    aoMudarAlertas?.();
    return montarFichasAntigas(caixa, client, { canEdit, aoMudarAlertas });
  };
  caixa.querySelectorAll("[data-fa]").forEach((b) => b.addEventListener("click", async () => {
    const f = fichas.find((x) => x.id === b.dataset.id);
    if (b.dataset.fa === "nova") return abrirNova(client, depois);
    if (b.dataset.fa === "retirar") return retirar(f, client, depois);
    b.disabled = true;
    try {
      await (b.dataset.fa === "ver" ? verFicha(f) : anotarSaude(f, client, depois));
    } finally {
      b.disabled = false;
    }
  }));
}
