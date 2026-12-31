/**
 * Estoque — entrada por OCR, importar nota, entrada manual.
 * Canon: referência inteligente; OCR sugere, não decide; entrada facilitada.
 */

import { avisoConfiguracao, mensagemDeErro } from "../core/errors.js";
import { lerNota, parseTextoNota } from "../services/ocr.service.js"
import { abrirListaDePrecos } from "./estoque-lista-precos.js"
import { conferirNomesAntesDeSalvar, montarPendenciasEstoque } from "./estoque-pendencias.js"
import { listEntradas, createEntrada, getResumoPorProduto, getAcuraciaEstoque, registrarConsumoReal, getProdutosProximosVencer, getProcedimentosQueUsamProduto, getLotesComSaldo, registrarPerda, registrarInventario, conferirMargemDasEntradas } from "../services/estoque-entradas.service.js"
import { buscarNotaPorChave, gravarNota } from "../services/estoque-notas.service.js"
import { arquivoParaLeitura, lerLinhasRevisao, ligarLinhasRevisao, linhasRevisaoHtml, oferecerContaAPagar, prepararItens, resolverEmbalagens, tipoDoArquivo } from "./estoque-nota.js"
import { descreverNotaAnterior, lerErroNota } from "../utils/nota-estoque.js"
import { perguntar } from "../ui/pergunta.js"
import { normalizeParsedNota, parseNfeXml } from "../utils/ocr-nota.js"
import { rascunhoParaRevisar, podeConfirmarEntrada } from "../utils/ocr-revisar.js"
import { analisarEstoque } from "../services/estoque.service.js"
import { supabase } from "../core/supabase.js"
import { getActiveOrg } from "../core/org.js"
import { toast, toastErro } from "../ui/toast.js"
import { openModal, closeModal } from "../ui/modal.js"
import { opcoesProdutoEstoqueHtml, ligarBuscaProdutos } from "../ui/produto-estoque-select.js"
import { createAvaliacao } from "../services/produto-avaliacoes.service.js"
import { listProdutosCatalogo, upsertProdutoCatalogo, uploadProdutoImagem, resolveProdutoImagemUrl } from "../services/estoque-produtos.service.js"
import { alertaValidade, montarRevenda } from "../utils/estoque-revenda.js"
import { alertaMinimo, capitalEstoque } from "../utils/estoque-lotes.js"
import { getOrganizationProfile } from "../services/organization-profile.service.js"
import { fileFromClipboardEvent } from "../utils/cliente-cadastro.js"
import { bindGestaoAbas } from "../utils/gestao-abas.js"
import { normalizePosse, labelPosse, eRepresentacao } from "../utils/produto-posse.js"
import { vazioHtml, semResultadoHtml } from "../ui/estados.js"
import { t } from "../i18n/index.js"
import { data as fmtData } from "../utils/formato.js"

let posseFiltro = "todos"

function catalogoPorNome(catalogo) {
  return Object.fromEntries((catalogo || []).map((p) => [String(p.nome || "").trim().toLowerCase(), p]))
}

function posseDoCatalogo(byNome, nome) {
  const p = byNome[String(nome || "").trim().toLowerCase()]
  return normalizePosse(p?.posse)
}

let showEstoqueAba = () => {}

let canalVenda = { vende_para_cliente: true, vende_para_profissional: false }

export async function init() {
  const abas = document.getElementById("estoqueAbas")
  showEstoqueAba = bindGestaoAbas(abas, "estoque_open_tab", "saldo")
  bindUI()
  preencherVazios()
  const profile = await getOrganizationProfile().catch(() => null)
  canalVenda = {
    vende_para_cliente: profile?.vende_para_cliente !== false,
    vende_para_profissional: profile?.vende_para_profissional === true,
  }
  await renderCatalogo()
  await renderRevenda()
  await renderList()
  await renderResumo()
  await renderLotes()
  await renderProximosVencer()
  await renderAcuracia()
  await renderPendencias()
}

/** Telas vazias do estoque (padrão de js/ui/estados.js), sempre com o próximo passo. */
function preencherVazios() {
  const vazios = {
    estoqueResumoEmpty: { icone: "caixa", titulo: t("Nada no saldo ainda"), texto: t("Cadastre o produto e registre a caixa que chegou para ver quanto tem."), acao: { rotulo: t("Cadastrar primeiro produto"), alvo: "btnEstoqueCadastrarProduto" } },
    estoqueCatalogoEmpty: { icone: "caixa", titulo: t("Nenhum produto cadastrado"), texto: t("O catálogo guarda nome, foto e preço de cada produto que a clínica usa ou vende."), acao: { rotulo: t("Cadastrar primeiro produto"), alvo: "btnEstoqueCadastrarProduto" } },
    estoqueEmpty: { icone: "caixa", titulo: t("Nenhuma entrada ainda"), texto: t("Registre aqui quando a caixa de produto chegar na clínica."), acao: { rotulo: t("Registrar primeira entrada"), alvo: "btnEstoqueEntradaManual" } },
  }
  for (const [id, opcoes] of Object.entries(vazios)) {
    const el = document.getElementById(id)
    if (el) el.innerHTML = vazioHtml(opcoes)
  }
}

/** Pendências do estoque (produtos parecidos e validade/lote faltando). */
async function renderPendencias() {
  await montarPendenciasEstoque(document.getElementById("estoquePendencias"), {
    aoMudar: async () => {
      await renderCatalogo()
      await renderResumo()
      await renderLotes()
      await renderProximosVencer()
    },
  })
}

function bindUI() {
  const btnOCR = document.getElementById("btnEstoqueEntradaOCR")
  const btnColar = document.getElementById("btnEstoqueColarTexto")
  const btnImportar = document.getElementById("btnEstoqueImportarNota")
  const btnManual = document.getElementById("btnEstoqueEntradaManual")
  const btnCatalogo = document.getElementById("btnEstoqueCadastrarProduto")

  if (btnOCR) btnOCR.onclick = () => openEntradaOCR()
  if (btnColar) btnColar.onclick = () => openColarTextoNota()
  if (btnImportar) {
    btnImportar.disabled = false
    btnImportar.removeAttribute("title")
    btnImportar.onclick = () => openEntradaXml()
  }
  if (btnManual) btnManual.onclick = () => openEntradaManual()
  if (btnCatalogo) btnCatalogo.onclick = () => {
    showEstoqueAba("portfolio")
    openCadastroProduto()
  }
  const btnLista = document.getElementById("btnEstoqueListaPrecos")
  if (btnLista) btnLista.onclick = () => abrirListaDePrecos({
    depois: async () => {
      await renderCatalogo()
      await renderRevenda()
      await renderResumo()
      await renderPendencias()
    },
  })
  const btnIrEntrada = document.getElementById("btnEstoqueIrEntrada")
  if (btnIrEntrada) btnIrEntrada.onclick = () => showEstoqueAba("entrada")
  const busca = document.getElementById("estoqueBusca")
  if (busca && !busca.dataset.bound) {
    busca.dataset.bound = "1"
    busca.addEventListener("input", () => filtrarEstoque(busca.value))
  }
  document.querySelectorAll("[data-estoque-posse-filtro]").forEach((btn) => {
    if (btn.dataset.bound) return
    btn.dataset.bound = "1"
    btn.addEventListener("click", () => {
      posseFiltro = btn.getAttribute("data-estoque-posse-filtro") || "todos"
      document.querySelectorAll("[data-estoque-posse-filtro]").forEach((b) => {
        const on = b.getAttribute("data-estoque-posse-filtro") === posseFiltro
        b.classList.toggle("is-active", on)
        b.setAttribute("aria-pressed", String(on))
      })
      filtrarEstoque(document.getElementById("estoqueBusca")?.value)
    })
  })

  const periodoAcuracia = document.getElementById("estoqueAcuraciaPeriodo")
  if (periodoAcuracia) periodoAcuracia.addEventListener("change", () => renderAcuracia())
  const btnRegistrarReal = document.getElementById("btnEstoqueRegistrarReal")
  if (btnRegistrarReal) btnRegistrarReal.addEventListener("click", () => openModalRegistrarConsumoReal())
  const btnPerda = document.getElementById("btnEstoquePerda")
  if (btnPerda) btnPerda.addEventListener("click", () => openModalPerda())
  const btnInv = document.getElementById("btnEstoqueInventario")
  if (btnInv) btnInv.addEventListener("click", () => openModalInventario())

  const btnAnalisar = document.getElementById("btnAnalisarEstoque")
  const resultadoEstoque = document.getElementById("resultadoEstoque")
  if (btnAnalisar && resultadoEstoque) {
    btnAnalisar.onclick = async () => {
      try {
        const resumo = await getResumoPorProduto()
        resultadoEstoque.textContent = "Analisando…"
        resultadoEstoque.classList.remove("hidden")
        const res = await analisarEstoque({ estoque: resumo, consumo: [] })
        resultadoEstoque.textContent = res.content ?? res.message ?? JSON.stringify(res)
        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
          try {
            await supabase.from("sugestoes_estoque").insert({
              user_id: user.id,
              org_id: getActiveOrg() || null,
              sugestao: resultadoEstoque.textContent,
              prioridade: "alta"
            })
          } catch (_) {}
        }
      } catch (err) {
        console.error("[ESTOQUE analisar]", err)
        toast("Erro ao analisar")
        resultadoEstoque.textContent = mensagemDeErro(err, "Não foi possível concluir. Tente novamente.")
        resultadoEstoque.classList.remove("hidden")
      }
    }
  }
}

function filtrarEstoque(q) {
  const n = String(q || "").trim().toLowerCase()
  document.querySelectorAll("[data-estoque-nome]").forEach((el) => {
    const okNome = !n || String(el.getAttribute("data-estoque-nome") || "").includes(n)
    const posse = el.getAttribute("data-estoque-posse") || "clinica"
    const okPosse = posseFiltro === "todos" || posse === posseFiltro
    el.classList.toggle("hidden", !(okNome && okPosse))
  })
  avisarSemResultado(String(q || "").trim())
}

/** Em cada lista que tem produto mas a busca/filtro escondeu todos: "Nenhum resultado" + limpar. */
function avisarSemResultado(termo) {
  const listas = new Set()
  document.querySelectorAll("[data-estoque-nome]").forEach((el) => el.parentElement && listas.add(el.parentElement))
  const limpar = []
  if (termo) limpar.push("estoqueBusca")
  if (posseFiltro !== "todos") limpar.push("estoquePosseTodos")
  for (const lista of listas) {
    const algumVisivel = [...lista.querySelectorAll(":scope > [data-estoque-nome]")].some((el) => !el.classList.contains("hidden"))
    let aviso = lista.querySelector(":scope > .estoque-sem-resultado")
    if (algumVisivel || !limpar.length) {
      aviso?.remove()
      continue
    }
    if (!aviso) {
      aviso = document.createElement("div")
      aviso.className = "estoque-sem-resultado"
      lista.appendChild(aviso)
    }
    aviso.innerHTML = semResultadoHtml({
      termo,
      limpar,
      rotuloLimpar: limpar.length > 1 ? t("Limpar busca e filtro") : undefined,
      cadastrar: lista.id === "estoqueCatalogoList" ? { alvo: "btnEstoqueCadastrarProduto", campo: "estoqueCatNome" } : null,
      compacto: true,
    })
  }
}

async function renderCatalogo() {
  const listEl = document.getElementById("estoqueCatalogoList")
  const emptyEl = document.getElementById("estoqueCatalogoEmpty")
  const hintEl = document.getElementById("estoquePortfolioSqlHint")
  if (!listEl) return
  try {
    const [items, resumo] = await Promise.all([
      listProdutosCatalogo(),
      getResumoPorProduto().catch(() => []),
    ])
    const saldoPorNome = {}
    for (const r of resumo) {
      const n = String(r.produto_nome || "").trim().toLowerCase()
      if (n) saldoPorNome[n] = r.saldo_estimado
    }
    if (hintEl) hintEl.classList.add("hidden")
    if (!items.length) {
      listEl.innerHTML = ""
      if (emptyEl) emptyEl.classList.remove("hidden")
      return
    }
    if (emptyEl) emptyEl.classList.add("hidden")
    const cards = await Promise.all(items.map(async (p) => {
      const alerta = alertaValidade(p.validade_referencia)
      const badge = alerta ? `<span class="estoque-validade-badge estoque-validade-badge--${alerta.nivel}">${escapeHtml(alerta.label)}</span>` : ""
      const posse = normalizePosse(p.posse)
      const posseBadge = `<span class="estoque-posse-badge estoque-posse-badge--${posse}">${escapeHtml(labelPosse(posse))}${eRepresentacao(posse) && p.marca_representada ? " · " + escapeHtml(p.marca_representada) : ""}</span>`
      const validade = p.validade_referencia
        ? fmtData(new Date(p.validade_referencia + "T12:00:00"))
        : "—"
      const precoPro = canalVenda.vende_para_profissional
        ? `<span>Profissional: ${fmtBrl(p.preco_profissional)}</span>`
        : ""
      const precoCli = canalVenda.vende_para_cliente !== false
        ? `<span>Cliente: ${fmtBrl(p.preco_cliente)}</span>`
        : ""
      const img = await resolveProdutoImagemUrl(p.imagem_url)
      const saldo = saldoPorNome[String(p.nome || "").trim().toLowerCase()]
      const saldoTxt = saldo != null ? `<p class="estoque-catalogo-meta">Em estoque (estimado): ${Number(saldo).toFixed(2)}</p>` : ""
      return `
        <div class="estoque-catalogo-card" data-estoque-nome="${escapeAttr(String(p.nome || "").toLowerCase())}" data-estoque-posse="${escapeAttr(posse)}">
          <div class="estoque-catalogo-main">
            ${produtoThumb(img, p.nome)}
            <div class="estoque-catalogo-body">
              <div class="estoque-catalogo-head">
                <strong>${escapeHtml(p.nome)}</strong>
                ${badge}
                ${posseBadge}
              </div>
              <div class="estoque-catalogo-precos">
                <span>Pago: ${fmtBrl(p.custo_pago)}</span>
                ${precoPro}
                ${precoCli}
                <span>Frete típico: ${fmtBrl(p.frete_padrao)}</span>
              </div>
              <p class="estoque-catalogo-meta">Validade ref.: ${validade}</p>
              ${saldoTxt}
            </div>
          </div>
          <button type="button" class="btn-secondary estoque-btn-editar-produto" data-id="${escapeAttr(p.id)}">Editar</button>
        </div>
      `
    }))
    listEl.innerHTML = cards.join("")
    listEl.querySelectorAll(".estoque-btn-editar-produto").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-id")
        const row = items.find((x) => String(x.id) === String(id))
        if (row) openCadastroProduto(row)
      })
    })
    filtrarEstoque(document.getElementById("estoqueBusca")?.value)
  } catch (err) {
    const msg = String(err?.message || "")
    if (/portfolio-colar|estoque_produtos|does not exist/i.test(msg)) {
      if (hintEl) hintEl.classList.remove("hidden")
    }
    listEl.innerHTML = ""
    if (emptyEl) emptyEl.classList.remove("hidden")
  }
}

async function renderRevenda() {
  const tableEl = document.getElementById("estoqueRevendaTabela")
  const chartEl = document.getElementById("estoqueRevendaGrafico")
  if (!tableEl || !chartEl) return
  try {
    const [catalogo, resumo] = await Promise.all([
      listProdutosCatalogo().catch(() => []),
      getResumoPorProduto().catch(() => []),
    ])
    const consumoPorNome = {}
    const custoMedioPorNome = {}
    for (const r of resumo) {
      const n = (r.produto_nome || "").trim()
      if (!n) continue
      consumoPorNome[n] = Number(r.consumo_qty) || 0
      if (r.custo_medio != null) custoMedioPorNome[n] = Number(r.custo_medio)
    }
    const rows = montarRevenda({ catalogo, consumoPorNome, custoMedioPorNome })
    const revendaCard = document.getElementById("estoqueRevendaCard")
    if (!rows.length) {
      revendaCard?.classList.add("hidden")
      tableEl.innerHTML = ""
      chartEl.innerHTML = ""
      return
    }
    revendaCard?.classList.remove("hidden")
    tableEl.innerHTML = `
      <table class="estoque-acuracia-table estoque-revenda-table">
        <thead>
          <tr>
            <th>Produto</th>
            <th>Saídas</th>
            <th>Lucro nas saídas</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r) => {
            const cat = catalogo.find((p) => String(p.nome || "").toLowerCase() === String(r.produto_nome).toLowerCase())
            return `
            <tr>
              <td class="estoque-td-produto">${produtoThumb(cat?.imagem_url, r.produto_nome)}<span>${escapeHtml(r.produto_nome)}</span></td>
              <td>${Number(r.saida).toFixed(2)}</td>
              <td>${fmtBrl(r.lucro_estimado_saida)}</td>
            </tr>
          `
          }).join("")}
        </tbody>
      </table>
    `
    const max = Math.max(...rows.map((r) => r.saida), 0.01)
    chartEl.innerHTML = rows.slice(0, 8).map((r) => {
      const pct = Math.max(4, (r.saida / max) * 100)
      return `
        <div class="estoque-revenda-bar-row">
          <span class="estoque-revenda-bar-name">${escapeHtml(r.produto_nome)}</span>
          <div class="estoque-revenda-bar-track"><div class="estoque-revenda-bar-fill" style="width:${pct}%"></div></div>
          <span class="estoque-revenda-bar-qty">${Number(r.saida).toFixed(1)}</span>
        </div>
      `
    }).join("")
  } catch (err) {
    tableEl.innerHTML = `<p class="estoque-acuracia-erro">${escapeHtml(mensagemDeErro(err, "Erro ao montar revenda."))}</p>`
    chartEl.innerHTML = ""
  }
}

function fmtBrl(v) {
  if (v == null || v === "" || Number.isNaN(Number(v))) return "—"
  return `R$ ${Number(v).toFixed(2).replace(".", ",")}`
}

function produtoThumb(url, nome) {
  if (!url) return `<span class="estoque-produto-thumb estoque-produto-thumb--empty" aria-hidden="true"></span>`
  return `<img class="estoque-produto-thumb" src="${escapeAttr(url)}" alt="${escapeAttr(nome || "")}">`
}

async function renderList() {
  const listEl = document.getElementById("listaEstoqueEntradas")
  const emptyEl = document.getElementById("estoqueEmpty")
  if (!listEl) return

  try {
    const [items, catalogo] = await Promise.all([listEntradas(50), listProdutosCatalogo().catch(() => [])])
    if (items.length === 0) {
      listEl.innerHTML = ""
      if (emptyEl) emptyEl.classList.remove("hidden")
      return
    }
    if (emptyEl) emptyEl.classList.add("hidden")
    const byNome = catalogoPorNome(catalogo)
    listEl.innerHTML = items.map((e) => {
      const data = e.data_entrada ? fmtData(new Date(e.data_entrada)) : "—"
      const total = e.valor_total != null ? `R$ ${Number(e.valor_total).toFixed(2)}` : "—"
      const origem = e.origem === "ocr" ? "Nota fiscal" : e.origem === "xml" ? "XML" : "Manual"
      const posse = posseDoCatalogo(byNome, e.produto_nome)
      return `
        <div class="estoque-entrada-card" data-estoque-nome="${escapeAttr(String(e.produto_nome || "").toLowerCase())}" data-estoque-posse="${escapeAttr(posse)}">
          <span class="estoque-entrada-produto">${escapeHtml(e.produto_nome || "")}</span>
          <span class="estoque-entrada-qty">${Number(e.quantidade)}</span>
          <span class="estoque-entrada-total">${total}</span>
          <span class="estoque-entrada-fornecedor">${escapeHtml(e.fornecedor || "—")}</span>
          <span class="estoque-entrada-data">${data}</span>
          <span class="estoque-entrada-origem">${origem}</span>
        </div>
      `
    }).join("")
    filtrarEstoque(document.getElementById("estoqueBusca")?.value)
  } catch (err) {
    console.error("[ESTOQUE]", err)
    toastErro(err, "Erro ao carregar entradas.")
    listEl.innerHTML = ""
    if (emptyEl) emptyEl.classList.remove("hidden")
  }
}

async function renderProximosVencer() {
  const wrap = document.getElementById("estoqueProximosVencerWrap")
  const listEl = document.getElementById("estoqueProximosVencerList")
  if (!wrap || !listEl) return

  try {
    const itens = await getProdutosProximosVencer()
    if (itens.length === 0) {
      wrap.classList.add("hidden")
      listEl.innerHTML = ""
      return
    }
    wrap.classList.remove("hidden")
    const catalogo = await listProdutosCatalogo().catch(() => [])
    const byNome = catalogoPorNome(catalogo)
    const html = await Promise.all(
      itens.map(async (r) => {
        const alerta = alertaValidade(r.data_validade)
        const dataFormatada = r.data_validade ? fmtData(new Date(r.data_validade + "T12:00:00")) : "—"
        const procs = await getProcedimentosQueUsamProduto(r.produto_nome)
        const procsText = procs.length > 0
          ? `Procedimentos que usam: ${procs.map((p) => p.procedure_name).join(", ")}. <span class="estoque-proximos-vencer-campanha">Use para campanhas.</span>`
          : "<span class=\"estoque-proximos-vencer-sem-proc\">Nenhum procedimento vinculado ao nome deste produto.</span>"
        const cls = alerta?.nivel === "vencido" ? "estoque-proximos-vencer-item estoque-validade-vencido" : "estoque-proximos-vencer-item"
        const badge = alerta ? `<span class="estoque-validade-badge estoque-validade-badge--${alerta.nivel}">${escapeHtml(alerta.label)}</span>` : ""
        const posse = posseDoCatalogo(byNome, r.produto_nome)
        return `
          <div class="${cls}" data-estoque-nome="${escapeAttr(String(r.produto_nome || "").toLowerCase())}" data-estoque-posse="${escapeAttr(posse)}">
            <span class="estoque-proximos-vencer-produto">${escapeHtml(r.produto_nome)} ${badge}</span>
            <span class="estoque-proximos-vencer-validade">Vence: ${dataFormatada}</span>
            ${r.quantidade ? `<span class="estoque-proximos-vencer-qty">${r.quantidade} un.</span>` : ""}
            ${r.lote ? `<span class="estoque-proximos-vencer-lote">Lote ${escapeHtml(r.lote)}</span>` : ""}
            <p class="estoque-proximos-vencer-procs">${procsText}</p>
          </div>
        `
      })
    )
    listEl.innerHTML = html.join("")
    filtrarEstoque(document.getElementById("estoqueBusca")?.value)
  } catch (e) {
    console.warn("[ESTOQUE] Próximos a vencer:", e)
    wrap.classList.add("hidden")
    listEl.innerHTML = ""
  }
}

async function renderResumo() {
  const wrap = document.getElementById("estoqueResumoWrap")
  const el = document.getElementById("estoqueResumo")
  if (!el) return

  try {
    const resumo = await getResumoPorProduto()
    const emptyEl = document.getElementById("estoqueResumoEmpty")
    if (resumo.length === 0) {
      wrap?.classList.remove("hidden")
      el.innerHTML = ""
      emptyEl?.classList.remove("hidden")
      return
    }
    emptyEl?.classList.add("hidden")
    const catalogo = await listProdutosCatalogo().catch(() => [])
    const byNome = catalogoPorNome(catalogo)
    wrap?.classList.remove("hidden")
    const rankAlerta = (r) => {
      const a = alertaMinimo(r.saldo_estimado, r.minimo)
      if (a?.nivel === "abaixo") return 0
      if (a) return 1
      return 2
    }
    const ordered = [...resumo].sort((a, b) => rankAlerta(a) - rankAlerta(b) || String(a.produto_nome || "").localeCompare(String(b.produto_nome || ""), "pt"))
    el.innerHTML = ordered.map((r) => {
      const saldo = Number(r.saldo_estimado).toFixed(2)
      const prod = escapeHtml(r.produto_nome)
      const cat = byNome[String(r.produto_nome || "").trim().toLowerCase()]
      const posse = normalizePosse(cat?.posse)
      const posseTxt = `<span class="estoque-posse-badge estoque-posse-badge--${posse}">${escapeHtml(labelPosse(posse))}</span>`
      const semSaldo = Number(r.entrada_qty) === 0 ? `<span class="estoque-resumo-portfolio">Só no cadastro</span>` : ""
      const minAlert = alertaMinimo(r.saldo_estimado, r.minimo)
      const minTxt = minAlert ? `<span class="estoque-validade-badge estoque-validade-badge--${minAlert.nivel === "abaixo" ? "vencido" : "menos_1_ano"}">${escapeHtml(minAlert.label)}</span>` : (r.minimo != null && Number(r.minimo) > 0 ? `<span class="view-hint">Mínimo ${Number(r.minimo)}</span>` : "")
      return `
        <div class="estoque-resumo-card" data-estoque-nome="${escapeAttr(String(r.produto_nome || "").toLowerCase())}" data-estoque-posse="${escapeAttr(posse)}">
          ${produtoThumb(cat?.imagem_url, r.produto_nome)}
          <span class="estoque-resumo-produto">${prod} ${posseTxt} ${minTxt} ${semSaldo}</span>
          <span class="estoque-resumo-saldo">${saldo}</span>
          <button type="button" class="estoque-btn-avaliar" data-produto="${escapeAttr(r.produto_nome)}" title="Avaliar este produto (nota e comentário)">Avaliar</button>
        </div>
      `
    }).join("")
    document.querySelectorAll(".estoque-btn-avaliar").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nome = btn.getAttribute("data-produto") || ""
        openModalAvaliarProduto(nome)
      })
    })
    filtrarEstoque(document.getElementById("estoqueBusca")?.value)
  } catch (err) {
    wrap?.classList.remove("hidden")
    el.innerHTML = ""
    document.getElementById("estoqueResumoEmpty")?.classList.remove("hidden")
  }
}

async function renderLotes() {
  const listEl = document.getElementById("estoqueLotesList")
  const capEl = document.getElementById("estoqueCapitalHint")
  if (!listEl) return
  try {
    const [lotes, resumo, catalogo] = await Promise.all([
      getLotesComSaldo(),
      getResumoPorProduto(),
      listProdutosCatalogo().catch(() => []),
    ])
    const byNome = catalogoPorNome(catalogo)
    const linhasClin = []
    const linhasRep = []
    for (const r of resumo || []) {
      const linha = { saldo: r.saldo_estimado, custo_medio: r.custo_medio, minimo: r.minimo }
      if (eRepresentacao(posseDoCatalogo(byNome, r.produto_nome))) linhasRep.push(linha)
      else linhasClin.push(linha)
    }
    const cap = capitalEstoque(linhasClin)
    const capRep = capitalEstoque(linhasRep)
    if (capEl) {
      const inv = cap.investido != null ? `Capital da clínica (saldo × custo médio): R$ ${Number(cap.investido).toFixed(2)}.` : "Capital da clínica: não informado (falta custo médio)."
      const extra =
        cap.acimaMinimo == null
          ? " Acima do mínimo só aparece se você informar o piso no cadastro."
          : ` Acima do mínimo: R$ ${Number(cap.acimaMinimo).toFixed(2)}.`
      const repTxt = capRep.investido != null
        ? ` Representação (não mistura com o capital da casa): R$ ${Number(capRep.investido).toFixed(2)}.`
        : ""
      capEl.textContent = inv + extra + repTxt
    }
    const comSaldo = (lotes || []).filter((l) => Number(l.saldo) > 0)
    if (!comSaldo.length) {
      listEl.innerHTML = vazioHtml({ icone: "caixa", titulo: t("Nenhum lote com saldo"), texto: t("Registre a caixa que chegou com lote e validade; o app usa primeiro o que vence antes."), acao: { rotulo: t("Registrar o que chegou"), alvo: "btnEstoqueIrEntrada" }, compacto: true })
      return
    }
    listEl.innerHTML = comSaldo
      .map((l) => {
        const validade = l.data_validade ? fmtData(new Date(l.data_validade + "T12:00:00")) : "sem validade"
        const loteLabel = l.lote === "sem_lote" ? "sem lote" : `lote ${l.lote}`
        const posse = posseDoCatalogo(byNome, l.produto_nome)
        return `<div class="estoque-resumo-card" data-estoque-nome="${escapeAttr(String(l.produto_nome || "").toLowerCase())}" data-estoque-posse="${escapeAttr(posse)}">
          <span class="estoque-resumo-produto">${escapeHtml(l.produto_nome)}</span>
          <span class="estoque-resumo-saldo">${Number(l.saldo).toFixed(2)} un. · ${escapeHtml(loteLabel)} · vence ${escapeHtml(validade)}</span>
        </div>`
      })
      .join("")
    filtrarEstoque(document.getElementById("estoqueBusca")?.value)
  } catch (err) {
    listEl.innerHTML = `<p class="view-hint">${escapeHtml(mensagemDeErro(err, "Não carregou os lotes."))}</p>`
  }
}

/** Produto do estoque escolhido numa lista com busca (sem digitar o nome à mão). */
function selectProdutoHtml(id, resumo) {
  return `<select id="${id}">${opcoesProdutoEstoqueHtml(resumo)}</select>`
}

function openModalPerda() {
  getResumoPorProduto().then((resumo) => {
    openModal(
      "Registrar perda",
      `
      <p class="form-hint">Quebra, vencido ou descarte. Não trava atendimento. Entra como ajuste no consumo, não muda preço.</p>
      <label for="estoquePerdaProduto">Produto</label>
      ${selectProdutoHtml("estoquePerdaProduto", resumo)}
      <label for="estoquePerdaQty">Quantidade perdida</label>
      <input type="number" id="estoquePerdaQty" step="0.01" min="0.01" required>
      <label for="estoquePerdaLote">Lote (opcional)</label>
      <input type="text" id="estoquePerdaLote" placeholder="Se souber o lote">
      <label for="estoquePerdaMotivo">Motivo (opcional)</label>
      <input type="text" id="estoquePerdaMotivo" placeholder="Ex.: vencido, quebrou">
      `,
      async () => {
        const produto = document.getElementById("estoquePerdaProduto")?.value?.trim()
        const qty = parseFloat(document.getElementById("estoquePerdaQty")?.value)
        if (!produto) {
          toast("Escolha o produto do estoque.")
          return
        }
        try {
          await registrarPerda({
            produto_nome: produto,
            quantidade: qty,
            lote: document.getElementById("estoquePerdaLote")?.value,
            motivo: document.getElementById("estoquePerdaMotivo")?.value || "perda",
          })
          toast("Perda registrada. Atendimento segue normal.")
          closeModal()
          await renderResumo()
          await renderLotes()
        } catch (e) {
          toastErro(e, "Não registrou a perda.")
        }
      }
    )
    ligarBuscaProdutos(document.getElementById("estoquePerdaProduto"))
  }).catch((e) => toastErro(e, "Abra o estoque de novo."))
}

function openModalInventario() {
  getResumoPorProduto().then((resumo) => {
    openModal(
      "Conferir inventário",
      `
      <p class="form-hint">Compare o saldo estimado com o que você contou. Se faltou, grava ajuste. Se sobrou, use Entrada — o sistema não inventa estoque. Não trava atendimento.</p>
      <label for="estoqueInvProduto">Produto</label>
      ${selectProdutoHtml("estoqueInvProduto", resumo)}
      <label for="estoqueInvContado">Quantidade contada</label>
      <input type="number" id="estoqueInvContado" step="0.01" min="0" required>
      <label for="estoqueInvLote">Lote (opcional)</label>
      <input type="text" id="estoqueInvLote">
      `,
      async () => {
        const produto = document.getElementById("estoqueInvProduto")?.value?.trim()
        const row = (resumo || []).find((r) => String(r.produto_nome || "").toLowerCase() === String(produto || "").toLowerCase())
        const contado = parseFloat(document.getElementById("estoqueInvContado")?.value)
        if (!row) {
          toast("Escolha um produto do resumo.")
          return
        }
        try {
          const out = await registrarInventario({
            produto_nome: row.produto_nome,
            saldoEstimado: row.saldo_estimado,
            contado,
            lote: document.getElementById("estoqueInvLote")?.value,
          })
          if (out.conferido?.sentido === "ok") toast("Bateu com o saldo estimado.")
          else if (out.conferido?.sentido === "sobrou") toast("Contagem maior que o sistema. Registre uma entrada. Nada foi inventado.")
          else toast("Faltou em relação ao estimado. Ajuste gravado. Atendimento não trava.")
          closeModal()
          await renderResumo()
          await renderLotes()
        } catch (e) {
          toastErro(e, "Não conferiu.")
        }
      }
    )
    ligarBuscaProdutos(document.getElementById("estoqueInvProduto"))
  }).catch((e) => toastErro(e, "Abra o estoque de novo."))
}

async function renderAcuracia() {
  const cardEl = document.getElementById("estoqueAcuraciaCard")
  const tabelaEl = document.getElementById("estoqueAcuraciaTabela")
  const periodoEl = document.getElementById("estoqueAcuraciaPeriodo")
  if (!cardEl || !tabelaEl) return
  const dias = Math.max(1, parseInt(periodoEl?.value || "30", 10))
  try {
    const data = await getAcuraciaEstoque(dias)
    const { totalPrevisto, totalReal, acuraciaPct, metaPct, porProduto } = data
    const pct = acuraciaPct != null ? acuraciaPct.toFixed(1) : "—"
    const meta = metaPct
    const ok = acuraciaPct != null && acuraciaPct >= meta
    cardEl.innerHTML = `
      <div class="estoque-acuracia-metricas">
        <div class="estoque-acuracia-metrica">
          <span class="estoque-acuracia-metrica-label">Meta</span>
          <span class="estoque-acuracia-metrica-valor">${meta}%</span>
        </div>
        <div class="estoque-acuracia-metrica">
          <span class="estoque-acuracia-metrica-label">Acurácia atual</span>
          <span class="estoque-acuracia-metrica-valor ${ok ? "estoque-acuracia-ok" : "estoque-acuracia-abaixo"}">${pct}%</span>
        </div>
        <div class="estoque-acuracia-metrica">
          <span class="estoque-acuracia-metrica-label">Consumo previsto (período)</span>
          <span class="estoque-acuracia-metrica-valor">${Number(totalPrevisto).toFixed(2)} un.</span>
        </div>
        <div class="estoque-acuracia-metrica">
          <span class="estoque-acuracia-metrica-label">Consumo real (período)</span>
          <span class="estoque-acuracia-metrica-valor">${Number(totalReal).toFixed(2)} un.</span>
        </div>
      </div>
    `
    if (porProduto.length === 0) {
      tabelaEl.innerHTML = "<p class=\"estoque-acuracia-empty\">Nenhum consumo previsto ou real no período. Registre protocolos aplicados (previsto) e use <strong>Registrar consumo real</strong> para comparar.</p>"
    } else {
      tabelaEl.innerHTML = `
        <table class="estoque-acuracia-table">
          <thead><tr><th>Produto</th><th>Previsto</th><th>Real</th><th>Acurácia</th></tr></thead>
          <tbody>
            ${porProduto.map((p) => {
              const acc = p.acuraciaPct != null ? `${p.acuraciaPct.toFixed(1)}%` : "—"
              const cls = p.acuraciaPct != null && p.acuraciaPct >= meta ? "estoque-acuracia-ok" : "estoque-acuracia-abaixo"
              return `<tr><td>${escapeHtml(p.produto_nome)}</td><td>${Number(p.previsto).toFixed(2)}</td><td>${Number(p.real).toFixed(2)}</td><td class="${cls}">${acc}</td></tr>`
            }).join("")}
          </tbody>
        </table>
      `
    }
  } catch (err) {
    console.error("[ESTOQUE] acurácia", err)
    cardEl.innerHTML = "<p class=\"estoque-acuracia-erro\">Erro ao carregar indicador.</p>"
    tabelaEl.innerHTML = ""
  }
}

function openModalRegistrarConsumoReal() {
  getResumoPorProduto().then((resumo) => {
    openModal(
      "Registrar consumo real",
      `
      <p class="form-hint">Informe o que foi realmente consumido (ex.: após contagem). Isso alimenta o indicador de acurácia (previsto vs real).</p>
      <label for="acuraciaRealProduto">Produto</label>
      ${selectProdutoHtml("acuraciaRealProduto", resumo)}
      <label for="acuraciaRealQty">Quantidade consumida (real)</label>
      <input type="number" id="acuraciaRealQty" step="0.01" min="0.01" placeholder="Ex.: 2,5" required>
      `,
      async () => {
        const produto = document.getElementById("acuraciaRealProduto")?.value?.trim()
        const qty = document.getElementById("acuraciaRealQty")?.value
        if (!produto) {
          toast("Informe o produto.")
          return
        }
        const num = parseFloat(qty)
        if (isNaN(num) || num <= 0) {
          toast("Informe uma quantidade válida.")
          return
        }
        try {
          await registrarConsumoReal({ produto_nome: produto, quantidade: num })
          toast("Consumo real registrado.")
          closeModal()
          await renderAcuracia()
          await renderResumo()
        } catch (e) {
          toastErro(e, "Erro ao registrar.")
        }
      }
    )
    ligarBuscaProdutos(document.getElementById("acuraciaRealProduto"))
  }).catch(() => {
    openModal(
      "Registrar consumo real",
      `<label for="acuraciaRealProduto">Produto</label><input type="text" id="acuraciaRealProduto" placeholder="Nome do produto" required>
       <label for="acuraciaRealQty">Quantidade</label><input type="number" id="acuraciaRealQty" step="0.01" min="0.01" required>`,
      async () => {
        const produto = document.getElementById("acuraciaRealProduto")?.value?.trim()
        const qty = document.getElementById("acuraciaRealQty")?.value
        if (!produto || !qty || parseFloat(qty) <= 0) {
          toast("Preencha produto e quantidade.")
          return
        }
        try {
          await registrarConsumoReal({ produto_nome: produto, quantidade: parseFloat(qty) })
          toast("Consumo real registrado.")
          closeModal()
          await renderAcuracia()
          await renderResumo()
        } catch (e) {
          toastErro(e, "Erro ao registrar.")
        }
      }
    )
  })
}

function escapeHtml(s) {
  if (!s) return ""
  const div = document.createElement("div")
  div.textContent = s
  return div.innerHTML
}
function escapeAttr(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
}

function openModalAvaliarProduto(produtoNome) {
  openModal(
    "Avaliar produto",
    `
    <p class="form-hint">Sua avaliação ajuda na decisão de compra e precificação.</p>
    <input type="hidden" id="avaliarProdutoNome" value="${escapeHtml(produtoNome)}">
    <span class="form-label">Produto</span>
    <p id="avaliarProdutoLabel">${escapeHtml(produtoNome)}</p>
    <label for="avaliarProdutoNota">Nota (1 a 5)</label>
    <select id="avaliarProdutoNota">
      <option value="1">1 — Ruim</option>
      <option value="2">2</option>
      <option value="3" selected>3 — Regular</option>
      <option value="4">4</option>
      <option value="5">5 — Ótimo</option>
    </select>
    <label for="avaliarProdutoComentario">Comentário (opcional)</label>
    <textarea id="avaliarProdutoComentario" rows="2" placeholder="Ex.: textura boa, resultado rápido..."></textarea>
    `,
    async () => {
      const nome = document.getElementById("avaliarProdutoNome")?.value?.trim() || produtoNome
      const nota = document.getElementById("avaliarProdutoNota")?.value
      const comentario = document.getElementById("avaliarProdutoComentario")?.value?.trim() || ""
      if (!nome) {
        toast("Produto não informado.")
        return
      }
      try {
        await createAvaliacao({ produto_nome: nome, nota, comentario })
        closeModal()
        toast("Avaliação registrada. Obrigado!")
      } catch (e) {
        toastErro(e, "Erro ao salvar avaliação.")
      }
    },
    null
  )
}

function openEntradaOCR() {
  const input = document.createElement("input")
  input.type = "file"
  input.accept = "image/*,.pdf,.xml"
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    if (tipoDoArquivo(file) === "xml") return lerArquivoXml(file)
    let base64
    try {
      base64 = await arquivoParaLeitura(file)
    } catch (e) {
      toastErro(e, "Não consegui abrir este arquivo. Tente outro.")
      return
    }
    toast("Lendo nota…")
    try {
      const res = await lerNota(base64)
      const parsed = normalizeParsedNota(res.parsed)
      if (res.error && !res.text && !parsed.itens.length) {
        openColarTextoNota("", res.error)
        return
      }
      if (!parsed.itens.length) {
        openColarTextoNota(res.text || "", "Nenhum item extraído. Confira ou cole o texto da nota.")
        return
      }
      if (res.aviso) toast(res.aviso)
      await openRevisarNota(parsed, res.text, "ocr")
    } catch (e) {
      console.error("[ESTOQUE OCR]", e)
      openColarTextoNota("", mensagemDeErro(e, "Erro ao ler o arquivo. Cole o texto da nota."))
    }
  }
  input.click()
}

function openColarTextoNota(seed = "", hint = "Cole o texto da nota. A IA sugere; você confere.") {
  openModal(
    "Colar texto da nota",
    `<p class="estoque-ocr-hint">${escapeHtml(hint)}</p>
     <textarea id="estoqueOcrTexto" rows="10" placeholder="Texto da nota">${escapeHtml(seed || "")}</textarea>`,
    async () => {
      const text = document.getElementById("estoqueOcrTexto")?.value?.trim() || ""
      if (!text) {
        toast("Cole o texto da nota.")
        return
      }
      toast("Interpretando…")
      try {
        const res = await parseTextoNota(text)
        const parsed = normalizeParsedNota(res.parsed)
        if (!parsed.itens.length) {
          toast("Não deu para extrair itens. Ajuste o texto ou use entrada manual.")
          return
        }
        closeModal()
        await openRevisarNota(parsed, text, "ocr")
      } catch (e) {
        toastErro(e, "Erro ao interpretar texto.")
      }
    },
    null
  )
}

function openEntradaXml() {
  const input = document.createElement("input")
  input.type = "file"
  input.accept = ".xml,text/xml,application/xml"
  input.onchange = () => {
    const file = input.files?.[0]
    if (file) lerArquivoXml(file)
  }
  input.click()
}

async function lerArquivoXml(file) {
  try {
    const parsed = parseNfeXml(await file.text())
    if (!parsed.itens.length) {
      toast("XML sem itens reconhecidos. Use foto/texto ou entrada manual.")
      return
    }
    await openRevisarNota(parsed, "", "xml")
  } catch (e) {
    toastErro(e, "Não foi possível ler o XML.")
  }
}

async function avisarNotaRepetida(anterior) {
  const qual = descreverNotaAnterior(anterior, (d) => fmtData(new Date(d)))
  await perguntar({
    titulo: "Esta nota já entrou no estoque",
    texto: `${qual ? `${qual}. ` : ""}Nada foi lançado de novo.`,
    opcoes: [{ valor: "ok", rotulo: "Entendi", principal: true }],
  })
}

async function openRevisarNota(parsed, rawText = "", origem = "ocr") {
  const anterior = await buscarNotaPorChave(parsed.chave_acesso).catch(() => null)
  if (anterior) return avisarNotaRepetida(anterior)
  const r = rascunhoParaRevisar(parsed, rawText, origem)
  const lis = (r.itens || [])
    .map((i) => `<li>${escapeHtml(i.produto_nome || "—")} · qtd ${escapeHtml(String(i.quantidade ?? "—"))}${i.lote ? ` · lote ${escapeHtml(i.lote)}` : ""}</li>`)
    .join("")
  const bruto = r.bruto
    ? `<details class="estoque-ocr-bruto"><summary>Texto lido (caderno ou nota)</summary><pre class="estoque-ocr-pre">${escapeHtml(r.bruto)}</pre></details>`
    : ""
  openModal(
    "Revisar — nada entra ainda",
    `<p class="estoque-ocr-hint">A leitura é sugestão. Confira. Só no próximo passo a entrada vai para o estoque.</p>
     ${bruto}
     <p><strong>${r.itens.length} item(ns) sugerido(s)</strong> · ${escapeHtml(r.fornecedor || "fornecedor não lido")}</p>
     <ul class="estoque-ocr-resumo">${lis || "<li>Nenhum item</li>"}</ul>`,
    () => {
      closeModal()
      openModalSalvarItensOCR(parsed, rawText, origem)
    },
    null,
    { submitLabel: "Revisar itens" }
  )
}

async function openModalSalvarItensOCR(parsed, rawText = "", origem = "ocr") {
  const nota = normalizeParsedNota(parsed)
  const itens = await prepararItens(nota)
  const fields = `
    <p class="estoque-ocr-hint">Revise cada linha. Só entra no estoque quando você confirmar.</p>
    <label>Fornecedor</label>
    <input type="text" id="estoqueOcrFornecedor" value="${escapeAttr(nota.fornecedor || "")}" placeholder="Nome do fornecedor">
    <label>Número da nota (opcional)</label>
    <input type="text" id="estoqueOcrNumero" inputmode="numeric" value="${escapeAttr(nota.numero || "")}" placeholder="Ajuda a não lançar a mesma nota duas vezes">
    <label>Data da nota</label>
    <input type="date" id="estoqueOcrData" value="${nota.data || new Date().toISOString().slice(0, 10)}">
    <h4 class="estoque-ocr-titulo">Itens</h4>
    <div class="estoque-ocr-itens">${linhasRevisaoHtml(itens)}</div>
  `
  let salvando = false

  const confirmar = async () => {
    const conferido = lerLinhasRevisao(itens)
    if (!conferido) return
    if (!podeConfirmarEntrada(conferido)) {
      toast("Revise pelo menos um item com nome e quantidade.")
      return
    }
    const notaFinal = {
      ...nota,
      fornecedor: document.getElementById("estoqueOcrFornecedor")?.value?.trim() || null,
      numero: document.getElementById("estoqueOcrNumero")?.value?.trim() || null,
      data: document.getElementById("estoqueOcrData")?.value || new Date().toISOString().slice(0, 10),
    }
    // Nome parecido com produto já cadastrado: pergunta se é o mesmo antes de gravar.
    if (!(await conferirNomesAntesDeSalvar(conferido))) return
    const prontos = await resolverEmbalagens(conferido, { doc: notaFinal.fornecedor_doc, nome: notaFinal.fornecedor })
    if (!prontos) return
    const envio = { nota: { ...notaFinal, itens: undefined, origem, texto: origem === "ocr" ? rawText : undefined }, itens: prontos }

    let entradas
    try {
      entradas = await gravarNota(envio)
    } catch (e) {
      const erro = lerErroNota(e)
      if (erro?.tipo === "repetida") {
        closeModal()
        return avisarNotaRepetida(erro.anterior)
      }
      if (erro?.tipo !== "parecida") throw e
      const qual = descreverNotaAnterior(erro.anterior, (d) => fmtData(new Date(d)))
      const resp = await perguntar({
        titulo: "Esta nota parece repetida",
        texto: `Os mesmos produtos e quantidades já entraram${qual ? `: ${qual}` : ""}. É outra compra?`,
        opcoes: [
          { valor: "parar", rotulo: "É a mesma, não lançar", principal: true },
          { valor: "outra", rotulo: "É outra compra, lançar" },
        ],
      })
      if (resp === "parar") closeModal()
      if (resp !== "outra") return
      entradas = await gravarNota({ ...envio, confirmarParecida: true })
    }

    closeModal()
    const faltou = prontos.some((x) => !x.lote || !x.data_validade)
    toast(`${entradas.length} item(ns) salvo(s) no estoque.${faltou ? " Validade e lote que faltaram ficaram em Pendências do estoque." : ""}`)
    conferirMargemDasEntradas(entradas)
    // A nota já entrou: falha ao redesenhar a tela não pode parecer falha da gravação.
    try {
      await renderPendencias()
      await renderList()
      await renderResumo()
      await renderLotes()
      await renderProximosVencer()
      await renderCatalogo()
      await renderRevenda()
    } catch (e) {
      console.warn("[ESTOQUE] atualizar tela", e)
    }
    await oferecerContaAPagar(notaFinal, prontos)
  }

  openModal(
    origem === "xml" ? "XML — confirmar entrada" : "Nota — confirmar entrada",
    fields,
    async () => {
      if (salvando) return
      salvando = true
      try {
        await confirmar()
      } catch (e) {
        const erro = lerErroNota(e)
        if (erro?.tipo === "item_invalido") toast(`Confira o item “${erro.item}”. Nada entrou no estoque.`)
        else if (erro?.tipo === "sem_permissao") toast("Seu perfil não pode dar entrada no estoque. Peça à dona da clínica.")
        else toastErro(e, "Não foi possível salvar. Nada entrou no estoque.")
      } finally {
        salvando = false
      }
    },
    null,
    { submitLabel: "Confirmar entrada" }
  )
  ligarLinhasRevisao(itens)
}

async function openCadastroProduto(existente = null) {
  const p = existente || {}
  const imgSrc = await resolveProdutoImagemUrl(p.imagem_url)
  const thumb = imgSrc
    ? `<img src="${escapeAttr(imgSrc)}" alt="" class="estoque-produto-thumb estoque-produto-thumb--lg">`
    : `<span class="estoque-produto-thumb estoque-produto-thumb--empty estoque-produto-thumb--lg" aria-hidden="true"></span>`
  const campoPro = canalVenda.vende_para_profissional
    ? `<label>Valor para a profissional</label>
    <input type="number" id="estoqueCatPro" step="0.01" min="0" value="${p.preco_profissional ?? ""}" placeholder="R$">`
    : `<input type="hidden" id="estoqueCatPro" value="${p.preco_profissional ?? ""}">`
  const campoCli = canalVenda.vende_para_cliente !== false
    ? `<label>Valor para o cliente final</label>
    <input type="number" id="estoqueCatCli" step="0.01" min="0" value="${p.preco_cliente ?? ""}" placeholder="R$">`
    : `<input type="hidden" id="estoqueCatCli" value="${p.preco_cliente ?? ""}">`
  const fields = `
    <p class="estoque-ocr-hint">Só o nome é obrigatório. Foto opcional. Quantidade abaixo registra uma entrada agora (o saldo não se edita “no ar”).</p>
    <div class="estoque-cat-foto" id="estoqueCatFotoWrap" tabindex="0">
      ${thumb}
      <div>
        <label for="estoqueCatFoto">Foto do produto (opcional)</label>
        <input type="file" id="estoqueCatFoto" accept="image/jpeg,image/png,image/webp,image/gif" class="clientes-foto-input">
        <input type="file" id="estoqueCatFotoCamUser" accept="image/*" capture="user" class="clientes-foto-input" aria-label="Câmera frontal do produto">
        <input type="file" id="estoqueCatFotoCamEnv" accept="image/*" capture="environment" class="clientes-foto-input" aria-label="Câmera traseira do produto">
        <div class="clientes-foto-buttons">
          <button type="button" class="btn-secondary btn-sm" id="estoqueCatFotoBtn">Escolher arquivo</button>
          <button type="button" class="btn-secondary btn-sm clientes-foto-btn-camera" id="estoqueCatFotoCamUserBtn">Câmera frontal</button>
          <button type="button" class="btn-secondary btn-sm clientes-foto-btn-camera" id="estoqueCatFotoCamEnvBtn">Câmera traseira</button>
        </div>
        <p class="form-hint">Frontal ou traseira. Cole a foto da embalagem com Ctrl+V.</p>
      </div>
    </div>
    <label>Nome do produto</label>
    <input type="text" id="estoqueCatNome" value="${escapeHtml(p.nome || "")}" placeholder="Ex.: Ácido hialurônico 1ml" required>
    <fieldset class="orcamento-kind">
      <legend>De quem é</legend>
      <label><input type="radio" name="estoqueCatPosse" value="clinica" ${normalizePosse(p.posse) !== "representacao" ? "checked" : ""}> Da clínica</label>
      <label><input type="radio" name="estoqueCatPosse" value="representacao" ${normalizePosse(p.posse) === "representacao" ? "checked" : ""}> Representação</label>
    </fieldset>
    <p class="form-hint">Da clínica: comprou e usa na casa. Representação: você revende pela marca — não mistura com o capital da clínica.</p>
    <div id="estoqueCatMarcaWrap" class="${normalizePosse(p.posse) === "representacao" ? "" : "hidden"}">
      <label for="estoqueCatMarca">Marca / empresa</label>
      <input type="text" id="estoqueCatMarca" value="${escapeHtml(p.marca_representada || "")}" placeholder="Ex.: Laboratório X">
    </div>
    <label>Quanto você paga (unidade)</label>
    <input type="number" id="estoqueCatCusto" step="0.01" min="0" value="${p.custo_pago ?? ""}" placeholder="R$">
    ${campoPro}
    ${campoCli}
    <label>Frete típico por unidade (investimento)</label>
    <input type="number" id="estoqueCatFrete" step="0.01" min="0" value="${p.frete_padrao ?? ""}" placeholder="R$">
    <label>Validade de referência (opcional)</label>
    <input type="date" id="estoqueCatValidade" value="${p.validade_referencia ? String(p.validade_referencia).slice(0, 10) : ""}">
    <label>Unidade (opcional)</label>
    <input type="text" id="estoqueCatUnidade" value="${escapeHtml(p.unidade || "")}" placeholder="un, ml, cx">
    <label>Quantidade mínima (alerta, opcional)</label>
    <input type="number" id="estoqueCatMinimo" step="0.01" min="0" value="${p.quantidade_minima ?? ""}" placeholder="Não trava atendimento">
    <label>Dar entrada agora (quantidade, opcional)</label>
    <input type="number" id="estoqueCatQtyNow" step="0.01" min="0" placeholder="Ex.: 10">
  `
  let pastedProdutoFoto = null
  const onProdutoPaste = (e) => {
    const file = fileFromClipboardEvent(e)
    if (!file) return
    e.preventDefault()
    pastedProdutoFoto = file
    const wrap = document.getElementById("estoqueCatFotoWrap")
    const img = wrap?.querySelector("img.estoque-produto-thumb") || wrap?.querySelector("img")
    const previewUrl = URL.createObjectURL(file)
    if (img) img.src = previewUrl
    else if (wrap) {
      const empty = wrap.querySelector(".estoque-produto-thumb--empty")
      const next = document.createElement("img")
      next.src = previewUrl
      next.alt = ""
      next.className = "estoque-produto-thumb estoque-produto-thumb--lg"
      empty?.replaceWith(next)
    }
    toast("Foto colada no produto.")
  }
  openModal(
    existente ? "Editar produto do portfólio" : "Cadastrar produto no portfólio",
    fields,
    async () => {
      const nome = document.getElementById("estoqueCatNome")?.value?.trim()
      if (!nome) {
        toast("Informe o nome do produto.")
        return
      }
      try {
        const posse = document.querySelector("input[name=estoqueCatPosse]:checked")?.value || "clinica"
        const saved = await upsertProdutoCatalogo({
          id: p.id || undefined,
          nome,
          posse,
          marca_representada: document.getElementById("estoqueCatMarca")?.value,
          custo_pago: document.getElementById("estoqueCatCusto")?.value,
          preco_profissional: document.getElementById("estoqueCatPro")?.value,
          preco_cliente: document.getElementById("estoqueCatCli")?.value,
          frete_padrao: document.getElementById("estoqueCatFrete")?.value,
          validade_referencia: document.getElementById("estoqueCatValidade")?.value || null,
          unidade: document.getElementById("estoqueCatUnidade")?.value,
          quantidade_minima: document.getElementById("estoqueCatMinimo")?.value,
        })
        if (normalizePosse(posse) === "representacao" && normalizePosse(saved?.posse) !== "representacao") {
          toast("Produto salvo, mas a parte de representação não foi gravada. " + avisoConfiguracao("Estoque: falta supabase/supabase-produto-posse-colar.sql"))
        }
        const foto = document.getElementById("estoqueCatFoto")?.files?.[0]
          || document.getElementById("estoqueCatFotoCamUser")?.files?.[0]
          || document.getElementById("estoqueCatFotoCamEnv")?.files?.[0]
          || pastedProdutoFoto
        if (foto && saved?.id) {
          try {
            const url = await uploadProdutoImagem(foto, saved.id)
            if (url) await upsertProdutoCatalogo({ id: saved.id, nome, imagem_url: url })
          } catch (imgErr) {
            toast("Produto salvo, mas a foto não subiu. Confira o bucket client-photos e o SQL da coluna imagem_url.")
          }
        }
        const qtyNow = Number(document.getElementById("estoqueCatQtyNow")?.value)
        if (Number.isFinite(qtyNow) && qtyNow > 0) {
          await createEntrada({
            produto_nome: nome,
            quantidade: qtyNow,
            valor_unitario: document.getElementById("estoqueCatCusto")?.value,
          })
        }
        closeModal()
        toast(existente ? "Produto atualizado." : "Produto cadastrado no portfólio. Use Entrada quando chegar estoque.")
        await renderCatalogo()
        await renderRevenda()
        await renderResumo()
        await renderLotes()
        await renderProximosVencer()
      } catch (e) {
        toastErro(e, "Erro ao salvar produto.")
      }
    },
    () => document.removeEventListener("paste", onProdutoPaste)
  )
  document.addEventListener("paste", onProdutoPaste)
  document.getElementById("estoqueCatFotoBtn")?.addEventListener("click", () => {
    document.getElementById("estoqueCatFoto")?.click()
  })
  document.getElementById("estoqueCatFotoCamUserBtn")?.addEventListener("click", () => {
    document.getElementById("estoqueCatFotoCamUser")?.click()
  })
  document.getElementById("estoqueCatFotoCamEnvBtn")?.addEventListener("click", () => {
    document.getElementById("estoqueCatFotoCamEnv")?.click()
  })
  const showLocalThumb = (file) => {
    if (!file) return
    pastedProdutoFoto = file
    const wrap = document.getElementById("estoqueCatFotoWrap")
    const img = wrap?.querySelector("img")
    const url = URL.createObjectURL(file)
    if (img) img.src = url
  }
  document.getElementById("estoqueCatFoto")?.addEventListener("change", (e) => showLocalThumb(e.target.files?.[0]))
  document.getElementById("estoqueCatFotoCamUser")?.addEventListener("change", (e) => showLocalThumb(e.target.files?.[0]))
  document.getElementById("estoqueCatFotoCamEnv")?.addEventListener("change", (e) => showLocalThumb(e.target.files?.[0]))
  const syncPosse = () => {
    const kind = document.querySelector("input[name=estoqueCatPosse]:checked")?.value || "clinica"
    document.getElementById("estoqueCatMarcaWrap")?.classList.toggle("hidden", kind !== "representacao")
  }
  document.querySelectorAll("input[name=estoqueCatPosse]").forEach((el) => el.addEventListener("change", syncPosse))
}

function openEntradaManual() {
  listProdutosCatalogo().catch(() => []).then((catalogo) => {
    const opcoes = (catalogo || []).map((p) => `<option value="${escapeAttr(p.nome)}"></option>`).join("")
    const fields = `
    <p class="estoque-ocr-hint">Use só quando o produto chegou. Para cadastrar no portfólio sem estoque, use Cadastrar produto.</p>
    <label>Produto</label>
    <input type="text" id="estoqueManualProduto" list="estoqueManualProdutoList" placeholder="Nome do produto">
    <datalist id="estoqueManualProdutoList">${opcoes}</datalist>
    <label>Quantidade desta entrada</label>
    <input type="number" id="estoqueManualQty" step="0.01" min="0.01" placeholder="Ex.: 1">
    <label>Valor unitário pago (opcional)</label>
    <input type="number" id="estoqueManualUnit" step="0.01" min="0" placeholder="R$">
    <label>Valor total dos itens (opcional)</label>
    <input type="number" id="estoqueManualTotal" step="0.01" min="0" placeholder="R$">
    <label>Frete desta compra (investimento, total)</label>
    <input type="number" id="estoqueManualFrete" step="0.01" min="0" placeholder="R$">
    <label>Fornecedor (opcional)</label>
    <input type="text" id="estoqueManualFornecedor" placeholder="Nome">
    <label>Data da entrada</label>
    <input type="date" id="estoqueManualData" value="${new Date().toISOString().slice(0, 10)}">
    <label>Validade do lote (opcional)</label>
    <input type="date" id="estoqueManualValidade">
    <label>Número do lote (opcional)</label>
    <input type="text" id="estoqueManualLote" placeholder="Ex.: L-1024">
  `

    openModal(
      "Entrada no estoque",
      fields,
      async () => {
        const produto = document.getElementById("estoqueManualProduto")?.value?.trim()
        const qty = document.getElementById("estoqueManualQty")?.value
        const unit = document.getElementById("estoqueManualUnit")?.value
        const total = document.getElementById("estoqueManualTotal")?.value
        const frete = document.getElementById("estoqueManualFrete")?.value
        const fornecedor = document.getElementById("estoqueManualFornecedor")?.value?.trim() || null
        const data = document.getElementById("estoqueManualData")?.value || new Date().toISOString().slice(0, 10)
        const dataValidade = document.getElementById("estoqueManualValidade")?.value?.trim() || null
        const lote = document.getElementById("estoqueManualLote")?.value?.trim() || null
        if (!produto) {
          toast("Informe o produto.")
          return
        }
        if (!qty || Number(qty) <= 0) {
          toast("Informe a quantidade desta entrada. Para só cadastrar o produto, use Cadastrar produto.")
          return
        }
        const itemManual = { produto_nome: produto }
        if (!(await conferirNomesAntesDeSalvar([itemManual]))) return
        try {
          await createEntrada({
            produto_nome: itemManual.produto_nome,
            quantidade: qty,
            valor_unitario: unit || null,
            valor_total: total || null,
            valor_frete: frete || null,
            fornecedor,
            data_entrada: data,
            data_validade: dataValidade || undefined,
            lote: lote || undefined,
            origem: "manual"
          })
          closeModal()
          toast(!dataValidade || !lote ? "Entrada salva. Validade e lote que faltaram ficaram em Pendências do estoque." : "Entrada salva.")
          await renderPendencias()
          await renderList()
          await renderResumo()
          await renderLotes()
          await renderProximosVencer()
          await renderCatalogo()
          await renderRevenda()
        } catch (e) {
          toastErro(e, "Erro ao salvar.")
        }
      },
      null
    )
  })
}
