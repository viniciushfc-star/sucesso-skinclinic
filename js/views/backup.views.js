import { mensagemDeErro } from "../core/errors.js";
import { confirmar } from "../ui/modal.js";
import { exportarBackupUnico } from "../services/export.service.js";
import { importarBackupUnico } from "../services/importacao-lote.service.js";
import { backupToReadableReport } from "../utils/backup-report.js";
import {
  previewBackupUnico,
  confirmRestoreMessage,
  formatRestoreSummary,
} from "../utils/backup-restore.js";
import { toast, toastErro } from "../ui/toast.js";
import { checkPermission, ehDonaDaClinica } from "../core/permissions.js";
import { gerarBackupCompleto } from "../services/backup-completo.service.js";
import { prepararRestauracao, restaurarCopia } from "../services/restaurar-completo.service.js";
import { resumoDaRestauracao, textoDaPrevia } from "../utils/restaurar-completo.js";

const DATA_NOME = () => "backup_" + new Date().toISOString().slice(0, 10);

/* =====================
   SPA INIT
===================== */

export async function init() {
  await bindUI();
}

/* =====================
   UI
===================== */

async function bindUI() {
  const btnBackupJson = document.getElementById("btnBackupJson");
  const btnBackupPdf = document.getElementById("btnBackupPdf");
  const btnBackupWord = document.getElementById("btnBackupWord");
  const btnRestore = document.getElementById("btnRestore");
  const inputRestore = document.getElementById("backupRestoreFile");
  const resultEl = document.getElementById("backupRestoreResult");

  const canView = await checkPermission("backup:view");
  const canRestore = await checkPermission("backup:restore");

  if (canView) {
    if (btnBackupJson) btnBackupJson.onclick = baixarBackupJson;
    if (btnBackupPdf) btnBackupPdf.onclick = baixarBackupPdf;
    if (btnBackupWord) btnBackupWord.onclick = baixarBackupWord;
  } else {
    if (btnBackupJson) { btnBackupJson.disabled = true; btnBackupJson.title = "Sem permissão para baixar backup"; }
    if (btnBackupPdf) { btnBackupPdf.disabled = true; btnBackupPdf.title = "Sem permissão para baixar backup"; }
    if (btnBackupWord) { btnBackupWord.disabled = true; btnBackupWord.title = "Sem permissão para baixar backup"; }
  }

  const btnCompleto = document.getElementById("btnBackupCompleto");
  if (btnCompleto) {
    if (canView && (await ehDonaDaClinica())) btnCompleto.onclick = () => baixarCompleto(btnCompleto);
    else {
      btnCompleto.disabled = true;
      btnCompleto.title = "Só a administradora da clínica pode baixar a cópia completa";
    }
  }

  if (btnRestore && inputRestore && resultEl) {
    if (canRestore) {
      btnRestore.onclick = () => inputRestore.click();
      inputRestore.onchange = () => executarRestaurar(inputRestore, resultEl);
    } else {
      btnRestore.disabled = true;
      btnRestore.title = "Sem permissão para restaurar backup";
    }
  }

  /* Link "Exportar e importar" (data-view="export") é tratado pelo SPA (bindMenu com delegação) */
}

function salvarArquivo(blob, nome) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

async function baixarCompleto(btn) {
  const el = document.getElementById("backupCompletoResult");
  const dizer = (texto, classe = "") => {
    el.classList.remove("hidden");
    el.innerHTML = "<p></p>";
    el.firstChild.className = classe;
    el.firstChild.textContent = texto;
  };
  const ok = await confirmar(
    "Baixar a cópia completa?\n\nEla leva fichas, fotos e termos das pacientes. Guarde em lugar com senha e não mande por WhatsApp ou e-mail.\n\nDeixe esta tela aberta até terminar."
  );
  if (!ok) return;
  const nome = DATA_NOME() + "_completo";
  btn.disabled = true;
  try {
    const r = await gerarBackupCompleto({
      avisar: (texto) => dizer(texto),
      salvar: (zip, parte) => salvarArquivo(zip, parte === 1 ? `${nome}.zip` : `${nome}_parte${parte}.zip`),
    });
    const partes = r.partes > 1 ? ` São ${r.partes} arquivos: extraia todos na mesma pasta.` : "";
    if (r.falhas.length || r.fotosFalhas.length) {
      dizer(`Cópia INCOMPLETA: ${r.falhas.length} planilha(s) e ${r.fotosFalhas.length} foto(s) não vieram. A lista está no LEIA-ME.txt. Tente de novo antes de confiar nela.${partes}`, "backup-result-err");
      toast("A cópia saiu incompleta.", "error");
    } else {
      dizer(`Cópia pronta: ${r.pacientes} paciente(s) e ${r.fotos} foto(s).${partes}`, "backup-result-ok");
      toast("Cópia completa baixada!", "success");
    }
  } catch (err) {
    console.error("[BACKUP] completo", err);
    dizer(mensagemDeErro(err), "backup-result-err");
  } finally {
    btn.disabled = false;
  }
}

async function baixarBackupJson() {
  try {
    toast("Gerando backup…");
    const backup = await exportarBackupUnico();
    const json = JSON.stringify(backup, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = DATA_NOME() + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Backup (JSON) baixado!");
  } catch (err) {
    console.error("[BACKUP] json", err);
    toastErro(err, "Erro ao gerar backup.");
  }
}

function gerarPdfDoRelatorio(text) {
  const { jsPDF } = window.jspdf;
  if (!jsPDF) {
    throw new Error("Biblioteca de PDF não carregada. Recarregue a página.");
  }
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

async function baixarBackupPdf() {
  try {
    toast("Gerando relatório em PDF…");
    const backup = await exportarBackupUnico();
    const { text } = backupToReadableReport(backup);
    const doc = gerarPdfDoRelatorio(text);
    doc.save(DATA_NOME() + ".pdf");
    toast("PDF baixado!");
  } catch (err) {
    console.error("[BACKUP] pdf", err);
    toastErro(err, "Erro ao gerar PDF.");
  }
}

async function baixarBackupWord() {
  try {
    toast("Gerando relatório em Word…");
    const backup = await exportarBackupUnico();
    const { html } = backupToReadableReport(backup);
    const blob = new Blob(
      ["\ufeff" + html],
      { type: "application/msword" }
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = DATA_NOME() + ".doc";
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Word baixado!");
  } catch (err) {
    console.error("[BACKUP] word", err);
    toastErro(err, "Erro ao gerar Word.");
  }
}

async function restaurarZip(arquivos, el) {
  const dizer = (linhas, classe = "") => {
    el.classList.remove("hidden");
    el.replaceChildren(...[].concat(linhas).map((texto) => {
      const p = document.createElement("p");
      p.className = classe;
      p.textContent = texto;
      return p;
    }));
  };
  const btn = document.getElementById("btnRestore");
  btn.disabled = true;
  try {
    const copia = await prepararRestauracao(arquivos, dizer);
    if (copia.vazia) {
      dizer("Nada para restaurar: tudo o que está na cópia já existe na clínica.", "backup-result-ok");
      return;
    }
    if (!await confirmar(textoDaPrevia(copia.previa))) {
      el.classList.add("hidden");
      return;
    }
    const r = await restaurarCopia(copia, (t) => dizer(`${t} Deixe esta tela aberta.`));
    const faltou = r.recusadas.length || r.fotosFalhas;
    dizer(resumoDaRestauracao(r), faltou ? "backup-result-err" : "backup-result-ok");
    toast(faltou ? "Restauração terminou, mas nem tudo voltou." : "Restauração concluída!", faltou ? "error" : "success");
  } catch (err) {
    console.error("[BACKUP] restaurar completo", err);
    dizer(mensagemDeErro(err), "backup-result-err");
  } finally {
    btn.disabled = false;
  }
}

async function executarRestaurar(fileInput, resultEl) {
  if (!fileInput?.files?.length || !resultEl) return;
  const arquivos = [...fileInput.files];
  const file = arquivos[0];
  fileInput.value = "";
  if (arquivos.some((f) => /\.zip$/i.test(f.name))) return restaurarZip(arquivos, resultEl);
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
    resultEl.innerHTML =
      "<p class=\"backup-result-ok\">" +
      (parts.length ? parts.join("; ") : "Nada novo para entrar.").replace(/</g, "&lt;") +
      "</p>";
    toast("Restauração concluída (sem apagar o que já existia).");
  } catch (err) {
    resultEl.classList.remove("hidden");
    resultEl.innerHTML =
      "<p class=\"backup-result-err\">" + mensagemDeErro(err).replace(/</g, "&lt;") + "</p>";
    toast("Erro ao restaurar backup.");
  }
}
