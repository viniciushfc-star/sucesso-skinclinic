import { exportarTabela, exportarBackupUnico } from "../services/export.service.js";
import { importarLote, getTemplateHeaders, importarBackupUnico, analisarPreviaImportacao, MAX_IMPORT_ROWS } from "../services/importacao-lote.service.js";
import {
  parsePlanilhaTexto,
  sugerirMapa,
  aplicarMapa,
  faltandoObrigatorios,
  htmlMapaColunas,
  lerMapaDoDom,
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

let pendingImportFile = null;
let pendingImportRowCount = 0;
let pendingRowsBrutas = null;
let pendingHeaders = [];
let pendingMappedRows = null;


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
  if (prefill && importTipo) {
    importTipo.value = prefill;
    sessionStorage.removeItem("importTipoPrefill");
  }
  if (importTipo) {
    importTipo.onchange = () => {
      pendingImportFile = null;
      pendingImportRowCount = 0;
      pendingRowsBrutas = null;
      pendingHeaders = [];
      pendingMappedRows = null;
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
  if (btnImportarLote) btnImportarLote.onclick = () => confirmarImportacao(importResult);
  document.getElementById("btnImportColar")?.addEventListener("click", () => {
    const texto = document.getElementById("importColarTexto")?.value || "";
    mostrarPreviewDeTexto(texto, importResult);
  });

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

function mostrarPreviewOuImportar(fileInput, resultEl) {
  const file = fileInput?.files?.[0];
  const btn = document.getElementById("btnImportarLote");
  if (btn) btn.disabled = true;
  if (!file || !resultEl) return;
  pendingImportFile = file;
  if (pareceXlsAntigo(file)) {
    resultEl.innerHTML = "<p class=\"import-result-err\">Arquivo .xls antigo. No Excel: Arquivo → Salvar como → .xlsx ou CSV. Nada foi gravado.</p>";
    resultEl.classList.remove("hidden");
    pendingImportFile = null;
    return;
  }
  if (pareceXlsx(file)) {
    file.arrayBuffer().then((buf) =>
      planilhaDeXlsx(buf).then((parsed) => mostrarPreviewDeParsed(parsed, resultEl))
    ).catch((e) => {
      resultEl.innerHTML = "<p class=\"import-result-err\">" + textoErroPlanilha(e).replace(/</g, "&lt;") + "</p>";
      resultEl.classList.remove("hidden");
      pendingImportFile = null;
      pendingImportRowCount = 0;
      pendingRowsBrutas = null;
    });
    return;
  }
  const reader = new FileReader();
  reader.onload = () => mostrarPreviewDeTexto(reader.result, resultEl);
  reader.readAsText(file, "UTF-8");
}

function mostrarPreviewDeTexto(text, resultEl) {
  resultEl = resultEl || document.getElementById("importResult");
  if (!resultEl) return;
  try {
    mostrarPreviewDeParsed(parsePlanilhaTexto(text), resultEl);
  } catch (e) {
    const btn = document.getElementById("btnImportarLote");
    if (btn) btn.disabled = true;
    resultEl.innerHTML = "<p class=\"import-result-err\">" + textoErroPlanilha(e).replace(/</g, "&lt;") + "</p>";
    resultEl.classList.remove("hidden");
    pendingImportFile = null;
    pendingImportRowCount = 0;
    pendingRowsBrutas = null;
  }
}

function mostrarPreviewDeParsed(parsed, resultEl) {
  const btn = document.getElementById("btnImportarLote");
  if (btn) btn.disabled = true;
  resultEl = resultEl || document.getElementById("importResult");
  if (!resultEl) return;
  if (!parsed?.rows?.length) {
    resultEl.innerHTML = "<p class=\"import-result-err\">Nenhuma linha válida na planilha. Nada foi gravado.</p>";
    resultEl.classList.remove("hidden");
    pendingImportFile = null;
    pendingImportRowCount = 0;
    pendingRowsBrutas = null;
    return;
  }
  pendingRowsBrutas = parsed.rows;
  pendingHeaders = parsed.headers;
  pendingImportRowCount = parsed.rows.length;
  const tipo = getTipoSelecionado();
  const mapa = sugerirMapa(parsed.headers, tipo);
  renderPreviaComMapa(resultEl, tipo, mapa);
}

function renderPreviaComMapa(resultEl, tipo, mapa) {
  const mapped = aplicarMapa(pendingRowsBrutas, mapa);
  pendingMappedRows = mapped;
  const previa = analisarPreviaImportacao(tipo, mapped);
  const falta = faltandoObrigatorios(mapa, tipo);
  const headers = previa.headers.length ? previa.headers : Object.keys(mapped[0] || {});
  const tableRows = previa.sample
    .map((r) => "<tr>" + headers.map((h) => "<td>" + String(r[h] ?? "").replace(/</g, "&lt;").slice(0, 40) + "</td>").join("") + "</tr>")
    .join("");
  const issueHtml = previa.issues.length
    ? "<ul class=\"import-previa-issues\">" + previa.issues.map((x) => "<li class=\"import-previa-" + x.nivel + "\">" + String(x.msg).replace(/</g, "&lt;") + "</li>").join("") + "</ul>"
    : "<p>Nenhum problema óbvio nas linhas lidas.</p>";
  const faltaHtml = falta.length
    ? "<p class=\"import-result-err\">Falta mapear: " + falta.map((x) => String(x).replace(/</g, "&lt;")).join(", ") + ".</p>"
    : "";
  resultEl.innerHTML =
    htmlMapaColunas(tipo, pendingHeaders, mapa) +
    faltaHtml +
    "<p><strong>Prévia — nada foi gravado ainda.</strong> " +
    previa.total + " linha(s). Estimativa: " + previa.okEstimado + " ok, " + previa.problemas + " com problema.</p>" +
    issueHtml +
    "<div class=\"import-preview-wrap\"><table class=\"import-preview-table\"><thead><tr>" +
    headers.map((h) => "<th>" + String(h).replace(/</g, "&lt;") + "</th>").join("") +
    "</tr></thead><tbody>" + tableRows + "</tbody></table></div>" +
    (previa.total > previa.sample.length ? "<p>… e mais " + (previa.total - previa.sample.length) + " linha(s).</p>" : "") +
    "<p>Se estiver certo, clique em <strong>Importar</strong>. Confirma de novo antes de gravar. WhatsApp não sai. Duplicados no banco serão pulados se essa opção estiver marcada.</p>";
  resultEl.classList.remove("hidden");
  const btn = document.getElementById("btnImportarLote");
  if (btn) btn.disabled = !previa.podeImportar || falta.length > 0;
  resultEl.querySelectorAll("select[data-dest]").forEach((el) => {
    el.addEventListener("change", () => {
      const novo = lerMapaDoDom(resultEl.querySelector("#importMapa"));
      renderPreviaComMapa(resultEl, getTipoSelecionado(), novo);
    });
  });
}

function confirmarImportacao(resultEl) {
  if (!pendingMappedRows?.length && !pendingImportFile) {
    toast("Selecione um CSV/.xlsx ou cole a planilha primeiro.");
    return;
  }
  if (pendingImportRowCount > MAX_IMPORT_ROWS) {
    toast("Arquivo muito grande. Máximo " + MAX_IMPORT_ROWS + " linhas por vez.");
    return;
  }
  const tipo = getTipoSelecionado();
  const previa = analisarPreviaImportacao(tipo, pendingMappedRows || []);
  const file = pendingImportFile;
  openConfirmModal(
    "Gravar a lista?",
    textoConfirmarImportacao({ tipo, total: pendingImportRowCount, okEstimado: previa.okEstimado }),
    () => {
      executarImportacao(file, resultEl);
      pendingImportFile = null;
      pendingImportRowCount = 0;
      const fileEl = document.getElementById("importFile");
      if (fileEl) fileEl.value = "";
      const btn = document.getElementById("btnImportarLote");
      if (btn) btn.disabled = true;
    }
  );
}

async function executarImportacao(fileOrFromInput, resultEl) {
  resultEl = resultEl || document.getElementById("importResult");
  const rows = pendingMappedRows;
  if ((!rows || !rows.length) && !(fileOrFromInput instanceof File)) {
    toast("Selecione um arquivo CSV.");
    return;
  }
  const tipo = getTipoSelecionado();
  const pularDuplicados = document.querySelector("input[name=importDuplicados][value=pular]")?.checked !== false;
  try {
    resultEl.classList.remove("hidden");
    resultEl.innerHTML = "<p>Importando…</p>";
    const result = await importarLote(tipo, fileOrFromInput instanceof File ? fileOrFromInput : "", {
      pularDuplicados,
      rows: rows?.length ? rows : undefined,
    });
    pendingMappedRows = null;
    pendingRowsBrutas = null;
    let msg = "Inseridos: " + result.inseridos + ".";
    if (result.ignorados_duplicados > 0) msg += " Ignorados (duplicados): " + result.ignorados_duplicados + ".";
    if (result.erros && result.erros.length > 0) {
      msg += " Erros (" + result.erros.length + "): " + result.erros.slice(0, 5).map((e) => "Linha " + e.linha + ": " + e.msg).join("; ");
      if (result.erros.length > 5) msg += " … e mais " + (result.erros.length - 5) + ".";
    }
    resultEl.innerHTML = "<p class=\"import-result-ok\">" + msg.replace(/</g, "&lt;") + "</p>";
    resultEl.classList.remove("hidden");
    toast(result.inseridos > 0 ? "Importação concluída." : "Nenhum registro inserido; verifique erros.");
  } catch (err) {
    console.error("[IMPORT]", err);
    const msg = userFacingError(err, "Não foi possível gravar a lista.");
    resultEl.innerHTML = "<p class=\"import-result-err\">" + msg.replace(/</g, "&lt;") + "</p>";
    resultEl.classList.remove("hidden");
    toast(msg, "error");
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

