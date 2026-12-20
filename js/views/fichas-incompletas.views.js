/**
 * Aviso no Hoje: fichas de anamnese que você preencheu e ainda faltam terminar.
 * Some sozinho quando alguém completa a ficha ou quando o prazo da clínica acaba.
 */

import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { navigate } from "../core/spa.js";
import { listFuncoes, listRegistrosRecentesResumo, getPrazoCompletarHoras } from "../services/anamnesis.service.js";
import { fichasIncompletasDe, resumoPendencia, rotuloPrazo } from "../utils/anamnese-completar.js";
import { dataHora as fmtDataHora } from "../utils/formato.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function nomesDasPacientes(ids) {
  if (!ids.length) return new Map();
  const { data } = await supabase.from("clients").select("id, name").eq("org_id", getActiveOrg()).in("id", ids);
  return new Map((data || []).map((c) => [c.id, c.name]));
}

/** Preenche o bloco do aviso; fica escondido quando não há nada (ou sem acesso à anamnese). */
export async function renderAvisoFichasIncompletas(el) {
  if (!el) return;
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.id || !getActiveOrg()) {
      el.hidden = true;
      return;
    }
    const prazo = await getPrazoCompletarHoras();
    const registros = await listRegistrosRecentesResumo(prazo);
    const pendentes = fichasIncompletasDe(registros, user.id, prazo);
    if (!pendentes.length) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    const [nomes, funcoes] = await Promise.all([
      nomesDasPacientes([...new Set(pendentes.map((p) => p.client_id))]).catch(() => new Map()),
      listFuncoes().catch(() => []),
    ]);
    const funcaoPorId = new Map(funcoes.map((f) => [f.id, f]));
    el.innerHTML = `
      <h3 class="hoje-fichas-incompletas-titulo">Fichas de anamnese para terminar (${pendentes.length})</h3>
      <p class="hoje-fichas-incompletas-dica">Você salvou e ainda falta completar. Dá para terminar em até ${esc(rotuloPrazo(prazo))} depois de salvar; cada mudança fica registrada no prontuário.</p>
      <ul class="hoje-fichas-incompletas-lista">
        ${pendentes
          .map((p) => {
            const f = funcaoPorId.get(p.funcao_id);
            return `<li class="hoje-fichas-incompletas-item">
              <div>
                <strong>${esc(nomes.get(p.client_id) || "Paciente")}</strong> · ${esc(f?.nome || "Anamnese")}
                <span class="hoje-fichas-incompletas-prazo">${esc(p.restante)} (até ${esc(fmtDataHora(p.fim))})</span>
                <span class="hoje-fichas-incompletas-falta">${esc(resumoPendencia(p.pendente))}</span>
              </div>
              <button type="button" class="btn-primary btn-sm" data-completar-id="${esc(p.id)}" data-cliente="${esc(p.client_id)}" data-slug="${esc(f?.slug || "")}">Completar</button>
            </li>`;
          })
          .join("")}
      </ul>`;
    el.hidden = false;
    el.querySelectorAll("[data-completar-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        sessionStorage.setItem("anamnese_client_id", btn.dataset.cliente);
        if (btn.dataset.slug) sessionStorage.setItem("anamnese_funcao_slug", btn.dataset.slug);
        sessionStorage.setItem("anamnese_completar_id", btn.dataset.completarId);
        sessionStorage.removeItem("anamnese_agenda_id");
        sessionStorage.removeItem("anamnese_procedimento");
        navigate("anamnese");
      });
    });
  } catch (e) {
    // Sem acesso à anamnese (RLS) ou banco antigo: o Hoje segue sem o aviso.
    console.warn("[HOJE] fichas incompletas", e);
    el.hidden = true;
  }
}
