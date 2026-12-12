/**
 * Portal: indique uma amiga.
 * Mostra o link de indicação da paciente (o mesmo link de cadastro da clínica, com o
 * código dela), o botão de compartilhar no WhatsApp (no clique, pelo WhatsApp da
 * própria paciente), a recompensa e os créditos que ela já tem.
 * A recompensa é só por indicação que vira atendimento: nunca por avaliação.
 */
import { toast } from "./ui/toast.client.js";
import { carregando } from "./ui/icones.client.js";
import { t } from "../i18n/index.js";
import { linkIndicacao, textoWhatsIndicacao } from "../utils/avaliacoes-indicacao.js";

const app = document.getElementById("app");

function esc(s) {
  const div = document.createElement("div");
  div.textContent = s == null ? "" : String(s);
  return div.innerHTML;
}

export async function indicacaoPortal() {
  const tk = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("client_portal_token") : null;
  if (!tk) throw new Error(t("Sessão inválida. Acesse pelo link enviado."));
  const { getApiBase } = await import("../core/api-base.js");
  const res = await fetch(`${getApiBase()}/api/indicacao-portal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: tk }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || t("Não foi possível carregar agora."));
  return json;
}

export async function init() {
  app.innerHTML = carregando(t("Carregando…"));
  let d;
  try {
    d = await indicacaoPortal();
  } catch (err) {
    app.innerHTML = `<section class="client-header"><h2>${esc(t("Indique uma amiga"))}</h2><p class="client-hint">${esc(err.message)}</p></section>`;
    return;
  }
  desenhar(d);
}

export function destroy() {}

const STATUS = { cadastrada: "Fez o cadastro", convertida: "Fez o primeiro atendimento", cancelada: "Cancelada" };

function desenhar(d) {
  const creditos = [d.creditos?.texto_valor, d.creditos?.percentual > 0 ? `${String(d.creditos.percentual).replace(".", ",")}% ${t("de desconto")}` : ""].filter(Boolean).join(" + ");
  const url = d.ativa && d.codigo ? linkIndicacao(window.location.origin, d.org_id, d.codigo) : "";
  app.innerHTML = `
    <section class="client-header">
      <h2>${esc(t("Indique uma amiga"))}</h2>
      ${d.ativa && url ? `
        <p>${d.recompensa ? esc(t("Quando sua amiga fizer o primeiro atendimento, você ganha {r}.", { r: d.recompensa })) : ""}
           ${d.beneficio_amiga ? esc(t("Ela também ganha {r}.", { r: d.beneficio_amiga })) : ""}</p>
        <p class="client-hint">${esc(t("Seu código"))}: <strong>${esc(d.codigo)}</strong></p>
        <div class="indicacao-acoes">
          <a class="btn-primary" id="indWhats" href="https://wa.me/?text=${encodeURIComponent(textoWhatsIndicacao({ clinica: d.clinica, url, beneficioAmiga: d.beneficio_amiga }))}" target="_blank" rel="noopener">${esc(t("Compartilhar no WhatsApp"))}</a>
          <button type="button" class="btn-secondary" id="indCopiar">${esc(t("Copiar link"))}</button>
        </div>` : `<p class="client-hint">${esc(t("A clínica ainda não ligou a indicação com recompensa."))}</p>`}
      ${creditos ? `<p class="indicacao-credito">${esc(t("Seu crédito"))}: <strong>${esc(creditos)}</strong><br><span class="client-hint">${esc(t("É descontado no seu próximo atendimento."))}</span></p>` : ""}
      ${(d.indicacoes || []).length ? `<h3>${esc(t("Suas indicações"))}</h3><ul class="indicacao-lista">${d.indicacoes.map((i) => `<li>${esc(i.nome || t("Amiga"))} — ${esc(t(STATUS[i.status] || i.status))}</li>`).join("")}</ul>` : ""}
      <button type="button" class="btn-secondary" id="indVoltar">${esc(t("Voltar"))}</button>
    </section>`;
  document.getElementById("indVoltar").addEventListener("click", () => { window.location.hash = "#dashboard"; });
  document.getElementById("indCopiar")?.addEventListener("click", () => {
    navigator.clipboard?.writeText(url).then(() => toast(t("Link copiado."))).catch(() => toast(url));
  });
}

/** Botão no painel do portal (só se a clínica ligou a indicação ou a paciente tem crédito). */
export async function botaoIndicacaoNoPainel() {
  let d;
  try {
    d = await indicacaoPortal();
  } catch {
    return;
  }
  const temCredito = d.creditos?.valor > 0 || d.creditos?.percentual > 0;
  if (!d.ativa && !temCredito) return;
  const acoes = document.querySelector(".portal-acoes-grid");
  if (!acoes || document.getElementById("btnIndicacaoPortal")) return;
  const { icone } = await import("./ui/icones.client.js");
  acoes.insertAdjacentHTML("beforeend", `<button type="button" id="btnIndicacaoPortal" class="portal-acao">${icone("mensagem")}<span>${esc(temCredito ? t("Indique e ganhe · você tem crédito") : t("Indique uma amiga"))}</span></button>`);
  document.getElementById("btnIndicacaoPortal").addEventListener("click", () => { window.location.hash = "#indicacao"; });
}
