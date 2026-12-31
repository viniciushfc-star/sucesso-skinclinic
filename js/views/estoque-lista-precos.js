/**
 * Cadastrar produtos pela lista de preços (PDF ou foto).
 * Mandar o arquivo → conferir as colunas e os produtos → gravar. Nada grava antes de conferir.
 */
import { openModal, closeModal } from "../ui/modal.js";
import { toastErro } from "../ui/toast.js";
import { mensagemDeErro } from "../core/errors.js";
import { carregarCssDaTela } from "../core/css-telas.js";
import { dinheiro } from "../utils/formato.js";
import { PRECOS, conferirLista, resumoLista, textoPreco } from "../utils/lista-precos.js";
import { arquivoDaLista, carregarProdutos, gravarLista, lerListaDePrecos } from "../services/lista-precos.service.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const el = (id) => document.getElementById(id);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

function travar(sim, texto) {
  const b = document.querySelector('#modalForm button[type="submit"]');
  if (!b) return;
  b.disabled = sim;
  if (texto) b.textContent = texto;
}

export function abrirListaDePrecos({ depois, arquivo } = {}) {
  carregarCssDaTela("estoque");
  const sinal = { parar: false };
  openModal(
    "Cadastrar pela lista de preços",
    `<p class="view-hint">Mande o PDF (ou uma foto) da lista. O aplicativo lê os produtos e os três preços: quanto você paga, quanto o profissional paga e quanto o cliente final paga.</p>
     <label for="lpArquivo">Lista de preços</label>
     <input type="file" id="lpArquivo" accept="application/pdf,.pdf,image/*">
     <p class="view-hint">Até 3 MB. Você confere tudo antes de cadastrar. A leitura é feita por IA e gasta usos do plano: um a cada 40 produtos, mais ou menos.</p>
     <p id="lpAndamento" class="lp-andamento" role="status" aria-live="polite"></p>`,
    async () => {
      const file = el("lpArquivo")?.files?.[0];
      if (!file) return toastErro("Escolha o arquivo da lista.");
      const andamento = el("lpAndamento");
      travar(true, "Lendo…");
      el("lpArquivo").disabled = true;
      andamento.textContent = "Lendo a lista. Pode levar um minuto. Deixe esta tela aberta.";
      try {
        const [ctx, lista] = await Promise.all([
          carregarProdutos(),
          arquivoDaLista(file).then((arquivo) => lerListaDePrecos(arquivo, {
            sinal,
            aoProgresso: (n) => { andamento.textContent = `${plural(n, "produto lido", "produtos lidos")} até agora…`; },
          })),
        ]);
        if (sinal.parar) return;
        if (!lista.itens.length) throw new Error("Não achei produtos com preço neste arquivo. Confira se é a lista certa ou mande uma foto mais nítida.");
        conferir({ lista, ctx, nomeArquivo: file.name, depois });
      } catch (e) {
        if (sinal.parar) return;
        andamento.textContent = "";
        el("lpArquivo").disabled = false;
        travar(false, "Ler a lista");
        toastErro(mensagemDeErro(e, "Não consegui ler a lista. Tente de novo."));
      }
    },
    () => { sinal.parar = true; },
    { submitLabel: "Ler a lista" }
  );
  if (arquivo) {
    const dt = new DataTransfer();
    dt.items.add(arquivo);
    el("lpArquivo").files = dt.files;
  }
}

const MOTIVOS = {
  fora: "Não vai entrar.",
  igual: "Já está no cadastro com estes preços.",
  sem_nome: "Escreva o nome do produto.",
  preco_ruim: "Não entendi um dos preços. Use só números, como 120,50.",
  desativado: "Este produto está desativado no cadastro. Reative em Estoque ou desmarque.",
  repetido: "Este produto já aparece antes na lista. Mude o nome ou desmarque.",
};

function situacaoHtml(c, l, n) {
  const avisos = c.avisos.map((a) => `<p class="lp-aviso">${esc(a)} Confira.</p>`).join("");
  if (c.situacao === "novo" && !c.candidatos.length) return `<p class="lp-tag lp-tag--novo">Produto novo</p>${avisos}`;
  const pergunta = c.candidatos.length
    ? `<label class="lp-campo">Já existe um parecido. É o mesmo?
        <select data-lp="resposta" data-n="${n}">
          <option value="">Escolha</option>
          ${c.candidatos.map((p) => `<option value="${esc(p.id)}"${l.resposta === p.id ? " selected" : ""}>Sim, é ${esc(p.nome)}</option>`).join("")}
          <option value="outro"${l.resposta === "outro" ? " selected" : ""}>Não, é outro produto</option>
        </select></label>`
    : "";
  if (c.situacao === "perguntar" || c.situacao === "novo") return pergunta + avisos;
  if (c.situacao === "atualizar") {
    const mudou = PRECOS.filter((p) => c.mudancas[p.campo])
      .map(({ campo, rotulo }) => `${rotulo}: ${c.mudancas[campo].de == null ? "sem preço" : dinheiro(c.mudancas[campo].de)} → ${dinheiro(c.mudancas[campo].para)}`);
    return `${pergunta}<p class="lp-tag">Já cadastrado como ${esc(c.produto.nome)}. Muda: ${esc(mudou.join("; "))}</p>${avisos}`;
  }
  const calmo = c.situacao === "fora" || c.situacao === "igual";
  return `${pergunta}<p class="${calmo ? "lp-tag" : "lp-aviso"}">${MOTIVOS[c.situacao]}</p>${avisos}`;
}

function conferir({ lista, ctx, nomeArquivo, depois }) {
  const colunas = lista.colunas;
  const linhas = lista.itens.map((i) => ({ ...i, edit: {}, incluir: true, resposta: "" }));
  const memo = new Map();
  let conferidas = [];
  let gravando = false;

  const seletor = ({ papel, rotulo }) => {
    const atual = colunas.findIndex((c) => c.papel === papel);
    return `<label class="lp-campo">${rotulo}
      <select data-lp="coluna" data-papel="${papel}">
        <option value="-1">Não está na lista</option>
        ${colunas.map((c, n) => `<option value="${n}"${n === atual ? " selected" : ""}>${esc(c.nome)}</option>`).join("")}
      </select></label>`;
  };
  const cartao = (l, n) => `<li class="lp-item" data-item="${n}">
      <div class="lp-topo">
        <input type="checkbox" data-lp="incluir" data-n="${n}"${l.incluir ? " checked" : ""} aria-label="Cadastrar ${esc(l.nome)}">
        <input type="text" data-lp="nome" data-n="${n}" value="${esc(l.nome)}" maxlength="160" aria-label="Nome do produto">
      </div>
      <div class="lp-precos">
        ${PRECOS.map(({ papel, rotulo }) => `<label class="lp-campo">${rotulo}<input type="text" inputmode="decimal" data-lp="preco" data-papel="${papel}" data-n="${n}" value="${esc(textoPreco(l, papel, colunas))}" placeholder="R$"></label>`).join("")}
      </div>
      <div data-situacao></div>
    </li>`;

  openModal(
    "Confira a lista",
    `${lista.incompleta ? `<p class="lp-aviso">A leitura parou antes do fim. Estes produtos podem ser cadastrados; depois mande o resto da lista em outro arquivo.</p>` : ""}
     <p class="view-hint">${linhas.length === 1 ? "Li 1 produto" : `Li ${linhas.length} produtos`} em ${esc(nomeArquivo || "sua lista")}. Compare com o arquivo: a IA pode errar ou pular uma linha.</p>
     <fieldset class="lp-colunas"><legend>Qual coluna da lista é cada preço?</legend>${PRECOS.map(seletor).join("")}<p id="lpSobra" class="lp-aviso" role="status"></p></fieldset>
     <p id="lpResumo" class="lp-resumo" role="status" aria-live="polite"></p>
     <ul id="lpLista" class="lp-lista"></ul>`,
    salvar,
    null,
    { submitLabel: "Cadastrar", cardClass: "modal-card--lista" }
  );
  const ul = el("lpLista");
  const campos = el("modalFields");

  function atualizar() {
    conferidas = conferirLista(linhas, colunas, ctx.produtos, memo);
    conferidas.forEach((c, n) => {
      const item = ul.children[n];
      const alvo = item.querySelector("[data-situacao]");
      const html = situacaoHtml(c, linhas[n], n);
      if (alvo.dataset.html !== html) {
        alvo.innerHTML = html;
        alvo.dataset.html = html;
      }
      item.classList.toggle("lp-item--fora", c.situacao === "fora");
    });
    const sobra = colunas.filter((c) => !c.papel).map((c) => c.nome);
    el("lpSobra").textContent = sobra.length ? `Sem uso: ${sobra.join(", ")}. Se for um dos três preços, escolha acima.` : "";
    const r = resumoLista(conferidas);
    const partes = [];
    if (r.novos) partes.push(plural(r.novos, "produto novo", "produtos novos"));
    if (r.atualizar) partes.push(`${plural(r.atualizar, "preço", "preços")} para atualizar`);
    if (r.iguais) partes.push(`${r.iguais} sem mudança`);
    if (r.pendentes) partes.push(plural(r.pendentes, "para resolver", "para resolver"));
    el("lpResumo").textContent = partes.join(" · ") || "Nenhum produto marcado.";
    if (!gravando) travar(false, r.novos + r.atualizar ? `Salvar ${plural(r.novos + r.atualizar, "produto", "produtos")}` : "Salvar");
    return r;
  }
  function desenhar() {
    ul.innerHTML = linhas.map(cartao).join("");
    atualizar();
  }

  campos.onchange = (e) => {
    const { lp, n, papel } = e.target.dataset || {};
    if (!lp || gravando || !ul.isConnected) return;
    if (lp === "coluna") {
      const nova = Number(e.target.value);
      colunas.forEach((c, i) => {
        if (i === nova) c.papel = papel;
        else if (c.papel === papel) c.papel = null;
      });
      // A coluna escolhida pode ter saído de outro preço: os três seletores mostram como ficou.
      campos.querySelectorAll('[data-lp="coluna"]').forEach((s) => { s.value = String(colunas.findIndex((c) => c.papel === s.dataset.papel)); });
      return desenhar();
    }
    const l = linhas[Number(n)];
    if (lp === "incluir") l.incluir = e.target.checked;
    if (lp === "nome") Object.assign(l, { nome: e.target.value, resposta: "" });
    if (lp === "preco") l.edit[papel] = e.target.value;
    if (lp === "resposta") l.resposta = e.target.value;
    atualizar();
  };

  async function salvar() {
    if (gravando) return;
    const r = atualizar();
    if (r.pendentes) {
      const n = conferidas.findIndex((c) => !["novo", "atualizar", "igual", "fora"].includes(c.situacao));
      ul.children[n].scrollIntoView({ block: "center" });
      return toastErro(`Falta resolver ${plural(r.pendentes, "produto", "produtos")}. Se não quiser cadastrar, desmarque.`);
    }
    if (!r.novos && !r.atualizar) return toastErro("Não há nada para salvar.");
    gravando = true;
    travar(true, "Salvando…");
    campos.querySelectorAll("input, select").forEach((i) => { i.disabled = true; });
    try {
      const feito = await gravarLista({
        linhas, conferidas, ctx, arquivo: nomeArquivo,
        aoProgresso: (n, total) => travar(true, `Salvando ${n} de ${total}…`),
      });
      mostrarResultado(feito);
    } catch (e) {
      gravando = false;
      campos.querySelectorAll("input, select").forEach((i) => { i.disabled = false; });
      atualizar();
      toastErro(mensagemDeErro(e, "Não consegui salvar. Tente de novo."));
    }
    // Atualiza a tela de trás sem segurar o resultado.
    Promise.resolve(depois?.()).catch(() => {});
  }
  desenhar();
}

function mostrarResultado({ novos, atualizados, falhas }) {
  openModal(
    "Lista cadastrada",
    `<p>${plural(novos, "produto novo cadastrado", "produtos novos cadastrados")}.</p>
     <p>${plural(atualizados, "produto com preço atualizado", "produtos com preço atualizado")}.</p>
     ${falhas.length ? `<p class="lp-aviso">${plural(falhas.length, "não entrou", "não entraram")}:</p><ul>${falhas.map((f) => `<li>${esc(f.nome)}: ${esc(f.msg)}</li>`).join("")}</ul>` : ""}
     <p class="view-hint">O saldo não mudou: a quantidade entra em “Chegou produto”. ${novos ? "Para desfazer os produtos novos, use Exportar e importar, em Importações feitas." : ""}</p>
     <p class="view-hint">Nenhum produto foi liberado para profissionais. Isso você escolhe em Pedidos de profissionais, na aba Produtos liberados.</p>`,
    closeModal,
    null,
    { submitLabel: "Entendi" }
  );
}
