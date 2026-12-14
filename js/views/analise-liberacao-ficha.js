import { mensagemDeErro, mensagemParaTela } from "../core/errors.js";
/**
 * Bloco "Análise de pele pelo portal" na ficha: a clínica libera cada envio.
 * Sem liberação a paciente não envia, e a IA não é chamada (controle de custo).
 */

import { AVISO_IA_CLINICA } from "../utils/avisos-legais.js";
import { cancelarLiberacao, contarLiberacoesPendentes, liberarAnalise } from "../services/analise-pele.service.js";
import { createClientPortalSession } from "../services/clientes.service.js";
import { mostrarLinkPortalCadastro } from "../utils/portal-link-cadastro.js";

export async function montarLiberacaoAnaliseFicha(el, client, { canEdit = false, toast, openModal } = {}) {
  if (!el || !client?.id) return;
  const recarregar = () => montarLiberacaoAnaliseFicha(el, client, { canEdit, toast, openModal });
  let pendentes = 0;
  try {
    pendentes = await contarLiberacoesPendentes(client.id);
  } catch (err) {
    el.innerHTML = `<h4 class="cliente-contratos-titulo">Análise de pele pelo portal</h4><p class="client-hint">${mensagemParaTela(err)}</p>`;
    return;
  }
  el.innerHTML = `
    <h4 class="cliente-contratos-titulo">Análise de pele pelo portal</h4>
    <p class="client-hint">A paciente só envia fotos para análise quando você libera. Cada liberação vale um envio e uma chamada à IA.</p>
    <p class="client-hint aviso-legal">${AVISO_IA_CLINICA}</p>
    <p class="cliente-liberacao-status">${pendentes ? `<strong>${pendentes} liberada(s)</strong>, aguardando a paciente enviar.` : "Nenhuma análise liberada no momento."}</p>
    ${canEdit ? `<div class="cliente-consent-actions">
      <button type="button" class="btn-secondary btn-sm" id="btnLiberarAnalise">Liberar análise de pele</button>
      ${pendentes ? `<button type="button" class="btn-secondary btn-sm" id="btnCancelarLiberacao">Cancelar liberação</button>` : ""}
    </div>` : ""}
  `;
  el.querySelector("#btnLiberarAnalise")?.addEventListener("click", async () => {
    try {
      await liberarAnalise(client.id);
      await recarregar();
      const { url } = await createClientPortalSession(client.id);
      mostrarLinkPortalCadastro({ url: url.split("#")[0] + "#analise-pele", nome: client.name, telefone: client.phone }, { toast, openModal });
      toast("Análise liberada. Envie o link para a paciente.");
    } catch (err) {
      toast(mensagemDeErro(err, "Não foi possível liberar."));
    }
  });
  el.querySelector("#btnCancelarLiberacao")?.addEventListener("click", async () => {
    try {
      await cancelarLiberacao(client.id);
      toast("Liberação cancelada.");
      recarregar();
    } catch (err) {
      toast(mensagemDeErro(err));
    }
  });
}
