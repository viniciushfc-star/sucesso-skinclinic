/**
 * Entrada por nota: leitura do arquivo, linhas da revisão, pergunta da embalagem
 * e oferta da conta a pagar. As janelas ficam em estoque.views.js.
 */
import { toast, toastErro } from "../ui/toast.js";
import { openModal, closeModal } from "../ui/modal.js";
import { perguntar } from "../ui/pergunta.js";
import { fotoParaEnviar } from "../services/pedidos-profissionais.service.js";
import { listProdutosCatalogo } from "../services/estoque-produtos.service.js";
import { buscarCodigos, buscarEmbalagens } from "../services/estoque-notas.service.js";
import { createContasAPagar } from "../services/contas-a-pagar.service.js";
import { getRole } from "../services/permissions.service.js";
import { acharPorNomeOuApelido } from "../utils/produto-parecido.js";
import { dinheiro, numero } from "../utils/formato.js";
import { chaveProduto } from "../utils/estoque-chave.js";
import {
  converterEmbalagem,
  fatorLembrado,
  fatorValido,
  parcelasDaNota,
  precisaPerguntarEmbalagem,
  reconhecerPorCodigo,
  sugestaoFator,
} from "../utils/nota-estoque.js";

/** O servidor aceita até 4,5 MB por envio; em base64 o arquivo cresce um terço. */
const LIMITE_PDF = 3 * 1024 * 1024;

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Custo por unidade pode ter fração de centavo (R$ 0,0833).
const brl = (v) => dinheiro(v, { casas: Number(Number(v).toFixed(2)) === Number(v) ? 2 : 4 });
const qtdBr = (v) => numero(v, { maximumFractionDigits: 4 });

export function tipoDoArquivo(file) {
  const nome = String(file?.name || "").toLowerCase();
  if (/xml/.test(file?.type || "") || nome.endsWith(".xml")) return "xml";
  if (file?.type === "application/pdf" || nome.endsWith(".pdf")) return "pdf";
  return "imagem";
}

function toBase64(file) {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1]);
    r.onerror = () => erro(new Error("Não consegui abrir este arquivo. Tente outro."));
    r.readAsDataURL(file);
  });
}

/** Foto diminui antes de subir (foto de celular passa do limite); PDF vai inteiro. */
export async function arquivoParaLeitura(file) {
  if (tipoDoArquivo(file) !== "pdf") return (await fotoParaEnviar(file, 2200)).split(",")[1];
  if (file.size > LIMITE_PDF) throw new Error("Este PDF é grande demais (máximo 3 MB). Use o arquivo XML da nota ou uma foto.");
  return toBase64(file);
}

/** Antes de mostrar: reconhece pelo código e preenche a embalagem que a clínica já respondeu. */
export async function prepararItens(nota) {
  const itens = nota.itens.map((i) => ({ ...i, nome_na_nota: i.produto_nome }));
  const fornecedor = { doc: nota.fornecedor_doc, nome: nota.fornecedor };
  const [catalogo, codigos] = await Promise.all([
    listProdutosCatalogo().catch(() => []),
    buscarCodigos(itens).catch(() => []),
  ]);
  const produtos = itens.map((item) => {
    const hit = reconhecerPorCodigo(item, { codigos, catalogo, fornecedor });
    if (hit) {
      item.produto_nome = hit.produto.nome;
      item.reconhecido_por = hit.por;
    }
    return hit?.produto || acharPorNomeOuApelido(item.produto_nome, catalogo);
  });
  const embalagens = await buscarEmbalagens(produtos.map((p) => p?.id)).catch(() => []);
  itens.forEach((item, i) => {
    item.fator = produtos[i] ? fatorLembrado(produtos[i].id, item, fornecedor, embalagens) : null;
  });
  return itens;
}

const campo = (rotulo, classe, valor, attrs = 'type="text"') =>
  `<label class="estoque-ocr-campo">${rotulo}<input ${attrs} class="${classe}" value="${esc(valor)}"></label>`;
const NUM = 'type="number" step="any" min="0"';

export function linhasRevisaoHtml(itens) {
  return itens.map((item, i) => {
    const unidade = item.unidade || "un.";
    const origem = [
      item.reconhecido_por ? `Reconhecido pelo ${item.reconhecido_por}.` : "",
      item.nome_na_nota && item.nome_na_nota !== item.produto_nome ? `Na nota: “${item.nome_na_nota}”.` : "",
    ].filter(Boolean).join(" ");
    return `
    <div class="estoque-ocr-item" data-i="${i}">
      <label class="estoque-ocr-entra"><input type="checkbox" class="estoque-ocr-usar" checked> Entra no estoque</label>
      ${origem ? `<p class="estoque-ocr-origem">${esc(origem)}</p>` : ""}
      ${item.aviso ? `<p class="estoque-ocr-aviso" role="alert">${esc(item.aviso)}</p>` : ""}
      ${campo("Produto", "estoque-ocr-produto", item.produto_nome)}
      <div class="estoque-ocr-linha">
        ${campo(`Quantidade na nota (${esc(unidade)})`, "estoque-ocr-qty", item.quantidade, NUM)}
        ${campo(`Valor de cada ${esc(unidade)} (R$)`, "estoque-ocr-unit", item.valor_unitario, NUM)}
        ${campo("Valor total (R$)", "estoque-ocr-total", item.valor_total, NUM)}
      </div>
      <div class="estoque-ocr-linha">
        ${campo("Lote", "estoque-ocr-lote", item.lote)}
        ${campo("Validade", "estoque-ocr-validade", item.data_validade, 'type="date"')}
        ${campo(`1 ${esc(unidade)} da nota = quantas no estoque?`, "estoque-ocr-fator", item.fator, `${NUM} data-auto="1" placeholder="${precisaPerguntarEmbalagem(item) ? "Vamos perguntar" : "1"}"`)}
      </div>
      <p class="estoque-ocr-conta" aria-live="polite"></p>
    </div>`;
  }).join("");
}

/** Mostra na hora quanto vai entrar e a que custo, já convertido. */
export function ligarLinhasRevisao(itens) {
  document.querySelectorAll(".estoque-ocr-item").forEach((div) => {
    const item = itens[Number(div.dataset.i)];
    const el = (c) => div.querySelector(`.estoque-ocr-${c}`);
    const atualizar = () => {
      const conta = el("conta");
      const qtd = Number(el("qty").value);
      if (!el("usar").checked) conta.textContent = "Este item não vai entrar no estoque.";
      else if (!(qtd > 0)) conta.textContent = "Falta a quantidade.";
      else if (!el("fator").value && precisaPerguntarEmbalagem(item)) conta.textContent = "Ao confirmar, vamos perguntar quantas unidades vêm em cada embalagem.";
      else {
        const c = converterEmbalagem({ quantidade: qtd, valor_unitario: el("unit").value, valor_total: el("total").value }, el("fator").value);
        const custo = c.valor_unitario ?? (c.valor_total != null ? c.valor_total / c.quantidade : null);
        conta.textContent = `Entram ${qtdBr(c.quantidade)} no estoque${custo != null ? `, a ${brl(custo)} cada` : ""}.`;
      }
      div.classList.toggle("estoque-ocr-item--fora", !el("usar").checked);
    };
    el("fator").addEventListener("input", () => { el("fator").dataset.auto = ""; });
    // Trocou o produto: a embalagem lembrada era do outro.
    el("produto").addEventListener("change", () => {
      if (el("fator").dataset.auto) el("fator").value = "";
      atualizar();
    });
    div.addEventListener("input", atualizar);
    div.addEventListener("change", atualizar);
    atualizar();
  });
}

function focarCampo(i, classe) {
  document.querySelector(`.estoque-ocr-item[data-i="${i}"] .${classe}`)?.focus();
}

/** Lê a tela. Item marcado e incompleto não some calado: avisa e devolve null. */
export function lerLinhasRevisao(itens) {
  const lidos = [];
  for (const div of document.querySelectorAll(".estoque-ocr-item")) {
    const v = (c) => div.querySelector(`.estoque-ocr-${c}`)?.value?.trim() || "";
    if (!div.querySelector(".estoque-ocr-usar").checked) continue;
    const i = Number(div.dataset.i);
    const faltando = !v("produto") ? "produto" : !(Number(v("qty")) > 0) ? "qty" : null;
    if (faltando) {
      toast(`Item ${i + 1}: falta ${faltando === "qty" ? "a quantidade" : "o nome do produto"}. Se ele não entra no estoque, desmarque.`);
      focarCampo(i, `estoque-ocr-${faltando}`);
      return null;
    }
    if (v("fator") && !fatorValido(v("fator"))) {
      toast(`Item ${i + 1}: confira quantas unidades vêm na embalagem.`);
      focarCampo(i, "estoque-ocr-fator");
      return null;
    }
    lidos.push({
      ...itens[i],
      i,
      produto_nome: v("produto"),
      quantidade: Number(v("qty")),
      valor_unitario: v("unit") || null,
      valor_total: v("total") || null,
      lote: v("lote") || null,
      data_validade: v("validade") || null,
      fator: fatorValido(v("fator")),
    });
  }
  return lidos;
}

/**
 * Embalagem de cada item: o que está na tela, o que a clínica já respondeu ou uma pergunta.
 * Devolve os itens prontos para gravar, já na unidade do estoque, ou null para voltar à revisão.
 */
export async function resolverEmbalagens(itens, fornecedor) {
  const catalogo = await listProdutosCatalogo().catch(() => []);
  const produtos = itens.map((x) => acharPorNomeOuApelido(x.produto_nome, catalogo));
  const embalagens = await buscarEmbalagens(produtos.map((p) => p?.id)).catch(() => []);
  const respostas = new Map(); // vários lotes do mesmo item: pergunta uma vez só
  const prontos = [];
  for (const [n, item] of itens.entries()) {
    const chave = [chaveProduto(item.produto_nome), item.unidade || "", item.codigo_fornecedor || ""].join("|");
    let fator = item.fator ?? respostas.get(chave) ?? null;
    if (fator == null && produtos[n]) fator = fatorLembrado(produtos[n].id, item, fornecedor, embalagens);
    if (fator == null && precisaPerguntarEmbalagem(item)) {
      const sugestao = sugestaoFator(item);
      const unidade = item.unidade || "embalagem";
      const resp = await perguntar({
        titulo: "Quantas unidades vêm?",
        texto: `“${item.produto_nome}”: a nota diz ${qtdBr(item.quantidade)} ${unidade}. Quantas unidades do seu estoque vêm em cada ${unidade}? A resposta fica lembrada para este fornecedor.`,
        opcoes: [
          ...(sugestao ? [{ valor: sugestao, rotulo: `${qtdBr(sugestao)} unidades`, detalhe: "É o que a nota sugere", principal: true }] : []),
          { valor: 1, rotulo: `Conto por ${unidade}`, detalhe: `Entram ${qtdBr(item.quantidade)} no estoque` },
          { valor: "outro", rotulo: "Digitar outro número", detalhe: "Volta para a revisão" },
        ],
      });
      if (resp == null || resp === "outro") {
        if (resp) focarCampo(item.i, "estoque-ocr-fator");
        return null;
      }
      fator = resp;
      // Fica na tela: se a gravação parar, a pessoa vê o que respondeu e não responde de novo.
      const input = document.querySelector(`.estoque-ocr-item[data-i="${item.i}"] .estoque-ocr-fator`);
      if (input) {
        input.value = fator;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    if (fator != null) respostas.set(chave, fator);
    prontos.push({
      produto_nome: item.produto_nome,
      ...converterEmbalagem(item, fator ?? 1),
      lote: item.lote,
      data_validade: item.data_validade,
      codigo_barras: item.codigo_barras || null,
      codigo_fornecedor: item.codigo_fornecedor || null,
      unidade_nota: item.unidade || null,
      quantidade_nota: item.quantidade,
      fator: fator ?? 1,
      lembrar_embalagem: fator != null,
    });
  }
  return prontos;
}

/** Só para a dona (contas a pagar é só dela) e só se ela quiser. */
export async function oferecerContaAPagar(nota, itens) {
  const parcelas = parcelasDaNota(nota, itens);
  if (!parcelas.length || (await getRole().catch(() => null)) !== "master") return;
  const quer = await perguntar({
    titulo: "Lançar no contas a pagar?",
    texto: "A nota já entrou no estoque. Se quiser, deixe também a conta anotada no financeiro.",
    opcoes: [
      { valor: "sim", rotulo: "Lançar a conta", detalhe: "Você confere valor e vencimento", principal: true },
      { valor: "nao", rotulo: "Agora não" },
    ],
  });
  if (quer !== "sim") return;
  const descricao = [nota.fornecedor || "Compra de produtos", nota.numero ? `nota ${nota.numero}` : ""].filter(Boolean).join(", ");
  let salvando = false;
  openModal(
    "Conta a pagar da nota",
    `<label>Descrição</label>
     <input type="text" id="notaContaDesc" value="${esc(descricao)}">
     ${parcelas.map((p, i) => `<div class="estoque-ocr-linha" data-nota-parcela>
        ${campo(parcelas.length > 1 ? `Valor da parcela ${i + 1} (R$)` : "Valor (R$)", "nota-conta-valor", p.valor, NUM)}
        ${campo("Vencimento", "nota-conta-venc", p.vencimento, 'type="date"')}
      </div>`).join("")}`,
    async () => {
      if (salvando) return;
      const desc = document.getElementById("notaContaDesc")?.value?.trim();
      const linhas = [...document.querySelectorAll("[data-nota-parcela]")].map((d) => ({
        valor: Number(d.querySelector(".nota-conta-valor").value),
        dataVencimento: d.querySelector(".nota-conta-venc").value,
      }));
      if (!desc || linhas.some((l) => !(l.valor > 0) || !l.dataVencimento)) {
        toast("Preencha descrição, valor e vencimento.");
        return;
      }
      salvando = true;
      try {
        await createContasAPagar(linhas.map((l, i) => ({
          ...l,
          descricao: linhas.length > 1 ? `${desc} (${i + 1}/${linhas.length})` : desc,
          categoria: "Estoque",
        })));
        closeModal();
        toast(linhas.length > 1 ? "Parcelas lançadas no contas a pagar." : "Conta lançada no contas a pagar.");
      } catch (e) {
        toastErro(e, "A nota entrou no estoque, mas a conta não foi lançada. Tente de novo.");
      } finally {
        salvando = false;
      }
    },
    null,
    { submitLabel: "Lançar conta" }
  );
}
