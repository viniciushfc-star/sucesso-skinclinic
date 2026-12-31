/** Lista de preços: ler o arquivo em partes e gravar o que a pessoa conferiu. */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { apiJson } from "../core/api-fetch.js";
import { fotoParaEnviar } from "../utils/foto-jpeg.js";
import { juntarParte } from "../utils/lista-precos.js";
import { carregarContexto, importarLote } from "./importacao-lote.service.js";
import { marcarComoApelido } from "./estoque-produtos.service.js";

const LIMITE_PDF = 3 * 1024 * 1024;
const MAX_PARTES = 20;

const comoDataUrl = (file) => new Promise((ok, erro) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, "data:application/pdf;base64,"));
  r.onerror = () => erro(new Error("Não consegui abrir este arquivo. Tente outro."));
  r.readAsDataURL(file);
});

export async function arquivoDaLista(file) {
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name || "")) {
    if (!/^image\//.test(file.type || "")) throw new Error("Mande a lista em PDF ou foto. Planilha vai em Exportar e importar.");
    return fotoParaEnviar(file, 2200);
  }
  if (file.size > LIMITE_PDF) throw new Error("Este PDF passa de 3 MB. Divida em dois ou mande fotos das páginas.");
  return comoDataUrl(file);
}

/**
 * Lê até acabar. Se uma parte falhar depois da primeira, devolve o que já leu com `incompleta: true`.
 * sinal: { parar }. Devolve { colunas, itens, incompleta }.
 */
export async function lerListaDePrecos(arquivo, { aoProgresso, sinal = {}, pedir = (json) => apiJson("/api/lista-precos", { method: "POST", json }) } = {}) {
  const lista = { colunas: [], itens: [], incompleta: false };
  for (let n = 0; n < MAX_PARTES; n++) {
    let parte;
    try {
      parte = await pedir({
        arquivo,
        colunas: lista.colunas,
        lidos: lista.itens.length,
        ultimos: lista.itens.slice(-3).map((i) => [i.nome, i.unidade, ...i.precos].filter(Boolean).join(" · ")),
      });
    } catch (e) {
      if (!lista.itens.length) throw e;
      lista.incompleta = true;
      return lista;
    }
    if (sinal.parar) return lista;
    const novas = juntarParte(lista, parte);
    aoProgresso?.(lista.itens.length);
    if (!parte.temMais) return lista;
    if (!novas) break; // a IA diz que tem mais, mas só repetiu
  }
  lista.incompleta = true;
  return lista;
}

export const carregarProdutos = () => carregarContexto("estoque");

/**
 * Produtos novos entram como uma importação (dá para desfazer em Exportar e importar).
 * Nos que já existem mudam só os preços que vieram na lista.
 * linhas/conferidas: mesma ordem (ver conferirLista). Devolve { novos, atualizados, falhas: [{nome, msg}] }.
 */
export async function gravarLista({ linhas, conferidas, ctx, arquivo, aoProgresso }) {
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  const r = { novos: 0, atualizados: 0, falhas: [] };
  const pares = conferidas.map((c, n) => ({ c, l: linhas[n] }));
  const novos = pares.filter(({ c }) => c.situacao === "novo");
  const mudar = pares.filter(({ c }) => c.situacao === "atualizar");
  const total = novos.length + mudar.length;

  if (novos.length) {
    const texto = (n) => (n == null ? "" : String(n));
    const g = await importarLote("estoque", null, {
      rows: novos.map(({ c, l }) => ({
        produto: c.nome,
        unidade: l.unidade,
        custo: texto(c.precos.custo),
        preco_profissional: texto(c.precos.profissional),
        preco_cliente: texto(c.precos.cliente),
      })),
      ctx,
      escolhas: { produtos: Object.fromEntries(novos.filter(({ l }) => l.resposta === "outro").map(({ c }) => [c.chave, "outro"])) },
      pontoDecimal: true,
      arquivo,
      aoProgresso: ({ feitas }) => aoProgresso?.(feitas, total),
    });
    r.novos = g.inseridos;
    // As linhas da importação começam na 2, como na planilha.
    for (const e of [...g.erros, ...g.ignorados]) r.falhas.push({ nome: novos[e.linha - 2]?.c.nome || "Produto", msg: e.msg });
  }

  let feitos = novos.length;
  for (const { c, l } of mudar) {
    const dados = Object.fromEntries(Object.entries(c.mudancas).map(([campo, m]) => [campo, m.para]));
    const { data, error } = await supabase
      .from("estoque_produtos")
      .update({ ...dados, updated_at: new Date().toISOString() })
      .eq("org_id", orgId)
      .eq("id", c.produto.id)
      .select("id");
    if (error || !data?.length) r.falhas.push({ nome: c.nome, msg: "O preço não foi gravado. Tente de novo." });
    else {
      r.atualizados++;
      if (l.resposta && l.resposta !== "outro") await marcarComoApelido(c.produto.id, c.nome).catch(() => {});
    }
    aoProgresso?.(++feitos, total);
  }
  return r;
}
