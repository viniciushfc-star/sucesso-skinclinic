/**
 * Jornada do tratamento na ficha da paciente e no painel do horário (lote 163).
 * Em segundos: alertas em destaque, sessões feitas/faltando com parâmetros, faltas e
 * o que importa das fichas de anamnese. Alerta é prontuário: anota e encerra, nunca apaga.
 */
import { icone } from "../ui/icones.js";
import { openModal, closeModal } from "../ui/modal.js";
import { toast } from "../ui/toast.js";
import { mensagemParaTela } from "../core/errors.js";
import { data as fmtData, dataHora as fmtDataHora } from "../utils/formato.js";
import {
  alertasAbertos,
  contarFaltas,
  resumoAnamneses,
  resumoSessoesTratamento,
  rotuloSituacao,
  textoParametrosSessao,
  avisosTratamento,
  HORAS_AVISO_REMARCAR,
} from "../utils/jornada-tratamento.js";
import { criarQuadroAssinatura } from "../ui/quadro-assinatura.js";
import { listPacotesByClient } from "../services/pacotes.service.js";
import {
  listAlertasCliente,
  criarAlerta,
  encerrarAlerta,
  listAgendaJornada,
  listConsumosPacotes,
  listParametrosSessoes,
  listAssinaturasSessoes,
  lerImagemAssinatura,
  assinarSessao,
  descontarFaltaDoPacote,
} from "../services/jornada.service.js";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function dataBr(iso) {
  const d = String(iso || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? fmtData(new Date(`${d}T12:00:00`)) || "—" : "—";
}

function dataHoraBr(iso) {
  return (iso && fmtDataHora(iso, { dateStyle: "short", timeStyle: "short" })) || "—";
}

const ROTULO_TIPO = { intercorrencia: "Intercorrência", aviso: "Aviso" };

/** Faixa de alertas em aberto (topo da ficha e painel do horário). Vazio = nada. */
export function htmlFaixaAlertas(alertas = [], { compacta = false } = {}) {
  const abertos = alertasAbertos(alertas);
  if (!abertos.length) return "";
  const itens = abertos
    .map((a) => `<li class="jornada-alerta jornada-alerta--${a.gravidade === "alta" ? "alta" : "atencao"}">
      <strong>${esc(ROTULO_TIPO[a.tipo] || "Aviso")}:</strong> ${esc(a.texto)}
      ${compacta ? "" : `<span class="jornada-alerta__quem">Anotado por ${esc(a.criado_por_nome || "alguém da equipe")} em ${esc(dataHoraBr(a.criado_em))}</span>`}
    </li>`)
    .join("");
  return `<div class="jornada-faixa-alertas" role="alert" aria-label="Alertas da paciente">
    <p class="jornada-faixa-alertas__titulo">${icone("alerta")} Atenção antes de atender</p>
    <ul>${itens}</ul>
  </div>`;
}

function celulaAssinatura(t, s, canEdit) {
  if (s.porFalta) return `<span class="jornada-falta jornada-falta--faltou">Falta descontada</span>`;
  if (s.assinatura) {
    return `<span class="jornada-assin-ok">Assinada por ${esc(s.assinatura.nome_assinante)} em ${esc(dataHoraBr(s.assinatura.assinado_em))}${s.assinatura.restaurado_em ? " (restaurada de uma cópia)" : ""}</span>
      <button type="button" class="btn-link jornada-btn-ver-assin" data-id="${esc(s.assinatura.id)}">ver</button>`;
  }
  return canEdit
    ? `<button type="button" class="btn-link jornada-btn-assinar" data-pacote="${esc(t.id)}" data-n="${s.n}">Colher assinatura</button>`
    : `<span class="jornada-vazio">sem assinatura</span>`;
}

function htmlDescontaveis(t, canEdit) {
  const itens = (t.faltas?.itens || []).filter((i) => i.descontavel || i.descontada);
  if (!itens.length) return "";
  const podeDescontar = canEdit && t.faltam > 0 && !t.vencido;
  return `<ul class="jornada-lista jornada-descontaveis">${itens
    .map((i) => `<li><span class="jornada-falta jornada-falta--${esc(i.situacao)}">${esc(rotuloSituacao(i.situacao))}</span> ${esc(dataBr(i.data))} ${esc(String(i.hora || "").slice(0, 5))}
      ${i.descontada ? `<span class="jornada-hint">já descontada do pacote</span>` : podeDescontar ? `<button type="button" class="btn-link jornada-btn-descontar" data-pacote="${esc(t.id)}" data-agenda="${esc(i.id)}" data-data="${esc(i.data)}">Descontar do pacote</button>` : ""}
    </li>`)
    .join("")}</ul>`;
}

function htmlSessoes(tratamentos, canEdit = false) {
  if (!tratamentos.length) {
    return `<p class="jornada-vazio">Nenhum pacote de sessões vendido ainda. Ao vender um pacote (ex.: laser em 10 sessões), o controle aparece aqui.</p>`;
  }
  return tratamentos
    .map((t) => {
      const pct = t.total ? Math.round((t.feitas / t.total) * 100) : 0;
      const linhas = t.sessoes.length
        ? `<table class="jornada-tabela"><thead><tr><th>Nº</th><th>Data</th><th>Área e parâmetros</th><th>Assinatura da paciente</th></tr></thead><tbody>${t.sessoes
            .map((s) => `<tr><td>${s.n}</td><td>${esc(dataBr(s.data))}</td><td>${esc(s.porFalta ? "—" : textoParametrosSessao(s.parametros) || s.descricao || "—")}</td><td>${celulaAssinatura(t, s, canEdit)}</td></tr>`)
            .join("")}</tbody></table>`
        : `<p class="jornada-vazio">Nenhuma sessão descontada ainda.</p>`;
      const faltas = t.faltas.total
        ? `<span class="jornada-chip jornada-chip--alerta">${t.faltas.total} falta${t.faltas.total > 1 ? "s" : ""}</span>`
        : "";
      const avisos = avisosTratamento(t)
        .map((a) => `<p class="jornada-aviso jornada-aviso--${a.nivel === "alta" ? "alta" : "atencao"}">${icone("alerta")} ${esc(a.texto)}</p>`)
        .join("");
      const extras = [
        t.descontadasPorFalta ? `${t.descontadasPorFalta} descontada${t.descontadasPorFalta > 1 ? "s" : ""} por falta` : "",
        t.semAssinatura ? `${t.semAssinatura} sem assinatura da paciente` : "",
      ].filter(Boolean).join(" · ");
      return `<div class="jornada-tratamento">
        <div class="jornada-tratamento__topo">
          <strong>${esc(t.nome)}</strong>
          <span class="jornada-chip">${t.feitas} de ${t.total} feitas</span>
          <span class="jornada-chip${t.faltam ? "" : " jornada-chip--ok"}">${t.faltam ? `faltam ${t.faltam}` : "concluído"}</span>
          ${faltas}
          ${t.vencido ? `<span class="jornada-chip jornada-chip--alerta">validade venceu em ${esc(dataBr(t.validoAte))}</span>` : t.validoAte ? `<span class="jornada-chip">válido até ${esc(dataBr(t.validoAte))}</span>` : ""}
        </div>
        ${avisos}
        <div class="jornada-barra" role="progressbar" aria-valuemin="0" aria-valuemax="${t.total}" aria-valuenow="${t.feitas}"><span style="width:${pct}%"></span></div>
        ${t.proximo ? `<p class="jornada-hint">Próxima marcada: ${esc(dataBr(t.proximo.data))} ${esc(t.proximo.hora)}</p>` : t.faltam ? `<p class="jornada-hint">Nenhuma próxima sessão marcada.</p>` : ""}
        ${extras ? `<p class="jornada-hint">${esc(extras)}</p>` : ""}
        ${linhas}
        ${htmlDescontaveis(t, canEdit)}
      </div>`;
    })
    .join("");
}

function htmlFaltas(faltas) {
  if (!faltas.itens.length) return `<p class="jornada-vazio">Sem faltas nem desmarcações registradas.</p>`;
  const resumo = [
    faltas.faltou ? `${faltas.faltou} não compareceu` : "",
    faltas.desmarcou_em_cima ? `${faltas.desmarcou_em_cima} desmarcou em cima da hora` : "",
    faltas.desmarcou ? `${faltas.desmarcou} desmarcou com antecedência` : "",
    faltas.sem_registro ? `${faltas.sem_registro} sem registro de chegada` : "",
  ].filter(Boolean).join(" · ");
  const itens = faltas.itens
    .slice(0, 8)
    .map((i) => `<li><span class="jornada-falta jornada-falta--${esc(i.situacao)}">${esc(rotuloSituacao(i.situacao))}</span> ${esc(dataBr(i.data))} ${esc(String(i.hora || "").slice(0, 5))} · ${esc(i.procedimento || "—")}</li>`)
    .join("");
  return `<p class="jornada-hint">${esc(resumo)}</p>
    <ul class="jornada-lista">${itens}</ul>
    <p class="jornada-hint">Pelo termo, falta sem aviso e desmarcação com menos de ${HORAS_AVISO_REMARCAR} h podem ser descontadas do pacote, a critério da clínica. O sistema não desconta sozinho: use "Descontar do pacote" no tratamento.</p>`;
}

function htmlAnamneses(fichas) {
  if (!fichas.length) return `<p class="jornada-vazio">Nenhuma ficha de anamnese salva.</p>`;
  return fichas
    .map((f) => {
      const linhas = [];
      if (f.fototipo) linhas.push(`<li><strong>Fototipo:</strong> ${esc(f.fototipo)}${f.corPelo ? ` · pelo ${esc(f.corPelo.toLowerCase())}` : ""}</li>`);
      if (f.areas) linhas.push(`<li><strong>Áreas:</strong> ${esc(f.areas)}</li>`);
      if (f.alergias.length) linhas.push(`<li class="jornada-ana--alta"><strong>Alergias:</strong> ${esc(f.alergias.join("; "))}</li>`);
      for (const a of f.alertas) linhas.push(`<li class="jornada-ana--${a.nivel === "alto" ? "alta" : "atencao"}">${esc(a.texto)}</li>`);
      if (!linhas.length) linhas.push(`<li>Sem contraindicação marcada.</li>`);
      const mud = f.mudancas.length
        ? `<p class="jornada-hint"><strong>Mudou desde a ficha anterior:</strong> ${f.mudancas.map((m) => `${esc(m.label)} (${esc(m.antes)} → ${esc(m.agora)})`).join("; ")}</p>`
        : "";
      return `<div class="jornada-ficha">
        <p><strong>${esc(f.nome)}</strong> · última em ${esc(dataBr(f.data))}${f.quantidade > 1 ? ` · ${f.quantidade} fichas` : ""}</p>
        <ul class="jornada-lista">${linhas.join("")}</ul>
        ${mud}
      </div>`;
    })
    .join("");
}

function htmlHistoricoAlertas(alertas, canEdit) {
  if (!alertas.length) return `<p class="jornada-vazio">Nenhum alerta anotado.</p>`;
  return `<ul class="jornada-lista">${alertas
    .map((a) => `<li class="${a.encerrado_em ? "jornada-alerta-hist--encerrado" : ""}">
      <strong>${esc(ROTULO_TIPO[a.tipo] || "Aviso")}${a.gravidade === "alta" ? " (grave)" : ""}:</strong> ${esc(a.texto)}
      <span class="jornada-alerta__quem">Anotado por ${esc(a.criado_por_nome || "alguém da equipe")} em ${esc(dataHoraBr(a.criado_em))}</span>
      ${a.encerrado_em
        ? `<span class="jornada-alerta__quem">Encerrado por ${esc(a.encerrado_por_nome || "alguém da equipe")} em ${esc(dataHoraBr(a.encerrado_em))}: ${esc(a.encerrado_motivo || "")}</span>`
        : canEdit ? `<button type="button" class="btn-link jornada-btn-encerrar" data-id="${esc(a.id)}">Encerrar</button>` : ""}
    </li>`)
    .join("")}</ul>`;
}

/** Monta a seção completa (HTML) a partir dos dados já carregados. */
export function htmlJornadaTratamento({ tratamentos = [], faltas, fichas = [], alertas = [], canEdit = false } = {}) {
  return `<section class="jornada-wrap" aria-labelledby="jornadaTitulo">
    <div class="jornada-head">
      <h3 id="jornadaTitulo">Jornada do tratamento</h3>
      ${canEdit ? `<button type="button" class="btn-secondary btn-sm" id="btnJornadaNovoAlerta">${icone("alerta")} Anotar alerta</button>` : ""}
    </div>
    <div class="jornada-grid">
      <div class="jornada-bloco"><h4>Sessões</h4>${htmlSessoes(tratamentos, canEdit)}</div>
      <div class="jornada-bloco"><h4>Faltas</h4>${htmlFaltas(faltas || contarFaltas([]))}</div>
      <div class="jornada-bloco"><h4>Anamnese: o que importa</h4>${htmlAnamneses(fichas)}</div>
      <div class="jornada-bloco"><h4>Alertas e intercorrências</h4>${htmlHistoricoAlertas(alertas, canEdit)}</div>
    </div>
  </section>`;
}

/** Carrega tudo o que a jornada precisa (reaproveita o que a ficha já tem). */
export async function carregarJornada(clientId, { pacotes = [], registrosAnamnese = [] } = {}) {
  const [alertas, agenda, consumos, aplicados, assinaturas] = await Promise.all([
    listAlertasCliente(clientId).catch(() => []),
    listAgendaJornada(clientId).catch(() => []),
    listConsumosPacotes((pacotes || []).map((p) => p.id)).catch(() => []),
    listParametrosSessoes(clientId).catch(() => []),
    listAssinaturasSessoes(clientId).catch(() => []),
  ]);
  const agora = new Date();
  return {
    alertas,
    agenda,
    tratamentos: resumoSessoesTratamento({ pacotes, consumos, agenda, aplicados, assinaturas, agora }),
    faltas: contarFaltas(agenda, { agora }),
    fichas: resumoAnamneses(registrosAnamnese),
  };
}

export function abrirNovoAlerta(clientId, { agendaId = null, onSalvo } = {}) {
  openModal(
    "Anotar alerta da paciente",
    `<p class="client-hint">Fica em destaque no topo da ficha e no horário da Agenda, para quem atender depois. Não dá para apagar: quando não valer mais, encerre com o motivo.</p>
    <label for="jornadaAlertaTipo">Tipo</label>
    <select id="jornadaAlertaTipo">
      <option value="aviso">Aviso (ex.: a pele não reage bem ao produto X)</option>
      <option value="intercorrencia">Intercorrência (queimadura, mancha, reação)</option>
    </select>
    <label for="jornadaAlertaGravidade">Gravidade</label>
    <select id="jornadaAlertaGravidade">
      <option value="atencao">Atenção</option>
      <option value="alta">Grave: conferir antes de qualquer procedimento</option>
    </select>
    <label for="jornadaAlertaTexto">O que a próxima profissional precisa saber</label>
    <textarea id="jornadaAlertaTexto" rows="3" maxlength="1000" placeholder="Ex.: mancha na axila direita após a 3ª sessão; baixar a energia."></textarea>`,
    async () => {
      try {
        await criarAlerta({
          clientId,
          agendaId,
          tipo: document.getElementById("jornadaAlertaTipo")?.value,
          gravidade: document.getElementById("jornadaAlertaGravidade")?.value,
          texto: document.getElementById("jornadaAlertaTexto")?.value,
        });
        closeModal();
        toast("Alerta anotado na ficha.");
        onSalvo?.();
      } catch (err) {
        toast(mensagemParaTela(err));
      }
    },
    null,
    { submitLabel: "Anotar" }
  );
}

function abrirEncerrarAlerta(alertaId, onSalvo) {
  openModal(
    "Encerrar alerta",
    `<p class="client-hint">O alerta sai do destaque, mas continua no histórico com quem encerrou e quando.</p>
    <label for="jornadaEncerrarMotivo">Por que não vale mais?</label>
    <textarea id="jornadaEncerrarMotivo" rows="2" maxlength="500" placeholder="Ex.: mancha clareou; reavaliado em 20/12."></textarea>`,
    async () => {
      try {
        await encerrarAlerta(alertaId, document.getElementById("jornadaEncerrarMotivo")?.value);
        closeModal();
        toast("Alerta encerrado.");
        onSalvo?.();
      } catch (err) {
        toast(mensagemParaTela(err));
      }
    },
    null,
    { submitLabel: "Encerrar" }
  );
}

function abrirAssinaturaSessao(client, t, s, onSalvo) {
  let quadro = null;
  const area = String(s.parametros?.area || "").trim();
  openModal(
    `Assinatura da sessão ${s.n} de ${t.total}`,
    `<p class="client-hint">${esc(t.nome)} · sessão de ${esc(dataBr(s.data))}. A paciente confirma que a sessão foi feita, como na tabela de controle do termo. Depois de salva, não dá para mudar nem apagar.</p>
    <label for="jornadaAssinArea">Área(s) tratada(s)</label>
    <input id="jornadaAssinArea" type="text" maxlength="300" value="${esc(area)}" placeholder="Ex.: axilas, virilha completa">
    <label for="jornadaAssinNome">Nome de quem assina</label>
    <input id="jornadaAssinNome" type="text" maxlength="200" value="${esc(client?.name || client?.nome || "")}" autocomplete="off">
    <label>Assinatura da paciente</label>
    <div class="jornada-assin-quadro"><canvas id="jornadaAssinQuadro" aria-label="Quadro para a paciente assinar com o dedo ou o mouse"></canvas></div>
    <button type="button" class="btn-link" id="jornadaAssinLimpar">Limpar e assinar de novo</button>`,
    async () => {
      if (!quadro?.temTraco()) return toast("Peça para a paciente assinar no quadro.");
      try {
        await assinarSessao({
          clientId: client.id,
          packageId: t.id,
          consumoId: s.consumo_id,
          agendaId: s.agenda_id,
          sessaoN: s.n,
          dataSessao: s.data,
          areaTratada: document.getElementById("jornadaAssinArea")?.value,
          nome: document.getElementById("jornadaAssinNome")?.value,
          imagem: quadro.imagem(),
        });
        quadro.destruir();
        closeModal();
        toast("Assinatura da sessão salva.");
        onSalvo?.();
      } catch (err) {
        toast(mensagemParaTela(err));
      }
    },
    () => quadro?.destruir(),
    { submitLabel: "Salvar assinatura" }
  );
  const canvas = document.getElementById("jornadaAssinQuadro");
  if (canvas) quadro = criarQuadroAssinatura(canvas);
  document.getElementById("jornadaAssinLimpar")?.addEventListener("click", () => quadro?.limpar());
}

async function verAssinatura(id) {
  const img = await lerImagemAssinatura(id);
  if (!img) return toast("Não foi possível abrir a assinatura.");
  openModal("Assinatura da sessão", `<img src="${esc(img)}" alt="Assinatura da paciente" class="jornada-assin-img">`, null, null, { hideSubmit: true });
}

function abrirDescontarFalta(t, agendaId, dataFalta, onSalvo) {
  openModal(
    "Descontar falta do pacote",
    `<p class="client-hint">${esc(t.nome)}: a falta de ${esc(dataBr(dataFalta))} vai contar como uma sessão usada (ficam ${Math.max(0, t.faltam - 1)} de ${t.total}). O termo permite descontar falta sem aviso ou desmarcação com menos de ${HORAS_AVISO_REMARCAR} h. Fica registrado quem descontou, quando e por quê.</p>
    <label for="jornadaDescontoMotivo">Por que descontar?</label>
    <textarea id="jornadaDescontoMotivo" rows="2" maxlength="500" placeholder="Ex.: não avisou; segunda falta no pacote."></textarea>`,
    async () => {
      try {
        await descontarFaltaDoPacote({ packageId: t.id, agendaId, motivo: document.getElementById("jornadaDescontoMotivo")?.value });
        closeModal();
        toast("Falta descontada do pacote.");
        onSalvo?.();
      } catch (err) {
        toast(mensagemParaTela(err));
      }
    },
    null,
    { submitLabel: "Descontar" }
  );
}

/**
 * Preenche a faixa de alertas (topo) e a seção da jornada na ficha.
 * @param faixaEl  onde vai a faixa de alertas abertos
 * @param secaoEl  onde vai a seção "Jornada do tratamento"
 */
export async function montarJornadaFicha(faixaEl, secaoEl, client, { pacotes = [], registrosAnamnese = [], canEdit = false } = {}) {
  if (!client?.id || (!faixaEl && !secaoEl)) return;
  // Ao recarregar, busca os pacotes de novo (o desconto de falta muda o saldo).
  const recarregar = async () => {
    const novos = await listPacotesByClient(client.id).catch(() => pacotes);
    return montarJornadaFicha(faixaEl, secaoEl, client, { pacotes: novos, registrosAnamnese, canEdit });
  };
  const dados = await carregarJornada(client.id, { pacotes, registrosAnamnese });
  if (faixaEl) faixaEl.innerHTML = htmlFaixaAlertas(dados.alertas);
  if (!secaoEl) return;
  secaoEl.innerHTML = htmlJornadaTratamento({ ...dados, canEdit });
  secaoEl.querySelector("#btnJornadaNovoAlerta")?.addEventListener("click", () => abrirNovoAlerta(client.id, { onSalvo: recarregar }));
  secaoEl.querySelectorAll(".jornada-btn-encerrar").forEach((b) => {
    b.addEventListener("click", () => abrirEncerrarAlerta(b.dataset.id, recarregar));
  });
  const tratamento = (id) => dados.tratamentos.find((t) => t.id === id);
  secaoEl.querySelectorAll(".jornada-btn-assinar").forEach((b) => {
    b.addEventListener("click", () => {
      const t = tratamento(b.dataset.pacote);
      const s = t?.sessoes.find((x) => String(x.n) === b.dataset.n);
      if (t && s) abrirAssinaturaSessao(client, t, s, recarregar);
    });
  });
  secaoEl.querySelectorAll(".jornada-btn-ver-assin").forEach((b) => {
    b.addEventListener("click", () => verAssinatura(b.dataset.id));
  });
  secaoEl.querySelectorAll(".jornada-btn-descontar").forEach((b) => {
    b.addEventListener("click", () => {
      const t = tratamento(b.dataset.pacote);
      if (t) abrirDescontarFalta(t, b.dataset.agenda, b.dataset.data, recarregar);
    });
  });
}
