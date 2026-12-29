import { mensagemDeErro } from "../core/errors.js";
import { vazioHtml } from "../ui/estados.js";
import { t } from "../i18n/index.js";
/**
 * Robô de atendimento no WhatsApp: ligar, ver as conversas, assumir/devolver,
 * e revisar o que ele aprendeu com a atendente (voz da clínica e exemplos).
 */
import { confirmar } from "../ui/modal.js";
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";
import { toast, toastErro } from "../ui/toast.js";
import { duracaoCurta, esperandoHa, motivoLegivel, ordenarConversas, rotuloConversa, textoUsoRobo } from "../utils/robo-tela.js";
import { dataHora as fmtDataHora, data as fmtData } from "../utils/formato.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const quando = (iso) => (iso ? fmtDataHora(new Date(iso), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

async function api(metodo, params = {}) {
  const org = encodeURIComponent(getActiveOrg() || "");
  const res =
    metodo === "GET"
      ? await apiFetch(`/api/robo-atendimento?org=${org}&${new URLSearchParams(params)}`)
      : await apiFetch(`/api/robo-atendimento?org=${org}`, { method: "POST", json: params });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Não foi possível concluir agora.");
  return json;
}

let raiz = null;
let estado = null;

export async function init() {
  raiz = document.getElementById("roboAtendimentoContainer");
  if (!raiz) return;
  raiz.innerHTML = '<p class="view-hint">Carregando…</p>';
  try {
    estado = await api("GET");
  } catch (err) {
    raiz.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  desenhar();
}

function avisos(s) {
  const a = [];
  if (!s.plano_ok) a.push("O robô faz parte do plano <strong>Com IA</strong>. Veja em Configurações › Assinatura do SkinClinic.");
  if (!s.whatsapp_conectado) a.push('Conecte o WhatsApp da clínica em <a href="#" data-view="empresa-whatsapp">Configurações › WhatsApp</a>.');
  else if (!s.recebe_mensagens) a.push("O WhatsApp está conectado, mas ainda não recebe as mensagens das pacientes. Reconecte informando o ID da conta do WhatsApp Business.");
  if (s.config.ativo && !s.config.voz_aprovada) a.push("A voz da clínica ainda não foi aprovada: o robô está usando um tom padrão.");
  return a.map((t) => `<p class="form-warning">${t}</p>`).join("");
}

function desenhar() {
  const s = estado;
  const c = s.config;
  raiz.innerHTML = `
    ${avisos(s)}
    <section class="empresa-card">
      <h3 class="empresa-card-title">Situação</h3>
      <label class="client-termo-check"><input type="checkbox" id="roboAtivo" ${c.ativo ? "checked" : ""}> Robô respondendo as pacientes</label>
      <label>Quando responde
        <select id="roboHorario"><option value="24h" ${c.horario === "24h" ? "selected" : ""}>24 horas</option><option value="fora_expediente" ${c.horario === "fora_expediente" ? "selected" : ""}>Só fora do expediente (seg–sex 9h–18h é com a equipe)</option></select>
      </label>
      <label>Limite de respostas por mês<input type="number" id="roboLimite" min="50" max="2000" step="50" value="${esc(c.limite_mensal)}"></label>
      <p class="view-hint">${esc(textoUsoRobo(s.usadas_no_mes, c.limite_mensal))}</p>
      <label>Informações que o robô pode usar (horário de funcionamento, formas de pagamento, estacionamento…)
        <textarea id="roboInfo" rows="3" maxlength="1500">${esc(c.info_extra)}</textarea></label>
      <div class="wa-acoes"><button type="button" class="btn-primary" id="roboSalvar">Salvar</button></div>
      <p class="view-hint">O robô se apresenta como assistente virtual, nunca dá diagnóstico nem promete resultado, só fala preços da tabela de procedimentos e chama a equipe quando não sabe, quando a paciente pede ou quando parece urgência.</p>
    </section>

    <section class="empresa-card">
      <h3 class="empresa-card-title">Conversas</h3>
      <dl class="robo-tempos">
        <div class="${s.conversas.some((v) => esperandoHa(v)) ? "robo-tempo--alerta" : ""}"><dt>Esperando resposta</dt><dd>${s.conversas.filter((v) => esperandoHa(v)).length}</dd></div>
        <div><dt>Robô responde em</dt><dd>${esc(duracaoCurta(s.tempo_robo_seg))}</dd></div>
        <div><dt>Equipe responde em</dt><dd>${esc(duracaoCurta(s.tempo_equipe_seg))}</dd></div>
      </dl>
      <p class="view-hint">Tempo típico dos últimos 7 dias. Uma conversa conta como esperando depois de 10 minutos sem resposta.</p>
      <ul class="robo-conversas">${
        s.conversas.length
          ? ordenarConversas(s.conversas)
              .map((v) => {
                const r = rotuloConversa(v);
                return `<li><button type="button" class="btn-link" data-robo-conversa="${esc(v.id)}">${esc(v.nome_contato || v.telefone)}</button>
                  <span class="wa-selo wa-selo--${r.tipo}">${esc(r.texto)}</span>${esperandoHa(v) ? ` <span class="wa-selo wa-selo--erro">Esperando há ${esc(esperandoHa(v))}</span>` : ""} <small>${esc(quando(v.ultima_msg_em))}</small></li>`;
              })
              .join("")
          : `<li>${vazioHtml({ icone: "lista", titulo: t("Nenhuma conversa ainda"), texto: t("Quando uma paciente escrever no WhatsApp da clínica, a conversa com o robô aparece aqui."), compacto: true })}</li>`
      }</ul>
      <div id="roboConversa"></div>
    </section>

    <section class="empresa-card">
      <h3 class="empresa-card-title">O que o robô aprendeu</h3>
      <label class="client-termo-check"><input type="checkbox" id="roboAprender" ${c.aprender ? "checked" : ""}> Aprender com as respostas da atendente</label>
      <p class="view-hint">Das conversas, o app guarda só pergunta e resposta, sem nome, telefone, CPF ou e-mail. Conversas sobre saúde ficam de fora. Nada entra no robô antes de alguém da clínica aprovar.</p>
      <h4>Voz da clínica ${c.voz_aprovada ? '<span class="wa-selo wa-selo--ok">Aprovada</span>' : c.voz_clinica ? '<span class="wa-selo wa-selo--espera">Rascunho</span>' : ""}</h4>
      <textarea id="roboVoz" rows="6" maxlength="2000" placeholder="Ex.: Mensagens curtas e carinhosas. Começa com &quot;Oii!&quot;, chama a paciente de &quot;querida&quot;, usa 😊 às vezes, termina com &quot;qualquer dúvida estou aqui&quot;.">${esc(c.voz_clinica)}</textarea>
      <div class="wa-acoes">
        <button type="button" class="btn-secondary" id="roboGerarVoz">Gerar rascunho a partir das conversas</button>
        <button type="button" class="btn-secondary" id="roboSalvarVoz">Salvar rascunho</button>
        <button type="button" class="btn-primary" id="roboAprovarVoz">Salvar e aprovar</button>
      </div>
      <h4>Exemplos <small>(${esc(s.exemplos_pendentes)} para revisar)</small></h4>
      <div class="wa-acoes">
        <button type="button" class="btn-secondary" data-robo-lista="pendente">Para revisar</button>
        <button type="button" class="btn-secondary" data-robo-lista="aprovado">Aprovados</button>
      </div>
      <div id="roboExemplos"></div>
      <details class="crm-mais"><summary>Ensinar uma resposta</summary>
        <label>Quando a paciente pergunta<input type="text" id="roboNovoP" maxlength="700"></label>
        <label>A clínica responde<textarea id="roboNovoR" rows="2" maxlength="700"></textarea></label>
        <div class="wa-acoes"><button type="button" class="btn-secondary" id="roboNovo">Adicionar</button></div>
      </details>
      <details class="crm-mais"><summary>Importar conversas antigas do WhatsApp</summary>
        <p class="view-hint">No WhatsApp do celular: abra a conversa › ⋮ › Mais › Exportar conversa › <strong>Sem mídia</strong>. Envie o arquivo .txt aqui. Só os pares pergunta/resposta sem dados de saúde viram exemplos para revisar.</p>
        <label>Nome da atendente como aparece no arquivo<input type="text" id="roboImpNome" maxlength="60"></label>
        <input type="file" id="roboImpArq" accept=".txt,text/plain">
        <div class="wa-acoes"><button type="button" class="btn-secondary" id="roboImportar">Importar</button></div>
      </details>
      <div class="wa-acoes"><button type="button" class="btn-link" id="roboApagar">Apagar tudo o que o robô aprendeu</button></div>
    </section>`;
  ligar();
}

async function agir(params, msg, recarregar = true) {
  try {
    const r = await api("POST", params);
    if (r.aviso || msg) toast(r.aviso || msg);
    if (r.config) {
      estado = r;
      desenhar();
    } else if (recarregar) await init();
    return r;
  } catch (err) {
    toastErro(err);
    return null;
  }
}

function ligar() {
  const v = (id) => raiz.querySelector(`#${id}`);
  v("roboSalvar").onclick = () =>
    agir({ acao: "config", ativo: v("roboAtivo").checked, horario: v("roboHorario").value, limite_mensal: Number(v("roboLimite").value), info_extra: v("roboInfo").value }, "Salvo.");
  v("roboAprender").onchange = (e) => agir({ acao: "config", aprender: e.target.checked }, e.target.checked ? "O robô volta a aprender." : "O robô parou de aprender.");
  v("roboGerarVoz").onclick = () => agir({ acao: "gerar_voz" });
  v("roboSalvarVoz").onclick = () => agir({ acao: "salvar_voz", texto: v("roboVoz").value, aprovar: false }, "Rascunho salvo.");
  v("roboAprovarVoz").onclick = () => agir({ acao: "salvar_voz", texto: v("roboVoz").value, aprovar: true }, "Voz aprovada. O robô passa a escrever assim.");
  v("roboNovo").onclick = () => agir({ acao: "exemplo_novo", pergunta: v("roboNovoP").value, resposta: v("roboNovoR").value }, "Resposta ensinada.");
  v("roboImportar").onclick = async () => {
    const arq = v("roboImpArq").files?.[0];
    if (!arq) return toast("Escolha o arquivo .txt exportado.");
    agir({ acao: "importar", atendente: v("roboImpNome").value, conteudo: await arq.text() });
  };
  v("roboApagar").onclick = async () => {
    if (await confirmar("Apagar todos os exemplos e a voz da clínica? O robô volta ao tom padrão.")) agir({ acao: "apagar_aprendizado" }, "Aprendizado apagado.");
  };
  raiz.querySelectorAll("[data-robo-lista]").forEach((b) => (b.onclick = () => listarExemplos(b.getAttribute("data-robo-lista"))));
  raiz.querySelectorAll("[data-robo-conversa]").forEach((b) => (b.onclick = () => abrirConversa(b.getAttribute("data-robo-conversa"))));
}

async function listarExemplos(status) {
  const el = raiz.querySelector("#roboExemplos");
  el.innerHTML = '<p class="view-hint">Carregando…</p>';
  let r;
  try {
    r = await api("GET", { parte: "exemplos", status });
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  if (!r.exemplos.length) {
    el.innerHTML = status === "pendente"
      ? vazioHtml({ icone: "check", titulo: t("Nada para revisar"), texto: t("As respostas novas do robô que precisam do seu ok aparecem aqui."), compacto: true })
      : vazioHtml({ icone: "lista", titulo: t("Nenhum exemplo aprovado ainda"), texto: t("Aprove respostas na aba de revisão para o robô aprender o jeito da clínica."), compacto: true });
    return;
  }
  el.innerHTML = r.exemplos
    .map(
      (e) => `<div class="robo-exemplo" data-id="${esc(e.id)}">
        <label>Paciente<textarea rows="2" data-campo="pergunta">${esc(e.pergunta)}</textarea></label>
        <label>Atendente<textarea rows="2" data-campo="resposta">${esc(e.resposta)}</textarea></label>
        <div class="wa-acoes">
          ${status !== "aprovado" ? '<button type="button" class="btn-primary btn-sm" data-ex="aprovado">Aprovar</button>' : ""}
          <button type="button" class="btn-secondary btn-sm" data-ex="rejeitado">Descartar</button>
        </div></div>`
    )
    .join("");
  el.querySelectorAll("[data-ex]").forEach((b) =>
    b.addEventListener("click", async () => {
      const box = b.closest(".robo-exemplo");
      const r2 = await agir(
        {
          acao: "exemplo",
          id: box.dataset.id,
          status: b.dataset.ex,
          pergunta: box.querySelector('[data-campo="pergunta"]').value,
          resposta: box.querySelector('[data-campo="resposta"]').value,
        },
        b.dataset.ex === "aprovado" ? "Aprovado." : "Descartado.",
        false
      );
      if (r2) box.remove();
    })
  );
}

function pedidoCancelarHtml(p) {
  if (!p) return "";
  if (p.situacao !== "aberto") return `<div class="robo-pedido"><p>O horário deste pedido já foi cancelado.</p><div class="wa-acoes"><button type="button" class="btn-secondary" id="roboManter">Tirar o aviso</button></div></div>`;
  const dia = fmtData(new Date(`${p.data}T12:00:00`), { day: "2-digit", month: "2-digit", year: "numeric" });
  return `<div class="robo-pedido">
      <p><strong>Pedido de cancelamento</strong><br>${esc([p.paciente, p.procedimento].filter(Boolean).join(" · "))}<br>${esc(dia)} às ${esc(p.hora)}</p>
      ${p.sinal_pago ? '<p class="form-warning">O sinal deste horário já foi pago. Combine com a paciente o que fazer com ele.</p>' : ""}
      <div class="wa-acoes">
        <button type="button" class="btn-primary" id="roboCancelar">Cancelar o horário</button>
        <button type="button" class="btn-secondary" id="roboManter">Manter o horário</button>
      </div></div>`;
}

async function abrirConversa(id) {
  const el = raiz.querySelector("#roboConversa");
  el.innerHTML = '<p class="view-hint">Carregando…</p>';
  let r;
  try {
    r = await api("GET", { parte: "conversa", id });
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const quem = { paciente: "Paciente", robo: "Robô", atendente: "Equipe" };
  const comRobo = r.conversa.estado === "robo";
  el.innerHTML = `
    <div class="robo-mensagens">${r.mensagens
      .map((m) => `<p class="robo-msg robo-msg--${esc(m.autor)}"><small>${esc(quem[m.autor] || m.autor)} · ${esc(quando(m.created_at))}</small><br>${esc(m.texto || "")}</p>`)
      .join("")}</div>
    ${r.conversa.motivo_humano && r.conversa.precisa_humano ? `<p class="form-warning">O robô chamou a equipe: ${esc(motivoLegivel(r.conversa.motivo_humano))}</p>` : ""}
    ${pedidoCancelarHtml(r.pedido_cancelamento)}
    <label>Responder como equipe<textarea id="roboResp" rows="2" maxlength="4000"></textarea></label>
    <div class="wa-acoes">
      <button type="button" class="btn-primary" id="roboEnviar">Enviar</button>
      <button type="button" class="btn-secondary" id="roboSugerir">Sugerir resposta</button>
      ${comRobo ? '<button type="button" class="btn-secondary" id="roboAssumir">Assumir conversa</button>' : '<button type="button" class="btn-secondary" id="roboDevolver">Devolver ao robô</button>'}
    </div>
    <p class="view-hint">Quando a equipe responde, o robô fica quieto nesta conversa por 12 horas e aprende com a resposta (depois da sua aprovação).</p>`;
  el.querySelector("#roboEnviar").onclick = async () => {
    const texto = el.querySelector("#roboResp").value.trim();
    if (!texto) return toast("Escreva a mensagem.");
    if (await agir({ acao: "responder", conversa_id: id, texto }, "Enviado.", false)) abrirConversa(id);
  };
  el.querySelector("#roboSugerir").onclick = async (e) => {
    const campo = el.querySelector("#roboResp");
    if (campo.value.trim() && !(await confirmar("Trocar o que você já escreveu pela sugestão?"))) return;
    const b = e.target;
    b.disabled = true;
    b.textContent = "Pensando…";
    try {
      const s = await api("POST", { acao: "sugerir", conversa_id: id });
      if (s.texto) {
        campo.value = s.texto;
        campo.focus();
        toast("Sugestão pronta. Confira antes de enviar.");
      } else toast(s.aviso, "warning");
    } catch (err) {
      toastErro(err);
    } finally {
      b.disabled = false;
      b.textContent = "Sugerir resposta";
    }
  };
  el.querySelector("#roboCancelar")?.addEventListener("click", async () => {
    if (!(await confirmar("Cancelar este horário na agenda e avisar a paciente pelo WhatsApp?"))) return;
    if (await agir({ acao: "cancelar_horario", conversa_id: id }, "", false)) abrirConversa(id);
  });
  el.querySelector("#roboManter")?.addEventListener("click", async () => (await agir({ acao: "manter_horario", conversa_id: id }, "", false)) && abrirConversa(id));
  el.querySelector("#roboAssumir")?.addEventListener("click", async () => (await agir({ acao: "assumir", conversa_id: id }, "Conversa com a equipe.", false)) && abrirConversa(id));
  el.querySelector("#roboDevolver")?.addEventListener("click", async () => (await agir({ acao: "devolver", conversa_id: id }, "O robô volta a responder.", false)) && abrirConversa(id));
}
