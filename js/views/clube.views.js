/**
 * Clube de assinatura — telas da equipe.
 *   montarClube(el)            Configurações › Empresa: métricas, planos e assinantes.
 *   montarClubeFicha(el, cli)  Ficha da paciente: assinar, ver créditos, cancelar.
 *   montarClubeBaixa(el, ...)  Baixa do atendimento: crédito do mês ou desconto.
 * Mensalidade atrasada só aparece como aviso: nada é bloqueado.
 */
import { confirmar } from "../ui/modal.js";
import { mensagemParaTela, mensagemDeErro } from "../core/errors.js";
import { clubeApi, beneficioClube } from "../services/clube.service.js";
import { listProcedures } from "../services/procedimentos.service.js";
import { toast, toastErro } from "../ui/toast.js";
import { vazioHtml } from "../ui/estados.js";
import { t } from "../i18n/index.js";
import { brl, resumoPlano, rotuloStatus, termoAdesao, valorComBeneficio } from "../utils/clube-assinatura.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const data = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const selo = (status) => {
  const r = rotuloStatus(status);
  return `<span class="clube-st ${r.classe}">${esc(r.texto)}</span>`;
};

/* =========================================================
   Configurações › Empresa › Clube de assinatura
========================================================= */

export async function montarClube(el) {
  if (!el) return;
  el.innerHTML = '<p class="view-hint">Carregando…</p>';
  let p;
  try {
    p = await clubeApi("painel");
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  const procs = await listProcedures(true).catch(() => []);
  desenharClube(el, p, procs);
}

function desenharClube(el, p, procs) {
  const m = p.metricas || {};
  el.innerHTML = `
    ${p.pix_ativo ? "" : '<p class="view-hint"><strong>A cobrança por Pix ainda não está ligada.</strong> Dá para montar os planos; as adesões começam quando o Pix estiver ligado.</p>'}
    <div class="clube-metricas">
      <div><strong>${m.assinantes || 0}</strong><span>assinantes</span></div>
      <div><strong>${brl(m.mrr)}</strong><span>receita recorrente por mês</span></div>
      <div><strong>${brl(m.recebido_mes)}</strong><span>recebido neste mês</span></div>
      <div><strong>${m.cancelamentos_mes || 0}</strong><span>cancelamentos no mês${m.taxa_cancelamento_mes ? ` (${String(m.taxa_cancelamento_mes).replace(".", ",")}%)` : ""}</span></div>
    </div>
    ${m.atrasadas ? `<p class="clube-aviso">${m.atrasadas === 1 ? "1 assinante está" : `${m.atrasadas} assinantes estão`} com a mensalidade em atraso. Nada foi bloqueado: veja abaixo e decida.</p>` : ""}
    <h4>Planos</h4>
    <ul class="clube-planos">
      ${(p.planos || []).map((pl) => `
        <li class="${pl.ativo ? "" : "clube-plano--inativo"}">
          <strong>${esc(pl.nome)}</strong> ${pl.ativo ? "" : '<span class="clube-st clube-st--cancelada">Desativado</span>'}
          <span class="view-hint">${esc(resumoPlano(pl))} · créditos não usados ${pl.creditos_regra === "acumula" ? "acumulam" : "expiram no fim do mês"}</span>
          <button type="button" class="btn-secondary btn-sm" data-editar="${esc(pl.id)}">Editar</button>
        </li>`).join("") || `<li>${vazioHtml({ icone: "estetoscopio", titulo: t("Nenhum plano no clube"), texto: t("Um plano é a mensalidade que a paciente paga para ter sessões ou descontos todo mês."), acao: { rotulo: t("Criar primeiro plano"), alvo: "clubeNome" }, compacto: true })}</li>`}
    </ul>
    <div id="clubeFormPlano"></div>
    <h4>Assinantes</h4>
    <ul class="clube-assinantes">
      ${(p.assinaturas || []).filter((a) => a.status !== "recusada").slice(0, 200).map((a) => `
        <li>
          <span><strong>${esc(a.paciente)}</strong> · ${esc((p.planos || []).find((x) => x.id === a.plano_id)?.nome || "Plano")} · ${brl(a.valor_mensal)}/mês</span>
          ${selo(a.status)}
          <span class="view-hint">desde ${data(a.created_at)}${a.ultimo_pagamento_em ? ` · último pagamento ${data(a.ultimo_pagamento_em)}` : ""}${a.cancelada_em ? ` · cancelada em ${data(a.cancelada_em)} (${a.cancelada_por === "paciente" ? "pela paciente" : a.cancelada_por === "banco" ? "pelo banco" : "pela clínica"})` : ""}</span>
          <button type="button" class="btn-secondary btn-sm" data-historico="${esc(a.id)}">Mensalidades</button>
          ${a.status !== "cancelada" ? `<button type="button" class="btn-secondary btn-sm" data-cancelar="${esc(a.id)}">Cancelar</button>` : ""}
          <div class="clube-historico" id="clubeHist_${esc(a.id)}"></div>
        </li>`).join("") || `<li>${vazioHtml({ icone: "pessoa", titulo: t("Ninguém assina ainda"), texto: t("A adesão é feita na ficha da paciente ou pelo portal."), acao: { rotulo: t("Abrir pacientes"), view: "clientes" }, compacto: true })}</li>`}
    </ul>`;

  formPlano(el.querySelector("#clubeFormPlano"), null, procs, () => montarClube(el));
  el.querySelectorAll("[data-editar]").forEach((b) =>
    b.addEventListener("click", () => {
      formPlano(el.querySelector("#clubeFormPlano"), (p.planos || []).find((x) => x.id === b.dataset.editar), procs, () => montarClube(el));
      el.querySelector("#clubeFormPlano").scrollIntoView({ behavior: "smooth", block: "center" });
    })
  );
  el.querySelectorAll("[data-historico]").forEach((b) => b.addEventListener("click", () => mostrarHistorico(el.querySelector(`#clubeHist_${b.dataset.historico}`), b.dataset.historico)));
  el.querySelectorAll("[data-cancelar]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!await confirmar("Cancelar esta assinatura? As próximas mensalidades deixam de ser cobradas no Asaas.")) return;
      try {
        await clubeApi("cancelar", { assinatura_id: b.dataset.cancelar });
        toast("Assinatura cancelada.");
        montarClube(el);
      } catch (err) {
        toastErro(err);
      }
    })
  );
}

async function mostrarHistorico(alvo, assinaturaId) {
  if (!alvo) return;
  if (alvo.innerHTML) {
    alvo.innerHTML = "";
    return;
  }
  alvo.innerHTML = '<p class="view-hint">Carregando…</p>';
  try {
    const r = await clubeApi("historico", { assinatura_id: assinaturaId });
    alvo.innerHTML = r.cobrancas.length
      ? `<ul>${r.cobrancas.map((c) => `<li>${data(c.pago_em || c.created_at)} · ${brl(c.valor_pago ?? c.valor)} · ${c.status === "pago" ? "paga (já no Financeiro)" : "aguardando"}</li>`).join("")}</ul>`
      : '<p class="view-hint">Nenhuma mensalidade paga ainda.</p>';
  } catch (err) {
    alvo.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
  }
}

function linhaBeneficio(b, procs) {
  return `
    <div class="clube-benef">
      <label>Procedimento<select data-b="proc">
        <option value="">—</option>
        ${procs.map((p) => `<option value="${esc(p.id)}" ${b?.procedure_id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
      </select></label>
      <label>Sessões por mês<input type="number" data-b="qtd" min="1" max="99" step="1" value="${esc(b?.quantidade || 1)}"></label>
      <button type="button" class="btn-secondary btn-sm" data-b="tirar" aria-label="Tirar">×</button>
    </div>`;
}

function formPlano(el, plano, procs, depois) {
  el.innerHTML = `
    <details class="crm-mais" ${plano ? "open" : ""}><summary>${plano ? `Editar plano: ${esc(plano.nome)}` : "+ Novo plano"}</summary>
      <div class="wa-campos">
        <label>Nome do plano<input type="text" id="clubeNome" maxlength="80" placeholder="Clube Pele Bonita" value="${esc(plano?.nome || "")}"></label>
        <label>Valor mensal (R$)<input type="number" id="clubeValor" min="1" step="0.01" placeholder="199" value="${esc(plano?.valor_mensal ?? "")}"></label>
        <label>Desconto em procedimentos (%)<input type="number" id="clubeDescProc" min="0" max="100" step="0.5" value="${esc(plano?.desconto_procedimentos_pct ?? 0)}"></label>
        <label>Desconto em produtos (%)<input type="number" id="clubeDescProd" min="0" max="100" step="0.5" value="${esc(plano?.desconto_produtos_pct ?? 0)}"></label>
        <label>Sessões do mês não usadas<select id="clubeRegra">
          <option value="expira" ${plano?.creditos_regra !== "acumula" ? "selected" : ""}>Expiram no fim do mês</option>
          <option value="acumula" ${plano?.creditos_regra === "acumula" ? "selected" : ""}>Acumulam para os próximos meses</option>
        </select></label>
        <label>Descrição para a paciente (opcional)<input type="text" id="clubeDesc" maxlength="500" value="${esc(plano?.descricao || "")}"></label>
      </div>
      <p class="view-hint">Sessões incluídas por mês (ex.: 1 limpeza de pele):</p>
      <div id="clubeBenefs">${(plano?.beneficios || []).map((b) => linhaBeneficio(b, procs)).join("")}</div>
      <button type="button" class="btn-secondary btn-sm" id="clubeAddBenef">+ Sessão incluída</button>
      ${plano ? `<label class="pg-sinal-liga"><input type="checkbox" id="clubeAtivo" ${plano.ativo ? "checked" : ""}> Plano ativo (aparece para novas adesões)</label>` : ""}
      <p class="view-hint">Mudar o valor vale para novas adesões. Quem já assina continua com o valor combinado.</p>
      <div class="wa-acoes"><button type="button" class="btn-primary" id="clubeSalvar">${plano ? "Salvar plano" : "Criar plano"}</button></div>
    </details>`;
  const lista = el.querySelector("#clubeBenefs");
  const ligarTirar = () => lista.querySelectorAll('[data-b="tirar"]').forEach((b) => (b.onclick = () => b.closest(".clube-benef").remove()));
  ligarTirar();
  el.querySelector("#clubeAddBenef").addEventListener("click", () => {
    lista.insertAdjacentHTML("beforeend", linhaBeneficio(null, procs));
    ligarTirar();
  });
  el.querySelector("#clubeSalvar").addEventListener("click", async (ev) => {
    const beneficios = [...lista.querySelectorAll(".clube-benef")].map((l) => {
      const sel = l.querySelector('[data-b="proc"]');
      return { procedure_id: sel.value || null, nome: sel.selectedOptions[0]?.value ? sel.selectedOptions[0].textContent : "", quantidade: l.querySelector('[data-b="qtd"]').value };
    });
    const corpo = {
      id: plano?.id,
      nome: el.querySelector("#clubeNome").value,
      valor_mensal: el.querySelector("#clubeValor").value,
      desconto_procedimentos_pct: el.querySelector("#clubeDescProc").value,
      desconto_produtos_pct: el.querySelector("#clubeDescProd").value,
      creditos_regra: el.querySelector("#clubeRegra").value,
      descricao: el.querySelector("#clubeDesc").value,
      beneficios,
      ativo: plano ? el.querySelector("#clubeAtivo").checked : true,
    };
    ev.target.disabled = true;
    try {
      await clubeApi("salvar_plano", { plano: corpo });
      toast(plano ? "Plano salvo." : "Plano criado.");
      depois();
    } catch (err) {
      toastErro(err);
      ev.target.disabled = false;
    }
  });
}

/* =========================================================
   Ficha da paciente
========================================================= */

export async function montarClubeFicha(el, client) {
  if (!el || !client?.id) return;
  let r;
  try {
    r = await clubeApi("ficha", { client_id: client.id });
  } catch (err) {
    // Sem SQL do clube ou sem permissão: a ficha segue sem o bloco.
    el.innerHTML = err.motivo === "falta_sql" ? `<p class="view-hint">${mensagemParaTela(err)}</p>` : "";
    return;
  }
  const a = r.assinatura;
  if (a) return desenharAssinaturaFicha(el, client, a, r);
  el.innerHTML = `
    <div class="clube-ficha">
      <h4>Clube de assinatura</h4>
      <p class="view-hint">${esc(client.name || "A paciente")} ainda não assina o clube.</p>
      ${r.pix_ativo ? '<button type="button" class="btn-secondary" id="clubeFichaAssinar">Assinar um plano</button>' : '<p class="view-hint">A cobrança por Pix ainda não está ligada.</p>'}
      <div id="clubeFichaForm"></div>
    </div>`;
  el.querySelector("#clubeFichaAssinar")?.addEventListener("click", () => formAssinar(el, client));
}

async function formAssinar(el, client) {
  const alvo = el.querySelector("#clubeFichaForm");
  let planos = [];
  try {
    planos = ((await clubeApi("painel")).planos || []).filter((p) => p.ativo);
  } catch (err) {
    alvo.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  if (!planos.length) {
    alvo.innerHTML = vazioHtml({ icone: "estetoscopio", titulo: t("Nenhum plano ativo"), texto: t("Crie um plano do clube para oferecer à paciente."), acao: { rotulo: t("Criar plano do clube"), view: "empresa-fidelizar" }, compacto: true });
    return;
  }
  const semCpf = String(client.cpf || "").replace(/\D/g, "").length !== 11;
  alvo.innerHTML = `
    <label>Plano<select id="clubePlanoSel">${planos.map((p) => `<option value="${esc(p.id)}">${esc(p.nome)} — ${esc(resumoPlano(p))}</option>`).join("")}</select></label>
    <label>Como paga<select id="clubeModoSel">
      <option value="pix_automatico">Pix Automático (autoriza uma vez no banco; recomendado)</option>
      <option value="assinatura">Pix ou boleto todo mês (link por mensalidade)</option>
    </select></label>
    ${semCpf ? '<label>CPF da paciente (o Asaas pede)<input type="text" id="clubeCpf" inputmode="numeric" maxlength="14"></label>' : ""}
    <p class="view-hint" id="clubeTermo"></p>
    <div class="wa-acoes"><button type="button" class="btn-primary" id="clubeConfirmar">Gerar adesão</button></div>`;
  const termo = () => {
    const p = planos.find((x) => x.id === alvo.querySelector("#clubePlanoSel").value);
    alvo.querySelector("#clubeTermo").textContent = `Leia para a paciente: ${termoAdesao({ plano: p, modo: alvo.querySelector("#clubeModoSel").value })}`;
  };
  alvo.querySelector("#clubePlanoSel").addEventListener("change", termo);
  alvo.querySelector("#clubeModoSel").addEventListener("change", termo);
  termo();
  alvo.querySelector("#clubeConfirmar").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    try {
      await clubeApi("assinar", { client_id: client.id, plano_id: alvo.querySelector("#clubePlanoSel").value, modo: alvo.querySelector("#clubeModoSel").value, cpf: alvo.querySelector("#clubeCpf")?.value || "" });
      toast("Adesão gerada. Mostre o QR Code ou envie o link para a paciente.");
      montarClubeFicha(el, client);
    } catch (err) {
      toastErro(err);
      ev.target.disabled = false;
    }
  });
}

function desenharAssinaturaFicha(el, client, a, r) {
  const pend = a.status === "pendente";
  el.innerHTML = `
    <div class="clube-ficha">
      <h4>Clube: ${esc(a.plano?.nome || "plano")} ${selo(a.status)}</h4>
      <p class="view-hint">${brl(a.valor_mensal)}/mês · ${a.modo === "pix_automatico" ? "Pix Automático" : "Pix ou boleto todo mês"} · desde ${data(a.created_at)}</p>
      ${a.status === "atrasada" ? '<p class="clube-aviso">Mensalidade em atraso. Nada foi bloqueado: a clínica decide se conversa, espera ou cancela.</p>' : ""}
      ${a.creditos?.length ? `<ul class="clube-creditos">${a.creditos.map((c) => `<li>${esc(c.nome)}: <strong>${c.disponivel}</strong> disponível${c.disponivel === 1 ? "" : "s"} (${c.por_mes} por mês)</li>`).join("")}</ul>` : ""}
      ${Number(a.plano?.desconto_procedimentos_pct) > 0 || Number(a.plano?.desconto_produtos_pct) > 0 ? `<p class="view-hint">Desconto: ${Number(a.plano.desconto_procedimentos_pct) || 0}% em procedimentos, ${Number(a.plano.desconto_produtos_pct) || 0}% em produtos.</p>` : ""}
      ${pend && a.copia_e_cola ? `<p class="view-hint">A paciente abre o app do banco, lê o QR (ou cola o código) e autoriza o Pix Automático:</p>
        ${a.qr_base64 ? `<img class="cobranca-pix-qr" alt="QR Code do Pix Automático" src="data:image/png;base64,${esc(a.qr_base64)}">` : ""}
        <textarea readonly rows="3" class="clube-copia">${esc(a.copia_e_cola)}</textarea>
        <button type="button" class="btn-secondary btn-sm" id="clubeCopiar">Copiar código</button>` : ""}
      ${(pend || a.status === "atrasada") && a.link_pagamento ? `<p class="view-hint">Link da mensalidade: <a href="${esc(a.link_pagamento)}" target="_blank" rel="noopener">abrir</a></p>` : ""}
      <div class="wa-acoes">
        ${r.teste && pend ? '<button type="button" class="btn-secondary" id="clubeSimular">Simular pagamento (teste)</button>' : ""}
        <button type="button" class="btn-secondary" id="clubeCancelarFicha">Cancelar assinatura</button>
      </div>
    </div>`;
  el.querySelector("#clubeCopiar")?.addEventListener("click", () => navigator.clipboard?.writeText(a.copia_e_cola).then(() => toast("Código copiado.")));
  el.querySelector("#clubeSimular")?.addEventListener("click", async () => {
    try {
      await clubeApi("simular_pago", { assinatura_id: a.id });
      toast("Pagamento simulado: mensalidade no Financeiro.");
      montarClubeFicha(el, client);
    } catch (err) {
      toastErro(err);
    }
  });
  el.querySelector("#clubeCancelarFicha").addEventListener("click", async () => {
    if (!await confirmar("Cancelar a assinatura? As próximas mensalidades deixam de ser cobradas.")) return;
    try {
      await clubeApi("cancelar", { assinatura_id: a.id });
      toast("Assinatura cancelada.");
      montarClubeFicha(el, client);
    } catch (err) {
      toastErro(err);
    }
  });
}

/* =========================================================
   Baixa do atendimento
========================================================= */

let escolhaBaixa = null;

/**
 * Mostra o benefício da assinante dentro do modal de baixa.
 * aoMudar() é chamado quando a recepção marca/desmarca, para recalcular o total.
 */
export async function montarClubeBaixa(el, item, aoMudar = () => {}) {
  escolhaBaixa = null;
  if (!el) return;
  const clientId = item?.cliente_id || item?.client_id;
  const b = await beneficioClube({ clientId, procedureId: item?.procedure_id, agendaId: item?.id, valor: 0 });
  if (!b || !el.isConnected) return;
  const temCredito = b.credito && b.credito.disponivel > 0;
  const temDesconto = b.desconto_pct > 0;
  if (b.ja_usado) {
    el.innerHTML = `<p class="agenda-baixa-clube">Assinante do <strong>${esc(b.plano_nome)}</strong>: o benefício já foi usado neste atendimento.</p>`;
    el.hidden = false;
    return;
  }
  if (!temCredito && !temDesconto) {
    el.innerHTML = `<p class="agenda-baixa-clube">Assinante do <strong>${esc(b.plano_nome)}</strong>. ${b.credito ? `Sem sessões de ${esc(b.credito.nome)} disponíveis agora.` : ""}</p>`;
    el.hidden = false;
    return;
  }
  escolhaBaixa = { clientId, procedureId: item?.procedure_id || null, agendaId: item?.id || null, beneficio: b, usarCredito: !!temCredito, usarDesconto: !temCredito && temDesconto };
  el.innerHTML = `
    <div class="agenda-baixa-clube">
      <p>Assinante do <strong>${esc(b.plano_nome)}</strong>${b.aviso ? ` · <span class="clube-st clube-st--atrasada">${esc(b.aviso)}</span>` : ""}</p>
      ${temCredito ? `<label class="pg-sinal-liga"><input type="checkbox" id="baixaClubeCredito" checked> Usar 1 sessão do clube (${b.credito.disponivel} disponível${b.credito.disponivel === 1 ? "" : "s"}): o atendimento sai sem cobrança</label>` : ""}
      ${temDesconto ? `<label class="pg-sinal-liga"><input type="checkbox" id="baixaClubeDesconto" ${temCredito ? "" : "checked"}> Aplicar ${String(b.desconto_pct).replace(".", ",")}% de desconto do clube</label>` : ""}
    </div>`;
  el.hidden = false;
  const cr = el.querySelector("#baixaClubeCredito");
  const de = el.querySelector("#baixaClubeDesconto");
  cr?.addEventListener("change", () => {
    escolhaBaixa.usarCredito = cr.checked;
    if (cr.checked && de) de.checked = escolhaBaixa.usarDesconto = false;
    aoMudar();
  });
  de?.addEventListener("change", () => {
    escolhaBaixa.usarDesconto = de.checked;
    if (de.checked && cr) cr.checked = escolhaBaixa.usarCredito = false;
    aoMudar();
  });
  aoMudar();
}

/**
 * Valor que a baixa lança depois do benefício do clube, e a frase para a descrição.
 * Sem assinante (ou nada marcado) devolve o valor igual.
 */
export function clubeNaBaixa(valor) {
  const e = escolhaBaixa;
  if (!e || (!e.usarCredito && !e.usarDesconto)) return { valor, texto: "", ativo: false };
  const novo = valorComBeneficio({ valor, usarCredito: e.usarCredito, descontoPct: e.usarDesconto ? e.beneficio.desconto_pct : 0 });
  const texto = e.usarCredito ? `sessão do clube ${e.beneficio.plano_nome}` : `desconto de ${String(e.beneficio.desconto_pct).replace(".", ",")}% do clube`;
  return { valor: novo, texto, ativo: true, desconto: Math.max(0, Number(valor) - novo) };
}

/** Depois de lançar a baixa: grava o uso (crédito gasto ou desconto dado). */
export async function registrarClubeNaBaixa(valorOriginal) {
  const e = escolhaBaixa;
  escolhaBaixa = null;
  if (!e || (!e.usarCredito && !e.usarDesconto)) return "";
  const r = clubeNaBaixaCalculo(e, valorOriginal);
  try {
    await clubeApi("usar", { client_id: e.clientId, procedure_id: e.procedureId, agenda_id: e.agendaId, tipo: e.usarCredito ? "credito" : "desconto", valor_desconto: r.desconto });
    return e.usarCredito ? " 1 sessão do clube usada." : " Desconto do clube registrado.";
  } catch (err) {
    return ` Clube: ${mensagemDeErro(err)}`;
  }
}

function clubeNaBaixaCalculo(e, valor) {
  const novo = valorComBeneficio({ valor, usarCredito: e.usarCredito, descontoPct: e.usarDesconto ? e.beneficio.desconto_pct : 0 });
  return { desconto: Math.max(0, Number(valor) - novo) };
}
