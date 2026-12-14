/**
 * Financeiro → A receber: parcelas em aberto, atrasadas e pagas,
 * nova venda parcelada, baixa (lança no Financeiro) e cobrança pelo WhatsApp.
 */
import { avisoConfiguracao, mensagemDeErro } from "../core/errors.js";
import { toast, toastErro } from "../ui/toast.js";
import { dinheiro } from "../utils/formato.js";
import { perguntar } from "../ui/pergunta.js";
import { carregandoHtml, vazioHtml } from "../ui/estados.js";
import { tornarSelectBuscavel } from "../ui/busca-select.js";
import { listClientesForSelect } from "../services/clientes.service.js";
import { getOrganizationProfile } from "../services/organization-profile.service.js";
import { getTodayLocal } from "../services/metrics.service.js";
import { cancelarParcela, criarVendaParcelada, darBaixaParcela, listContasReceber } from "../services/contas-receber.service.js";
import { dividirEmParcelas, linkWhatsappCobranca, resumoReceber, situacaoParcela, textoCobranca } from "../utils/contas-receber.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const brl = (n) => dinheiro(n);
const dataBr = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join("/");

const estado = { lista: [], filtro: "abertas", clinica: "", ligado: false };

export async function initReceberPanel() {
  const panel = document.getElementById("financeiroReceberPanel");
  if (!panel) return;
  if (!estado.ligado) {
    estado.ligado = true;
    ligarEventos(panel);
    prepararForm();
  }
  await carregar();
}

async function carregar() {
  const listaEl = document.getElementById("receberLista");
  if (listaEl) listaEl.innerHTML = carregandoHtml("Carregando parcelas…");
  try {
    const [{ lista, semTabela }, perfil] = await Promise.all([listContasReceber(), estado.clinica ? null : getOrganizationProfile().catch(() => null)]);
    if (perfil?.name) estado.clinica = perfil.name;
    estado.lista = lista;
    if (semTabela) {
      document.getElementById("receberResumo").innerHTML = "";
      listaEl.innerHTML = vazioHtml({ icone: "lista", titulo: "Contas a receber ainda não está ativo", texto: avisoConfiguracao("Contas a receber: falta o script de contas a receber.") });
      return;
    }
    desenhar();
  } catch (e) {
    if (listaEl) listaEl.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(e, "Não foi possível carregar. Tente de novo."))}</p>`;
  }
}

function desenhar() {
  const hoje = getTodayLocal();
  const r = resumoReceber(estado.lista, hoje);
  const resumoEl = document.getElementById("receberResumo");
  resumoEl.innerHTML = `
    <div class="receber-kpi"><span>A vencer</span><strong>${brl(r.aVencer + r.venceHoje)}</strong>${r.venceHoje ? `<small>${brl(r.venceHoje)} vence hoje</small>` : ""}</div>
    <div class="receber-kpi receber-kpi--alerta"><span>Atrasado</span><strong>${brl(r.vencido)}</strong><small>${r.devedores.length} paciente${r.devedores.length === 1 ? "" : "s"}</small></div>
    <div class="receber-kpi"><span>Recebido no mês</span><strong>${brl(r.recebidoMes)}</strong></div>
    <div class="receber-kpi"><span>Inadimplência</span><strong>${String(r.inadimplenciaPct).replace(".", ",")}%</strong><small>do que já venceu</small></div>`;

  const itens = estado.lista
    .map((p) => ({ p, s: situacaoParcela(p, hoje) }))
    .filter(({ s }) =>
      estado.filtro === "pagas" ? s.chave === "paga" : estado.filtro === "vencidas" ? s.chave === "vencida" : ["vencida", "vence_hoje", "a_vencer"].includes(s.chave)
    );
  if (estado.filtro === "pagas") itens.sort((a, b) => String(b.p.pago_em).localeCompare(String(a.p.pago_em)));

  const listaEl = document.getElementById("receberLista");
  if (!itens.length) {
    const textos = {
      abertas: ["Nada em aberto", "Quando vender parcelado ou para pagar depois, cadastre em Nova venda a receber."],
      vencidas: ["Nenhuma parcela atrasada", "Tudo em dia."],
      pagas: ["Nenhuma parcela paga ainda", "As baixas dadas aqui aparecem nesta lista."],
    }[estado.filtro];
    listaEl.innerHTML = vazioHtml({ icone: "check", titulo: textos[0], texto: textos[1], compacto: true });
    return;
  }
  listaEl.innerHTML = itens.map(({ p, s }) => linhaParcela(p, s)).join("");
}

function linhaParcela(p, s) {
  const parcela = p.parcelas_total > 1 ? ` · ${p.parcela_num}/${p.parcelas_total}` : "";
  const aberta = s.chave !== "paga" && s.chave !== "cancelada";
  const detalhe = s.chave === "paga"
    ? `Paga em ${dataBr(p.pago_em)}${p.forma_pagamento ? ` · ${esc(p.forma_pagamento)}` : ""}`
    : `Vence ${dataBr(p.vencimento)} · ${esc(s.texto)}`;
  return `<div class="receber-item receber-item--${s.chave}" data-id="${esc(p.id)}">
    <div class="receber-item-info">
      <strong>${esc(p.cliente_nome || "Sem paciente")}</strong>
      <span>${esc(p.descricao)}${parcela}</span>
      <small>${detalhe}</small>
    </div>
    <div class="receber-item-valor">${brl(s.chave === "paga" ? p.valor_pago ?? p.valor : p.valor)}</div>
    ${aberta ? `<div class="receber-item-acoes">
      <button type="button" class="btn-primary btn-sm" data-acao="baixa">Recebi</button>
      ${s.chave === "vencida" && p.client_id ? `<button type="button" class="btn-secondary btn-sm" data-acao="cobrar">Cobrar</button>` : ""}
      <button type="button" class="btn-secondary btn-sm" data-acao="cancelar" title="A venda foi desfeita">Cancelar</button>
    </div>` : ""}
  </div>`;
}

function ligarEventos(panel) {
  panel.querySelectorAll(".receber-filtro").forEach((b) =>
    b.addEventListener("click", () => {
      estado.filtro = b.dataset.filtro;
      panel.querySelectorAll(".receber-filtro").forEach((x) => x.classList.toggle("is-active", x === b));
      desenhar();
    })
  );
  document.getElementById("receberLista")?.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button[data-acao]");
    if (!btn) return;
    const id = btn.closest(".receber-item")?.dataset.id;
    const p = estado.lista.find((x) => x.id === id);
    if (!p) return;
    if (btn.dataset.acao === "baixa") return baixa(p, btn);
    if (btn.dataset.acao === "cobrar") return cobrar(p);
    if (btn.dataset.acao === "cancelar") return cancelar(p, btn);
  });
}

async function baixa(p, btn) {
  const forma = await perguntar({
    titulo: `Receber ${brl(p.valor)}`,
    texto: `${p.cliente_nome || "Sem paciente"} · ${p.descricao}. Como foi pago? A entrada vai para o Financeiro com a data de hoje.`,
    opcoes: [
      { valor: "pix", rotulo: "Pix", principal: true },
      { valor: "dinheiro", rotulo: "Dinheiro" },
      { valor: "cartao_debito", rotulo: "Cartão de débito" },
      { valor: "cartao_credito", rotulo: "Cartão de crédito" },
      { valor: null, rotulo: "Voltar" },
    ],
  });
  if (!forma) return;
  btn.disabled = true;
  try {
    const r = await darBaixaParcela(p.id, { forma });
    toast(r?.ja_pago ? "Essa parcela já estava paga." : "Recebido. Entrada lançada no Financeiro.", "success");
    await carregar();
  } catch (e) {
    toastErro(e, "Não foi possível dar baixa.", "error");
    btn.disabled = false;
  }
}

function cobrar(p) {
  const hoje = getTodayLocal();
  const vencidas = estado.lista.filter((x) => x.client_id === p.client_id && situacaoParcela(x, hoje).chave === "vencida");
  const texto = textoCobranca({ nome: p.cliente_nome, clinica: estado.clinica, parcelas: vencidas });
  const link = linkWhatsappCobranca(p.cliente_tel, texto);
  if (!link) {
    navigator.clipboard?.writeText(texto).catch(() => {});
    toast("A paciente não tem celular cadastrado. Copiei a mensagem para você colar.", "info", 5000);
    return;
  }
  window.open(link, "_blank", "noopener");
}

async function cancelar(p, btn) {
  const ok = await perguntar({
    titulo: "Cancelar esta parcela?",
    texto: "Use quando a venda foi desfeita ou o valor foi perdoado. Ela sai do que falta receber e não entra no Financeiro.",
    opcoes: [
      { valor: "sim", rotulo: "Cancelar parcela" },
      { valor: null, rotulo: "Voltar", principal: true },
    ],
  });
  if (ok !== "sim") return;
  btn.disabled = true;
  try {
    await cancelarParcela(p.id);
    await carregar();
  } catch (e) {
    toastErro(e, "Não foi possível cancelar.", "error");
    btn.disabled = false;
  }
}

async function prepararForm() {
  const form = document.getElementById("receberForm");
  const sel = document.getElementById("receberCliente");
  const venc = document.getElementById("receberVencimento");
  if (!form || !sel) return;
  if (venc && !venc.value) venc.value = getTodayLocal();
  try {
    const clientes = await listClientesForSelect();
    sel.insertAdjacentHTML("beforeend", (clientes || []).map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join(""));
    tornarSelectBuscavel(sel, { placeholder: "Digite o nome ou telefone…" });
  } catch {
    /* sem lista de pacientes: dá para salvar sem paciente */
  }
  const previa = () => {
    const el = document.getElementById("receberPrevia");
    try {
      const partes = dividirEmParcelas({
        total: document.getElementById("receberTotal").value,
        parcelas: document.getElementById("receberParcelas").value,
        primeiroVencimento: venc.value,
      });
      el.textContent = partes.length === 1
        ? `1 pagamento de ${brl(partes[0].valor)} em ${dataBr(partes[0].vencimento)}.`
        : `${partes.length}x: ${partes[0].valor !== partes[1].valor ? `1ª de ${brl(partes[0].valor)} e as outras de ${brl(partes[1].valor)}` : `${brl(partes[0].valor)} cada`}, de ${dataBr(partes[0].vencimento)} a ${dataBr(partes.at(-1).vencimento)}.`;
    } catch {
      el.textContent = "";
    }
  };
  form.addEventListener("input", previa);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const criadas = await criarVendaParcelada({
        clientId: sel.value,
        descricao: document.getElementById("receberDescricao").value,
        total: document.getElementById("receberTotal").value,
        parcelas: document.getElementById("receberParcelas").value,
        primeiroVencimento: venc.value,
      });
      toast(criadas.length === 1 ? "Conta a receber salva." : `${criadas.length} parcelas salvas.`, "success");
      form.reset();
      venc.value = getTodayLocal();
      document.getElementById("receberPrevia").textContent = "";
      document.getElementById("receberNovaCard").open = false;
      await carregar();
    } catch (e) {
      toastErro(e, "Não foi possível salvar.", "error");
    } finally {
      btn.disabled = false;
    }
  });
}
