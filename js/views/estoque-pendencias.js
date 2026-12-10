/**
 * Estoque: conferência de nomes na entrada ("é o mesmo produto?") e painel
 * "Pendências do estoque" (produtos que podem ser o mesmo + validade/lote faltando).
 */
import { toast } from "../ui/toast.js";
import { perguntar } from "../ui/pergunta.js";
import {
  classificarNomeEntrada,
  completarValidadeLote,
  definirControlaValidade,
  juntarProdutos,
  listPendenciasEstoque,
  listProdutosCatalogo,
  marcarComoApelido,
  marcarProdutosDiferentes,
} from "../services/estoque-produtos.service.js";
import { data as fmtData } from "../utils/formato.js";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const dataBR = (d) => (d ? fmtData(new Date(`${String(d).slice(0, 10)}T12:00:00`)) : "");

/**
 * Antes de salvar uma entrada: para cada nome parecido com um produto do cadastro,
 * pergunta se é o mesmo. Troca o nome do item quando for. Devolve false se cancelar.
 *  - "é o mesmo"  → usa o nome do cadastro e guarda o nome novo como apelido
 *  - "é outro"    → mantém e não pergunta mais sobre o par
 *  - "não sei"    → mantém; o par aparece nas Pendências para o gestor
 */
export async function conferirNomesAntesDeSalvar(itens) {
  let catalogo = [];
  try {
    catalogo = await listProdutosCatalogo();
  } catch {
    return true; // sem cadastro: segue como antes
  }
  const decididos = new Map(); // mesmo nome repetido na nota: pergunta uma vez só
  for (const item of itens) {
    const nome = String(item.produto_nome || "").trim();
    if (!nome) continue;
    if (decididos.has(nome)) {
      item.produto_nome = decididos.get(nome);
      continue;
    }
    const c = classificarNomeEntrada(nome, catalogo);
    if (c.tipo === "apelido" || c.tipo === "exato") {
      item.produto_nome = c.produto.nome;
      decididos.set(nome, c.produto.nome);
      continue;
    }
    if (c.tipo !== "parecido") continue;

    const opcoes = [
      ...c.candidatos.map((x, i) => ({
        valor: `mesmo:${i}`,
        rotulo: `É o mesmo que “${x.produto.nome}”`,
        detalhe: x.motivo === "tamanho diferente" ? "Atenção: tamanho diferente" : "",
        principal: i === 0,
      })),
      { valor: "outro", rotulo: "É outro produto", detalhe: "Cadastra como novo e não pergunta mais" },
      { valor: "nao_sei", rotulo: "Não sei, o gestor confere depois", detalhe: "Fica nas Pendências do estoque" },
    ];
    const resp = await perguntar({
      titulo: "É o mesmo produto?",
      texto: `“${nome}” parece com ${c.candidatos.length > 1 ? "produtos" : "um produto"} que você já tem.`,
      opcoes,
    });
    if (resp == null) return false;
    try {
      if (resp.startsWith("mesmo:")) {
        const alvo = c.candidatos[Number(resp.slice(6))].produto;
        await marcarComoApelido(alvo.id, nome);
        item.produto_nome = alvo.nome;
        decididos.set(nome, alvo.nome);
      } else if (resp === "outro") {
        for (const x of c.candidatos) await marcarProdutosDiferentes(x.produto, nome);
        decididos.set(nome, nome);
      } else {
        decididos.set(nome, nome);
      }
    } catch (err) {
      // Sem o SQL novo: a escolha vale para esta entrada, só não fica lembrada.
      if (resp.startsWith("mesmo:")) item.produto_nome = c.candidatos[Number(resp.slice(6))].produto.nome;
      toast(err?.message || "A escolha valeu para esta entrada, mas não ficou lembrada.");
    }
  }
  return true;
}

/** Quantas pendências há (para o aviso no Hoje). */
export async function contarPendenciasEstoque() {
  try {
    const p = await listPendenciasEstoque();
    return p.parecidos.length + p.semValidade.length;
  } catch {
    return 0;
  }
}

/** Painel no topo da tela de Estoque. */
export async function montarPendenciasEstoque(el, { aoMudar } = {}) {
  if (!el) return;
  let p;
  try {
    p = await listPendenciasEstoque();
  } catch {
    el.innerHTML = "";
    return;
  }
  const total = p.parecidos.length + p.semValidade.length;
  if (!total) {
    el.innerHTML = "";
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const pares = p.parecidos
    .slice(0, 10)
    .map(
      (x, i) => `<li class="estoque-pend-item" data-par="${i}">
        <div class="estoque-pend-texto"><strong>“${esc(x.a.nome)}”</strong> e <strong>“${esc(x.b.nome)}”</strong>
          <span class="estoque-pend-motivo">${x.motivo === "tamanho diferente" ? "tamanhos diferentes" : "nomes parecidos"}</span></div>
        <div class="estoque-pend-acoes">
          <button type="button" class="btn-primary btn-sm" data-acao="juntar">São o mesmo</button>
          <button type="button" class="btn-secondary btn-sm" data-acao="diferentes">São diferentes</button>
        </div>
      </li>`
    )
    .join("");
  const validade = p.semValidade
    .slice(0, 15)
    .map(
      (e, i) => `<li class="estoque-pend-item" data-entrada="${i}">
        <div class="estoque-pend-texto"><strong>${esc(e.produto_nome)}</strong>
          <span class="estoque-pend-motivo">chegou em ${esc(dataBR(e.data_entrada))} · ${esc(e.quantidade)} un. · falta ${!e.data_validade && !String(e.lote || "").trim() ? "validade e lote" : !e.data_validade ? "validade" : "lote"}</span></div>
        <div class="estoque-pend-campos">
          <label>Validade <input type="date" data-campo="validade" value="${esc(e.data_validade || "")}"></label>
          <label>Lote <input type="text" data-campo="lote" value="${esc(e.lote || "")}" placeholder="Ex.: L2026A"></label>
          <button type="button" class="btn-primary btn-sm" data-acao="salvar-validade">Salvar</button>
          ${e.produto?.id ? '<button type="button" class="btn-link" data-acao="sem-validade">Este produto não tem validade</button>' : ""}
        </div>
      </li>`
    )
    .join("");

  // Grupo com mais de 3 itens começa recolhido, para não empurrar a tela.
  const grupo = (titulo, n, itens) =>
    itens
      ? `<details class="estoque-pend-grupo"${n <= 3 ? " open" : ""}><summary class="estoque-pend-sub">${titulo} (${n})</summary><ul class="estoque-pend-lista">${itens}</ul></details>`
      : "";
  el.innerHTML = `
    <h3 class="estoque-pend-titulo">Pendências do estoque <span class="estoque-pend-badge">${total}</span></h3>
    ${grupo("Pode ser o mesmo produto", p.parecidos.length, pares)}
    ${grupo("Falta validade ou lote", p.semValidade.length, validade)}`;

  const recarregar = async () => {
    await montarPendenciasEstoque(el, { aoMudar });
    await aoMudar?.();
  };

  el.querySelectorAll("[data-par]").forEach((li) => {
    const par = p.parecidos[Number(li.dataset.par)];
    li.querySelector('[data-acao="juntar"]').addEventListener("click", async () => {
      const resp = await perguntar({
        titulo: "Qual nome fica?",
        texto: "As entradas, baixas e fichas dos dois passam para um só produto. O outro nome vira apelido e é reconhecido nas próximas notas.",
        opcoes: [
          { valor: "a", rotulo: `Fica “${par.a.nome}”`, principal: true },
          { valor: "b", rotulo: `Fica “${par.b.nome}”` },
          { valor: null, rotulo: "Cancelar" },
        ],
      });
      if (!resp) return;
      const [manter, juntar] = resp === "a" ? [par.a, par.b] : [par.b, par.a];
      try {
        const r = await juntarProdutos(manter.id, juntar.id);
        toast(`Produtos juntados em “${manter.nome}” (${r?.entradas ?? 0} entradas, ${r?.baixas ?? 0} baixas).`);
        await recarregar();
      } catch (err) {
        toast(err?.message || "Não foi possível juntar agora.");
      }
    });
    li.querySelector('[data-acao="diferentes"]').addEventListener("click", async () => {
      try {
        await marcarProdutosDiferentes(par.a, par.b);
        toast("Certo: são produtos diferentes. Não vamos perguntar de novo.");
        await recarregar();
      } catch (err) {
        toast(err?.message || "Não foi possível salvar agora.");
      }
    });
  });

  el.querySelectorAll("[data-entrada]").forEach((li) => {
    const e = p.semValidade[Number(li.dataset.entrada)];
    li.querySelector('[data-acao="salvar-validade"]').addEventListener("click", async () => {
      const validadeVal = li.querySelector('[data-campo="validade"]').value;
      const loteVal = li.querySelector('[data-campo="lote"]').value;
      try {
        await completarValidadeLote(e.id, { data_validade: validadeVal, lote: loteVal });
        toast("Validade e lote salvos.");
        await recarregar();
      } catch (err) {
        toast(err?.message || "Não foi possível salvar agora.");
      }
    });
    li.querySelector('[data-acao="sem-validade"]')?.addEventListener("click", async () => {
      try {
        await definirControlaValidade(e.produto.id, false);
        toast(`“${e.produto.nome}” marcado como sem validade.`);
        await recarregar();
      } catch (err) {
        toast(err?.message || "Não foi possível salvar agora.");
      }
    });
  });
}

