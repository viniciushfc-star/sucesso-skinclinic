import { exportarTabela, exportarBackupUnico } from "../services/export.service.js";
import {
  importarLote,
  getTemplateHeaders,
  importarBackupUnico,
  analisarPreviaImportacao,
  carregarContexto,
  conferirDesfazer,
  contarParaRoteiro,
  desfazerImportacao,
  listarImportacoes,
  MAX_IMPORT_ROWS,
} from "../services/importacao-lote.service.js";
import {
  parsePlanilhaTexto,
  sugerirMapa,
  aplicarMapa,
  faltandoObrigatorios,
  htmlMapaColunas,
  lerMapaDoDom,
  decodificarTexto,
} from "../utils/import-mapa.js";
import { pareceXlsx, pareceXlsAntigo, planilhaDeXlsx } from "../utils/xlsx-lite.js";
import {
  previewBackupUnico,
  confirmRestoreMessage,
  formatRestoreSummary,
} from "../utils/backup-restore.js";
import { getProcedimentosRealizadosPorPeriodo } from "../services/metrics.service.js";
import { getRelatorioContador } from "../services/contador.service.js";
import { getOrganizationProfile } from "../services/organization-profile.service.js";
import { listProcedures } from "../services/procedimentos.service.js";
import { getOrgMembers } from "../core/org.js";
import { toCSV } from "../utils/csv.js";
import { relatorioContadorToReadable } from "../utils/contador-report.js";
import { toast, toastErro } from "../ui/toast.js";
import { openConfirmModal, confirmar } from "../ui/modal.js";
import { userFacingError, mensagemDeErro } from "../core/errors.js";
import { textoConfirmarImportacao, textoErroPlanilha } from "../utils/import-ritmo.js";
import { csvParaCorrigir } from "../utils/import-linhas.js";
import {
  htmlAndamento,
  htmlListaImportacoes,
  htmlPerguntasPacientes,
  htmlPerguntasProdutos,
  htmlRelatorio,
  htmlRoteiro,
  textoConfirmarDesfazer,
} from "../utils/import-tela.js";
import { getActiveOrg } from "../core/org.js";

let pendingImportFile = null;
let pendingImportRowCount = 0;
let pendingRowsBrutas = null;
let pendingHeaders = [];
let pendingMappedRows = null;
let pendingArquivo = "";
let pendingPontoDecimal = false; // veio do Excel: "1.234" é 1,234
let pendingEscolhas = { pacientes: {}, produtos: {} };
let pendingCtx = null; // o que a clínica já tem (lido uma vez por planilha)
let leituraAtual = 0; // só a última planilha escolhida desenha a prévia
let gravando = false;

function limparPendente() {
  leituraAtual += 1;
  pendingImportFile = null;
  pendingImportRowCount = 0;
  pendingRowsBrutas = null;
  pendingHeaders = [];
  pendingMappedRows = null;
  pendingArquivo = "";
  pendingPontoDecimal = false;
  pendingEscolhas = { pacientes: {}, produtos: {} };
  pendingCtx = null;
}


/* =====================
   SPA INIT
===================== */

export function init(){
 bindUI()
}


/* =====================
   ELEMENTOS
===================== */

/* =====================
   RENDER
===================== */

function bindUI() {
  const btnClientes = document.getElementById("btnExportClientes");
  const btnFinanceiro = document.getElementById("btnExportFinanceiro");
  const btnBackupJson = document.getElementById("btnExportBackupJson");
  if (btnClientes) btnClientes.onclick = () => exportar("clientes");
  if (btnFinanceiro) btnFinanceiro.onclick = () => exportar("financeiro");
  if (btnBackupJson) btnBackupJson.onclick = () => exportarBackupJson();

  const btnDownloadTemplate = document.getElementById("btnDownloadTemplate");
  const importFile = document.getElementById("importFile");
  const btnImportarLote = document.getElementById("btnImportarLote");
  const importResult = document.getElementById("importResult");

  if (btnDownloadTemplate) {
    btnDownloadTemplate.onclick = (e) => {
      e.preventDefault();
      baixarTemplate();
    };
  }
  if (importFile) {
    importFile.onchange = () => mostrarPreviewOuImportar(importFile, importResult);
  }
  const importTipo = document.getElementById("importTipo");
  const prefill = sessionStorage.getItem("importTipoPrefill");
  if (importTipo) {
    importTipo.onchange = () => {
      limparPendente();
      const btn = document.getElementById("btnImportarLote");
      if (btn) btn.disabled = true;
      if (importFile) importFile.value = "";
      const colar = document.getElementById("importColarTexto");
      if (colar) colar.value = "";
      if (importResult) {
        importResult.classList.add("hidden");
        importResult.innerHTML = "";
      }
    };
  }
  if (prefill && importTipo && !gravando) {
    sessionStorage.removeItem("importTipoPrefill");
    importTipo.value = prefill;
    importTipo.onchange(); // troca o tipo: a prévia antiga não serve mais
  }
  if (btnImportarLote) btnImportarLote.onclick = () => confirmarImportacao(importResult);
  const btnColar = document.getElementById("btnImportColar");
  if (btnColar) btnColar.onclick = () => mostrarPreviewDeTexto(document.getElementById("importColarTexto")?.value || "", importResult);

  // onclick (e não addEventListener): esta função roda de novo a cada vez que a tela abre.
  const roteiro = document.getElementById("importRoteiro");
  const historico = document.getElementById("importHistorico");
  if (roteiro) roteiro.onclick = cliqueRoteiro;
  if (historico) historico.onclick = cliqueDesfazer;
  if (importResult) importResult.onclick = cliqueDesfazer;
  document.querySelectorAll("input[name=importDuplicados]").forEach((el) => {
    el.onchange = () => {
      const mapa = importResult?.querySelector("#importMapa");
      if (pendingRowsBrutas && mapa) renderPreviaComMapa(importResult, getTipoSelecionado(), lerMapaDoDom(mapa));
    };
  });
  atualizarRoteiroEHistorico();

  const btnBackup = document.getElementById("btnRestaurarBackup");
  const inputBackup = document.getElementById("importBackupFile");
  const resultBackup = document.getElementById("importBackupResult");
  if (btnBackup && inputBackup) {
    btnBackup.onclick = () => inputBackup.click();
    inputBackup.onchange = () => executarRestaurarBackup(inputBackup, resultBackup);
  }

  const btnRelatorioProc = document.getElementById("btnRelatorioProcedimentos");
  if (btnRelatorioProc) btnRelatorioProc.onclick = gerarRelatorioProcedimentos;

  const btnContadorPdf = document.getElementById("btnContadorPdf");
  const btnContadorWord = document.getElementById("btnContadorWord");
  if (btnContadorPdf) btnContadorPdf.onclick = baixarRelatorioContadorPdf;
  if (btnContadorWord) btnContadorWord.onclick = baixarRelatorioContadorWord;

  preencherDatasPadraoContador();

  /* Link "Backup" (data-view="backup") é tratado pelo SPA (bindMenu com delegação) */
}

function preencherDatasPadraoContador() {
  const hoje = new Date();
  const primeiro = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const ultimo = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
  const fmt = (d) => d.toISOString().slice(0, 10);
  const elInicio = document.getElementById("contadorDataInicio");
  const elFim = document.getElementById("contadorDataFim");
  if (elInicio && !elInicio.value) elInicio.value = fmt(primeiro);
  if (elFim && !elFim.value) elFim.value = fmt(ultimo);
}

function getContadorParams() {
  const dataInicio = document.getElementById("contadorDataInicio")?.value?.trim();
  const dataFim = document.getElementById("contadorDataFim")?.value?.trim();
  const limiteEl = document.getElementById("contadorLimiteClientes");
  const limite = limiteEl?.value?.trim() === "" ? null : parseInt(limiteEl?.value, 10);
  return { dataInicio, dataFim, limite };
}

function gerarPdfDoTexto(text) {
  const { jsPDF } = window.jspdf;
  if (!jsPDF) throw new Error("Biblioteca de PDF não carregada. Recarregue a página.");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 14;
  const pageW = doc.internal.pageSize.getWidth();
  const maxW = pageW - margin * 2;
  let y = margin;
  const lineHeight = 5;
  const pageH = doc.internal.pageSize.getHeight();
  doc.setFontSize(11);
  const linhas = text.split("\n");
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    const split = doc.splitTextToSize(linha || " ", maxW);
    for (let j = 0; j < split.length; j++) {
      if (y + lineHeight > pageH - margin) {
        doc.addPage();
        y = margin;
      }
      doc.text(split[j], margin, y);
      y += lineHeight;
    }
  }
  return doc;
}

async function baixarRelatorioContadorPdf() {
  const { dataInicio, dataFim, limite } = getContadorParams();
  if (!dataInicio || !dataFim) {
    toast("Informe o período (De e Até).");
    return;
  }
  try {
    toast("Gerando relatório…");
    const rel = await getRelatorioContador(dataInicio, dataFim, { limiteClientes: limite });
    const profile = await getOrganizationProfile().catch(() => ({}));
    const nomeClinica = profile?.name || "";
    const { text } = relatorioContadorToReadable(rel, nomeClinica);
    const doc = gerarPdfDoTexto(text);
    const nome = "relatorio_contador_" + dataInicio + "_" + dataFim + ".pdf";
    doc.save(nome);
    toast("PDF baixado!");
  } catch (err) {
    console.error("[EXPORT] contador pdf", err);
    toastErro(err, "Erro ao gerar PDF.");
  }
}

async function baixarRelatorioContadorWord() {
  const { dataInicio, dataFim, limite } = getContadorParams();
  if (!dataInicio || !dataFim) {
    toast("Informe o período (De e Até).");
    return;
  }
  try {
    toast("Gerando relatório…");
    const rel = await getRelatorioContador(dataInicio, dataFim, { limiteClientes: limite });
    const profile = await getOrganizationProfile().catch(() => ({}));
    const nomeClinica = profile?.name || "";
    const { html } = relatorioContadorToReadable(rel, nomeClinica);
    const blob = new Blob(["\ufeff" + html], { type: "application/msword" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "relatorio_contador_" + dataInicio + "_" + dataFim + ".doc";
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Word baixado!");
  } catch (err) {
    console.error("[EXPORT] contador word", err);
    toastErro(err, "Erro ao gerar Word.");
  }
}

let relatorioProcDropdownsPopulated = false;

async function preencherFiltrosRelatorioProc() {
  if (relatorioProcDropdownsPopulated) return;
  const selProf = document.getElementById("relatorioProcProfessional");
  const selProc = document.getElementById("relatorioProcProcedure");
  if (!selProf || !selProc) return;
  try {
    const [members, procedures] = await Promise.all([getOrgMembers(), listProcedures(true)]);
    if (selProf.options.length <= 1) {
      (members || []).forEach((m) => {
        const opt = document.createElement("option");
        opt.value = m.user_id || "";
        opt.textContent = m.role || m.email || (m.user_id || "").slice(0, 8) + "…";
        selProf.appendChild(opt);
      });
    }
    if (selProc.options.length <= 1) {
      (procedures || []).forEach((p) => {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = (p.name || "—").replace(/</g, "&lt;");
        selProc.appendChild(opt);
      });
    }
    relatorioProcDropdownsPopulated = true;
  } catch (_) {}
}

async function gerarRelatorioProcedimentos() {
  const startEl = document.getElementById("relatorioProcStart");
  const endEl = document.getElementById("relatorioProcEnd");
  const resultEl = document.getElementById("relatorioProcedimentosResult");
  const selProf = document.getElementById("relatorioProcProfessional");
  const selProc = document.getElementById("relatorioProcProcedure");
  if (!startEl || !endEl || !resultEl) return;
  const start = startEl.value?.trim();
  const end = endEl.value?.trim();
  if (!start || !end) {
    toast("Informe as datas inicial e final.");
    return;
  }
  if (start > end) {
    toast("Data inicial deve ser anterior à data final.");
    return;
  }
  await preencherFiltrosRelatorioProc();
  const opts = {};
  if (selProf?.value) opts.professionalId = selProf.value;
  if (selProc?.value) opts.procedureId = selProc.value;
  try {
    const rows = await getProcedimentosRealizadosPorPeriodo(start, end, opts);
    resultEl.classList.remove("hidden");
    if (rows.length === 0) {
      resultEl.innerHTML = "<p class=\"relatorio-procedimentos-empty\">Nenhum procedimento realizado no período.</p>";
      return;
    }
    const tableRows = rows.map((r) => `<tr><td>${String(r.procedure_name).replace(/</g, "&lt;")}</td><td>${r.total}</td></tr>`).join("");
    resultEl.innerHTML = `<table class="relatorio-procedimentos-table"><thead><tr><th>Procedimento</th><th>Quantidade</th></tr></thead><tbody>${tableRows}</tbody></table>`;
  } catch (e) {
    console.error("[RELATORIO-PROC]", e);
    resultEl.classList.remove("hidden");
    resultEl.innerHTML = "<p class=\"import-result-err\">" + mensagemDeErro(e, "Erro ao gerar relatório.").replace(/</g, "&lt;") + "</p>";
  }
}

function getTipoSelecionado() {
  const sel = document.getElementById("importTipo");
  return (sel && sel.value) || "clientes";
}

function baixarTemplate() {
  const tipo = getTipoSelecionado();
  const headers = getTemplateHeaders(tipo);
  const sep = ";";
  const line = headers.join(sep);
  const nome = tipo === "custo_fixo" ? "custo_fixo" : tipo;
  baixar(line + "\n", `modelo_${nome}.csv`);
  toast("Modelo baixado! Preencha e importe.");
}

function erroNaLeitura(e, resultEl) {
  limparPendente();
  const btn = document.getElementById("btnImportarLote");
  if (btn) btn.disabled = true;
  resultEl.innerHTML = "<p class=\"import-result-err\">" + textoErroPlanilha(e).replace(/</g, "&lt;") + "</p>";
  resultEl.classList.remove("hidden");
}

async function mostrarPreviewOuImportar(fileInput, resultEl) {
  const file = fileInput?.files?.[0];
  if (!file || !resultEl || gravando) return;
  if (pareceXlsAntigo(file)) return erroNaLeitura(new Error("arquivo .xls antigo"), resultEl);
  limparPendente();
  const minha = leituraAtual;
  try {
    const buf = await file.arrayBuffer();
    const excel = pareceXlsx(file);
    const parsed = excel ? await planilhaDeXlsx(buf) : parsePlanilhaTexto(decodificarTexto(buf));
    if (minha !== leituraAtual) return;
    pendingImportFile = file;
    pendingArquivo = file.name || "";
    pendingPontoDecimal = excel;
    await mostrarPreviewDeParsed(parsed, resultEl);
  } catch (e) {
    if (minha === leituraAtual) erroNaLeitura(e, resultEl);
  }
}

function mostrarPreviewDeTexto(text, resultEl) {
  resultEl = resultEl || document.getElementById("importResult");
  if (!resultEl || gravando) return;
  limparPendente();
  pendingArquivo = "Colado na tela";
  try {
    return mostrarPreviewDeParsed(parsePlanilhaTexto(text), resultEl);
  } catch (e) {
    erroNaLeitura(e, resultEl);
  }
}

async function mostrarPreviewDeParsed(parsed, resultEl) {
  const btn = document.getElementById("btnImportarLote");
  if (btn) btn.disabled = true;
  if (!parsed?.rows?.length) return erroNaLeitura(new Error("nenhuma linha"), resultEl);
  const minha = leituraAtual;
  const tipo = getTipoSelecionado();
  resultEl.innerHTML = "<p>Lendo a planilha e comparando com o que você já tem…</p>";
  resultEl.classList.remove("hidden");
  try {
    const ctx = await carregarContexto(tipo);
    if (minha !== leituraAtual) return;
    pendingCtx = ctx;
  } catch (e) {
    if (minha !== leituraAtual) return;
    limparPendente();
    resultEl.innerHTML = "<p class=\"import-result-err\">" + mensagemDeErro(e, "Não foi possível ler o que a clínica já tem.").replace(/</g, "&lt;") + " Nada foi gravado.</p>";
    return;
  }
  pendingRowsBrutas = parsed.rows;
  pendingHeaders = parsed.headers;
  pendingImportRowCount = parsed.rows.length;
  renderPreviaComMapa(resultEl, tipo, sugerirMapa(parsed.headers, tipo));
}

function opcoesImportacao() {
  return {
    pularDuplicados: document.querySelector("input[name=importDuplicados][value=pular]")?.checked !== false,
    pontoDecimal: pendingPontoDecimal,
  };
}

function renderPreviaComMapa(resultEl, tipo, mapa) {
  const mapped = aplicarMapa(pendingRowsBrutas, mapa);
  pendingMappedRows = mapped;
  const falta = faltandoObrigatorios(mapa, tipo);
  const previa = analisarPreviaImportacao(tipo, mapped, pendingCtx || {}, pendingEscolhas, opcoesImportacao());
  const headers = previa.headers.length ? previa.headers : Object.keys(mapped[0] || {});
  const tableRows = previa.sample
    .map((r) => "<tr>" + headers.map((h) => "<td>" + String(r[h] ?? "").replace(/</g, "&lt;").slice(0, 40) + "</td>").join("") + "</tr>")
    .join("");
  const issueHtml = previa.issues.length
    ? "<ul class=\"import-previa-issues\">" + previa.issues.map((x) => "<li class=\"import-previa-" + x.nivel + "\">" + String(x.msg).replace(/</g, "&lt;") + "</li>").join("") + "</ul>"
    : "<p>Nenhum problema nas linhas lidas.</p>";
  const faltaHtml = falta.length
    ? "<p class=\"import-result-err\">Falta mapear: " + falta.map((x) => String(x).replace(/</g, "&lt;")).join(", ") + ".</p>"
    : "";
  resultEl.innerHTML =
    htmlMapaColunas(tipo, pendingHeaders, mapa) +
    faltaHtml +
    (falta.length ? "" : htmlPerguntasPacientes(previa.perguntas.pacientes, pendingEscolhas.pacientes) + htmlPerguntasProdutos(previa.perguntas.produtos, pendingEscolhas.produtos)) +
    "<p><strong>Prévia — nada foi gravado ainda.</strong> " +
    previa.total + " linha(s): " + previa.okEstimado + " entram, " + previa.ignorados + " já existem, " + previa.problemas + " não entram.</p>" +
    issueHtml +
    (previa.problemas && !falta.length ? "<button type=\"button\" class=\"btn-secondary\" id=\"btnBaixarCorrigir\">Baixar linhas para corrigir</button>" : "") +
    "<div class=\"import-preview-wrap\"><table class=\"import-preview-table\"><thead><tr>" +
    headers.map((h) => "<th>" + String(h).replace(/</g, "&lt;") + "</th>").join("") +
    "</tr></thead><tbody>" + tableRows + "</tbody></table></div>" +
    (previa.total > previa.sample.length ? "<p>… e mais " + (previa.total - previa.sample.length) + " linha(s).</p>" : "") +
    "<p>Se estiver certo, clique em <strong>Importar</strong>. Confirma de novo antes de gravar. WhatsApp não sai.</p>";
  resultEl.classList.remove("hidden");
  const btn = document.getElementById("btnImportarLote");
  if (btn) btn.disabled = !previa.podeImportar || falta.length > 0;
  const redesenhar = () => renderPreviaComMapa(resultEl, tipo, lerMapaDoDom(resultEl.querySelector("#importMapa")));
  resultEl.querySelectorAll("select[data-dest]").forEach((el) => el.addEventListener("change", redesenhar));
  for (const [grupo, attr] of [["pacientes", "perguntaPaciente"], ["produtos", "perguntaProduto"]]) {
    resultEl.querySelectorAll("select").forEach((el) => {
      const chave = el.dataset[attr];
      if (chave == null) return;
      el.addEventListener("change", () => {
        pendingEscolhas[grupo][chave] = el.value;
        redesenhar();
        [...resultEl.querySelectorAll("select")].find((x) => x.dataset[attr] === chave)?.focus();
      });
    });
  }
  resultEl.querySelector("[data-responder-todas]")?.addEventListener("click", (e) => {
    const grupo = e.currentTarget.dataset.responderTodas;
    for (const p of previa.perguntas[grupo]) pendingEscolhas[grupo][p.chave] ||= grupo === "produtos" ? "outro" : "sem_ficha";
    redesenhar();
  });
  ligarBaixarCorrigir(resultEl, tipo, pendingHeaders, pendingRowsBrutas, previa.erros);
}

function ligarBaixarCorrigir(resultEl, tipo, headers, brutas, erros) {
  const btn = resultEl.querySelector("#btnBaixarCorrigir");
  if (btn) btn.onclick = () => baixar(csvParaCorrigir(headers, brutas, erros), `corrigir_${tipo}.csv`);
}

function confirmarImportacao(resultEl) {
  if (gravando) return;
  if (!pendingMappedRows?.length) {
    toast("Selecione um CSV/.xlsx ou cole a planilha primeiro.");
    return;
  }
  if (pendingImportRowCount > MAX_IMPORT_ROWS) {
    toast("Arquivo muito grande. Máximo " + MAX_IMPORT_ROWS + " linhas.");
    return;
  }
  const tipo = getTipoSelecionado();
  const previa = analisarPreviaImportacao(tipo, pendingMappedRows, pendingCtx || {}, pendingEscolhas, opcoesImportacao());
  openConfirmModal(
    "Gravar a lista?",
    textoConfirmarImportacao({ tipo, total: pendingImportRowCount, okEstimado: previa.okEstimado }),
    () => executarImportacao(tipo, resultEl)
  );
}

const avisarSaida = (e) => {
  e.preventDefault();
  e.returnValue = "";
};

async function executarImportacao(tipo, resultEl) {
  if (gravando) return;
  resultEl = resultEl || document.getElementById("importResult");
  const rows = pendingMappedRows;
  if (!rows?.length) return;
  const brutas = pendingRowsBrutas;
  const headers = pendingHeaders;
  const opts = { ...opcoesImportacao(), rows, ctx: pendingCtx, escolhas: pendingEscolhas, arquivo: pendingArquivo };
  const sinal = { parar: false };
  gravando = true;
  limparPendente();
  const travados = ["importTipo", "importFile", "btnImportarLote", "btnImportColar"].map((id) => document.getElementById(id)).filter(Boolean);
  travados.forEach((el) => { el.disabled = true; });
  window.addEventListener("beforeunload", avisarSaida);
  const andamento = (p) => {
    resultEl.innerHTML = htmlAndamento(p);
    resultEl.querySelector("#btnPararImportacao").onclick = (e) => {
      sinal.parar = true;
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = "Parando…";
    };
    if (sinal.parar) resultEl.querySelector("#btnPararImportacao").disabled = true;
  };
  try {
    resultEl.classList.remove("hidden");
    andamento({ feitas: 0, total: rows.length });
    const result = await importarLote(tipo, "", { ...opts, sinal, aoProgresso: andamento });
    resultEl.innerHTML = htmlRelatorio(tipo, result);
    ligarBaixarCorrigir(resultEl, tipo, headers, brutas, result.erros);
    toast(result.inseridos > 0 ? "Importação concluída." : "Nenhuma linha entrou. Veja os motivos.");
  } catch (err) {
    console.error("[IMPORT]", err);
    const msg = userFacingError(err, "Não foi possível gravar a lista.");
    resultEl.innerHTML = "<p class=\"import-result-err\">" + msg.replace(/</g, "&lt;") + "</p>";
    toast(msg, "error");
  } finally {
    gravando = false;
    window.removeEventListener("beforeunload", avisarSaida);
    travados.forEach((el) => { el.disabled = el.id === "btnImportarLote"; });
    const fileEl = document.getElementById("importFile");
    if (fileEl) fileEl.value = "";
    atualizarRoteiroEHistorico();
  }
}

/* =====================
   ROTEIRO "VIM DE OUTRO SISTEMA" E DESFAZER
===================== */

const chavePulados = () => "importRoteiroPulados:" + (getActiveOrg() || "");
function lerPulados() {
  try {
    const v = JSON.parse(localStorage.getItem(chavePulados()) || "[]");
    return Array.isArray(v) ? v : [];
  } catch (_) {
    return [];
  }
}

let contagensRoteiro = null;
function desenharRoteiro() {
  const el = document.getElementById("importRoteiro");
  if (el && contagensRoteiro) el.innerHTML = htmlRoteiro(contagensRoteiro, lerPulados());
}

async function atualizarRoteiroEHistorico() {
  const historico = document.getElementById("importHistorico");
  await Promise.all([
    contarParaRoteiro().then((c) => { contagensRoteiro = c; desenharRoteiro(); }).catch((e) => console.error("[IMPORT] roteiro", e)),
    listarImportacoes()
      .then((l) => { if (historico) historico.innerHTML = htmlListaImportacoes(l); })
      .catch((e) => { if (historico) historico.innerHTML = "<p class=\"view-hint\">" + mensagemDeErro(e, "Não foi possível ler as importações.").replace(/</g, "&lt;") + "</p>"; }),
  ]);
}

function cliqueRoteiro(e) {
  const b = e.target.closest("button");
  if (!b) return;
  const { roteiroTrazer, roteiroPular, roteiroVoltar } = b.dataset;
  if (roteiroTrazer) {
    if (gravando) return;
    const sel = document.getElementById("importTipo");
    if (!sel) return;
    sel.value = roteiroTrazer;
    sel.dispatchEvent(new Event("change"));
    sel.closest(".import-block")?.scrollIntoView({ behavior: "smooth", block: "start" });
    sel.focus({ preventScroll: true });
    return;
  }
  const pulados = lerPulados().filter((t) => t !== roteiroVoltar);
  if (roteiroPular) pulados.push(roteiroPular);
  try { localStorage.setItem(chavePulados(), JSON.stringify(pulados)); } catch (_) {}
  desenharRoteiro();
}

async function cliqueDesfazer(e) {
  const b = e.target.closest("button[data-desfazer]");
  if (!b || b.disabled || gravando) return;
  const { desfazer: id, numero } = b.dataset;
  const texto = b.textContent;
  b.disabled = true;
  try {
    b.textContent = "Conferindo…";
    const c = await conferirDesfazer(id);
    if (!c.saem && c.ficam) {
      toast("Nada pode sair: tudo desta importação já foi usado ou alterado.");
      return;
    }
    if (!await confirmar(textoConfirmarDesfazer(numero, c), { titulo: "Desfazer a importação?", ok: "Desfazer" })) return;
    gravando = true;
    const r = await desfazerImportacao(id, (s) => { b.textContent = "Desfazendo… " + s.saiu; });
    toast("Importação nº " + numero + " desfeita: " + r.saiu + " saíram" + (r.ficou ? ", " + r.ficou + " ficaram porque já foram usados." : "."));
    const resultEl = document.getElementById("importResult");
    if (resultEl?.contains(b)) resultEl.classList.add("hidden");
  } catch (err) {
    console.error("[IMPORT] desfazer", err);
    toastErro(err, "Não foi possível desfazer agora. Tente de novo.");
  } finally {
    gravando = false;
    b.disabled = false;
    b.textContent = texto;
    atualizarRoteiroEHistorico();
  }
}

async function exportarBackupJson() {
  try {
    toast("Gerando backup…");
    const backup = await exportarBackupUnico();
    const json = JSON.stringify(backup, null, 2);
    const nome = "backup_" + new Date().toISOString().slice(0, 10) + ".json";
    baixar(json, nome);
    toast("Backup (JSON) baixado!");
  } catch (err) {
    console.error("[EXPORT backup]", err);
    toast("Erro ao gerar backup.");
  }
}

async function executarRestaurarBackup(fileInput, resultEl) {
  if (!fileInput?.files?.length || !resultEl) return;
  const file = fileInput.files[0];
  fileInput.value = "";
  try {
    const text = await file.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new Error("Arquivo inválido: esperado JSON de backup.");
    }
    const preview = previewBackupUnico(data);
    if (!preview.ok) throw new Error(preview.error);
    if (!await confirmar(confirmRestoreMessage(preview))) {
      resultEl.classList.add("hidden");
      return;
    }
    resultEl.classList.remove("hidden");
    resultEl.innerHTML = "<p>Restaurando o que ainda não existe…</p>";
    const out = await importarBackupUnico(text);
    const parts = formatRestoreSummary(out);
    resultEl.innerHTML = "<p class=\"import-result-ok\">" + (parts.length ? parts.join("; ") : "Nada novo para entrar.").replace(/</g, "&lt;") + "</p>";
    resultEl.classList.remove("hidden");
    toast("Restauração concluída (sem apagar o que já existia).");
  } catch (err) {
    resultEl.innerHTML = "<p class=\"import-result-err\">" + userFacingError(err, "Não foi possível restaurar o backup.").replace(/</g, "&lt;") + "</p>";
    resultEl.classList.remove("hidden");
    toast("Não foi possível restaurar o backup.", "error");
  }
}

/* =====================
   ACTION
===================== */

async function exportar(tabela){

 try{

  const data =
   await exportarTabela(tabela)

  if(!data || data.length===0){
   toast("Nada para exportar")
   return
  }

  baixar(
   toCSV(data),
   `${tabela}.csv`
  )

  toast("Arquivo gerado!")

 }catch(err){

  console.error(
   "[EXPORT] erro",
   err
  )

  toast(userFacingError(err, "Não foi possível exportar."), "error")
 }
}


/* =====================
   DOWNLOAD
===================== */

function baixar(text,nome){

 const file =
  new Blob([text])

 const a =
  document.createElement("a")

 a.href =
  URL.createObjectURL(file)

 a.download = nome

 a.click()
}

