/**
 * Configurações › Empresa: WhatsApp oficial da clínica (lembrete automático).
 * A chave de acesso vai direto para o servidor, que confere na Meta e guarda cifrada.
 */
import { avisoConfiguracao, mensagemParaTela } from "../core/errors.js";
import { apiFetch } from "../core/api-fetch.js";
import { toast, toastErro } from "../ui/toast.js";
import { getActiveOrg } from "../core/org.js";
import { t } from "../i18n/index.js";
import { dinheiro } from "../utils/formato.js";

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

/** Passos do assistente manual (exportado para teste). */
export const PASSOS_MANUAL = [
  {
    titulo: "Conta da Meta",
    html: `<p>Entre em <a href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noopener noreferrer">business.facebook.com</a> com o Facebook da clínica e adicione o número em <strong>WhatsApp › Números de telefone</strong>.</p>
      <p class="view-hint">Esse número passa a ser usado pelo sistema. Se ele já está no WhatsApp do celular, a Meta pede para apagar a conta do app antes. Dá para usar um número novo só para o sistema.</p>`,
  },
  {
    titulo: "IDs do número",
    html: `<p>Em <strong>WhatsApp › Configuração da API</strong>, copie os dois números longos:</p>
      <div class="wa-campos">
        <label>ID do número de telefone<input type="text" id="waPhoneId" inputmode="numeric" autocomplete="off" placeholder="Ex.: 123456789012345"></label>
        <label>ID da conta do WhatsApp Business<input type="text" id="waWabaId" inputmode="numeric" autocomplete="off" placeholder="Ex.: 109876543210987"></label>
      </div>`,
  },
  {
    titulo: "Chave permanente",
    html: `<p>Em <strong>Configurações do negócio › Usuários do sistema</strong>, crie um usuário (função Administrador), adicione o app e a conta do WhatsApp a ele e clique em <strong>Gerar token</strong> marcando <code>whatsapp_business_messaging</code> e <code>whatsapp_business_management</code>, validade <strong>Nunca</strong>.</p>
      <div class="wa-campos"><label>Chave de acesso permanente<input type="password" id="waToken" autocomplete="off" placeholder="Cole a chave aqui"></label></div>
      <p class="view-hint">A chave vai direto para o servidor, que confere com a Meta e guarda cifrada. Ela não fica visível depois.</p>`,
  },
];

function formularioConexao(trocando, estado = {}) {
  const emb = estado.cadastro_embutido || {};
  const passos = PASSOS_MANUAL.map(
    (p, i) => `<section class="wa-passo" data-passo="${i}" ${i ? "hidden" : ""}>
      <p class="wa-sub">Passo ${i + 1} de ${PASSOS_MANUAL.length} · ${esc(p.titulo)}</p>
      ${p.html}
      <div class="wa-acoes">
        ${i ? `<button type="button" class="btn-secondary" data-wa-ir="${i - 1}">Voltar</button>` : ""}
        ${i < PASSOS_MANUAL.length - 1 ? `<button type="button" class="btn-primary" data-wa-ir="${i + 1}">Próximo</button>` : '<button type="button" class="btn-primary" id="waConectar">Conectar número</button>'}
      </div>
    </section>`
  ).join("");
  return `
    ${
      emb.ligado
        ? `<div class="wa-embutido">
            <p><strong>Jeito mais fácil:</strong> entre com o Facebook da clínica e escolha o número. A Meta faz o resto, sem copiar códigos.</p>
            <div class="wa-acoes"><button type="button" class="btn-primary" id="waFacebook">Conectar com Facebook</button></div>
          </div>
          <details class="crm-mais"><summary>Prefiro conectar manualmente</summary>${passos}</details>`
        : passos
    }
    ${trocando ? '<div class="wa-acoes"><button type="button" class="btn-secondary" id="waCancelarTroca">Cancelar</button></div>' : ""}`;
}

/** Abre a janela da Meta (Embedded Signup) e devolve { code, phone_number_id, waba_id }. */
function cadastroFacebook(cfg) {
  return new Promise((resolve, reject) => {
    const dados = {};
    const ouvir = (ev) => {
      if (!/facebook\.com$/.test(new URL(ev.origin).hostname)) return;
      try {
        const m = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
        if (m?.type === "WA_EMBEDDED_SIGNUP" && m.data) Object.assign(dados, m.data);
      } catch {
        /* mensagens de outros scripts da Meta */
      }
    };
    window.addEventListener("message", ouvir);
    const abrir = () =>
      window.FB.login(
        (r) => {
          window.removeEventListener("message", ouvir);
          const code = r?.authResponse?.code;
          if (!code) return reject(new Error("A janela da Meta foi fechada antes de terminar."));
          resolve({ code, phone_number_id: dados.phone_number_id, waba_id: dados.waba_id });
        },
        { config_id: cfg.config_id, response_type: "code", override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: "3" } }
      );
    if (window.FB) return abrir();
    window.fbAsyncInit = () => {
      window.FB.init({ appId: cfg.app_id, autoLogAppEvents: true, xfbml: false, version: cfg.versao });
      abrir();
    };
    const sc = document.createElement("script");
    sc.src = "https://connect.facebook.net/pt_BR/sdk.js";
    sc.async = true;
    sc.crossOrigin = "anonymous";
    sc.onerror = () => reject(new Error("Não foi possível abrir a janela da Meta. Confira se algum bloqueador está ativo."));
    document.head.appendChild(sc);
  });
}

/**
 * Cartão "Economia no WhatsApp" do mês: pacientes que recebem pelo portal, avisos que
 * foram de graça (portal e janela de 24h) e a economia estimada em dinheiro.
 */
export function cartaoEconomiaHtml(e) {
  if (!e) return "";
  if (e.falta_sql) return `<div class="view-card wa-economia"><p class="view-hint">${esc(t("Economia no WhatsApp"))}: ${esc(avisoConfiguracao(`Economia no WhatsApp: falta ${e.falta_sql}`))}</p></div>`;
  const gratis = (e.pelo_portal || 0) + (e.janela_gratis || 0);
  return `<div class="view-card wa-economia">
    <h4 class="view-card-title">${esc(t("Economia no WhatsApp (este mês)"))}</h4>
    <div class="aval-metricas">
      <div><strong>${esc(e.pacientes_portal || 0)}</strong><span>${esc(t("pacientes já recebem pelo portal"))}</span></div>
      <div><strong>${esc(e.pelo_portal || 0)}</strong><span>${esc(t("avisos pelo portal em vez do WhatsApp"))}</span></div>
      <div><strong>${esc(e.janela_gratis || 0)}</strong><span>${esc(t("WhatsApp grátis (paciente escreveu há menos de 24h)"))}</span></div>
      <div><strong>${esc(dinheiro(e.economia_estimada || 0))}</strong><span>${esc(t("economia estimada"))}</span></div>
    </div>
    <p class="view-hint">${esc(t("Estimativa: {n} mensagens grátis × {c} (custo por mensagem configurado em Marketing › Campanhas). O valor real está na fatura da Meta.", { n: gratis, c: dinheiro(e.custo_por_mensagem || 0) }))} ${esc(t("{n} mensagens pagas no mês.", { n: e.pagas || 0 }))}</p>
  </div>`;
}

function painelConectado(s) {
  const linhaModelo = (nome, st) => {
    const [rot, tipo] = rotuloModelo(st);
    return `<li><span>${esc(nome)}</span><span class="wa-selo wa-selo--${tipo}">${esc(rot)}</span></li>`;
  };
  const faltaModelo = ["vespera", "dia", "pesquisa", "campanha"].some((k) => ["AUSENTE", "REJECTED", undefined].includes(s.modelos?.[k]));
  const pronto = s.ativo && s.modelos?.vespera === "APPROVED" && s.modelos?.dia === "APPROVED";
  const pct = Math.min(100, Math.round(((s.usadas_no_mes || 0) / (s.limite_mensal || 1)) * 100));
  return `
    <p class="wa-numero"><strong>${esc(s.verified_name || "Número conectado")}</strong> · ${esc(s.display_phone || "")}
      <span class="wa-selo wa-selo--${pronto ? "ok" : s.ativo ? "espera" : "info"}">${pronto ? "Enviando lembretes" : s.ativo ? "Aguardando modelos" : "Pausado"}</span></p>
    <p class="wa-sub">Modelos de mensagem (a Meta aprova antes do primeiro envio)</p>
    <ul class="wa-modelos">
      ${linhaModelo("Véspera: lembrete com botão Confirmar presença", s.modelos?.vespera)}
      ${linhaModelo("No dia: lembrete com botão Confirmar presença", s.modelos?.dia)}
      ${linhaModelo("Depois do atendimento: pesquisa de satisfação (nota de 1 a 5)", s.modelos?.pesquisa)}
      ${linhaModelo("Campanhas (marketing, a Meta cobra por mensagem): com botão Não quero receber", s.modelos?.campanha)}
    </ul>
    <p class="wa-sub">Uso do mês</p>
    <div class="wa-uso" role="meter" aria-valuemin="0" aria-valuemax="${esc(s.limite_mensal)}" aria-valuenow="${esc(s.usadas_no_mes)}"><span style="width:${pct}%"></span></div>
    <p class="view-hint">${esc(s.usadas_no_mes || 0)} de ${esc(s.limite_mensal)} lembretes incluídos no plano. Ao chegar no limite, os lembretes do mês param e o e-mail continua.</p>
    <p class="wa-sub">Testar o número</p>
    <div class="wa-campos"><label>Celular para receber o teste<input type="tel" id="waTestePara" inputmode="tel" placeholder="(11) 98888-7777"></label></div>
    <div class="wa-acoes"><button type="button" class="btn-secondary" id="waTeste">Enviar teste</button></div>
    <p class="view-hint">${s.recebe_mensagens ? "Recebendo as mensagens das pacientes (usado pelo robô de atendimento)." : "Ainda não recebe as mensagens das pacientes. Informe o ID da conta do WhatsApp Business ao conectar."}</p>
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
    el.innerHTML = `<p class="view-hint">${mensagemParaTela(err)}</p>`;
    return;
  }
  if (s.precisa_sql) {
    el.innerHTML = `<p class="view-hint">${esc(avisoConfiguracao(`WhatsApp da clínica: falta ${s.precisa_sql}`))}</p>`;
    return;
  }
  const desenhar = (estado, trocando = false) => {
    el.innerHTML = (estado.conectado && !trocando ? painelConectado(estado) : formularioConexao(trocando, estado)) + cartaoEconomiaHtml(s.economia);
    ligar(estado);
  };
  const acao = async (botao, corpo, sucesso) => {
    botao.disabled = true;
    try {
      const novo = await chamar("POST", corpo);
      if (novo.aviso || sucesso) toast(novo.aviso || sucesso);
      if (novo.ok && !("conectado" in novo)) {
        botao.disabled = false;
        return;
      }
      desenhar(novo);
    } catch (err) {
      toastErro(err);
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
    el.querySelectorAll("[data-wa-ir]").forEach((b) =>
      b.addEventListener("click", () => {
        const ir = b.getAttribute("data-wa-ir");
        el.querySelectorAll(".wa-passo").forEach((sec) => (sec.hidden = sec.getAttribute("data-passo") !== ir));
      })
    );
    el.querySelector("#waFacebook")?.addEventListener("click", async (e) => {
      const botao = e.currentTarget;
      botao.disabled = true;
      try {
        const r = await cadastroFacebook(estado.cadastro_embutido);
        await acao(botao, { acao: "embutido", ...r }, "WhatsApp conectado pela Meta.");
      } catch (err) {
        toastErro(err);
        botao.disabled = false;
      }
    });
    el.querySelector("#waTeste")?.addEventListener("click", (e) => {
      const para = el.querySelector("#waTestePara")?.value.trim();
      if (!para) return toast("Digite um celular com DDD.");
      acao(e.currentTarget, { acao: "teste", para });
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
