/**
 * Configurações › Equipe › aba "Menu": a dona escolhe o que aparece no menu de cada função.
 * Marcar aqui não dá permissão: item que a função não pode abrir aparece com "—".
 */
import { t } from "../i18n/index.js";
import { toast } from "./toast.js";
import { recursoDisponivel } from "../core/regiao.js";
import { ROLE_PERMISSIONS } from "../core/permissions.map.js";
import { carregarEscolhaMenu, salvarEscolhaMenu } from "../services/menu-funcao.service.js";
import { ITENS_MENU, FUNCOES, PAPEL_DA_FUNCAO, itensDaFuncao, itensPossiveisDaFuncao } from "../utils/menu-funcao.js";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Itens que aparecem na tabela (Vale-presente só onde o país tem). */
function itensDaTabela() {
  return ITENS_MENU.filter((i) => !i.recurso || recursoDisponivel(i.recurso));
}

function possiveis() {
  const mapa = {};
  for (const f of FUNCOES) mapa[f.id] = new Set(itensPossiveisDaFuncao(f.id, ROLE_PERMISSIONS[PAPEL_DA_FUNCAO[f.id]]));
  return mapa;
}

function tabelaHtml(escolha) {
  const pode = possiveis();
  const cab = FUNCOES.map((f) => `<th scope="col">${esc(t(f.rotulo))}</th>`).join("");
  const linhas = itensDaTabela()
    .map((item) => {
      const celulas = FUNCOES.map((f) => {
        if (!pode[f.id].has(item.chave)) {
          return `<td class="menu-funcao-sem" title="${esc(t("Esta função não tem permissão para esta tela"))}">—</td>`;
        }
        const marcado = itensDaFuncao(f.id, escolha).includes(item.chave);
        const rotulo = `${t(item.rotulo)} · ${t(f.rotulo)}`;
        return `<td><input type="checkbox" data-menu-funcao="${f.id}" data-menu-item="${item.chave}" aria-label="${esc(rotulo)}"${marcado ? " checked" : ""}></td>`;
      }).join("");
      const nota = item.chave === "anamnese" ? `<br><small class="view-hint">${esc(t("Só aparece se a Anamnese estiver ligada em Configurações › Minha clínica."))}</small>` : "";
      return `<tr><th scope="row">${esc(t(item.rotulo))}${nota}</th>${celulas}</tr>`;
    })
    .join("");
  return `<div class="menu-funcao-tabela-wrap"><table class="menu-funcao-tabela"><thead><tr><th scope="col">${esc(t("Item do menu"))}</th>${cab}</tr></thead><tbody>${linhas}</tbody></table></div>`;
}

function lerEscolha(raiz) {
  const escolha = {};
  for (const f of FUNCOES) escolha[f.id] = [];
  raiz.querySelectorAll("input[data-menu-funcao]").forEach((cb) => {
    if (cb.checked) escolha[cb.dataset.menuFuncao].push(cb.dataset.menuItem);
  });
  return escolha;
}

/** Desenha o quadro na aba "Menu" da Equipe (só a dona chega aqui). */
export async function renderEditorMenuFuncao(raiz) {
  if (!raiz) return;
  const escolha = await carregarEscolhaMenu({ recarregar: true });
  raiz.innerHTML = `
    <h3 class="view-card-title">${esc(t("Menu de cada função"))}</h3>
    <p class="view-hint">${esc(t("Cada pessoa vê primeiro só o que usa no dia a dia. O resto que ela pode abrir fica no botão “Mais”, no fim do menu."))}</p>
    <p class="view-hint">${esc(t("Isto só organiza o menu: não dá nem tira permissão. Quem não tem permissão continua sem ver a tela."))}</p>
    <form id="menuFuncaoForm">
      ${tabelaHtml(escolha)}
      <div class="menu-funcao-acoes">
        <button type="submit" class="btn-primary">${esc(t("Salvar"))}</button>
        <button type="button" class="btn-secondary" id="menuFuncaoPadrao">${esc(t("Voltar ao padrão"))}</button>
      </div>
    </form>`;

  const form = raiz.querySelector("#menuFuncaoForm");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await salvarEscolhaMenu(lerEscolha(form));
      toast(t("Menu salvo. A equipe vê a mudança ao abrir o app de novo."), "success");
    } catch (err) {
      toast(err, "error");
    } finally {
      btn.disabled = false;
    }
  });
  raiz.querySelector("#menuFuncaoPadrao").addEventListener("click", async () => {
    try {
      await salvarEscolhaMenu({});
      await renderEditorMenuFuncao(raiz);
      toast(t("Menu de volta ao padrão."));
    } catch (err) {
      toast(err, "error");
    }
  });
}
