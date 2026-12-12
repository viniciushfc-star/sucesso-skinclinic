/**
 * Portal: uso da minha imagem (separado do prontuário).
 * A paciente vê o que vale hoje e o histórico, autoriza com nome e assinatura
 * ou revoga (volta para "só no prontuário"). Cada mudança vira um registro novo.
 */
import { toast } from "./ui/toast.client.js";
import { carregando } from "./ui/icones.client.js";
import { t } from "../i18n/index.js";
import { recursoDisponivel } from "../core/regiao.js";
import { criarQuadroAssinatura } from "../ui/quadro-assinatura.js";
import { hashContrato, nomeCompletoValido } from "../utils/contrato.js";
import { dataHora as fmtDataHora } from "../utils/formato.js";
import {
  NIVEIS_IMAGEM,
  VERSAO_CONSENTIMENTO_IMAGEM,
  consentimentoAtual,
  linhaHistoricoImagem,
  rotuloNivel,
  textoConsentimentoImagem,
} from "../utils/fotos-padronizadas.js";
import { listConsentimentoImagemByToken, setConsentimentoImagemByToken } from "./client-portal.service.js";

const app = document.getElementById("app");
let limparQuadro = null;

function esc(s) {
  const div = document.createElement("div");
  div.textContent = s == null ? "" : String(s);
  return div.innerHTML;
}

export function destroy() {
  if (limparQuadro) limparQuadro();
  limparQuadro = null;
}

export async function init() {
  destroy();
  app.innerHTML = carregando(t("Carregando…"));
  let historico = [];
  try {
    historico = await listConsentimentoImagemByToken();
  } catch (err) {
    app.innerHTML = `<section class="client-header"><h2>${esc(t("Uso da minha imagem"))}</h2><p class="client-hint">${esc(err.message)}</p></section>
      <p><a href="#dashboard">${esc(t("← Voltar ao início"))}</a></p>`;
    return;
  }
  desenhar(historico);
}

function desenhar(historico) {
  const { nivel } = consentimentoAtual(historico);
  const clinica = historico[0]?.clinica || "";
  const lgpd = recursoDisponivel("lgpd");
  app.innerHTML = `
    <section class="client-header">
      <h2>${esc(t("Uso da minha imagem"))}</h2>
      <p class="client-hint">${esc(t("Esta autorização é separada do seu prontuário. Você escolhe se as fotos do tratamento podem ser usadas além do prontuário, e pode mudar quando quiser."))}${lgpd ? ` ${esc(t("(LGPD)"))}` : ""}</p>
      <p class="imagem-consent-atual imagem-consent-atual--${esc(nivel)}">${esc(t("Hoje vale"))}: <strong>${esc(t(rotuloNivel(nivel)))}</strong></p>
    </section>
    <form id="formImagem" class="portal-contrato-assinar">
      <fieldset class="imagem-consent-niveis">
        ${NIVEIS_IMAGEM.map(
          (n) => `<label class="imagem-consent-nivel"><input type="radio" name="imagemNivel" value="${esc(n.chave)}" ${n.chave === nivel ? "checked" : ""}>
            <strong>${esc(t(n.rotulo))}</strong><span>${esc(t(n.texto))}</span></label>`
        ).join("")}
      </fieldset>
      <label for="imagemNome">${esc(t("Seu nome completo, como no documento"))}</label>
      <input type="text" id="imagemNome" autocomplete="name" required>
      <div id="imagemAssinaturaWrap">
        <label>${esc(t("Sua assinatura"))}</label>
        <div class="portal-assinatura-quadro">
          <canvas id="quadroImagem" aria-label="${esc(t("Quadro para desenhar a assinatura"))}"></canvas>
          <button type="button" class="btn-secondary btn-sm" id="btnLimparImagem">${esc(t("Limpar"))}</button>
        </div>
      </div>
      <p class="client-hint">${esc(t("Fotos para divulgação não recebem filtro nem retoque e não prometem resultado. A revogação não apaga o que já foi publicado antes do pedido, mas a clínica não publica de novo."))}</p>
      <button type="submit" class="btn-primary">${esc(t("Salvar minha escolha"))}</button>
    </form>
    ${historico.length ? `<details class="imagem-consent-historico"><summary>${esc(t("Histórico"))} (${historico.length})</summary>
      <ul>${historico.map((h) => `<li>${esc(linhaHistoricoImagem(h, (iso) => fmtDataHora(new Date(iso)), t))}</li>`).join("")}</ul></details>` : ""}
    <p><a href="#dashboard">${esc(t("← Voltar ao início"))}</a></p>`;

  const quadro = criarQuadroAssinatura(document.getElementById("quadroImagem"));
  limparQuadro = quadro.destruir;
  document.getElementById("btnLimparImagem").addEventListener("click", quadro.limpar);
  const escolhido = () => document.querySelector('input[name="imagemNivel"]:checked')?.value || "prontuario";
  // Para ficar só no prontuário (revogar) basta o nome; para autorizar, assinatura.
  const atualizarAssinatura = () => {
    document.getElementById("imagemAssinaturaWrap").hidden = escolhido() === "prontuario";
  };
  document.querySelectorAll('input[name="imagemNivel"]').forEach((r) => r.addEventListener("change", atualizarAssinatura));
  atualizarAssinatura();

  document.getElementById("formImagem").addEventListener("submit", async (e) => {
    e.preventDefault();
    const n = escolhido();
    if (n === nivel && historico.length) return toast(t("Essa já é a sua escolha atual."));
    const nome = document.getElementById("imagemNome").value.trim();
    if (!nomeCompletoValido(nome)) return toast(t("Escreva seu nome completo (nome e sobrenome)."));
    if (n !== "prontuario" && !quadro.temTraco()) return toast(t("Desenhe sua assinatura no quadro."));
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const texto = textoConsentimentoImagem(n, { nome, clinica });
      const hash = await hashContrato(texto);
      await setConsentimentoImagemByToken({
        nivel: n,
        nome,
        assinatura: n === "prontuario" ? null : quadro.imagem(),
        versao: VERSAO_CONSENTIMENTO_IMAGEM,
        hash,
      });
      toast(n === "prontuario" ? t("Pronto. Suas fotos ficam só no prontuário.") : t("Autorização registrada. A clínica já recebeu."));
      await init();
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  });
}

/** Botão no painel do portal. */
export async function botaoImagemNoPainel() {
  const acoes = document.querySelector(".portal-acoes-grid");
  if (!acoes || document.getElementById("btnImagemPortal")) return;
  const { icone } = await import("./ui/icones.client.js");
  acoes.insertAdjacentHTML("beforeend", `<button type="button" id="btnImagemPortal" class="portal-acao">${icone("camera")}<span>${esc(t("Uso da minha imagem"))}</span></button>`);
  document.getElementById("btnImagemPortal").addEventListener("click", () => { window.location.hash = "#imagem"; });
}
