import { mensagemDeErro } from "../core/errors.js";
import { vazioHtml } from "../ui/estados.js";
/**
 * Campanhas de mensagem — Marketing › Campanhas.
 * Monta o grupo por filtros, escreve a mensagem a partir de um modelo, mostra a lista
 * (com o canal de cada pessoa e o custo estimado do WhatsApp) e só envia depois que a
 * clínica confirma. Resultado: enviadas, entregues e quantas marcaram horário em 14 dias.
 */
import { campanhasApi } from "../services/vale-campanhas.service.js";
import { listProcedures } from "../services/procedimentos.service.js";
import { listTemplates } from "../services/message-templates.service.js";
import { recursoDisponivel } from "../core/regiao.js";
import { openConfirmModal } from "../ui/modal.js";
import { toast, toastErro } from "../ui/toast.js";
import { t } from "../i18n/index.js";
import { dinheiro, data as fmtData, nomesMeses } from "../utils/formato.js";
import { LEAD_ORIGENS } from "../utils/crm-origem.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (v) => dinheiro(v);
const waLink = (tel, msg) => `https://wa.me/${String(tel || "").replace(/\D/g, "")}?text=${encodeURIComponent(msg)}`;
const MENSAGEM_PADRAO = "Oi, {nome}! Sentimos sua falta aqui na {nome_clinica}. Que tal marcar um horário neste mês? Responda esta mensagem que a gente encontra o melhor dia para você.";

const CANAL = { portal: "Aviso no portal", whatsapp: "WhatsApp oficial", clique: "No clique" };
const MOTIVO = {
  silencio: "em silêncio no WhatsApp",
  sem_whatsapp_oficial: "sem WhatsApp oficial",
  sem_telefone: "sem telefone",
  portal_sem_aviso: "o aviso do portal não chegou",
  so_brasil: "só no Brasil",
  sem_conexao: "WhatsApp oficial não conectado",
  modelo_nao_aprovado: "modelo de campanha ainda não aprovado pela Meta",
};

let painel = null;
let previa = null;

export async function init() {
  const el = document.getElementById("campanhasApp");
  if (!el) return;
  await desenhar(el);
}

async function desenhar(el) {
  el.innerHTML = `<p class="view-hint">${esc(t("Carregando…"))}</p>`;
  previa = null;
  try {
    painel = await campanhasApi("painel");
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  let procs = [];
  let modelos = [];
  try {
    procs = (await listProcedures(true)) || [];
  } catch (_) {}
  try {
    modelos = ((await listTemplates()) || []).filter((m) => ["marketing", "aniversario"].includes(m.tipo) && String(m.body || "").trim());
  } catch (_) {}
  const meses = nomesMeses();
  const whatsBr = recursoDisponivel("whatsapp_cloud");
  const w = painel.whatsapp || {};
  const cfg = painel.config || {};

  el.innerHTML = `
    <div class="view-card">
      <h3 class="view-card-title">${esc(t("Nova campanha"))}</h3>
      <label>${esc(t("Nome (só a clínica vê)"))}<input type="text" id="cpNome" maxlength="80" placeholder="${esc(t("Ex.: Volta de dezembro"))}"></label>
      <h4>${esc(t("Quem recebe"))}</h4>
      <div class="aval-linha cp-filtros">
        <label>${esc(t("Sumidas há mais de (dias)"))}<input type="number" id="cpSumidas" min="15" max="1095" placeholder="90"></label>
        <label>${esc(t("Aniversariantes do mês"))}<select id="cpAniv"><option value="">—</option>${meses.map((m, i) => `<option value="${i + 1}">${esc(m)}</option>`).join("")}</select></label>
        <label>${esc(t("Fizeram o procedimento"))}<select id="cpProc"><option value="">—</option>${procs.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select></label>
        <label>${esc(t("Clube de assinatura"))}<select id="cpClube"><option value="">—</option><option value="assinantes">${esc(t("Assinantes"))}</option><option value="nao_assinantes">${esc(t("Não assinantes"))}</option></select></label>
        <label>${esc(t("Origem"))}<select id="cpOrigem"><option value="">—</option>${LEAD_ORIGENS.map((o) => `<option value="${esc(o.id)}">${esc(t(o.label))}</option>`).join("")}</select></label>
      </div>
      <p class="view-hint">${esc(t("Os filtros se somam. Sem filtro, entram todas as pacientes. Quem pediu para não receber fica de fora."))}</p>
      <h4>${esc(t("Mensagem"))}</h4>
      ${modelos.length ? `<label>${esc(t("Começar de um modelo"))}<select id="cpModelo"><option value="">—</option>${modelos.map((m) => `<option value="${esc(m.id)}">${esc(m.tipo === "aniversario" ? t("Aniversário") : t("Marketing"))}</option>`).join("")}</select></label>` : ""}
      <textarea id="cpMsg" rows="4" maxlength="600">${esc(t(MENSAGEM_PADRAO))}</textarea>
      <p class="view-hint">${esc(t("{nome} vira o primeiro nome da paciente e {nome_clinica} o nome da clínica."))}</p>
      <h4>${esc(t("Por onde"))}</h4>
      <label class="pg-sinal-liga"><input type="checkbox" id="cpPortal" checked> ${esc(t("Aviso no celular de quem tem o portal (grátis)"))}</label>
      <label class="pg-sinal-liga"><input type="checkbox" id="cpSoPortal"> ${esc(t("Só pelo portal (custo zero): quem não tem o portal fica de fora"))}</label>
      ${whatsBr ? `<label class="pg-sinal-liga"><input type="checkbox" id="cpWhats"${w.ok ? "" : " disabled"}> ${esc(t("WhatsApp oficial da clínica (a Meta cobra por mensagem)"))}</label>
        ${w.ok ? "" : `<p class="view-hint">${esc(t(MOTIVO[w.motivo] || "WhatsApp oficial não conectado"))}. ${esc(t("Quem não tiver portal entra na lista para mandar no clique."))}</p>`}` : ""}
      <button type="button" class="btn-primary" id="cpVer">${esc(t("Ver a lista antes de enviar"))}</button>
      <div id="cpPrevia" aria-live="polite"></div>
    </div>

    <div class="view-card">
      <h3 class="view-card-title">${esc(t("Campanhas enviadas"))}</h3>
      <div id="cpLista">${listaHtml()}</div>
      <div id="cpDetalhe"></div>
    </div>

    ${whatsBr ? `<details class="aval-config">
      <summary>${esc(t("Limite e custo do WhatsApp"))}</summary>
      <div class="aval-linha">
        <label>${esc(t("Mensagens por dia"))}<input type="number" id="cpLimite" min="1" max="1000" value="${esc(cfg.limite_diario ?? 100)}"></label>
        <label>${esc(t("Custo estimado por mensagem"))}<input type="number" id="cpCusto" min="0" step="0.01" value="${esc(cfg.custo_whatsapp ?? 0.4)}"></label>
      </div>
      <p class="view-hint">${esc(t("No Brasil a Meta cobra cada mensagem de marketing. O valor real está na fatura da Meta; aqui serve só para estimar antes de enviar. O que passar do limite do dia sai no dia seguinte."))}</p>
      <button type="button" class="btn-secondary" id="cpSalvarCfg">${esc(t("Salvar"))}</button>
    </details>` : ""}`;

  el.querySelector("#cpModelo")?.addEventListener("change", (e) => {
    const m = modelos.find((x) => x.id === e.target.value);
    if (m) el.querySelector("#cpMsg").value = String(m.body).replace(/\{nome_cliente\}/g, "{nome}");
  });
  el.querySelector("#cpVer").addEventListener("click", () => verPrevia(el));
  el.querySelector("#cpSoPortal").addEventListener("change", (e) => {
    const so = e.target.checked;
    el.querySelector("#cpPortal").checked = true;
    el.querySelector("#cpPortal").disabled = so;
    const wh = el.querySelector("#cpWhats");
    if (wh && w.ok) {
      if (so) wh.checked = false;
      wh.disabled = so;
    }
  });
  el.querySelector("#cpSalvarCfg")?.addEventListener("click", async () => {
    try {
      await campanhasApi("salvar_config", { config: { limite_diario: el.querySelector("#cpLimite").value, custo_whatsapp: el.querySelector("#cpCusto").value } });
      toast(t("Configuração salva."));
    } catch (err) {
      toastErro(err);
    }
  });
  ligarLista(el);
}

function entradaDaTela(el) {
  return {
    nome: el.querySelector("#cpNome").value,
    mensagem: el.querySelector("#cpMsg").value,
    usar_portal: el.querySelector("#cpPortal").checked,
    usar_whatsapp: !!el.querySelector("#cpWhats")?.checked,
    so_portal: !!el.querySelector("#cpSoPortal")?.checked,
    filtro: {
      sumidas_dias: el.querySelector("#cpSumidas").value || null,
      aniversario_mes: el.querySelector("#cpAniv").value || null,
      procedure_id: el.querySelector("#cpProc").value || null,
      clube: el.querySelector("#cpClube").value || null,
      origem: el.querySelector("#cpOrigem").value || null,
    },
  };
}

async function verPrevia(el) {
  const box = el.querySelector("#cpPrevia");
  const entrada = entradaDaTela(el);
  box.innerHTML = `<p class="view-hint">${esc(t("Montando a lista…"))}</p>`;
  try {
    previa = await campanhasApi("previa", entrada);
  } catch (err) {
    box.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const p = previa;
  if (!p.total) {
    box.innerHTML = `<p class="view-hint">${esc(t("Ninguém neste grupo."))}${p.fora?.optout ? ` ${esc(t("{n} pediram para não receber.", { n: p.fora.optout }))}` : ""}${p.fora?.sem_portal ? ` ${esc(t("{n} ficaram de fora por não terem o portal.", { n: p.fora.sem_portal }))}` : ""}</p>`;
    return;
  }
  const w = p.whatsapp || {};
  box.innerHTML = `
    <div class="aval-metricas">
      <div><strong>${p.total}</strong><span>${esc(t("pessoas"))}</span></div>
      <div><strong>${p.contagem.portal}</strong><span>${esc(t("aviso no portal"))}</span></div>
      <div><strong>${p.contagem.whatsapp}</strong><span>${esc(t("WhatsApp oficial"))}</span></div>
      <div><strong>${p.contagem.clique}</strong><span>${esc(t("no clique"))}</span></div>
    </div>
    ${p.contagem.whatsapp ? `<p class="cp-custo"><strong>${esc(t("Custo estimado do WhatsApp"))}: <span id="cpCustoTotal">${fmt(p.custo_estimado)}</span></strong> (${fmt(w.custo_por_mensagem)} ${esc(t("por mensagem"))}). ${w.cabem_hoje < p.contagem.whatsapp ? esc(t("Hoje cabem {n}; o resto sai amanhã.", { n: w.cabem_hoje })) : ""}</p>` : ""}
    ${recursoDisponivel("whatsapp_cloud") ? `<p class="cp-divisao"><strong>${esc(t("{p} de graça pelo portal, {w} pelo WhatsApp (custo estimado {c})", { p: p.contagem.portal, w: p.contagem.whatsapp, c: fmt(p.custo_estimado) }))}</strong></p>
    <p class="view-hint">${esc(t("Estimativa pelo custo por mensagem configurado abaixo; o valor real está na fatura da Meta."))}${p.contagem.whatsapp && !p.so_portal ? ` ${esc(t("Para zerar o custo, marque “Só pelo portal”."))}` : ""}</p>` : ""}
    ${p.fora?.sem_portal ? `<p class="view-hint">${esc(t("{n} ficaram de fora por não terem o portal.", { n: p.fora.sem_portal }))}</p>` : ""}
    ${p.fora?.optout ? `<p class="view-hint">${esc(t("{n} pediram para não receber e ficaram de fora.", { n: p.fora.optout }))}</p>` : ""}
    <p class="view-hint">${esc(t("Exemplo"))}: “${esc(p.exemplo)}”</p>
    <ul class="aval-lista cp-pessoas">${p.pessoas
      .map(
        (x) => `<li><label><input type="checkbox" data-pessoa="${esc(x.client_id)}" data-canal="${esc(x.canal)}" checked> ${esc(x.nome)}</label>
        <span class="view-hint">${esc(t(CANAL[x.canal]))}${x.motivo ? ` · ${esc(t(MOTIVO[x.motivo] || x.motivo))}` : ""}</span></li>`,
      )
      .join("")}</ul>
    <button type="button" class="btn-primary" id="cpConfirmar">${esc(t("Confirmar e enviar"))}</button>`;
  const atualizarCusto = () => {
    const n = box.querySelectorAll("[data-pessoa][data-canal='whatsapp']:checked").length;
    const alvo = box.querySelector("#cpCustoTotal");
    if (alvo) alvo.textContent = fmt(Math.round(n * (Number(w.custo_por_mensagem) || 0) * 100) / 100);
  };
  box.querySelectorAll("[data-pessoa]").forEach((c) => c.addEventListener("change", atualizarCusto));
  box.querySelector("#cpConfirmar").addEventListener("click", () => {
    const ids = [...box.querySelectorAll("[data-pessoa]:checked")].map((c) => c.dataset.pessoa);
    if (!ids.length) return toast(t("Marque pelo menos uma pessoa."));
    const nWhats = [...box.querySelectorAll("[data-pessoa][data-canal='whatsapp']:checked")].length;
    const custo = Math.round(nWhats * (Number(w.custo_por_mensagem) || 0) * 100) / 100;
    const resumo = t("Enviar para {n} pessoas? Portal e WhatsApp oficial saem agora; a lista do clique fica para a recepção mandar uma a uma.", { n: ids.length }) + (nWhats ? ` ${t("Custo estimado do WhatsApp")}: ${fmt(custo)}.` : "");
    openConfirmModal(t("Confirmar campanha"), resumo, async () => {
      try {
        const r = await campanhasApi("confirmar", { ...entrada, client_ids: ids });
        const e = r.envio || {};
        toast(t("Campanha enviada: {p} pelo portal, {w} pelo WhatsApp. {c} para mandar no clique.", { p: e.portal || 0, w: e.whatsapp || 0, c: (r.contagem?.clique || 0) + (e.viraram_clique || 0) }));
        await desenhar(el);
        await abrirDetalhe(el, r.campanha_id);
      } catch (err) {
        toastErro(err);
      }
    });
  });
}

function listaHtml() {
  const cs = painel?.campanhas || [];
  if (!cs.length) return vazioHtml({ icone: "megafone", titulo: t("Nenhuma campanha ainda"), texto: t("Uma campanha manda a mesma mensagem para um grupo de pacientes, como as sumidas ou as aniversariantes."), acao: { rotulo: t("Criar primeira campanha"), alvo: "cpNome" }, compacto: true });
  return `<ul class="aval-lista">${cs
    .map((c) => {
      const r = c.resultado || {};
      return `<li><div><strong>${esc(c.nome)}</strong> · ${esc(fmtData(c.created_at))}<br>
        <span class="view-hint">${esc(t("{e} enviadas", { e: r.enviadas || 0 }))} · ${esc(t("{n} entregues", { n: r.entregues || 0 }))} · ${esc(t("{n} marcaram horário em 14 dias", { n: r.agendaram || 0 }))}${r.porCanal?.clique ? ` · ${esc(t("{n} no clique", { n: r.porCanal.clique }))}` : ""}${r.pendentes ? ` · ${esc(t("{n} pendentes", { n: r.pendentes }))}` : ""}${c.custo_estimado ? ` · ${esc(t("custo estimado"))} ${fmt(c.custo_estimado)}` : ""}</span></div>
        <button type="button" class="btn-secondary btn-sm" data-detalhe="${esc(c.id)}">${esc(t("Ver"))}</button></li>`;
    })
    .join("")}</ul>`;
}

function ligarLista(el) {
  el.querySelectorAll("[data-detalhe]").forEach((b) => b.addEventListener("click", () => abrirDetalhe(el, b.dataset.detalhe)));
}

async function abrirDetalhe(el, id) {
  const box = el.querySelector("#cpDetalhe");
  if (!box || !id) return;
  box.innerHTML = `<p class="view-hint">${esc(t("Carregando…"))}</p>`;
  let d;
  try {
    d = await campanhasApi("detalhe", { campanha_id: id });
  } catch (err) {
    box.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const clique = d.envios.filter((e) => e.canal === "clique" && e.status === "pendente");
  const outros = d.envios.filter((e) => !(e.canal === "clique" && e.status === "pendente"));
  const ST = { pendente: "pendente", enviada: "enviada", entregue: "entregue", lida: "lida", falhou: "falhou", pulada: "fora da lista" };
  box.innerHTML = `
    <h4>${esc(d.campanha.nome)}</h4>
    ${clique.length ? `<p class="view-hint">${esc(t("Para mandar no clique: abra o WhatsApp de cada pessoa, revise e envie. Nada sai sozinho."))}</p>
      <ul class="aval-lista">${clique
        .map(
          (e) => `<li><div><strong>${esc(e.nome)}</strong></div><div class="vale-botoes">
          ${e.telefone ? `<a class="btn-secondary btn-sm" target="_blank" rel="noopener" data-wa="${esc(e.id)}" href="${esc(waLink(e.telefone, e.mensagem))}">${esc(t("Abrir WhatsApp"))}</a>` : `<span class="view-hint">${esc(t("sem telefone"))}</span>`}
          <button type="button" class="btn-secondary btn-sm" data-optout="${esc(e.client_id)}">${esc(t("Não quer receber"))}</button></div></li>`,
        )
        .join("")}</ul>` : ""}
    ${outros.length ? `<details><summary>${esc(t("Situação de cada envio"))}</summary><ul class="aval-lista">${outros
      .map((e) => `<li><span>${esc(e.nome)}</span><span class="view-hint">${esc(t(CANAL[e.canal]))} · ${esc(t(ST[e.status] || e.status))}</span></li>`)
      .join("")}</ul></details>` : ""}
    ${d.campanha.status === "enviando" ? `<button type="button" class="btn-secondary btn-sm" id="cpCancelar">${esc(t("Parar o que ainda não saiu"))}</button>` : ""}`;
  box.querySelectorAll("[data-wa]").forEach((a) =>
    a.addEventListener("click", async () => {
      try {
        await campanhasApi("clique_enviado", { envio_id: a.dataset.wa });
        a.closest("li")?.classList.add("cp-feito");
      } catch (_) {}
    }),
  );
  box.querySelectorAll("[data-optout]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await campanhasApi("optout", { client_id: b.dataset.optout, sair: true });
        toast(t("Pronto: esta paciente não recebe mais campanhas."));
        b.closest("li")?.remove();
      } catch (err) {
        toastErro(err);
      }
    }),
  );
  box.querySelector("#cpCancelar")?.addEventListener("click", async () => {
    try {
      await campanhasApi("cancelar", { campanha_id: id });
      toast(t("Campanha parada."));
      await desenhar(el);
    } catch (err) {
      toastErro(err);
    }
  });
}

/* =========================================================
   Ficha da paciente: recebe campanhas? (LGPD)
========================================================= */

export async function montarCampanhasFicha(el, cliente) {
  if (!el || !cliente?.id) return;
  let p;
  try {
    p = await campanhasApi("preferencia", { client_id: cliente.id });
  } catch (_) {
    return; // sem o SQL novo: não mostra nada
  }
  const desenhar = (receber, saiuEm) => {
    el.innerHTML = `<label class="pg-sinal-liga"><input type="checkbox" id="fichaCampanhasReceber"${receber ? " checked" : ""}> ${esc(t("Recebe campanhas e novidades da clínica"))}</label>
      <p class="view-hint">${receber ? esc(t("Desmarque se a paciente pediu para não receber. Lembretes de horário continuam.")) : esc(t("Pediu para não receber campanhas{quando}. Lembretes de horário continuam.", { quando: saiuEm ? ` (${fmtData(saiuEm)})` : "" }))}</p>`;
    el.querySelector("#fichaCampanhasReceber").addEventListener("change", async (e) => {
      const cb = e.currentTarget;
      cb.disabled = true;
      try {
        await campanhasApi("optout", { client_id: cliente.id, sair: !cb.checked });
        const r = await campanhasApi("preferencia", { client_id: cliente.id });
        desenhar(r.receber, r.saiu_em);
        toast(r.receber ? t("A paciente volta a receber campanhas.") : t("Pronto: esta paciente não recebe mais campanhas."));
      } catch (err) {
        cb.checked = !cb.checked;
        cb.disabled = false;
        toastErro(err);
      }
    });
  };
  desenhar(p.receber, p.saiu_em);
}
