import { mensagemDeErro } from "../core/errors.js";
/**
 * Bloco "Contratos" na ficha da paciente (clínica).
 * Enviar contrato a partir de um modelo, copiar o link, cancelar, ver a cópia assinada
 * e editar os modelos da clínica. A paciente assina só pelo portal.
 */

import { confirmar } from "../ui/modal.js";
import { AVISO_ASSINATURA_CLINICA } from "../utils/avisos-legais.js";
import { recursoDisponivel } from "../core/regiao.js";
import {
  arquivarModelo,
  cancelarContrato,
  criarContrato,
  listarContratosDoCliente,
  listarModelos,
  nomeDaClinica,
  obterContrato,
  salvarModelo,
} from "../services/contratos.service.js";
import { createClientPortalSession } from "../services/clientes.service.js";
import { CAMPOS_CONTRATO, camposVazios, corpoEmHtml, htmlImprimivelContrato, preencherContrato, rotuloStatusContrato } from "../utils/contrato.js";
import { mostrarLinkPortalCadastro } from "../utils/portal-link-cadastro.js";
import { data as fmtData, dataHora as fmtDataHora } from "../utils/formato.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dataCurta(iso) {
  return iso ? fmtData(new Date(iso)) : "";
}

/** Abre a cópia para imprimir ou salvar em PDF. */
export function imprimirContrato(contrato, clinica = "") {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(htmlImprimivelContrato({ ...contrato, clinica: contrato.clinica || clinica }));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
  return true;
}

async function linkParaContratos(client) {
  const { url } = await createClientPortalSession(client.id);
  return url.split("#")[0] + "#contratos";
}

/**
 * Monta o bloco no elemento. Recarrega sozinho depois de cada ação.
 * deps: { toast, openModal, closeModal }
 */
export async function montarContratosFicha(el, client, { canEdit = false, toast, openModal, closeModal } = {}) {
  if (!el || !client?.id) return;
  el.innerHTML = `<h4 class="cliente-contratos-titulo">Contratos</h4><p class="client-hint">Carregando…</p>`;
  let lista = [];
  try {
    lista = await listarContratosDoCliente(client.id);
  } catch (err) {
    el.innerHTML = `<h4 class="cliente-contratos-titulo">Contratos</h4><p class="client-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const recarregar = () => montarContratosFicha(el, client, { canEdit, toast, openModal, closeModal });

  const linhas = lista.length
    ? lista
        .map(
          (c) => `
      <li class="cliente-contrato-item cliente-contrato-item--${esc(c.status)}">
        <div>
          <strong>${esc(c.titulo)}</strong>
          <span class="cliente-contrato-status">${esc(rotuloStatusContrato(c.status))}</span>
          <small>${c.status === "assinado" ? `Assinado por ${esc(c.assinado_nome)} em ${dataCurta(c.assinado_em)}${c.restaurado_em ? " · restaurado de uma cópia" : ""}` : `Enviado em ${dataCurta(c.created_at)}`}</small>
        </div>
        <div class="cliente-contrato-acoes">
          <button type="button" class="btn-secondary btn-sm" data-contrato-ver="${esc(c.id)}">${c.status === "assinado" ? "Ver assinado" : "Ver"}</button>
          ${canEdit && c.status === "enviado" ? `<button type="button" class="btn-secondary btn-sm" data-contrato-link="${esc(c.id)}">Link para assinar</button>
          <button type="button" class="btn-secondary btn-sm" data-contrato-cancelar="${esc(c.id)}">Cancelar</button>` : ""}
        </div>
      </li>`
        )
        .join("")
    : `<li class="client-hint">Nenhum contrato enviado ainda.</li>`;

  el.innerHTML = `
    <h4 class="cliente-contratos-titulo">Contratos</h4>
    <p class="client-hint">A paciente lê e assina pelo portal: nome completo e assinatura com o dedo. Guardamos data, hora, IP, aparelho e o código do texto assinado.</p>
    ${recursoDisponivel("cfm") ? `<p class="client-hint aviso-legal">${AVISO_ASSINATURA_CLINICA}</p>` : ""}
    <ul class="cliente-contratos-lista">${linhas}</ul>
    ${canEdit ? `<div class="cliente-consent-actions">
      <button type="button" class="btn-primary btn-sm" id="btnContratoNovo">Enviar contrato</button>
      <button type="button" class="btn-secondary btn-sm" id="btnContratoModelos">Modelos de contrato</button>
    </div>` : ""}
  `;

  el.querySelector("#btnContratoNovo")?.addEventListener("click", () => abrirEnvio(client, { toast, openModal, closeModal, recarregar }));
  el.querySelector("#btnContratoModelos")?.addEventListener("click", () => abrirModelos({ toast, openModal, closeModal }));

  el.querySelectorAll("[data-contrato-ver]").forEach((b) =>
    b.addEventListener("click", () => abrirVisualizacao(b.dataset.contratoVer, { toast, openModal }))
  );
  el.querySelectorAll("[data-contrato-link]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        const url = await linkParaContratos(client);
        mostrarLinkPortalCadastro({ url, nome: client.name, telefone: client.phone }, { toast, openModal });
      } catch (err) {
        toast(mensagemDeErro(err, "Não foi possível gerar o link."));
      }
    })
  );
  el.querySelectorAll("[data-contrato-cancelar]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!await confirmar("Cancelar este contrato? A paciente não vai mais conseguir assinar.")) return;
      try {
        await cancelarContrato(b.dataset.contratoCancelar);
        toast("Contrato cancelado.");
        recarregar();
      } catch (err) {
        toast(mensagemDeErro(err));
      }
    })
  );
}

async function abrirEnvio(client, { toast, openModal, closeModal, recarregar }) {
  let modelos = [];
  let clinica = "";
  try {
    [modelos, clinica] = await Promise.all([listarModelos(), nomeDaClinica()]);
  } catch (err) {
    toast(mensagemDeErro(err));
    return;
  }
  if (!modelos.length) {
    toast("Crie um modelo de contrato primeiro.");
    return;
  }
  const opts = modelos.map((m) => `<option value="${esc(m.id)}">${esc(m.nome)}</option>`).join("");
  openModal(
    `Enviar contrato · ${client.name || "paciente"}`,
    `
      <label for="contratoModelo">Modelo</label>
      <select id="contratoModelo">${opts}</select>
      <label for="contratoProcedimento">Procedimento (campo {procedimento})</label>
      <input type="text" id="contratoProcedimento" placeholder="Ex.: Toxina botulínica — terço superior">
      <label for="contratoValor">Valor (campo {valor})</label>
      <input type="text" id="contratoValor" placeholder="Ex.: R$ 1.200,00 em 3x no cartão">
      <p class="client-hint" id="contratoAviso"></p>
      <label>Como a paciente vai ler</label>
      <div class="contrato-previa" id="contratoPrevia"></div>
      <p class="client-hint">Depois de gerar, o texto não muda mais. Os links que você já mandou continuam valendo por 7 dias.</p>
    `,
    async () => {
      const modelo = modelos.find((m) => m.id === document.getElementById("contratoModelo").value);
      const procedimento = document.getElementById("contratoProcedimento").value;
      const valor = document.getElementById("contratoValor").value;
      try {
        await criarContrato({ client, modelo, procedimento, valor, clinica });
        const url = await linkParaContratos(client);
        closeModal();
        recarregar();
        mostrarLinkPortalCadastro({ url, nome: client.name, telefone: client.phone }, { toast, openModal });
      } catch (err) {
        toast(mensagemDeErro(err, "Não foi possível gerar o contrato."));
      }
    },
    null,
    { submitLabel: "Gerar link para assinar" }
  );
  const atualizar = () => {
    const modelo = modelos.find((m) => m.id === document.getElementById("contratoModelo").value);
    const texto = preencherContrato(modelo?.corpo || "", {
      nome: client.name,
      cpf: client.cpf,
      clinica,
      procedimento: document.getElementById("contratoProcedimento").value,
      valor: document.getElementById("contratoValor").value,
    });
    document.getElementById("contratoPrevia").innerHTML = corpoEmHtml(texto);
    const vazios = camposVazios(texto);
    document.getElementById("contratoAviso").textContent = vazios
      ? `Atenção: ${vazios} campo(s) sem valor aparecem como "____". Preencha ou edite o modelo.`
      : "";
  };
  ["contratoModelo", "contratoProcedimento", "contratoValor"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", atualizar);
    document.getElementById(id)?.addEventListener("change", atualizar);
  });
  atualizar();
}

async function abrirVisualizacao(id, { toast, openModal }) {
  let c;
  let clinica = "";
  try {
    [c, clinica] = await Promise.all([obterContrato(id), nomeDaClinica()]);
  } catch (err) {
    toast(mensagemDeErro(err));
    return;
  }
  if (!c) return;
  const prova = c.status === "assinado"
    ? `<div class="contrato-prova">
        ${String(c.assinatura_img || "").startsWith("data:image/png;base64,") ? `<img src="${esc(c.assinatura_img)}" alt="Assinatura da paciente">` : ""}
        <p><strong>${esc(c.assinado_nome)}</strong> · ${esc(fmtDataHora(new Date(c.assinado_em)))}</p>
        ${c.restaurado_em ? `<p class="client-hint">Restaurado de uma cópia em ${esc(fmtDataHora(new Date(c.restaurado_em)))}. A assinatura veio do arquivo, não do portal.</p>` : ""}
        <p class="client-hint">IP: ${esc(c.assinatura_ip || "não informado")} · Aparelho: ${esc(c.assinatura_user_agent || "—")}</p>
        <p class="client-hint contrato-hash">Código do texto (SHA-256): ${esc(c.corpo_hash)}</p>
      </div>`
    : `<p class="client-hint">${esc(rotuloStatusContrato(c.status))}.</p>`;
  openModal(
    c.titulo,
    `<div class="contrato-previa">${corpoEmHtml(c.corpo)}</div>${prova}`,
    () => {
      if (!imprimirContrato(c, clinica)) toast("Permita pop-ups para imprimir ou salvar em PDF.");
    },
    null,
    { submitLabel: "Imprimir / salvar PDF" }
  );
}

async function abrirModelos({ toast, openModal, closeModal }) {
  let modelos = [];
  try {
    modelos = await listarModelos();
  } catch (err) {
    toast(mensagemDeErro(err));
    return;
  }
  const campos = CAMPOS_CONTRATO.map((c) => `<code>{${c.chave}}</code> ${esc(c.rotulo)}`).join(" · ");
  const opts = (sel) =>
    `<option value="">+ Novo modelo</option>` +
    modelos.map((m) => `<option value="${esc(m.id)}"${m.id === sel ? " selected" : ""}>${esc(m.nome)} (v${m.versao})</option>`).join("");
  const primeiro = modelos[0]?.id || "";
  openModal(
    "Modelos de contrato",
    `
      <label for="modeloEscolha">Modelo</label>
      <select id="modeloEscolha">${opts(primeiro)}</select>
      <label for="modeloNome">Nome</label>
      <input type="text" id="modeloNome">
      <label for="modeloCorpo">Texto</label>
      <textarea id="modeloCorpo" rows="12"></textarea>
      <p class="client-hint">Campos automáticos: ${campos}. Deixe uma linha em branco entre parágrafos.</p>
      <p class="client-hint">Editar cria uma nova versão. Contratos já enviados não mudam.</p>
      <button type="button" class="btn-secondary btn-sm" id="modeloArquivar">Tirar este modelo da lista</button>
    `,
    async () => {
      const id = document.getElementById("modeloEscolha").value || null;
      try {
        await salvarModelo({
          id,
          nome: document.getElementById("modeloNome").value,
          corpo: document.getElementById("modeloCorpo").value,
        });
        toast(id ? "Modelo atualizado (nova versão)." : "Modelo criado.");
        closeModal();
      } catch (err) {
        toast(mensagemDeErro(err));
      }
    },
    null,
    { submitLabel: "Salvar modelo" }
  );
  const carregar = () => {
    const m = modelos.find((x) => x.id === document.getElementById("modeloEscolha").value);
    document.getElementById("modeloNome").value = m?.nome || "";
    document.getElementById("modeloCorpo").value = m?.corpo || "";
    document.getElementById("modeloArquivar").classList.toggle("hidden", !m);
  };
  document.getElementById("modeloEscolha").addEventListener("change", carregar);
  document.getElementById("modeloArquivar").addEventListener("click", async () => {
    const id = document.getElementById("modeloEscolha").value;
    if (!id || !await confirmar("Tirar este modelo da lista? Contratos já enviados continuam valendo.")) return;
    try {
      await arquivarModelo(id);
      toast("Modelo retirado da lista.");
      closeModal();
    } catch (err) {
      toast(mensagemDeErro(err));
    }
  });
  carregar();
}
