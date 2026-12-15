/**
 * "De onde vêm as pacientes" (dentro de Chamar de volta).
 * Por origem: pacientes novas no período, quantas voltaram, e — só para quem vê o
 * financeiro — quanto faturaram desde que chegaram, valor médio e retorno do gasto.
 * A soma é feita no banco (relatorio_origem_pacientes); aqui só desenha.
 */
import { checkPermission } from "../core/permissions.js";
import { mensagemDeErro } from "../core/errors.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js";
import { icone } from "../ui/icones.js";
import { toast, toastErro } from "../ui/toast.js";
import { dinheiro } from "../utils/formato.js";
import { ORIGENS_PACIENTE, resumirOrigemValor } from "../utils/origem-valor.js";
import { relatorioOrigem, listGastoMensal, salvarGastoMensal } from "../services/origem-valor.service.js";

const PERIODOS = [
  { dias: 30, label: "Últimos 30 dias" },
  { dias: 90, label: "Últimos 3 meses" },
  { dias: 180, label: "Últimos 6 meses" },
  { dias: 365, label: "Último ano" },
];

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const vezes = (n) => String(Math.round(Number(n) * 10) / 10).replace(".", ",");

function htmlDestaque(r, verDinheiro) {
  const c = r.campea;
  if (!c) return "";
  const linha = r.linhas.find((x) => x.origem === c.origem);
  let frase = `${linha.pacientes} paciente(s) nova(s), ${linha.pctVoltaram}% voltaram.`;
  if (verDinheiro && c.criterio === "faturado") {
    frase = `${esc(dinheiro(linha.faturado))} desde que chegaram · ${linha.pacientes} paciente(s) · ${linha.pctVoltaram}% voltaram.`;
    if (linha.retornoPorReal != null) frase += ` Cada R$ 1 investido virou ${esc(dinheiro(linha.retornoPorReal))}.`;
  }
  const porque = verDinheiro && c.criterio === "faturado" ? "o canal que mais trouxe dinheiro" : "o canal que mais trouxe pacientes";
  return `<div class="origem-valor-campea">
    ${icone("estrela", { tamanho: 22 })}
    <div><p class="origem-valor-campea-titulo">${esc(c.label)} é ${porque}</p>
    <p class="origem-valor-campea-frase">${frase}</p></div>
  </div>`;
}

function htmlTabela(r, verDinheiro) {
  const cab = verDinheiro
    ? ["Origem", "Pacientes novas", "Faturaram", "Valor médio", "Voltaram", "Cada R$ 1 virou"]
    : ["Origem", "Pacientes novas", "Voltaram"];
  const linhas = r.linhas.map((l) => {
    const voltaram = `${l.voltaram} (${l.pctVoltaram}%)`;
    const cels = verDinheiro
      ? [l.label, l.pacientes, dinheiro(l.faturado), dinheiro(l.ticket), voltaram, l.retornoPorReal != null ? dinheiro(l.retornoPorReal) : "—"]
      : [l.label, l.pacientes, voltaram];
    const destaque = r.campea?.origem === l.origem ? ' class="origem-valor-linha-campea"' : "";
    return `<tr${destaque}>${cels.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`;
  });
  const t = r.total;
  const totalCels = verDinheiro
    ? ["Total", t.pacientes, dinheiro(t.faturado), dinheiro(t.ticket), `${t.voltaram} (${t.pctVoltaram}%)`, ""]
    : ["Total", t.pacientes, `${t.voltaram} (${t.pctVoltaram}%)`];
  return `<div class="origem-valor-tabela-wrap"><table class="funil-tabela origem-valor-tabela">
    <thead><tr>${cab.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${linhas.join("")}</tbody>
    <tfoot><tr>${totalCels.map((c) => `<td>${esc(c)}</td>`).join("")}</tr></tfoot>
  </table></div>`;
}

function htmlGasto(gasto) {
  const campos = ORIGENS_PACIENTE.filter((o) => o.id !== "espera")
    .map(
      (o) => `<label class="origem-valor-gasto-item"><span>${esc(o.label)}</span>
        <input type="text" inputmode="decimal" data-origem-gasto="${o.id}" value="${gasto[o.id] ? esc(String(gasto[o.id]).replace(".", ",")) : ""}" placeholder="0,00"></label>`
    )
    .join("");
  return `<details class="origem-valor-gasto">
    <summary>${icone("dinheiro")} Quanto você gasta por mês em cada canal?</summary>
    <p class="view-hint">Opcional. Ex.: anúncio no Instagram, Google. Com o gasto, a tabela mostra quanto cada R$ 1 virou no período.</p>
    <div class="origem-valor-gasto-grade">${campos}</div>
    <button type="button" class="btn-secondary btn-sm" id="origemValorSalvarGasto">${icone("salvar")} Guardar gastos</button>
  </details>`;
}

/** Monta o bloco. Só busca dados quando a pessoa abre. */
export async function montarOrigemValor(root, { dias = 90 } = {}) {
  if (!root) return;
  const verDinheiro = await checkPermission("financeiro:view").catch(() => false);
  root.innerHTML = carregandoHtml("Somando de onde vieram as pacientes…");
  let rel;
  let gasto = {};
  try {
    [rel, gasto] = await Promise.all([relatorioOrigem(dias), verDinheiro ? listGastoMensal() : Promise.resolve({})]);
  } catch (err) {
    root.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err, "Não foi possível montar o relatório agora."))}</p>`;
    return;
  }
  const seletor = `<div class="origem-valor-topo">
    <label for="origemValorPeriodo">Período</label>
    <select id="origemValorPeriodo">${PERIODOS.map((p) => `<option value="${p.dias}"${p.dias === dias ? " selected" : ""}>${esc(p.label)}</option>`).join("")}</select>
  </div>`;
  if (rel.semSql) {
    root.innerHTML = `<p class="view-hint">${icone("info")} Este relatório ainda não está pronto nesta clínica. Fale com o suporte.</p>`;
    return;
  }
  const r = resumirOrigemValor(rel.linhas, { gastoMensal: gasto, dias, verDinheiro });
  const ajuda = `<p class="view-hint">Pacientes que chegaram no período. ${
    verDinheiro ? "Faturaram = entradas do financeiro ligadas aos atendimentos delas, desde que chegaram. " : ""
  }Voltaram = 2 ou mais atendimentos.</p>`;
  const aviso = r.total.naoInformado
    ? `<p class="view-hint">${icone("alerta")} ${r.total.naoInformado} paciente(s) sem origem (${r.total.pctNaoInformado}%). Marque "Como conheceu a clínica?" na ficha para o número ficar certo.</p>`
    : "";
  root.innerHTML = r.linhas.length
    ? `${seletor}${htmlDestaque(r, verDinheiro)}${htmlTabela(r, verDinheiro)}${ajuda}${aviso}${verDinheiro ? htmlGasto(gasto) : ""}`
    : `${seletor}${vazioHtml({ icone: "grafico", titulo: "Nenhuma paciente nova neste período", texto: "Escolha um período maior.", compacto: true })}`;

  root.querySelector("#origemValorPeriodo")?.addEventListener("change", (e) => {
    montarOrigemValor(root, { dias: Number(e.target.value) || 90 });
  });
  root.querySelector("#origemValorSalvarGasto")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      for (const input of root.querySelectorAll("[data-origem-gasto]")) {
        const atual = Number(gasto[input.dataset.origemGasto] || 0);
        const novo = String(input.value || "").trim();
        if (!novo && !atual) continue;
        await salvarGastoMensal(input.dataset.origemGasto, novo);
      }
      toast("Gastos guardados.");
      await montarOrigemValor(root, { dias });
    } catch (err) {
      toastErro(err, "Não foi possível guardar os gastos.");
      btn.disabled = false;
    }
  });
}

/** Liga o <details> da tela Chamar de volta: monta ao abrir, uma vez. */
export function ligarOrigemValor() {
  const det = document.getElementById("origemValorDet");
  const root = document.getElementById("origemValor");
  if (!det || !root) return;
  const montar = () => montarOrigemValor(root).catch((e) => console.warn("[CHAMAR DE VOLTA] Origem:", e));
  if (!det.dataset.ligado) {
    det.dataset.ligado = "1";
    det.addEventListener("toggle", () => {
      if (det.open && !det.dataset.montado) {
        det.dataset.montado = "1";
        montar();
      }
    });
  }
  det.dataset.montado = det.open ? "1" : "";
  if (det.open) montar();
}
