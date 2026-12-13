/**
 * Notas fiscais: dados fiscais da clínica, recebimentos sem nota (emitir com
 * revisão), notas emitidas (cancelar) e o link da prefeitura, se houver.
 * A emissão pelo app fica em stand by até o emissor ser contratado (NFSE_PROVEDOR).
 */
import { avisoConfiguracao } from "../core/errors.js";
import { toast } from "../ui/toast.js";
import { dinheiro } from "../utils/formato.js";
import { recursoDisponivel } from "../core/regiao.js";
import { t } from "../i18n/index.js";
import { perguntar } from "../ui/pergunta.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js";
import { getOrganizationProfile } from "../services/organization-profile.service.js";
import {
  cancelarNota,
  emitirNota,
  lerDadosFiscais,
  listNotas,
  listRecebimentosSemNota,
  previaNota,
  salvarDadosFiscais,
  situacaoEmissao,
} from "../services/nota-fiscal.service.js";
import { CODIGOS_SERVICO, STATUS_NOTA, pendenciasClinica } from "../utils/nota-fiscal.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const brl = (n) => dinheiro(n);
const dataBr = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join("/");

const estado = { ligado: false, situacao: { ativo: false, teste: false }, semNota: [] };

export async function init() {
  const view = document.getElementById("view-ocr");
  if (!view) return;
  // NFS-e é do Brasil. Fora dele a tela só avisa (o resto do app segue igual).
  if (!recursoDisponivel("nfse")) {
    view.querySelectorAll(".view-card").forEach((c) => { c.hidden = true; });
    const aviso = document.getElementById("nfseAviso");
    if (aviso) aviso.textContent = t("A nota fiscal de serviço (NFS-e) é só para clínicas no Brasil.");
    return;
  }
  if (!estado.ligado) {
    estado.ligado = true;
    const sel = document.getElementById("nfseCodigo");
    sel?.insertAdjacentHTML("beforeend", CODIGOS_SERVICO.map((c) => `<option value="${esc(c.codigo)}">${esc(c.rotulo)}</option>`).join(""));
    document.getElementById("nfseDadosForm")?.addEventListener("submit", salvar);
    document.getElementById("nfseSemNota")?.addEventListener("click", cliqueSemNota);
    document.getElementById("nfseEmitidas")?.addEventListener("click", cliqueEmitidas);
  }
  await Promise.all([carregarDados(), mostrarLinkPrefeitura()]);
  await carregarListas();
}

async function mostrarLinkPrefeitura() {
  const card = document.getElementById("ocrEmitirCard");
  const link = document.getElementById("ocrEmitirLink");
  try {
    const url = String((await getOrganizationProfile())?.nota_fiscal_emitir_url || "").trim();
    const ok = /^https?:\/\//i.test(url);
    card?.classList.toggle("hidden", !ok);
    if (ok && link) link.href = url;
  } catch {
    card?.classList.add("hidden");
  }
}

async function carregarDados() {
  const aviso = document.getElementById("nfseAviso");
  const [dados, sit] = await Promise.all([lerDadosFiscais().catch(() => ({})), situacaoEmissao().catch(() => ({ ativo: false }))]);
  estado.situacao = sit;
  if (dados.semSql) {
    aviso.innerHTML = `<p class="nfse-aviso-texto">${avisoConfiguracao("Nota fiscal: falta supabase-nota-fiscal-colar.sql")}</p>`;
    return;
  }
  aviso.innerHTML = !sit.ativo
    ? `<p class="nfse-aviso-texto"><strong>Emissão pelo app em preparação.</strong> Já dá para deixar os dados fiscais prontos. Enquanto isso, emita pelo sistema da prefeitura.</p>`
    : sit.teste
      ? `<p class="nfse-aviso-texto nfse-aviso-texto--teste"><strong>Modo de teste.</strong> As notas emitidas aqui não valem como nota de verdade.</p>`
      : "";
  document.getElementById("nfseInscricao").value = dados.nfse_inscricao_municipal || "";
  document.getElementById("nfseCodigo").value = dados.nfse_codigo_servico || "";
  document.getElementById("nfseAliquota").value = dados.nfse_aliquota_iss ?? "";
  document.getElementById("nfseDescricao").value = dados.nfse_descricao_padrao || "";
  document.querySelector(`input[name="nfseModo"][value="${dados.nfse_emissao_auto ? "auto" : "revisao"}"]`).checked = true;
  mostrarPendencias(dados);
}

function mostrarPendencias(dados) {
  const p = pendenciasClinica(dados);
  document.getElementById("nfsePendencias").textContent = p.length ? `Falta para emitir: ${p.join(", ")}.` : "Dados fiscais completos.";
}

async function salvar(ev) {
  ev.preventDefault();
  const btn = ev.currentTarget.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    await salvarDadosFiscais({
      inscricao: document.getElementById("nfseInscricao").value,
      codigo: document.getElementById("nfseCodigo").value,
      aliquota: document.getElementById("nfseAliquota").value,
      descricao: document.getElementById("nfseDescricao").value,
      automatica: document.querySelector('input[name="nfseModo"]:checked')?.value === "auto",
    });
    toast("Dados fiscais salvos.", "success");
    await carregarDados();
  } catch (e) {
    toast(e?.message || "Não foi possível salvar.", "error");
  } finally {
    btn.disabled = false;
  }
}

async function carregarListas() {
  const semEl = document.getElementById("nfseSemNota");
  const emEl = document.getElementById("nfseEmitidas");
  semEl.innerHTML = carregandoHtml("Carregando recebimentos…");
  emEl.innerHTML = carregandoHtml("Carregando notas…");
  const [sem, notas] = await Promise.all([listRecebimentosSemNota().catch(() => []), listNotas().catch(() => [])]);
  estado.semNota = sem;
  const podeEmitir = !!estado.situacao.ativo;
  semEl.innerHTML = sem.length
    ? sem
        .map(
          (l) => `<div class="nfse-item" data-id="${esc(l.id)}">
        <div class="nfse-item-info"><strong>${esc(l.descricao || "Recebimento")}</strong><small>${dataBr(l.data)}</small></div>
        <div class="nfse-item-valor">${brl(l.valor_recebido ?? l.valor)}</div>
        ${podeEmitir ? `<button type="button" class="btn-primary btn-sm" data-acao="emitir">Emitir nota</button>` : ""}
      </div>`
        )
        .join("")
    : vazioHtml({ icone: "check", titulo: "Nenhum recebimento sem nota", texto: "Os recebimentos do Financeiro aparecem aqui.", compacto: true });

  emEl.innerHTML = notas.length
    ? notas
        .map(
          (n) => `<div class="nfse-item nfse-item--${esc(n.status)}" data-id="${esc(n.id)}">
        <div class="nfse-item-info">
          <strong>${esc(n.tomador_nome || "Consumidor não identificado")}</strong>
          <span>${esc(n.descricao)}</span>
          <small>${esc(STATUS_NOTA[n.status] || n.status)}${n.numero ? ` · nº ${esc(n.numero)}` : ""}${n.emitida_em ? ` · ${dataBr(n.emitida_em)}` : ""}${n.teste ? " · teste" : ""}${n.origem === "automatica" ? " · automática" : ""}${n.erro ? ` · ${esc(n.erro)}` : ""}</small>
        </div>
        <div class="nfse-item-valor">${brl(n.valor)}</div>
        <div class="nfse-item-acoes">
          ${n.pdf_url ? `<a class="btn-secondary btn-sm" href="${esc(n.pdf_url)}" target="_blank" rel="noopener noreferrer">Ver nota</a>` : ""}
          ${n.status === "autorizada" && podeEmitir ? `<button type="button" class="btn-secondary btn-sm" data-acao="cancelar">Cancelar nota</button>` : ""}
        </div>
      </div>`
        )
        .join("")
    : vazioHtml({ icone: "lista", titulo: "Nenhuma nota emitida pelo app", compacto: true });
}

/** Revisão antes de emitir: paciente, CPF e descrição podem ser ajustados. */
function revisar(previa) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "sc-pergunta nfse-revisao";
    const t = previa.tomador || {};
    const desc = previa.nota?.servico?.descricao || previa.lancamento?.descricao || "";
    d.innerHTML = `
      <h2 class="sc-pergunta-titulo">Conferir a nota</h2>
      <p class="sc-pergunta-texto">Valor: <strong>${brl(previa.lancamento?.valor_recebido ?? previa.lancamento?.valor)}</strong>${previa.nota ? ` · ISS ${String(previa.nota.servico.aliquota_iss).replace(".", ",")}% (${brl(previa.nota.servico.iss)})` : ""}</p>
      ${previa.pendencias?.length ? `<p class="nfse-revisao-falta">Falta: ${esc(previa.pendencias.join(", "))}.</p>` : ""}
      <label>Nome de quem recebe a nota<input type="text" name="nome" maxlength="150" value="${esc(t.nome)}" placeholder="Deixe vazio para consumidor não identificado"></label>
      <label>CPF<input type="text" name="cpf" maxlength="14" inputmode="numeric" value="${esc(t.cpf)}"></label>
      <label>Descrição do serviço<textarea name="descricao" rows="3" maxlength="1000">${esc(desc)}</textarea></label>
      <div class="sc-pergunta-opcoes">
        <button type="button" class="btn-primary" data-r="ok">Emitir nota</button>
        <button type="button" class="btn-secondary" data-r="voltar">Voltar</button>
      </div>`;
    const fechar = (v) => {
      d.close();
      d.remove();
      resolve(v);
    };
    d.addEventListener("cancel", () => fechar(null));
    d.querySelector('[data-r="voltar"]').addEventListener("click", () => fechar(null));
    d.querySelector('[data-r="ok"]').addEventListener("click", () =>
      fechar({
        descricao: d.querySelector('[name="descricao"]').value,
        tomador: { nome: d.querySelector('[name="nome"]').value, cpf: d.querySelector('[name="cpf"]').value, email: t.email || "" },
      })
    );
    document.body.appendChild(d);
    d.showModal();
  });
}

async function cliqueSemNota(ev) {
  const btn = ev.target.closest('button[data-acao="emitir"]');
  if (!btn) return;
  const id = btn.closest(".nfse-item")?.dataset.id;
  btn.disabled = true;
  try {
    const previa = await previaNota(id);
    const escolha = await revisar(previa);
    if (!escolha) return;
    const r = await emitirNota({ financeiroId: id, ...escolha });
    toast(r.ja_emitida ? "Esse recebimento já tinha nota." : r.nota?.teste ? "Nota de teste emitida." : "Nota emitida.", "success");
    await carregarListas();
  } catch (e) {
    toast(e?.message || "Não foi possível emitir.", "error", 6000);
  } finally {
    btn.disabled = false;
  }
}

async function cliqueEmitidas(ev) {
  const btn = ev.target.closest('button[data-acao="cancelar"]');
  if (!btn) return;
  const id = btn.closest(".nfse-item")?.dataset.id;
  const ok = await perguntar({
    titulo: "Cancelar esta nota?",
    texto: "Use quando a nota saiu errada ou o serviço foi desfeito. A prefeitura pode limitar o prazo para cancelar.",
    opcoes: [
      { valor: "sim", rotulo: "Cancelar nota" },
      { valor: null, rotulo: "Voltar", principal: true },
    ],
  });
  if (ok !== "sim") return;
  const motivo = window.prompt("Motivo do cancelamento (vai para a prefeitura):", "Nota emitida com dados incorretos");
  if (!motivo) return;
  btn.disabled = true;
  try {
    await cancelarNota(id, motivo);
    toast("Nota cancelada.", "success");
    await carregarListas();
  } catch (e) {
    toast(e?.message || "Não foi possível cancelar.", "error");
    btn.disabled = false;
  }
}
