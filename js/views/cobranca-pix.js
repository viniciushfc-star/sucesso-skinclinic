/**
 * Janela "Cobrar por Pix": gera o Pix, mostra o copia e cola, envia pelo WhatsApp
 * e acompanha até o pagamento cair (a baixa no financeiro é automática).
 */
import { toast, toastErro } from "../ui/toast.js";
import { gerarPix, gerarSinalAgenda, simularPagamentoPix, situacaoPix } from "../services/pagamento-app.service.js";
import { textoPixParaPaciente } from "../utils/pix-texto.js";
import { textoSinalParaPaciente } from "../utils/sinal-agendamento.js";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const brl = (v) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;

export { textoPixParaPaciente };

/** Abre a janela. Devolve uma promessa que resolve com true se o Pix foi pago. */
export function abrirCobrancaPix({ valor = 0, descricao = "", agendaId = null, clientId = null, nome = "", telefone = "", clinica = "", teste = false, sinal = false, data = "", hora = "" } = {}) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "sc-pergunta pix-janela";
    d.innerHTML = `
      <h2 class="sc-pergunta-titulo">${sinal ? "Cobrar sinal" : "Cobrar por Pix"}</h2>
      ${teste ? '<p class="pix-aviso-teste">Modo de teste: este Pix não recebe dinheiro de verdade.</p>' : ""}
      <div class="pix-passo" data-passo="valor">
        ${sinal ? '<p class="view-hint">O sinal garante o horário e é descontado na baixa do atendimento. Deixe o valor vazio para usar a % configurada (ou o sinal fixo do procedimento).</p>' : ""}
        <label class="pix-label">Valor<input type="number" id="pixValor" min="0.01" step="0.01" value="${esc(Number(valor) > 0 ? Number(valor).toFixed(2) : "")}"></label>
        ${sinal ? '<label class="pix-label" id="pixCpfWrap" hidden>CPF da paciente (o Asaas pede)<input type="text" id="pixCpf" inputmode="numeric" maxlength="14" autocomplete="off"></label>' : `<label class="pix-label">Descrição (aparece no financeiro)<input type="text" id="pixDescricao" maxlength="140" value="${esc(descricao)}"></label>`}
        <div class="pix-acoes"><button type="button" class="btn-primary" id="pixGerar">Gerar Pix</button><button type="button" class="btn-secondary" id="pixFechar1">Cancelar</button></div>
      </div>
      <div class="pix-passo" data-passo="pagar" hidden>
        <p class="pix-valor" id="pixValorTexto"></p>
        <img id="pixQr" class="pix-qr" alt="QR Code do Pix" hidden>
        <label class="pix-label">Pix copia e cola<textarea id="pixCodigo" rows="3" readonly></textarea></label>
        <div class="pix-acoes">
          <button type="button" class="btn-primary" id="pixCopiar">Copiar código</button>
          ${telefone ? '<a class="btn-secondary" id="pixWhats" target="_blank" rel="noopener noreferrer">Enviar pelo WhatsApp</a>' : ""}
        </div>
        <p class="pix-status" id="pixStatus" aria-live="polite">Aguardando o pagamento…</p>
        <div class="pix-acoes">
          ${teste ? '<button type="button" class="btn-secondary" id="pixSimular">Simular pagamento (teste)</button>' : ""}
          <button type="button" class="btn-link" id="pixFechar2">Fechar (o pagamento continua valendo)</button>
        </div>
      </div>`;
    document.body.appendChild(d);
    d.showModal();

    let timer = null;
    let pago = false;
    const fechar = () => {
      clearInterval(timer);
      d.close();
      d.remove();
      resolve(pago);
    };
    d.addEventListener("cancel", (e) => {
      e.preventDefault();
      fechar();
    });
    d.querySelector("#pixFechar1").onclick = fechar;
    d.querySelector("#pixFechar2").onclick = fechar;

    const marcarPago = () => {
      pago = true;
      clearInterval(timer);
      const st = d.querySelector("#pixStatus");
      st.textContent = "Pagamento recebido. A entrada já está no financeiro.";
      st.classList.add("is-pago");
      toast("Pix recebido e lançado no financeiro.");
    };

    d.querySelector("#pixGerar").onclick = async (ev) => {
      const btn = ev.currentTarget;
      const v = Number(d.querySelector("#pixValor").value);
      if (!sinal && !(v > 0)) return toast("Informe o valor.");
      btn.disabled = true;
      try {
        let cobranca;
        let prazo = null;
        if (sinal) {
          let r;
          try {
            r = await gerarSinalAgenda({ agenda_id: agendaId, valor: v, cpf: d.querySelector("#pixCpf")?.value || "" });
          } catch (err) {
            if (err.precisaCpf) {
              d.querySelector("#pixCpfWrap").hidden = false;
              d.querySelector("#pixCpf").focus();
              if (err.valor && !(v > 0)) d.querySelector("#pixValor").value = Number(err.valor).toFixed(2);
            }
            throw err;
          }
          if (r.ja_pago) {
            pago = true;
            toast("Este sinal já está pago.");
            fechar();
            return;
          }
          cobranca = r.cobranca;
          prazo = r.prazo;
        } else {
          ({ cobranca } = await gerarPix({ valor: v, descricao: d.querySelector("#pixDescricao").value, agenda_id: agendaId, client_id: clientId }));
        }
        d.querySelector('[data-passo="valor"]').hidden = true;
        d.querySelector('[data-passo="pagar"]').hidden = false;
        d.querySelector("#pixValorTexto").textContent = brl(cobranca.valor);
        d.querySelector("#pixCodigo").value = cobranca.copia_e_cola || "";
        if (cobranca.qr_base64) {
          const img = d.querySelector("#pixQr");
          img.src = `data:image/png;base64,${cobranca.qr_base64}`;
          img.hidden = false;
        }
        const wa = d.querySelector("#pixWhats");
        if (wa) {
          let dig = String(telefone).replace(/\D/g, "");
          if (dig.length === 10 || dig.length === 11) dig = "55" + dig;
          const texto = sinal
            ? textoSinalParaPaciente({ nome, clinica, valor: cobranca.valor, copiaECola: cobranca.copia_e_cola, data, hora, prazo })
            : textoPixParaPaciente({ nome, clinica, valor: cobranca.valor, copiaECola: cobranca.copia_e_cola });
          wa.href = `https://wa.me/${dig}?text=${encodeURIComponent(texto)}`;
        }
        d.querySelector("#pixCopiar").onclick = async () => {
          try {
            await navigator.clipboard.writeText(cobranca.copia_e_cola);
            toast("Código Pix copiado.");
          } catch {
            d.querySelector("#pixCodigo").select();
            toast("Selecione e copie o código.");
          }
        };
        d.querySelector("#pixSimular")?.addEventListener("click", async () => {
          try {
            await simularPagamentoPix(cobranca.id);
            marcarPago();
          } catch (err) {
            toastErro(err);
          }
        });
        // Acompanha o pagamento (o aviso da operadora dá a baixa no servidor).
        timer = setInterval(async () => {
          try {
            const s = await situacaoPix(cobranca.id);
            if (s.status === "pago") marcarPago();
          } catch (_) { /* tenta de novo no próximo ciclo */ }
        }, 5000);
      } catch (err) {
        toastErro(err);
        btn.disabled = false;
      }
    };
  });
}
