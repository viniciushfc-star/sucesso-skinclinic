import { mensagemDeErro } from "../core/errors.js";
/**
 * Avaliações no Google e indicação com recompensa — telas da equipe.
 *   montarAvaliacoesIndicacao(el)   Configurações › Empresa: configuração e painel.
 *   montarIndicacaoFicha(el, cli)   Ficha: créditos, quem indicou, quantas indicou.
 *   montarCreditoBaixa(el, item)    Baixa: usar o crédito de indicação.
 *   aposBaixaAvaliacoes(item)       Depois da baixa: agenda a pesquisa e converte a indicação.
 *   pedirAvaliacaoNoClique(item)    Botão da agenda: manda o link da pesquisa pelo WhatsApp.
 * Regra do produto: avisa e sugere; nada é mandado em massa sem a clínica ligar.
 */
import { confirmar } from "../ui/modal.js";
import { avaliacoesApi } from "../services/avaliacoes.service.js";
import { sendWhatsapp } from "../services/whatsapp.service.js";
import { toast, toastErro } from "../ui/toast.js";
import { t } from "../i18n/index.js";
import { dinheiro } from "../utils/formato.js";
import { aplicarCreditosNaBaixa, linkPesquisa, resumoCreditos, textoWhatsPesquisa } from "../utils/avaliacoes-indicacao.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const fmt = (v) => dinheiro(v);

/* =========================================================
   Configurações › Empresa › Avaliações e indicações
========================================================= */

export async function montarAvaliacoesIndicacao(el) {
  if (!el) return;
  el.innerHTML = `<p class="view-hint">${esc(t("Carregando…"))}</p>`;
  let p;
  try {
    p = await avaliacoesApi("painel");
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const c = p.config || {};
  const a = p.avaliacoes || {};
  const ind = p.indicacoes || {};
  const opTipo = (sel, vazio = false) =>
    `${vazio ? `<option value=""${!sel ? " selected" : ""}>${esc(t("Não ganha nada"))}</option>` : ""}
     <option value="valor"${sel === "valor" ? " selected" : ""}>${esc(t("Crédito em dinheiro"))}</option>
     <option value="percentual"${sel === "percentual" ? " selected" : ""}>${esc(t("% de desconto"))}</option>`;

  el.innerHTML = `
    <div class="aval-metricas">
      <div><strong>${a.media != null ? String(a.media).replace(".", ",") : "—"}</strong><span>${esc(t("nota média"))}</span></div>
      <div><strong>${a.respondidas || 0}</strong><span>${esc(t("respostas"))}${a.taxaResposta != null ? ` (${a.taxaResposta}%)` : ""}</span></div>
      <div><strong>${a.foramGoogle || 0}</strong><span>${esc(t("foram ao Google"))}</span></div>
      <div><strong>${a.reclamacoesAbertas || 0}</strong><span>${esc(t("reclamações abertas"))}</span></div>
    </div>
    ${(p.reclamacoes || []).length ? `<h4>${esc(t("Reclamações para resolver"))}</h4>
      <ul class="aval-lista">${p.reclamacoes.map((r) => `<li>
        <div><strong>${esc(r.nome)}</strong> · ${"★".repeat(r.nota || 0)} · ${dataBr(r.respondida_em)}<br><span class="view-hint">${esc(r.comentario || t("Sem comentário."))}</span></div>
        <button type="button" class="btn-secondary btn-sm" data-resolver="${esc(r.id)}">${esc(t("Marcar como resolvida"))}</button></li>`).join("")}</ul>` : ""}
    ${(p.sem_canal || []).length ? `<h4>${esc(t("Pesquisas que não chegaram"))}</h4>
      <p class="view-hint">${esc(t("Sem aviso no celular e sem WhatsApp oficial. Mande no clique, se fizer sentido."))}</p>
      <ul class="aval-lista">${p.sem_canal.map((s) => `<li><div><strong>${esc(s.nome)}</strong></div>
        <button type="button" class="btn-secondary btn-sm" data-wa="${esc(s.id)}" data-tel="${esc(s.telefone)}" data-client="${esc(s.client_id)}" data-nome="${esc(s.nome)}" data-token="${esc(s.token)}">${esc(t("Mandar no WhatsApp"))}</button></li>`).join("")}</ul>` : ""}

    <h4>${esc(t("Indicações"))}</h4>
    <div class="aval-metricas">
      <div><strong>${ind.total || 0}</strong><span>${esc(t("indicações"))}</span></div>
      <div><strong>${ind.convertidas || 0}</strong><span>${esc(t("viraram atendimento"))}</span></div>
      <div><strong>${fmt(ind.creditosAbertosValor || 0)}</strong><span>${esc(t("em créditos em aberto"))}</span></div>
    </div>
    ${(ind.ranking || []).length ? `<p class="view-hint">${esc(t("Quem mais indicou"))}</p><ol class="aval-ranking">${ind.ranking.map((r) => `<li>${esc(r.nome)} — ${r.convertidas}/${r.indicacoes} ${esc(t("convertidas"))}</li>`).join("")}</ol>` : ""}
    ${(p.creditos_abertos || []).length ? `<p class="view-hint">${esc(t("Créditos em aberto"))}</p><ul class="aval-lista">${p.creditos_abertos.map((x) => `<li><span>${esc(x.nome)}</span><span>${x.valor > 0 ? fmt(x.valor) : ""}${x.valor > 0 && x.percentual ? " + " : ""}${x.percentual ? `${String(x.percentual).replace(".", ",")}%` : ""}</span></li>`).join("")}</ul>` : ""}

    <details class="aval-config"${c.pesquisa_ativa || c.indicacao_ativa ? "" : " open"}>
      <summary>${esc(t("Configurar"))}</summary>
      <label>${esc(t("Link de avaliação do Google (Perfil da Empresa)"))}
        <input type="url" id="avalGoogleUrl" value="${esc(p.google_review_url || "")}" placeholder="https://g.page/r/…/review"></label>
      <p class="view-hint">${esc(t("No Perfil da Empresa no Google, toque em \"Pedir avaliações\" e copie o link."))}</p>
      <label class="pg-sinal-liga"><input type="checkbox" id="avalAtiva"${c.pesquisa_ativa ? " checked" : ""}> ${esc(t("Mandar a pesquisa de satisfação depois da baixa"))}</label>
      <div class="aval-linha">
        <label>${esc(t("Horas depois da baixa"))}<input type="number" id="avalHoras" min="0" max="72" value="${esc(c.pesquisa_horas_apos ?? 3)}"></label>
        <label>${esc(t("Não pedir de novo por (dias)"))}<input type="number" id="avalIntervalo" min="7" max="730" value="${esc(c.pesquisa_intervalo_dias ?? 120)}"></label>
      </div>
      <p class="view-hint">${esc(t("Vai pelo aviso no celular (portal) e, se não chegar, pelo WhatsApp oficial da clínica. Respeita o silêncio do WhatsApp. O envio é feito uma vez por dia, de manhã."))}</p>
      <label class="pg-sinal-liga"><input type="checkbox" id="indAtiva"${c.indicacao_ativa ? " checked" : ""}> ${esc(t("Indicação com recompensa"))}</label>
      <div class="aval-linha">
        <label>${esc(t("Quem indica ganha"))}<select id="indTipo">${opTipo(c.indicador_tipo)}</select></label>
        <label>${esc(t("Quanto"))}<input type="number" id="indValor" min="0" step="0.01" value="${esc(c.indicador_valor || "")}"></label>
      </div>
      <div class="aval-linha">
        <label>${esc(t("A amiga indicada ganha"))}<select id="amigaTipo">${opTipo(c.amiga_tipo, true)}</select></label>
        <label>${esc(t("Quanto"))}<input type="number" id="amigaValor" min="0" step="0.01" value="${esc(c.amiga_valor || "")}"></label>
      </div>
      <p class="view-hint">${esc(t("A recompensa vale quando a amiga faz o primeiro atendimento com baixa. É só por indicação: nunca por nota ou avaliação (regra de publicidade médica, CFM 2.336/2023)."))}</p>
      <div class="wa-acoes"><button type="button" class="btn-primary" id="avalSalvar">${esc(t("Salvar"))}</button></div>
    </details>`;

  el.querySelectorAll("[data-resolver]").forEach((b) =>
    b.addEventListener("click", async () => {
      const nota = prompt(t("O que foi feito? (opcional)")) ?? null;
      if (nota === null) return;
      try {
        await avaliacoesApi("resolver", { pesquisa_id: b.dataset.resolver, nota });
        toast(t("Reclamação marcada como resolvida."));
        montarAvaliacoesIndicacao(el);
      } catch (err) {
        toastErro(err);
      }
    }),
  );
  el.querySelectorAll("[data-wa]").forEach((b) =>
    b.addEventListener("click", async () => {
      const url = linkPesquisa(window.location.origin, b.dataset.token);
      await sendWhatsapp(b.dataset.tel, textoWhatsPesquisa({ nome: b.dataset.nome, url }), { origem: "pesquisa_satisfacao", clientId: b.dataset.client });
      await avaliacoesApi("enviada_no_clique", { pesquisa_id: b.dataset.wa }).catch(() => {});
      montarAvaliacoesIndicacao(el);
    }),
  );
  el.querySelector("#avalSalvar").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    const v = (id) => el.querySelector(id)?.value;
    try {
      await avaliacoesApi("salvar_config", {
        google_review_url: v("#avalGoogleUrl") || "",
        config: {
          pesquisa_ativa: el.querySelector("#avalAtiva").checked,
          pesquisa_horas_apos: v("#avalHoras"),
          pesquisa_intervalo_dias: v("#avalIntervalo"),
          indicacao_ativa: el.querySelector("#indAtiva").checked,
          indicador_tipo: v("#indTipo"),
          indicador_valor: v("#indValor"),
          amiga_tipo: v("#amigaTipo") || null,
          amiga_valor: v("#amigaValor"),
        },
      });
      toast(t("Configuração salva."));
      montarAvaliacoesIndicacao(el);
    } catch (err) {
      toastErro(err);
      ev.target.disabled = false;
    }
  });
}

/* =========================================================
   Ficha da paciente
========================================================= */

export async function montarIndicacaoFicha(el, client) {
  if (!el || !client?.id) return;
  let r;
  try {
    r = await avaliacoesApi("ficha", { client_id: client.id });
  } catch (_) {
    el.innerHTML = ""; // sem o SQL: a ficha segue sem o bloco
    return;
  }
  const res = r.resumo || {};
  const partes = [];
  if (r.indicada_por) partes.push(`${esc(t("Indicação de"))} <strong>${esc(r.indicada_por.nome)}</strong>${r.indicada_por.status === "cadastrada" ? ` (${esc(t("recompensa vale no 1º atendimento"))})` : ""}`);
  if (r.indicou) partes.push(esc(t("Indicou {n} pessoa(s), {c} viraram atendimento", { n: r.indicou, c: r.convertidas })));
  if (res.valor > 0 || res.percentual > 0) {
    const txt = [res.valor > 0 ? fmt(res.valor) : "", res.percentual > 0 ? `${String(res.percentual).replace(".", ",")}% ${t("de desconto")}` : ""].filter(Boolean).join(" + ");
    partes.push(`${esc(t("Crédito de indicação"))}: <strong>${esc(txt)}</strong> · ${esc(t("descontado na próxima baixa"))}`);
  }
  el.innerHTML = partes.length ? `<div class="indicacao-ficha">${partes.map((p) => `<p>${p}</p>`).join("")}</div>` : "";
}

/* =========================================================
   Baixa do atendimento
========================================================= */

let creditoBaixa = null;

export async function montarCreditoBaixa(el, item) {
  creditoBaixa = null;
  if (!el) return;
  const clientId = item?.cliente_id || item?.client_id;
  if (!clientId) return;
  let r;
  try {
    r = await avaliacoesApi("creditos", { client_id: clientId });
  } catch (_) {
    return;
  }
  const res = resumoCreditos(r.creditos || []);
  if (!res.tem || !el.isConnected) return;
  creditoBaixa = { clientId, agendaId: item?.id || null, creditos: r.creditos, usar: true };
  const txt = [res.valor > 0 ? fmt(res.valor) : "", res.percentual > 0 ? `${String(res.percentual).replace(".", ",")}% ${t("de desconto")}` : ""].filter(Boolean).join(" + ");
  el.innerHTML = `<div class="agenda-baixa-clube"><label class="pg-sinal-liga"><input type="checkbox" id="baixaCreditoUsar" checked> ${esc(t("Usar crédito de indicação"))} (${esc(txt)})</label></div>`;
  el.hidden = false;
  el.querySelector("#baixaCreditoUsar").addEventListener("change", (e) => {
    creditoBaixa.usar = e.target.checked;
  });
}

/** Valor depois do crédito (prévia; o servidor recalcula ao registrar). */
export function creditoNaBaixa(valor) {
  const e = creditoBaixa;
  if (!e || !e.usar) return { valor, texto: "", ativo: false, desconto: 0 };
  const r = aplicarCreditosNaBaixa(valor, e.creditos);
  if (!(r.desconto > 0)) return { valor, texto: "", ativo: false, desconto: 0 };
  return { valor: r.valor, desconto: r.desconto, ativo: true, texto: `${t("crédito de indicação")} ${fmt(r.desconto)}` };
}

/** Depois de lançar a baixa: gasta o crédito (uma vez por atendimento). */
export async function registrarCreditoNaBaixa(valorAntes) {
  const e = creditoBaixa;
  creditoBaixa = null;
  if (!e || !e.usar) return "";
  try {
    const r = await avaliacoesApi("usar_creditos", { client_id: e.clientId, agenda_id: e.agendaId, valor: valorAntes });
    return r.desconto > 0 ? ` ${t("Crédito de indicação usado")}: ${fmt(r.desconto)}.` : "";
  } catch (err) {
    return ` ${t("Crédito")}: ${mensagemDeErro(err)}`;
  }
}

/**
 * Depois da baixa: pesquisa agendada e indicação convertida (sem travar a tela).
 * @returns {{ disponivel: boolean, texto: string }} disponivel = false quando falta o SQL novo
 */
export async function aposBaixaAvaliacoes(item) {
  const clientId = item?.cliente_id || item?.client_id;
  if (!clientId) return { disponivel: true, texto: "" };
  try {
    const r = await avaliacoesApi("apos_baixa", { client_id: clientId, agenda_id: item?.id || null });
    let texto = "";
    if (r.pesquisa?.agendada) texto += ` ${t("A pesquisa de satisfação sai sozinha mais tarde.")}`;
    if (r.indicacao?.convertida) texto += ` ${t("Indicação convertida: crédito criado para quem indicou.")}`;
    // Convite no fim do atendimento: com os avisos do portal, os próximos lembretes saem de graça.
    if (r.avisos_portal === false) texto += ` ${t("Convide a paciente a ligar os avisos no portal (botão “Receber avisos no celular”): os próximos lembretes chegam de graça, sem gastar WhatsApp.")}`;
    return { disponivel: true, texto };
  } catch (err) {
    return { disponivel: err.motivo !== "falta_sql", texto: "" };
  }
}

/**
 * Botão "Pedir avaliação no Google" da agenda: manda o link da pesquisa (estrelas)
 * pelo WhatsApp, no clique. Pedido recente pergunta antes. Sem o SQL novo, cai no
 * comportamento antigo (link direto do Google), que a agenda trata.
 * @returns {Promise<boolean>} false = use o jeito antigo
 */
export async function pedirAvaliacaoNoClique(item) {
  const clientId = item?.cliente_id || item?.client_id;
  if (!clientId) return false;
  const cliente = item.clientes || item.clients || {};
  const tel = cliente.telefone || cliente.phone || "";
  if (!String(tel).replace(/\D/g, "").length) {
    toast(t("Paciente sem telefone."));
    return true;
  }
  let r;
  try {
    r = await avaliacoesApi("pedir_no_clique", { client_id: clientId, agenda_id: item.id || null });
  } catch (err) {
    if (err.motivo === "falta_sql") return false;
    if (err.motivo !== "pedido_recente") {
      toastErro(err);
      return true;
    }
    if (!await confirmar(t("Esta paciente já recebeu um pedido de avaliação em {d}. Mandar de novo mesmo assim?", { d: dataBr(err.ultima) }))) return true;
    try {
      r = await avaliacoesApi("pedir_no_clique", { client_id: clientId, agenda_id: item.id || null, forcar: true });
    } catch (e2) {
      toastErro(e2);
      return true;
    }
  }
  await sendWhatsapp(tel, textoWhatsPesquisa({ nome: cliente.nome || cliente.name || "", clinica: r.clinica, url: r.url }), { origem: "agenda_avaliacao", clientId });
  toast(t("Pesquisa de satisfação enviada no WhatsApp."));
  return true;
}


