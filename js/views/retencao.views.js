import { mensagemDeErro } from "../core/errors.js";
/**
 * "Chamar de volta" → Retorno das pacientes (antiga aba "Retenção" de Hoje): os números que mais fazem a receita crescer.
 * Cada número mostra a conta e de onde vem. Só mostra e sugere:
 * WhatsApp abre no clique, nada sai sozinho.
 */
import { getPainelRetencao } from "../services/retencao.service.js";
import { sendWhatsapp } from "../services/whatsapp.service.js";
import { getOrganizationProfile } from "../services/organization-profile.service.js";
import { getActiveOrg } from "../core/org.js";
import { toast } from "../ui/toast.js";
import { numero, dinheiro, data as fmtData } from "../utils/formato.js";
import {
  PERIODOS,
  RETORNO_DIAS_PADRAO,
  SUMIDA_DIAS_PADRAO,
  RESPOSTA_META_MIN,
  ONLINE_META_PCT,
  FONTE_BENCHMARK,
  normalizarDias,
  textoSemRetorno,
  textoSumida,
} from "../utils/retencao-painel.js";

/** "AAAA-MM-DD" ao meio-dia local: new Date("AAAA-MM-DD") cairia no dia anterior no Brasil. */
function fmtDia(iso) {
  return iso ? fmtData(new Date(`${iso}T12:00:00`)) : "";
}

const CHAVE = "skinclinic_retencao_cfg";
const LISTA_MAX = 30;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function lerConfig() {
  try {
    const all = JSON.parse(localStorage.getItem(CHAVE) || "{}");
    const c = all[getActiveOrg() || "_"] || {};
    return {
      periodo: PERIODOS.some((p) => p.id === c.periodo) ? c.periodo : "mes",
      retornoDias: normalizarDias(c.retornoDias, RETORNO_DIAS_PADRAO),
      sumidaDias: normalizarDias(c.sumidaDias, SUMIDA_DIAS_PADRAO),
    };
  } catch {
    return { periodo: "mes", retornoDias: RETORNO_DIAS_PADRAO, sumidaDias: SUMIDA_DIAS_PADRAO };
  }
}

function salvarConfig(cfg) {
  try {
    const all = JSON.parse(localStorage.getItem(CHAVE) || "{}");
    all[getActiveOrg() || "_"] = cfg;
    localStorage.setItem(CHAVE, JSON.stringify(all));
  } catch (_) {}
}

function fmtPct(v) {
  return v == null ? "—" : `${numero(v, { maximumFractionDigits: 1 })}%`;
}

function fmtMin(v) {
  if (v == null) return "—";
  if (v < 60) return `${numero(v, { maximumFractionDigits: 1 })} min`;
  const h = v / 60;
  if (h < 48) return `${numero(h, { maximumFractionDigits: 1 })} h`;
  return `${numero(h / 24, { maximumFractionDigits: 1 })} dias`;
}

/** Bloco padrão: título, número grande, frase, e a conta + fonte sempre à vista. */
function cartao({ id, titulo, valor, frase, formula, fonte, extra = "", alerta = false }) {
  return `<article class="cockpit-card retencao-card${alerta ? " retencao-card--alerta" : ""}" id="${id}">
    <h3 class="cockpit-card-title">${esc(titulo)}</h3>
    <p class="retencao-valor">${esc(valor)}</p>
    <p class="retencao-frase">${frase}</p>
    ${extra}
    <p class="retencao-conta"><strong>Conta:</strong> ${esc(formula)}</p>
    <p class="retencao-fonte"><strong>Fonte:</strong> ${esc(fonte)}</p>
  </article>`;
}

function botaoWa(item, msg, origem) {
  if (!item.phone && !item.clientId) return `<span class="muted">sem telefone</span>`;
  return `<button type="button" class="btn-secondary btn-sm retencao-wa" data-origem="${esc(origem)}" data-client-id="${esc(item.clientId || "")}" data-phone="${esc(item.phone || "")}" data-msg="${esc(msg)}">WhatsApp</button>`;
}

function listaPacientes(itens, { vazio, linha }) {
  if (!itens.length) return `<p class="cockpit-empty">${esc(vazio)}</p>`;
  const mostra = itens.slice(0, LISTA_MAX);
  const resto = itens.length - mostra.length;
  return `<ul class="retencao-lista">${mostra.map(linha).join("")}</ul>${resto > 0 ? `<p class="muted">E mais ${resto}.</p>` : ""}`;
}

function htmlRetorno(r, clinica) {
  const lista = listaPacientes(r.lista, {
    vazio: "Ninguém saiu sem retorno neste período.",
    linha: (s) =>
      `<li><span><strong>${esc(s.nome)}</strong> <span class="muted">atendida em ${esc(fmtDia(s.data))}${s.procedimento ? ` · ${esc(s.procedimento)}` : ""}</span></span>${botaoWa(s, textoSemRetorno(s.nome, clinica), "retencao_sem_retorno")}</li>`,
  });
  return cartao({
    id: "retencaoRetorno",
    titulo: "Saem com retorno marcado",
    valor: fmtPct(r.pct),
    frase: r.total
      ? `${r.comRetorno} de ${r.total} atendimentos com baixa já saíram com o próximo horário (até ${r.dias} dias). ${r.marcouDepois ? `${r.marcouDepois} marcaram depois.` : ""}`
      : "Ainda sem atendimento com baixa neste período.",
    formula: r.formula,
    fonte: r.fonte,
    extra: `<details class="retencao-detalhe"${r.lista.length ? " open" : ""}><summary>Saíram sem retorno (${r.lista.length})</summary>${lista}</details>`,
  });
}

function htmlResposta(r) {
  const linhas = r.origens
    .map((o) => {
      if (!o.disponivel) {
        const cad = o.id === "link" && o.cadastros != null ? ` ${o.cadastros} cadastro(s) pelo link neste período.` : "";
        return `<li><strong>${esc(o.label)}:</strong> <span class="retencao-sem-dado">sem dado.</span> ${esc(o.motivo)}${esc(cad)}</li>`;
      }
      if (!o.total) return `<li><strong>${esc(o.label)}:</strong> nenhum lead chegou neste período. <span class="muted">${esc(o.comoMede)}</span></li>`;
      const equipe = o.id === "robo" && o.respondidos ? ` ${o.pelaEquipe} respondida(s) primeiro pela equipe.` : "";
      return `<li><strong>${esc(o.label)}:</strong> mediana ${esc(fmtMin(o.medianaMin))}, ${esc(fmtPct(o.pctAte15))} em até ${RESPOSTA_META_MIN} min, ${o.semResposta} sem resposta (de ${o.total}).${esc(equipe)} <span class="muted">${esc(o.comoMede)}</span></li>`;
    })
    .join("");
  return cartao({
    id: "retencaoResposta",
    titulo: "Tempo de resposta ao lead",
    valor: r.total ? `${fmtMin(r.medianaMin)} · ${fmtPct(r.pctAte15)} em até ${RESPOSTA_META_MIN} min` : "—",
    frase: r.total
      ? `Metade dos leads foi respondida em até ${esc(fmtMin(r.medianaMin))}. Clínicas que mais crescem respondem em até ${RESPOSTA_META_MIN} minutos.`
      : "Nenhum lead com dado de resposta neste período.",
    formula: r.formula,
    fonte: r.fonte,
    alerta: r.total > 0 && (r.pctAte15 ?? 0) < 50,
    extra: `<ul class="retencao-origens">${linhas}</ul>`,
  });
}

function htmlVolta(v, s, clinica) {
  const lista = listaPacientes(s.lista, {
    vazio: `Nenhuma paciente sumida há mais de ${s.dias} dias.`,
    linha: (x) =>
      `<li><span><strong>${esc(x.nome)}</strong> <span class="muted">última vez em ${esc(fmtDia(x.ultima))} (${x.diasSem} dias)${x.procedimento ? ` · ${esc(x.procedimento)}` : ""}</span></span>${botaoWa(x, textoSumida(x.nome, clinica), "retencao_sumida")}</li>`,
  });
  return (
    cartao({
      id: "retencaoVolta",
      titulo: "Volta da paciente",
      valor: fmtPct(v.pct),
      frase: v.anteriores ? `${v.voltaram} de ${v.anteriores} pacientes do período anterior voltaram neste período.` : "Sem pacientes atendidas no período anterior para comparar.",
      formula: v.formula,
      fonte: v.fonte,
    }) +
    cartao({
      id: "retencaoSumidas",
      titulo: "Pacientes sumidas",
      valor: numero(s.total),
      frase: `Sem atendimento há mais de ${s.dias} dias e sem horário marcado. Uma mensagem no WhatsApp costuma bastar.`,
      formula: s.formula,
      fonte: s.fonte,
      extra: `<details class="retencao-detalhe"${s.lista.length ? " open" : ""}><summary>Quem sumiu (${s.total})</summary>${lista}</details>`,
    })
  );
}

function htmlClube(c) {
  if (!c.disponivel) {
    return cartao({ id: "retencaoClube", titulo: "Assinantes do clube", valor: "—", frase: `<span class="retencao-sem-dado">Sem dado.</span> ${esc(c.motivo)}`, formula: "pacientes ativas no clube ÷ pacientes ativas", fonte: "Clube de assinatura." });
  }
  return cartao({
    id: "retencaoClube",
    titulo: "Assinantes do clube",
    valor: fmtPct(c.pct),
    frase: `${c.ativasAssinantes} de ${c.ativas} pacientes ativas estão no clube (${c.assinantes} assinantes no total${c.atrasadas ? `, ${c.atrasadas} com mensalidade atrasada` : ""}).`,
    extra: `<div class="retencao-mini"><div><b>${esc(dinheiro(c.mrr))}</b><span>receita por mês do clube</span></div><div><b>${numero(c.cancelamentos)}</b><span>cancelamentos no período</span></div></div>`,
    formula: c.formula,
    fonte: c.fonte,
  });
}

function htmlOnline(o) {
  return cartao({
    id: "retencaoOnline",
    titulo: "Agendamento online",
    valor: fmtPct(o.pct),
    frase: o.total
      ? `${o.online} de ${o.total} horários foram marcados pela própria paciente (área da paciente: ${o.portal}; página de agendamento ou robô: ${o.publico}). Clínicas que mais crescem passam de ${ONLINE_META_PCT}%.`
      : "Sem agendamentos neste período.",
    formula: o.formula,
    fonte: `${o.fonte} ${o.aviso}`,
    alerta: o.total > 0 && (o.pct ?? 0) < ONLINE_META_PCT,
  });
}

function htmlControles(cfg) {
  return `<div class="retencao-controles">
    <label>Período
      <select id="retencaoPeriodo">${PERIODOS.map((p) => `<option value="${p.id}"${p.id === cfg.periodo ? " selected" : ""}>${esc(p.label)}</option>`).join("")}</select>
    </label>
    <label>Retorno conta até
      <input type="number" id="retencaoRetornoDias" min="1" max="730" value="${cfg.retornoDias}"> dias
    </label>
    <label>Sumida depois de
      <input type="number" id="retencaoSumidaDias" min="1" max="730" value="${cfg.sumidaDias}"> dias
    </label>
    <button type="button" class="btn-secondary" id="retencaoAtualizar">Atualizar</button>
  </div>`;
}

let ligado = null;

/** Monta o painel de retorno dentro de `root` (tela Chamar de volta). */
export async function montarRetencao(root) {
  if (!root) return;
  const cfg = lerConfig();
  root.innerHTML = `<div class="cockpit-head retencao-head">
      <p class="cockpit-lead">O crescimento das clínicas vem de quem já é paciente: quem volta, quem sai com retorno marcado e quem é respondida rápido. Nada aqui manda mensagem sozinho.</p>
    </div>
    ${htmlControles(cfg)}
    <div id="retencaoCorpo" class="retencao-grid" aria-live="polite"><p class="cockpit-empty">Calculando…</p></div>
    <p class="retencao-fonte retencao-rodape">Referências: ${esc(FONTE_BENCHMARK)}. A receita das clínicas cresceu 19,2% e as pacientes novas só 1,2%.</p>`;

  const recarregar = async () => {
    const novo = {
      periodo: root.querySelector("#retencaoPeriodo")?.value || "mes",
      retornoDias: normalizarDias(root.querySelector("#retencaoRetornoDias")?.value, RETORNO_DIAS_PADRAO),
      sumidaDias: normalizarDias(root.querySelector("#retencaoSumidaDias")?.value, SUMIDA_DIAS_PADRAO),
    };
    salvarConfig(novo);
    await desenhar(root, novo);
  };
  root.querySelector("#retencaoPeriodo")?.addEventListener("change", recarregar);
  root.querySelector("#retencaoAtualizar")?.addEventListener("click", recarregar);

  if (ligado !== root) {
    ligado = root;
    root.addEventListener("click", async (e) => {
      const wa = e.target.closest?.(".retencao-wa");
      if (!wa) return;
      const r = await sendWhatsapp(wa.dataset.phone, wa.dataset.msg, { origem: wa.dataset.origem || "retencao", clientId: wa.dataset.clientId || "" });
      if (r?.via === "silencio") toast("Esta pessoa está em silêncio. WhatsApp não abre.");
      else toast("WhatsApp aberto. Revise a mensagem antes de enviar. Nada mais sai sozinho.");
    });
  }

  await desenhar(root, cfg);
}

async function desenhar(root, cfg) {
  const corpo = root.querySelector("#retencaoCorpo");
  if (!corpo) return;
  corpo.innerHTML = `<p class="cockpit-empty">Calculando…</p>`;
  try {
    const [painel, perfil] = await Promise.all([
      getPainelRetencao(cfg),
      getOrganizationProfile().catch(() => ({})),
    ]);
    const clinica = perfil?.name || "";
    const p = painel.periodo;
    corpo.innerHTML =
      `<p class="muted retencao-periodo">${esc(p.label)}: ${esc(fmtDia(p.inicio))} a ${esc(fmtDia(p.fim))}. Comparado com ${esc(fmtDia(p.anteriorInicio))} a ${esc(fmtDia(p.anteriorFim))}.</p>` +
      htmlRetorno(painel.retorno, clinica) +
      htmlResposta(painel.resposta) +
      htmlVolta(painel.volta, painel.sumidas, clinica) +
      htmlClube(painel.clube) +
      htmlOnline(painel.online);
  } catch (e) {
    console.warn("[RETENCAO]", e);
    corpo.innerHTML = `<p class="cockpit-empty">${esc(mensagemDeErro(e, "Não foi possível ler os números agora. Tente de novo."))}</p>`;
  }
}
