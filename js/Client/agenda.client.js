import {
  listPortalProcedures,
  listPortalBusyHours,
  listPortalAppointments,
  createPortalAppointment,
  reschedulePortalAppointment,
  cancelPortalAppointment,
  sinalPortal,
} from "./agenda-portal.service.js";
import { buildFreeSlots } from "../utils/portal-slots.js";
import { toast } from "./ui/toast.client.js";
import { dataHora as fmtDataHora, data as fmtDataCurta, dinheiro } from "../utils/formato.js";
import { perguntar } from "../ui/pergunta.js";
import { t } from "../i18n/index.js";
import { convidarParaAvisos } from "./avisos-celular.client.js";

/** "terça-feira, 16/12, às 14:00" para a confirmação do horário. */
function quandoLegivel(data, hora) {
  const dia = fmtDataCurta(new Date(`${data}T12:00:00`), { weekday: "long", day: "2-digit", month: "2-digit" });
  return { dia, hora: String(hora || "").slice(0, 5) };
}

const app = document.getElementById("app");

export async function init() {
  await render();
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtData(d) {
  if (!d) return "";
  const [y, m, day] = String(d).slice(0, 10).split("-");
  return `${day}/${m}/${y}`;
}

async function render(remarcarId = null) {
  if (!app) return;
  app.innerHTML = "<p>Carregando agenda…</p>";
  let procedures = [];
  let mine = [];
  let sinais = {};
  try {
    [procedures, mine] = await Promise.all([listPortalProcedures(), listPortalAppointments()]);
    sinais = (await sinalPortal("lista").catch(() => ({}))).sinais || {};
  } catch (err) {
    app.innerHTML = `
      <section class="client-header">
        <h2>Agendar horário</h2>
        <p class="client-hint">${escapeHtml(err?.message || "A clínica ainda não liberou o agendamento online.")}</p>
        <p><a href="#dashboard">← Voltar</a></p>
      </section>`;
    return;
  }

  const minDate = new Date().toISOString().slice(0, 10);
  const procOpts = procedures
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}${p.duration_minutes ? ` (${p.duration_minutes} min)` : ""}</option>`)
    .join("");

  const lista = mine.length
    ? `<ul class="portal-agenda-list">${mine
        .map(
          (a) => `<li>
            <strong>${escapeHtml(fmtData(a.data))} às ${escapeHtml(String(a.hora).slice(0, 5))}</strong>
            — ${escapeHtml(a.procedure_name || a.procedimento || "Atendimento")}
            ${sinais[a.id]?.status === "pago" ? '<span class="portal-sinal-selo is-pago">Sinal pago</span>' : ""}
            ${sinais[a.id] && sinais[a.id].status !== "pago" ? `<button type="button" class="btn-primary btn-portal-sinal" data-id="${escapeHtml(a.id)}">Pagar sinal</button>` : ""}
            <button type="button" class="btn-secondary btn-portal-remarcar" data-id="${escapeHtml(a.id)}" data-data="${escapeHtml(String(a.data).slice(0, 10))}">Remarcar</button>
            <button type="button" class="btn-secondary btn-portal-cancelar" data-id="${escapeHtml(a.id)}">Cancelar</button>
          </li>`
        )
        .join("")}</ul>`
    : `<p class="client-hint">Você não tem horários futuros.</p>`;

  app.innerHTML = `
    <section class="client-header">
      <h2>${remarcarId ? "Remarcar horário" : "Agendar horário"}</h2>
      <p class="client-hint">Escolha o procedimento, o dia e um horário livre. A clínica confirma a sala e o profissional.</p>
      <p><a href="#dashboard">← Voltar ao painel</a></p>
    </section>
    <section class="portal-agenda client-completar-cadastro">
      ${remarcarId ? `<input type="hidden" id="portalRemarcarId" value="${escapeHtml(remarcarId)}">` : `
      <label for="portalProc">Procedimento</label>
      <select id="portalProc">${procOpts || "<option value=\"\">A clínica ainda não abriu horários online. Fale com ela pelo WhatsApp.</option>"}</select>`}
      <label for="portalData">Data</label>
      <input type="date" id="portalData" min="${minDate}" value="${minDate}">
      <p id="portalSlotsHint" class="client-hint">Carregando horários…</p>
      <div id="portalSlots" class="portal-agenda-slots"></div>
      ${lista}
    </section>
  `;

  await refreshSlots({ procedures, mine, remarcarId });
  document.getElementById("portalData").onchange = () => refreshSlots({ procedures, mine, remarcarId });
  document.getElementById("portalProc")?.addEventListener("change", () => refreshSlots({ procedures, mine, remarcarId }));
  app.querySelectorAll(".btn-portal-sinal").forEach((btn) => {
    btn.onclick = () => mostrarSinal(btn.dataset.id, "ver");
  });
  app.querySelectorAll(".btn-portal-remarcar").forEach((btn) => {
    btn.onclick = () => render(btn.dataset.id);
  });
  app.querySelectorAll(".btn-portal-cancelar").forEach((btn) => {
    btn.onclick = async () => {
      const ag = mine.find((a) => String(a.id) === String(btn.dataset.id));
      const q = ag ? quandoLegivel(String(ag.data).slice(0, 10), ag.hora) : null;
      const ok = await perguntar({
        titulo: t("Cancelar este horário?"),
        texto: q ? `${ag.procedure_name || ag.procedimento || t("Atendimento")} · ${q.dia} · ${q.hora}` : "",
        opcoes: [
          { valor: true, rotulo: t("Sim, cancelar"), principal: true },
          { valor: false, rotulo: t("Manter o horário") },
        ],
      });
      if (!ok) return;
      try {
        await cancelPortalAppointment(btn.dataset.id);
        toast("Horário cancelado.");
        render();
      } catch (e) {
        toast(e?.message || "Não foi possível cancelar.");
      }
    };
  });
}

async function refreshSlots({ procedures = [], mine = [], remarcarId = null } = {}) {
  const dateEl = document.getElementById("portalData");
  const wrap = document.getElementById("portalSlots");
  const hint = document.getElementById("portalSlotsHint");
  if (!dateEl || !wrap) return;
  const dateYmd = dateEl.value;
  const procId = document.getElementById("portalProc")?.value;
  const fromProc = procedures.find((p) => String(p.id) === String(procId));
  const fromMine = mine.find((a) => String(a.id) === String(remarcarId));
  const durationMinutes = Number(fromProc?.duration_minutes || fromMine?.duration_minutes) || 60;
  try {
    const busy = await listPortalBusyHours(dateYmd);
    const free = buildFreeSlots(busy, dateYmd, durationMinutes);
    hint.textContent = free.length ? "Toque em um horário livre:" : "Nenhum horário neste dia. Tente outra data.";
    wrap.innerHTML = free
      .map((h) => `<button type="button" class="portal-slot" data-hora="${h}">${h}</button>`)
      .join("");
    wrap.querySelectorAll(".portal-slot").forEach((btn) => {
      btn.onclick = () => onPickSlot(dateYmd, btn.dataset.hora, { procedures, mine });
    });
  } catch (e) {
    hint.textContent = e?.message || "Erro ao carregar horários.";
    wrap.innerHTML = "";
  }
}

/** Resumo do horário antes de gravar: "Limpeza de pele · terça-feira, 16/12 · 14:00 · R$ 180,00". */
async function confirmarHorario({ data, hora, procedures = [], mine = [], remarcarId = null }) {
  const novo = quandoLegivel(data, hora);
  const opcoes = [
    { valor: true, rotulo: t("Confirmar"), principal: true },
    { valor: false, rotulo: t("Escolher outro horário") },
  ];
  if (remarcarId) {
    const ag = mine.find((a) => String(a.id) === String(remarcarId));
    const antes = ag ? quandoLegivel(String(ag.data).slice(0, 10), ag.hora) : null;
    const depois = `${novo.dia}, ${novo.hora}`;
    return perguntar({
      titulo: t("Mudar o horário?"),
      texto: antes
        ? t("Mudar de {antes} para {depois}?", { antes: `${antes.dia}, ${antes.hora}`, depois })
        : t("Mudar para {depois}?", { depois }),
      opcoes,
    });
  }
  const procId = document.getElementById("portalProc")?.value;
  const proc = procedures.find((p) => String(p.id) === String(procId));
  const partes = [proc?.name || t("Atendimento"), novo.dia, novo.hora];
  if (Number(proc?.valor_cobrado) > 0) partes.push(dinheiro(proc.valor_cobrado));
  let texto = partes.join(" · ");
  // O servidor diz antes se a clínica cobra sinal e de quanto (nada é gravado aqui).
  const previa = await sinalPortal("previa", { procedureId: procId }).catch(() => null);
  if (previa?.tem_sinal) {
    texto += ". " + (previa.valor > 0
      ? t("Sinal de {valor} por Pix para garantir o horário.", { valor: dinheiro(previa.valor) })
      : t("Pode ser pedido um sinal por Pix para garantir o horário."));
  }
  return perguntar({ titulo: t("Confirmar horário?"), texto, opcoes });
}

async function onPickSlot(data, hora, { procedures = [], mine = [] } = {}) {
  const remarcarId = document.getElementById("portalRemarcarId")?.value;
  if (!remarcarId && !document.getElementById("portalProc")?.value) {
    toast(t("Selecione um procedimento."));
    return;
  }
  if (!(await confirmarHorario({ data, hora, procedures, mine, remarcarId }))) return;
  const q = quandoLegivel(data, hora);
  const horaSql = hora.length === 5 ? `${hora}:00` : hora;
  try {
    if (remarcarId) {
      await reschedulePortalAppointment({ agendaId: remarcarId, data, hora: horaSql });
      toast(t("Pronto! Seu horário mudou para {dia}, às {hora}.", q));
    } else {
      const procedureId = document.getElementById("portalProc").value;
      const agendaId = await createPortalAppointment({ data, hora: horaSql, procedureId });
      toast(t("Pronto! Seu horário está marcado para {dia}, às {hora}.", q));
      // Se a clínica cobra sinal, a tela do Pix vem em seguida.
      if (agendaId && (await mostrarSinal(agendaId, "gerar"))) return;
      await render();
      // Acabou de marcar: convite para receber o lembrete de graça no celular.
      convidarParaAvisos({ momento: "marcou" }).catch(() => {});
      return;
    }
    await render();
  } catch (e) {
    toast(e?.message || t("Não foi possível agendar."));
  }
}

let timerSinal = null;

/**
 * Tela do Pix do sinal. Devolve true se mostrou (havia sinal), false se o horário não tem sinal.
 */
async function mostrarSinal(agendaId, acao = "ver", cpf = null) {
  clearInterval(timerSinal);
  let r;
  try {
    r = await sinalPortal(acao, { agendaId, cpf });
  } catch (e) {
    if (e.precisaCpf) return pedirCpf(agendaId, e.message);
    toast(e?.message || "Não foi possível carregar o sinal.");
    return false;
  }
  if (!r.tem_sinal) {
    if (acao === "ver") toast("Este horário não tem sinal a pagar.");
    return false;
  }
  if (r.precisa_cpf) return pedirCpf(agendaId);
  if (r.ja_pago) {
    toast("O sinal deste horário já está pago.");
    await render();
    return true;
  }
  const valor = `R$ ${Number(r.valor || 0).toFixed(2).replace(".", ",")}`;
  const prazo = r.prazo ? fmtDataHora(new Date(r.prazo), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  app.innerHTML = `
    <section class="client-header">
      <h2>Sinal para garantir seu horário</h2>
      <p class="client-hint">O sinal é de <strong>${escapeHtml(valor)}</strong>${prazo ? `, até ${escapeHtml(prazo)}` : ""}. Ele é descontado no dia do atendimento.</p>
      ${r.teste ? '<p class="client-hint">Modo de teste: este Pix não recebe dinheiro de verdade.</p>' : ""}
    </section>
    <section class="portal-agenda client-completar-cadastro portal-sinal">
      ${r.qr_base64 ? `<img class="pix-qr" alt="QR Code do Pix" src="data:image/png;base64,${escapeHtml(r.qr_base64)}">` : ""}
      <label for="portalSinalCodigo">Pix copia e cola</label>
      <textarea id="portalSinalCodigo" rows="3" readonly>${escapeHtml(r.copia_e_cola || "")}</textarea>
      <button type="button" class="btn-primary" id="portalSinalCopiar">Copiar código</button>
      <p class="client-hint" id="portalSinalStatus" aria-live="polite">Aguardando o pagamento… Pode fechar: o horário continua marcado.</p>
      <p><a href="#" id="portalSinalVoltar">← Voltar à agenda</a></p>
    </section>`;
  document.getElementById("portalSinalCopiar").onclick = async () => {
    try {
      await navigator.clipboard.writeText(r.copia_e_cola || "");
      toast("Código Pix copiado. Cole no app do seu banco.");
    } catch {
      document.getElementById("portalSinalCodigo").select();
      toast("Selecione e copie o código.");
    }
  };
  document.getElementById("portalSinalVoltar").onclick = (ev) => {
    ev.preventDefault();
    clearInterval(timerSinal);
    render();
  };
  timerSinal = setInterval(async () => {
    if (!document.getElementById("portalSinalStatus")) return clearInterval(timerSinal);
    try {
      const st = await sinalPortal("status", { agendaId });
      if (st.sinal_status === "pago") {
        clearInterval(timerSinal);
        const el = document.getElementById("portalSinalStatus");
        if (el) el.textContent = "Sinal pago! Seu horário está confirmado.";
        toast("Sinal pago. Horário confirmado.");
      }
    } catch (_) { /* tenta de novo */ }
  }, 8000);
  return true;
}

function pedirCpf(agendaId, aviso = "") {
  app.innerHTML = `
    <section class="client-header">
      <h2>Sinal para garantir seu horário</h2>
      <p class="client-hint">Para gerar o Pix do sinal, o banco pede o CPF de quem paga.</p>
    </section>
    <section class="portal-agenda client-completar-cadastro">
      ${aviso ? `<p class="client-hint">${escapeHtml(aviso)}</p>` : ""}
      <label for="portalSinalCpf">CPF</label>
      <input type="text" id="portalSinalCpf" inputmode="numeric" maxlength="14" autocomplete="off">
      <button type="button" class="btn-primary" id="portalSinalGerar">Gerar Pix do sinal</button>
      <p><a href="#" id="portalSinalVoltar">← Voltar à agenda</a></p>
    </section>`;
  document.getElementById("portalSinalGerar").onclick = () => mostrarSinal(agendaId, "ver", document.getElementById("portalSinalCpf").value);
  document.getElementById("portalSinalVoltar").onclick = (ev) => {
    ev.preventDefault();
    render();
  };
  return true;
}
