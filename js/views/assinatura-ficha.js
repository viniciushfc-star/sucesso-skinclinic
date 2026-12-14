import { mensagemDeErro } from "../core/errors.js";
/**
 * Empresa → Assinatura do SkinClinic: plano atual, situação, comparação
 * Essencial x Com IA e pedido de troca. Para a equipe SkinClinic
 * (PLATAFORMA_ADMIN_EMAILS) aparece também o formulário para definir o plano.
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";
import { toast, toastErro } from "../ui/toast.js";
import { STATUS_ASSINATURA, precoBrl } from "../core/planos-skinclinic.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataBr = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join("/");

async function chamar(metodo, corpo) {
  const org = getActiveOrg();
  const res =
    metodo === "GET"
      ? await apiFetch(`/api/assinatura?org=${encodeURIComponent(org || "")}`)
      : await apiFetch("/api/assinatura", { method: "POST", json: corpo });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || "Não foi possível carregar a assinatura."), { sql: json.sql });
  return json;
}

export async function montarAssinatura(el) {
  if (!el) return;
  el.innerHTML = '<p class="view-hint">Carregando…</p>';
  let s;
  try {
    s = await chamar("GET");
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(mensagemDeErro(err))}</p>`;
    return;
  }
  desenhar(el, s);
}

function desenhar(el, s) {
  const { situacao: sit, assinatura: row, planos, uso } = s;
  const atual = sit.plano?.id;
  const pedido = row?.plano_pedido;
  const limiteMembros = sit.plano?.limites?.membros;
  const passouMembros = limiteMembros != null && uso?.membros != null && uso.membros > limiteMembros;

  el.innerHTML = `
    <div class="assin-status assin-status--${esc(sit.status)}">
      <strong>${esc(sit.plano?.nome || "")}${sit.status === "piloto" ? "" : ` · ${precoBrl(row?.valor_mensal ?? sit.plano?.preco)}/mês`}</strong>
      <span>${esc(STATUS_ASSINATURA[sit.status] || sit.status)}${row?.vence_em && sit.status !== "teste" ? ` · vence em ${dataBr(row.vence_em)}` : ""}</span>
      ${sit.aviso ? `<span class="assin-aviso">${esc(sit.aviso)}</span>` : ""}
      ${uso?.membros != null && limiteMembros != null ? `<small>Equipe: ${uso.membros} de ${limiteMembros} pessoas${passouMembros ? " — acima do limite do plano" : ""}</small>` : ""}
    </div>
    <div class="assin-planos">
      ${planos
        .map(
          (p) => `
        <div class="assin-plano${p.id === atual ? " is-atual" : ""}">
          <h4>${esc(p.nome)} <span>${precoBrl(p.preco)}/mês</span></h4>
          <p class="view-hint">${esc(p.resumo)}</p>
          <small>Até ${p.limites.membros} pessoas na equipe · ${p.ia ? `IA incluída (até ${p.limites.ia_mes} usos/mês)` : "sem IA"}</small>
          ${
            p.id === atual
              ? `<span class="assin-tag">Seu plano</span>`
              : pedido === p.id
                ? `<span class="assin-tag">Troca pedida em ${dataBr(row?.pedido_em)}</span>`
                : `<button type="button" class="btn-secondary btn-sm" data-assin-pedir="${esc(p.id)}">Quero este plano</button>`
          }
        </div>`
        )
        .join("")}
    </div>
    <p class="view-hint">${
      s.cobranca_automatica
        ? "A cobrança é mensal e automática."
        : "A cobrança ainda é combinada com a equipe SkinClinic: ao pedir a troca, a gente confirma com você e libera o plano."
    } Valores de referência, podem mudar com aviso.</p>
    ${s.admin_plataforma ? formAdmin(row, sit) : ""}`;

  el.querySelectorAll("[data-assin-pedir]").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        await chamar("POST", { acao: "pedir", plano: b.dataset.assinPedir });
        toast("Pedido enviado. A equipe SkinClinic confirma com você.");
        await montarAssinatura(el);
      } catch (err) {
        toastErro(err);
        b.disabled = false;
      }
    })
  );

  el.querySelector("#assinFormAdmin")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    try {
      await chamar("POST", { acao: "definir", ...Object.fromEntries(f.entries()) });
      toast("Assinatura atualizada.");
      await montarAssinatura(el);
    } catch (err) {
      toastErro(err);
    }
  });
}

function formAdmin(row, sit) {
  const opt = (lista, sel) => lista.map(([v, l]) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(l)}</option>`).join("");
  return `
    <details class="crm-mais">
      <summary>Equipe SkinClinic: definir plano desta clínica</summary>
      <form id="assinFormAdmin" class="crm-form-espera">
        <label>Plano <select name="plano">${opt([["essencial", "Essencial"], ["ia", "Com IA"]], row?.plano_pedido || sit.plano?.id)}</select></label>
        <label>Situação <select name="status">${opt(Object.entries(STATUS_ASSINATURA), row?.status || "piloto")}</select></label>
        <label>Valor mensal (vazio = preço do plano) <input type="number" name="valor_mensal" min="0" step="0.01" value="${esc(row?.valor_mensal ?? "")}"></label>
        <label>Teste até <input type="date" name="teste_ate" value="${esc(row?.teste_ate ?? "")}"></label>
        <label>Próximo vencimento <input type="date" name="vence_em" value="${esc(row?.vence_em ?? "")}"></label>
        <label>Observação <input type="text" name="observacao" value="${esc(row?.observacao ?? "")}"></label>
        <button type="submit" class="btn-primary btn-sm">Salvar assinatura</button>
      </form>
    </details>`;
}
