/**
 * Portal: "Receber novidades da clínica" (campanhas). A paciente liga ou desliga
 * quando quiser (LGPD). Lembretes dos horários continuam de qualquer jeito.
 */
import { getApiBase } from "../core/api-base.js";
import { t } from "../i18n/index.js";

function token() {
  try {
    return sessionStorage.getItem("client_portal_token") || "";
  } catch {
    return "";
  }
}

async function post(corpo) {
  const res = await fetch(`${getApiBase()}/api/campanhas-portal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: token(), ...corpo }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || t("Não foi possível agora."));
  return json;
}

export async function montarNovidades(el) {
  if (!el || !token()) return;
  let p;
  try {
    p = await post({ acao: "ver" });
  } catch {
    return; // sem o SQL novo ou sem sessão: não mostra nada
  }
  const desenhar = (receber) => {
    el.hidden = false;
    el.innerHTML = `<h3>${t("Novidades da clínica")}</h3>
      <label class="portal-novidades-liga"><input type="checkbox" id="novidadesReceber"${receber ? " checked" : ""}> ${t("Quero receber novidades e promoções da clínica")}</label>
      <p class="client-hint">${t("Os lembretes dos seus horários continuam, mesmo desligando.")}</p>`;
    el.querySelector("#novidadesReceber").addEventListener("change", async (e) => {
      const cb = e.currentTarget;
      cb.disabled = true;
      try {
        const r = await post({ acao: "salvar", receber: cb.checked });
        desenhar(r.receber);
      } catch {
        cb.checked = !cb.checked;
        cb.disabled = false;
      }
    });
  };
  desenhar(p.receber);
}
