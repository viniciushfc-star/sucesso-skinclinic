import { mensagemDeErro } from "../core/errors.js";
import { vazioHtml, semResultadoHtml } from "../ui/estados.js";
/**
 * Vale-presente — telas da equipe.
 *   init()                          Marketing › Vale-presente: painel, vender, link de compra.
 *   montarValeBaixa(el, item)       Baixa: digitar o código e usar o saldo.
 *   valeNaBaixa(valor)              Prévia do desconto (o servidor recalcula ao registrar).
 *   registrarValeNaBaixa(valor)     Depois de lançar a baixa: gasta o vale.
 * Só para clínica no Brasil (o Pix do link é pelo Asaas).
 */
import { valeApi } from "../services/vale-campanhas.service.js";
import { listProcedures } from "../services/procedimentos.service.js";
import { getActiveOrg } from "../core/org.js";
import { recursoDisponivel } from "../core/regiao.js";
import { openModal, closeModal, openConfirmModal } from "../ui/modal.js";
import { toast, toastErro } from "../ui/toast.js";
import { t } from "../i18n/index.js";
import { dinheiro, data as fmtData } from "../utils/formato.js";
import { linkCompraVale, normalizarCodigoVale, textoWhatsVale } from "../utils/vale-presente.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (v) => dinheiro(v);
const waLink = (tel, msg) => {
  const d = String(tel || "").replace(/\D/g, "");
  const n = d && d.length <= 11 ? `55${d}` : d;
  return `https://wa.me/${n}?text=${encodeURIComponent(msg)}`;
};

const SITUACAO = {
  ativo: "Em aberto",
  usado: "Usado",
  vencido: "Vencido",
  cancelado: "Cancelado",
  aguardando_pagamento: "Aguardando Pix",
};

let painel = null;
let filtroAtual = "abertos";

export async function init() {
  const el = document.getElementById("valePresenteApp");
  if (!el) return;
  if (!recursoDisponivel("asaas")) {
    el.innerHTML = `<p class="view-hint">${esc(t("Vale-presente está disponível só para clínicas no Brasil."))}</p>`;
    return;
  }
  await desenhar(el);
}

async function desenhar(el) {
  el.innerHTML = `<p class="view-hint">${esc(t("Carregando…"))}</p>`;
  try {
    painel = await valeApi("painel");
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const r = painel.resumo || {};
  const c = painel.config || {};
  const linkCompra = linkCompraVale(window.location.origin, getActiveOrg());
  el.innerHTML = `
    <div class="aval-metricas vale-metricas">
      <div><strong>${r.vendidos || 0}</strong><span>${esc(t("vendidos"))} · ${fmt(r.valorVendido || 0)}</span></div>
      <div><strong>${r.usados || 0}</strong><span>${esc(t("usados por inteiro"))}</span></div>
      <div><strong>${r.abertos || 0}</strong><span>${esc(t("em aberto"))} · ${fmt(r.saldoAberto || 0)}</span></div>
      <div><strong>${r.vencendo || 0}</strong><span>${esc(t("vencendo em 30 dias"))} · ${fmt(r.saldoVencendo || 0)}</span></div>
    </div>
    ${r.vencidos ? `<p class="view-hint">${esc(t("{n} vale(s) passaram da validade com saldo de {valor}. A clínica decide se aceita.", { n: r.vencidos, valor: fmt(r.saldoVencido) }))}</p>` : ""}
    <div class="vale-acoes">
      <button type="button" class="btn-primary" id="valeNovo">${esc(t("Vender vale na recepção"))}</button>
      <select id="valeFiltro" aria-label="${esc(t("Mostrar"))}">
        ${[
          ["abertos", "Em aberto"],
          ["vencendo", "Vencendo"],
          ["usados", "Usados"],
          ["aguardando", "Aguardando Pix"],
          ["todos", "Todos"],
        ]
          .map(([v, l]) => `<option value="${v}"${filtroAtual === v ? " selected" : ""}>${esc(t(l))}</option>`)
          .join("")}
      </select>
    </div>
    <div id="valeLista"></div>
    <details class="aval-config"${c.venda_link_ativa ? "" : " open"}>
      <summary>${esc(t("Venda pelo link (Pix)"))}</summary>
      <p class="view-hint">${esc(t("Quem quiser presentear compra pelo link, paga por Pix e o vale é emitido sozinho quando o pagamento cai. O dinheiro vai para a conta Asaas da clínica."))}</p>
      ${painel.pix ? "" : `<p class="view-hint">${esc(t("Ligue o Pix (conta Asaas) em Configurações › Receber pagamentos para vender pelo link."))}</p>`}
      <label class="pg-sinal-liga"><input type="checkbox" id="valeLinkAtivo"${c.venda_link_ativa ? " checked" : ""}> ${esc(t("Vender vale pelo link"))}</label>
      <div class="aval-linha">
        <label>${esc(t("Validade (dias)"))}<input type="number" id="valeValidade" min="30" max="730" value="${esc(c.validade_dias ?? 180)}"></label>
        <label>${esc(t("Valor mínimo"))}<input type="number" id="valeMin" min="1" step="0.01" value="${esc(c.valor_minimo ?? 50)}"></label>
        <label>${esc(t("Valor máximo"))}<input type="number" id="valeMax" min="1" step="0.01" value="${esc(c.valor_maximo ?? 3000)}"></label>
      </div>
      <div class="vale-link">
        <input type="text" readonly value="${esc(linkCompra)}" id="valeLinkCompra" aria-label="${esc(t("Link de compra"))}">
        <button type="button" class="btn-secondary btn-sm" id="valeCopiar">${esc(t("Copiar link"))}</button>
      </div>
      <button type="button" class="btn-secondary" id="valeSalvarConfig">${esc(t("Salvar"))}</button>
    </details>`;
  desenharLista(el.querySelector("#valeLista"));
  el.querySelector("#valeFiltro").addEventListener("change", (e) => {
    filtroAtual = e.target.value;
    desenharLista(el.querySelector("#valeLista"));
  });
  el.querySelector("#valeNovo").addEventListener("click", () => abrirVenda(el));
  el.querySelector("#valeCopiar").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(linkCompra);
      toast(t("Link copiado."));
    } catch (_) {
      el.querySelector("#valeLinkCompra").select();
    }
  });
  el.querySelector("#valeSalvarConfig").addEventListener("click", async () => {
    try {
      await valeApi("salvar_config", {
        config: {
          venda_link_ativa: el.querySelector("#valeLinkAtivo").checked,
          validade_dias: el.querySelector("#valeValidade").value,
          valor_minimo: el.querySelector("#valeMin").value,
          valor_maximo: el.querySelector("#valeMax").value,
        },
      });
      toast(t("Configuração salva."));
      await desenhar(el);
    } catch (err) {
      toastErro(err);
    }
  });
}

function filtrar(vales) {
  if (filtroAtual === "abertos") return vales.filter((v) => v.situacao === "ativo");
  if (filtroAtual === "vencendo") return vales.filter((v) => v.situacao === "ativo" && v.dias_para_vencer != null && v.dias_para_vencer <= 30);
  if (filtroAtual === "usados") return vales.filter((v) => v.situacao === "usado");
  if (filtroAtual === "aguardando") return vales.filter((v) => v.situacao === "aguardando_pagamento");
  return vales;
}

function desenharLista(box) {
  const vales = filtrar(painel?.vales || []);
  if (!vales.length) {
    box.innerHTML = (painel?.vales || []).length
      ? semResultadoHtml({ titulo: t("Nenhum vale neste filtro"), texto: t("Os outros vales continuam guardados. Veja todos ou troque o filtro acima."), limpar: ["valeFiltro=todos"], rotuloLimpar: t("Ver todos os vales"), compacto: true })
      : vazioHtml({ icone: "presente", titulo: t("Nenhum vale-presente vendido"), texto: t("O vale é um presente pago que a pessoa usa depois em procedimentos da clínica."), acao: { rotulo: t("Vender o primeiro vale"), alvo: "valeNovo" }, compacto: true });
    return;
  }
  box.innerHTML = `<ul class="aval-lista vale-lista">${vales
    .map(
      (v) => `<li>
      <div>
        <strong>${esc(v.codigo)}</strong> · ${esc(v.tipo === "procedimento" ? v.procedimento_nome || t("Procedimento") : fmt(v.valor))}
        <span class="vale-st vale-st--${esc(v.situacao)}">${esc(t(SITUACAO[v.situacao] || v.situacao))}</span><br>
        <span class="view-hint">${esc(t("Para"))} ${esc(v.para_nome || "—")}${v.de_nome ? ` · ${esc(t("de"))} ${esc(v.de_nome)}` : ""} · ${esc(t("saldo"))} ${fmt(v.saldo)} · ${esc(t("vale até"))} ${esc(fmtData(v.validade))}</span>
      </div>
      <div class="vale-botoes">
        ${v.situacao === "ativo" ? `<a class="btn-secondary btn-sm" target="_blank" rel="noopener" href="${esc(v.link)}">${esc(t("Ver vale"))}</a>` : ""}
        ${v.situacao === "ativo" ? `<a class="btn-secondary btn-sm" target="_blank" rel="noopener" href="${esc(waLink(v.para_telefone, textoWhatsVale({ para_nome: v.para_nome, de_nome: v.de_nome, clinica: painel.clinica, link: v.link })))}">${esc(t("Mandar no WhatsApp"))}</a>` : ""}
        ${v.situacao === "aguardando_pagamento" && painel.pix ? `<button type="button" class="btn-secondary btn-sm" data-simular="${esc(v.id)}">${esc(t("Simular pagamento"))}</button>` : ""}
        ${["ativo", "aguardando_pagamento"].includes(v.situacao) && Number(v.saldo) === Number(v.valor) ? `<button type="button" class="btn-secondary btn-sm" data-cancelar="${esc(v.id)}">${esc(t("Cancelar"))}</button>` : ""}
      </div></li>`,
    )
    .join("")}</ul>`;
  box.querySelectorAll("[data-cancelar]").forEach((b) =>
    b.addEventListener("click", () =>
      openConfirmModal(t("Cancelar vale"), t("O vale deixa de valer. Se a clínica devolveu o dinheiro, lance a saída no Financeiro."), async () => {
        try {
          await valeApi("cancelar", { vale_id: b.dataset.cancelar });
          toast(t("Vale cancelado."));
          await desenhar(document.getElementById("valePresenteApp"));
        } catch (err) {
          toastErro(err);
        }
      }),
    ),
  );
  box.querySelectorAll("[data-simular]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await valeApi("simular_pago", { vale_id: b.dataset.simular });
        toast(t("Pagamento simulado. O vale foi emitido."));
        await desenhar(document.getElementById("valePresenteApp"));
      } catch (err) {
        toastErro(err);
      }
    }),
  );
}

async function abrirVenda(root) {
  let procs = [];
  try {
    procs = (await listProcedures(true)) || [];
  } catch (_) {}
  const opcoesProc = procs.map((p) => `<option value="${esc(p.id)}" data-preco="${esc(p.valor_cobrado ?? "")}">${esc(p.name)}</option>`).join("");
  openModal(
    t("Vender vale-presente"),
    `
    <label for="vpTipo">${esc(t("Tipo"))}</label>
    <select id="vpTipo"><option value="valor">${esc(t("Valor em dinheiro"))}</option><option value="procedimento">${esc(t("Um procedimento"))}</option></select>
    <div id="vpProcWrap" hidden><label for="vpProc">${esc(t("Procedimento"))}</label><select id="vpProc"><option value="">—</option>${opcoesProc}</select></div>
    <label for="vpValor">${esc(t("Valor"))}</label><input type="number" id="vpValor" min="1" step="0.01" placeholder="150">
    <label for="vpDe">${esc(t("Quem dá o presente"))}</label><input type="text" id="vpDe" maxlength="80">
    <label for="vpPara">${esc(t("Quem recebe"))}</label><input type="text" id="vpPara" maxlength="80" required>
    <label for="vpTel">${esc(t("WhatsApp de quem recebe (opcional)"))}</label><input type="tel" id="vpTel" maxlength="20">
    <label for="vpMsg">${esc(t("Mensagem no vale"))}</label><textarea id="vpMsg" maxlength="300" rows="3"></textarea>
    <label for="vpValidade">${esc(t("Vale até"))}</label><input type="date" id="vpValidade">
    <label for="vpForma">${esc(t("Como foi pago"))}</label>
    <select id="vpForma">
      <option value="pix">Pix</option><option value="dinheiro">${esc(t("Dinheiro"))}</option>
      <option value="cartao_credito">${esc(t("Cartão de crédito"))}</option><option value="cartao_debito">${esc(t("Cartão de débito"))}</option>
    </select>
    <p class="view-hint">${esc(t("A venda entra no Financeiro agora. Quando o vale for usado, a baixa lança só o que faltar pagar."))}</p>`,
    async () => {
      const tipo = document.getElementById("vpTipo").value;
      try {
        const r = await valeApi("vender", {
          forma: document.getElementById("vpForma").value,
          vale: {
            tipo,
            procedure_id: tipo === "procedimento" ? document.getElementById("vpProc").value : null,
            valor: document.getElementById("vpValor").value,
            de_nome: document.getElementById("vpDe").value,
            para_nome: document.getElementById("vpPara").value,
            para_telefone: document.getElementById("vpTel").value,
            mensagem: document.getElementById("vpMsg").value,
            validade: document.getElementById("vpValidade").value,
          },
        });
        closeModal();
        mostrarEmitido(r);
        await desenhar(root);
      } catch (err) {
        toastErro(err);
      }
    },
    null,
    { submitLabel: t("Emitir vale") },
  );
  const tipoEl = document.getElementById("vpTipo");
  const procEl = document.getElementById("vpProc");
  tipoEl.addEventListener("change", () => {
    document.getElementById("vpProcWrap").hidden = tipoEl.value !== "procedimento";
  });
  procEl.addEventListener("change", () => {
    const preco = procEl.selectedOptions[0]?.dataset.preco;
    if (preco) document.getElementById("vpValor").value = preco;
  });
}

function mostrarEmitido(r) {
  const v = r.vale || {};
  const msg = textoWhatsVale({ para_nome: v.para_nome, de_nome: v.de_nome, clinica: painel?.clinica || "", link: r.link });
  openModal(
    t("Vale emitido"),
    `<p><strong>${esc(v.codigo)}</strong> · ${esc(v.tipo === "procedimento" ? v.procedimento_nome : fmt(v.valor))}</p>
     <p class="view-hint">${esc(t("Mande o link para quem vai receber. Na baixa, a recepção digita o código."))}</p>
     <div class="vale-botoes">
       <a class="btn-secondary" target="_blank" rel="noopener" href="${esc(r.link)}">${esc(t("Ver vale"))}</a>
       <a class="btn-primary" target="_blank" rel="noopener" href="${esc(waLink(v.para_telefone, msg))}">${esc(t("Mandar no WhatsApp"))}</a>
     </div>
     ${r.financeiro ? `<p class="view-hint">${esc(t("A venda entrou no Financeiro."))}</p>` : ""}`,
    () => closeModal(),
    null,
    { hideSubmit: true },
  );
}

/* =========================================================
   Baixa do atendimento
========================================================= */

let valeBaixa = null;

export function montarValeBaixa(el, item, valorAtual = () => 0) {
  valeBaixa = null;
  if (!el || !recursoDisponivel("asaas")) return;
  el.innerHTML = `<div class="agenda-baixa-clube agenda-baixa-vale">
    <label for="baixaValeCodigo">${esc(t("Vale-presente (código)"))}</label>
    <div class="vale-link"><input type="text" id="baixaValeCodigo" placeholder="VP-XXXX-XXXX" maxlength="14" autocomplete="off">
    <button type="button" class="btn-secondary btn-sm" id="baixaValeAplicar">${esc(t("Usar vale"))}</button></div>
    <p class="view-hint" id="baixaValeInfo" aria-live="polite"></p></div>`;
  el.hidden = false;
  const info = el.querySelector("#baixaValeInfo");
  el.querySelector("#baixaValeAplicar").addEventListener("click", async () => {
    const codigo = normalizarCodigoVale(el.querySelector("#baixaValeCodigo").value);
    valeBaixa = null;
    if (!codigo) {
      info.textContent = t("Código inválido. Ele tem este formato: VP-XXXX-XXXX.");
      return;
    }
    const valor = Number(valorAtual()) || 0;
    try {
      const r = await valeApi("conferir", { codigo, valor, procedure_id: item?.procedure_id || null });
      valeBaixa = { codigo, agendaId: item?.id || null, clientId: item?.cliente_id || item?.client_id || null, procedureId: item?.procedure_id || null, saldo: r.saldo, tipo: r.tipo, desconto: r.desconto };
      info.textContent = r.tipo === "procedimento"
        ? t("Vale de {proc}: desconta {valor}.", { proc: r.procedimento || t("procedimento"), valor: fmt(r.desconto) })
        : t("Saldo {saldo}: desconta {valor} e sobram {resto}.", { saldo: fmt(r.saldo), valor: fmt(r.desconto), resto: fmt(r.saldo_depois) });
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } catch (err) {
      info.textContent = mensagemDeErro(err);
    }
  });
}

/** Valor depois do vale (prévia; o servidor recalcula ao registrar). */
export function valeNaBaixa(valor) {
  const e = valeBaixa;
  if (!e) return { valor, ativo: false, desconto: 0, texto: "" };
  const desconto = e.tipo === "procedimento" ? Math.min(valor, e.desconto) : Math.min(valor, e.saldo);
  if (!(desconto > 0)) return { valor, ativo: false, desconto: 0, texto: "" };
  return { valor: Math.round((valor - desconto) * 100) / 100, ativo: true, desconto, texto: `${t("vale-presente")} ${e.codigo} ${fmt(desconto)}` };
}

/** Depois de lançar a baixa: gasta o vale (uma vez por atendimento). */
export async function registrarValeNaBaixa(valorAntes) {
  const e = valeBaixa;
  valeBaixa = null;
  if (!e) return "";
  try {
    const r = await valeApi("usar", { codigo: e.codigo, valor: valorAntes, agenda_id: e.agendaId, client_id: e.clientId, procedure_id: e.procedureId });
    return r.desconto > 0 ? ` ${t("Vale-presente usado")}: ${fmt(r.desconto)}${r.saldo > 0 ? ` (${t("saldo")} ${fmt(r.saldo)})` : ""}.` : "";
  } catch (err) {
    return ` ${t("Vale-presente")}: ${mensagemDeErro(err)}`;
  }
}
