/**
 * Configurações › Empresa: WhatsApp oficial da clínica (lembrete automático).
 * A chave de acesso vai direto para o servidor, que confere na Meta e guarda cifrada.
 */
import { apiFetch } from "../core/api-fetch.js";
import { toast } from "../ui/toast.js";
import { getActiveOrg } from "../core/org.js";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const ROTULO_MODELO = {
  APPROVED: ["Aprovado", "ok"],
  PENDING: ["Em análise na Meta", "espera"],
  IN_APPEAL: ["Em análise na Meta", "espera"],
  REJECTED: ["Recusado pela Meta", "erro"],
  PAUSED: ["Pausado pela Meta", "erro"],
  DISABLED: ["Desativado pela Meta", "erro"],
  AUSENTE: ["Ainda não criado", "info"],
};
export function rotuloModelo(status) {
  return ROTULO_MODELO[status] || ROTULO_MODELO.AUSENTE;
}

async function chamar(metodo, corpo) {
  const url = `/api/whatsapp-conexao?org=${encodeURIComponent(getActiveOrg() || "")}`;
  const res = await apiFetch(url, metodo === "GET" ? {} : { method: "POST", json: corpo });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Não foi possível concluir agora.");
  return json;
}

function formularioConexao(trocando) {
  return `
    <ol class="wa-passos">
      <li>No <strong>Meta Business</strong> (business.facebook.com), conecte o número da clínica ao <strong>WhatsApp Business Platform</strong>. Esse número passa a ser usado pelo sistema, não pelo app comum do celular.</li>
      <li>Em <em>WhatsApp › Configuração da API</em>, copie o <strong>ID do número de telefone</strong> e o <strong>ID da conta do WhatsApp Business</strong>.</li>
      <li>Em <em>Usuários do sistema</em>, gere uma <strong>chave de acesso permanente</strong> com as permissões <code>whatsapp_business_messaging</code> e <code>whatsapp_business_management</code>.</li>
    </ol>
    <div class="wa-campos">
      <label>ID do número de telefone<input type="text" id="waPhoneId" inputmode="numeric" autocomplete="off" placeholder="Ex.: 123456789012345"></label>
      <label>ID da conta do WhatsApp Business<input type="text" id="waWabaId" inputmode="numeric" autocomplete="off" placeholder="Ex.: 109876543210987"></label>
      <label>Chave de acesso permanente<input type="password" id="waToken" autocomplete="off" placeholder="Cole a chave aqui"></label>
    </div>
    <p class="view-hint">A chave vai direto para o servidor, que confere com a Meta e guarda cifrada. Ela não fica visível depois.</p>
    <div class="wa-acoes">
      <button type="button" class="btn-primary" id="waConectar">Conectar número</button>
      ${trocando ? '<button type="button" class="btn-secondary" id="waCancelarTroca">Cancelar</button>' : ""}
    </div>`;
}

function painelConectado(s) {
  const linhaModelo = (nome, st) => {
    const [rot, tipo] = rotuloModelo(st);
    return `<li><span>${esc(nome)}</span><span class="wa-selo wa-selo--${tipo}">${esc(rot)}</span></li>`;
  };
  const faltaModelo = ["AUSENTE", "REJECTED", undefined].includes(s.modelos?.vespera) || ["AUSENTE", "REJECTED", undefined].includes(s.modelos?.dia);
  const pronto = s.ativo && s.modelos?.vespera === "APPROVED" && s.modelos?.dia === "APPROVED";
  const pct = Math.min(100, Math.round(((s.usadas_no_mes || 0) / (s.limite_mensal || 1)) * 100));
  return `
    <p class="wa-numero"><strong>${esc(s.verified_name || "Número conectado")}</strong> · ${esc(s.display_phone || "")}
      <span class="wa-selo wa-selo--${pronto ? "ok" : s.ativo ? "espera" : "info"}">${pronto ? "Enviando lembretes" : s.ativo ? "Aguardando modelos" : "Pausado"}</span></p>
    <p class="wa-sub">Modelos de mensagem (a Meta aprova antes do primeiro envio)</p>
    <ul class="wa-modelos">
      ${linhaModelo("Véspera: lembrete com botão Confirmar presença", s.modelos?.vespera)}
      ${linhaModelo("No dia: lembrete com botão Confirmar presença", s.modelos?.dia)}
    </ul>
    <p class="wa-sub">Uso do mês</p>
    <div class="wa-uso" role="meter" aria-valuemin="0" aria-valuemax="${esc(s.limite_mensal)}" aria-valuenow="${esc(s.usadas_no_mes)}"><span style="width:${pct}%"></span></div>
    <p class="view-hint">${esc(s.usadas_no_mes || 0)} de ${esc(s.limite_mensal)} lembretes incluídos no plano. Ao chegar no limite, os lembretes do mês param e o e-mail continua.</p>
    <div class="wa-acoes">
      ${faltaModelo && s.tem_waba ? '<button type="button" class="btn-primary" id="waModelos">Pedir aprovação dos modelos</button>' : ""}
      <button type="button" class="btn-secondary" id="waAtualizar">Atualizar situação</button>
      <button type="button" class="btn-secondary" id="waPausar">${s.ativo ? "Pausar lembretes" : "Retomar lembretes"}</button>
      <button type="button" class="btn-link" id="waTrocar">Trocar número</button>
    </div>
    <p class="view-hint">Sai uma vez por dia, por volta das 8h: o da véspera para os horários de amanhã e o do dia para os horários de hoje com pelo menos 1 hora de antecedência. Quem pediu para não receber WhatsApp fica de fora.</p>`;
}

export async function montarWhatsappClinica(el) {
  if (!el) return;
  el.innerHTML = '<p class="view-hint">Carregando…</p>';
  let s;
  try {
    s = await chamar("GET");
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(err.message)}</p>`;
    return;
  }
  if (s.precisa_sql) {
    el.innerHTML = `<p class="view-hint">Para conectar o WhatsApp da clínica, rode <code>${esc(s.precisa_sql)}</code> no Supabase.</p>`;
    return;
  }
  const desenhar = (estado, trocando = false) => {
    el.innerHTML = estado.conectado && !trocando ? painelConectado(estado) : formularioConexao(trocando);
    ligar(estado);
  };
  const acao = async (botao, corpo, sucesso) => {
    botao.disabled = true;
    try {
      const novo = await chamar("POST", corpo);
      if (sucesso) toast(sucesso);
      desenhar(novo);
    } catch (err) {
      toast(err.message);
      botao.disabled = false;
    }
  };
  function ligar(estado) {
    el.querySelector("#waConectar")?.addEventListener("click", (e) => {
      const phone_number_id = el.querySelector("#waPhoneId").value.trim();
      const waba_id = el.querySelector("#waWabaId").value.trim();
      const token = el.querySelector("#waToken").value.trim();
      if (!phone_number_id || !token) return toast("Informe o ID do número e a chave de acesso.");
      acao(e.currentTarget, { acao: "salvar", phone_number_id, waba_id, token }, "Número conectado e conferido com a Meta.");
    });
    el.querySelector("#waCancelarTroca")?.addEventListener("click", () => desenhar(estado));
    el.querySelector("#waModelos")?.addEventListener("click", (e) =>
      acao(e.currentTarget, { acao: "modelos" }, "Modelos enviados para aprovação. A Meta costuma responder em minutos ou poucas horas.")
    );
    el.querySelector("#waAtualizar")?.addEventListener("click", (e) => acao(e.currentTarget, { acao: "atualizar" }));
    el.querySelector("#waPausar")?.addEventListener("click", (e) =>
      acao(e.currentTarget, { acao: estado.ativo ? "desligar" : "ligar" }, estado.ativo ? "Lembretes pausados." : "Lembretes retomados.")
    );
    el.querySelector("#waTrocar")?.addEventListener("click", () => desenhar(estado, true));
  }
  desenhar(s);
}
