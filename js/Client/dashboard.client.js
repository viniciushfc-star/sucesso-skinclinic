import { montarAvisosCelular, convidarParaAvisos, CHAVE_CONVITE_LINK } from "./avisos-celular.client.js";
import {
  getSharedRecords,
  getActiveProtocol,
  reportClientEvent,
  getSkincareRotinaByToken,
  getAnalisesPeleByToken,
  listAnamnesePortalByToken,
  getClientByToken,
  listContratosByToken,
  getAnaliseLiberadaByToken,
} from "./client-portal.service.js";
import { listPortalJornadaAgenda, listPortalAppointments } from "./agenda-portal.service.js";
import { toast } from "./ui/toast.client.js";
import { icone, carregando } from "./ui/icones.client.js";
import { buildPortalJornada, cartaoProximoPortal, resumoSessoesPortal, textoPortalSeguro } from "../utils/portal-jornada.js";
import { data as fmtData } from "../utils/formato.js";

const app =
 document.getElementById("app");

/** Contrato para assinar aparece no topo; sem SQL de contratos, o painel segue normal. */
async function mostrarContratosPendentes() {
  let lista = [];
  try {
    lista = await listContratosByToken();
  } catch {
    return;
  }
  const pendentes = lista.filter((c) => c.status === "enviado").length;
  const acoes = document.querySelector(".portal-acoes-grid");
  if (lista.length && acoes && !document.getElementById("btnContratosPortal")) {
    acoes.insertAdjacentHTML("beforeend", `<button type="button" id="btnContratosPortal" class="portal-acao">${icone("contrato")}<span>Meus contratos</span></button>`);
    document.getElementById("btnContratosPortal").addEventListener("click", () => { window.location.hash = "#contratos"; });
  }
  if (!pendentes) return;
  const topo = document.querySelector(".client-header");
  if (!topo || document.getElementById("portalContratoAviso")) return;
  topo.insertAdjacentHTML(
    "afterend",
    `<section class="portal-contrato-aviso" id="portalContratoAviso" role="status">
      <p><strong>${pendentes === 1 ? "Você tem um contrato para assinar." : `Você tem ${pendentes} contratos para assinar.`}</strong></p>
      <p class="client-hint">Leia com calma e assine com o dedo, aqui no celular.</p>
      <button type="button" class="btn-primary" id="btnAssinarContratoTopo">Ler e assinar</button>
    </section>`
  );
  document.getElementById("btnAssinarContratoTopo").addEventListener("click", () => { window.location.hash = "#contratos"; });
}

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function token() {
  try { return sessionStorage.getItem("client_portal_token"); } catch { return null; }
}

export async function init(){

 try{

  app.innerHTML = carregando("Preparando sua jornada…");

  const t = token();
  const [protocol, records, skincareRotina, cliente, anamneses, analises, sessoes, analisesLiberadas] = await Promise.all([
    safeGetProtocol(),
    getSharedRecords().catch(() => []),
    getSkincareRotinaByToken().catch(() => null),
    t ? getClientByToken(t).catch(() => null) : Promise.resolve(null),
    listAnamnesePortalByToken().catch(() => []),
    getAnalisesPeleByToken().catch(() => []),
    listPortalJornadaAgenda().catch(() => listPortalAppointments().catch(() => [])),
    getAnaliseLiberadaByToken(),
  ]);

  const ctxJornada = {
    today: todayLocal(),
    cadastroCompleto: !!(cliente?.registration_completed_at),
    anamneses: anamneses || [],
    analises: analises || [],
    sessoes: sessoes || [],
    analisesLiberadas,
  };
  const jornada = buildPortalJornada({
    ...ctxJornada,
    hasSkincare: !!skincareRotina,
    protocol,
    records: records || [],
  });
  const cartao = cartaoProximoPortal(ctxJornada);
  const sessoesResumo = resumoSessoesPortal(ctxJornada);

  // Análise de pele só aparece se a clínica liberou ou se já existe análise para ler.
  const mostrarAnalise = analisesLiberadas > 0 || (analises || []).length > 0;
  renderDashboard(protocol, records || [], !!skincareRotina, jornada, cartao, sessoesResumo, mostrarAnalise);
  mostrarContratosPendentes();
  import("./clube.client.js").then((m) => m.botaoClubeNoPainel()).catch(() => {});
  import("./indicacao.client.js").then((m) => m.botaoIndicacaoNoPainel()).catch(() => {});
  import("./imagem.client.js").then((m) => m.botaoImagemNoPainel()).catch(() => {});
  montarAvisosCelular(document.getElementById("portalAvisosCelular")).catch(() => {});
  // Veio pelo botão "Avisos grátis no app" do lembrete: abre o convite.
  try {
    if (sessionStorage.getItem(CHAVE_CONVITE_LINK)) {
      sessionStorage.removeItem(CHAVE_CONVITE_LINK);
      convidarParaAvisos({ momento: "link", forcar: true }).catch(() => {});
    }
  } catch (_) {}
  import("./novidades.client.js").then((m) => m.montarNovidades(document.getElementById("portalNovidades"))).catch(() => {});

 }catch(err){

  console.error(
   "[CLIENT DASHBOARD]",
   err
  );

  toast(
   "Erro ao carregar informações"
  );
  app.innerHTML =
   "<p>Não foi possível carregar o portal. Tente o link de novo ou peça um novo à clínica.</p>";
 }
}

async function safeGetProtocol(){
 try{
  return await getActiveProtocol();
 }catch{
  return null;
 }
}

function renderDashboard(
  protocol,
  records,
  hasSkincareRotina = false,
  jornada = [],
  cartao = null,
  sessoesResumo = null,
  mostrarAnalise = true
) {
  const stepsHtml = (jornada || []).map((s) => `
    <li class="portal-jornada-item portal-jornada-item--${s.estado}">
      <button type="button" class="portal-jornada-btn" data-hash="${s.hash}">
        <span class="portal-jornada-titulo">${escapeHtml(s.titulo)}</span>
        <span class="portal-jornada-estado">${labelEstado(s.estado)}</span>
        <span class="portal-jornada-detalhe">${escapeHtml(s.detalhe)}</span>
      </button>
    </li>
  `).join("");

  const hero = cartao
    ? `<section class="portal-proximo" aria-label="${escapeHtml(cartao.kicker || "Próximo passo")}">
   <p class="portal-proximo-kicker">${escapeHtml(cartao.kicker || "Próximo passo")}</p>
   <h3 class="portal-proximo-titulo">${escapeHtml(cartao.titulo || "")}</h3>
   ${cartao.detalhe ? `<p class="portal-proximo-detalhe">${escapeHtml(cartao.detalhe)}</p>` : ""}
   ${cartao.hash ? `<button type="button" class="btn-primary" id="btnPortalProximo" data-hash="${escapeHtml(cartao.hash)}">${escapeHtml(cartao.acao || "Continuar")}</button>` : ""}
  </section>`
    : "";

  const sessoesHtml = sessoesResumo
    ? `<p class="portal-sessoes-resumo">${escapeHtml(sessoesResumo.texto)}</p>`
    : "";

  app.innerHTML = `
  <section class="client-header">
   <h2>Minha jornada</h2>
   <p>
    ${
     protocol
      ? "Acompanhamento ativo com a clínica"
      : "O que já aconteceu e o próximo passo — só o que a clínica validou"
    }
   </p>
  </section>

  ${hero}
  ${sessoesHtml}

  <nav class="portal-acoes-grid" aria-label="O que você pode fazer">
   <button type="button" id="btnAgendaPortal" class="portal-acao">${icone("agenda")}<span>Agendar ou remarcar</span></button>
   ${mostrarAnalise ? `<button type="button" id="btnAnalisePele" class="portal-acao">${icone("pele")}<span>Análise de pele</span></button>` : ""}
   ${hasSkincareRotina ? `<button type="button" id="btnSkincareRotina" class="portal-acao">${icone("skincare")}<span>Minha rotina</span></button>` : ""}
   <button type="button" id="btnAnamnesePortal" class="portal-acao">${icone("anamnese")}<span>Ficha de saúde</span></button>
  </nav>

  <section class="portal-avisos" id="portalAvisosCelular" aria-live="polite" hidden></section>
  <section class="portal-avisos" id="portalNovidades" aria-live="polite" hidden></section>

  <div class="portal-acoes-principais">
   <button type="button" class="btn-secondary" id="btnEvolucao">Ver evolução</button>
  </div>

  <section class="portal-jornada">
   <ol class="portal-jornada-list">${stepsHtml}</ol>
  </section>

  ${records.length ? `
  <section class="client-records">
   <h3>Orientações recentes</h3>
   ${records.map(renderRecord).join("")}
  </section>
  ` : ""}

  <details class="portal-mais">
   <summary>Contar uma reação ou mandar uma dúvida</summary>
   <section class="client-actions">
    <button id="btnRelatarEvento">${icone("mensagem", { tamanho: 18 })} Contar uma reação ou dúvida</button>
   </section>
  </details>

  <section class="client-relato-form hidden" id="relatoEventoForm">
   <h3>Contar uma reação ou dúvida</h3>
   <p class="client-hint">Conte o que aconteceu (sintoma, reação, dúvida). O profissional verá na sua linha do tempo.</p>
   <input type="text" id="relatoEventoTipo" placeholder="Ex: Reação na pele, Dúvida sobre produto">
   <textarea id="relatoEventoDesc" rows="3" placeholder="Descreva (opcional)"></textarea>
   <button id="btnEnviarRelato">Enviar</button>
   <button type="button" id="btnCancelarRelato" class="btn-secondary">Cancelar</button>
   <p class="client-hint">Prefere conversar? <a href="#mensagens" id="btnMensagem">Mandar mensagem para a clínica</a></p>
  </section>
 `;

 bindActions();
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function labelEstado(estado) {
  if (estado === "feito") return "Feito";
  if (estado === "aguardando") return "Aguardando";
  if (estado === "pendente") return "Pendente";
  return "Disponível";
}

function renderRecord(r){

 return `
  <div class="record-card">
   <small>
    ${
     fmtData(new Date(
      r.created_at
     ))
    }
   </small>

   <p>
    ${escapeHtml(formatContent(r))}
   </p>
  </div>
 `;
}

function formatContent(r){
 if(typeof r.content === "string") {
  return textoPortalSeguro(r.content) || "Atualização do tratamento";
 }

 if(r.content?.text) {
  return textoPortalSeguro(r.content.text) || "Atualização do tratamento";
 }

 return "Atualização do tratamento";
}

function bindActions() {
  document.querySelectorAll(".portal-jornada-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hash = btn.getAttribute("data-hash");
      if (hash) window.location.hash = `#${hash}`;
    });
  });
  document.getElementById("btnPortalProximo")?.addEventListener("click", () => {
    const hash = document.getElementById("btnPortalProximo")?.getAttribute("data-hash");
    if (hash) window.location.hash = `#${hash}`;
  });
  document.getElementById("btnAgendaPortal")?.addEventListener("click", () => {
    window.location.hash = "#agenda";
  });
  document.getElementById("btnAnamnesePortal")?.addEventListener("click", () => {
    window.location.hash = "#anamnese";
  });
  document.getElementById("btnAnalisePele")?.addEventListener("click", () => {
    window.location.hash = "#analise-pele";
  });
  document.getElementById("btnSkincareRotina")?.addEventListener("click", () => {
    window.location.hash = "#skincare-rotina";
  });
  document.getElementById("btnEvolucao").onclick = () => {
    window.location.hash = "#evolucao";
  };

  document.getElementById("btnRelatarEvento").onclick = () => {
    const form = document.getElementById("relatoEventoForm");
    if (form) form.classList.remove("hidden");
  };

  document.getElementById("btnCancelarRelato")?.addEventListener("click", () => {
    const form = document.getElementById("relatoEventoForm");
    if (form) form.classList.add("hidden");
    document.getElementById("relatoEventoTipo").value = "";
    document.getElementById("relatoEventoDesc").value = "";
  });

  document.getElementById("btnEnviarRelato")?.addEventListener("click", async () => {
    const tipo = document.getElementById("relatoEventoTipo")?.value?.trim();
    const desc = document.getElementById("relatoEventoDesc")?.value?.trim();
    if (!tipo) {
      toast("Informe o tipo do evento");
      return;
    }
    try {
      await reportClientEvent(tipo, desc || null);
      toast("Evento enviado. O profissional verá na sua ficha.");
      document.getElementById("relatoEventoForm")?.classList.add("hidden");
      document.getElementById("relatoEventoTipo").value = "";
      document.getElementById("relatoEventoDesc").value = "";
    } catch (err) {
      console.error(err);
      toast(err?.message || "Erro ao enviar");
    }
  });


}
