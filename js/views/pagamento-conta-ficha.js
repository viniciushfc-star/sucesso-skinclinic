/**
 * Configurações › Empresa › Recebimentos: conecta a conta Asaas da clínica
 * (Pix com baixa automática e nota fiscal no CNPJ dela).
 */
import { apiFetch } from "../core/api-fetch.js";
import { getActiveOrg } from "../core/org.js";
import { toast } from "../ui/toast.js";
import { resumoRecebimentos } from "../utils/recebimentos.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function chamar(metodo, corpo) {
  const url = `/api/pagamento-conta?org=${encodeURIComponent(getActiveOrg() || "")}`;
  const res = await apiFetch(url, metodo === "GET" ? {} : { method: "POST", json: corpo });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Não foi possível concluir agora.");
  return json;
}

function formChave() {
  return `
    <ol class="wa-passos">
      <li>Entre no <strong>Asaas</strong> com a conta da clínica (ou crie uma em asaas.com).</li>
      <li>Vá em <em>Integrações › Chave de API</em> e gere uma chave.</li>
      <li>Cole abaixo. O app confere com o Asaas, guarda cifrada e já cadastra o aviso de pagamento.</li>
    </ol>
    <label>Chave de API do Asaas<input type="password" id="pgChave" autocomplete="off" placeholder="$aact_..."></label>
    <div class="wa-acoes"><button type="button" class="btn-primary" id="pgConectar">Conectar conta</button></div>`;
}

function formCriar() {
  const campo = (id, rotulo, extra = "") => `<label>${rotulo}<input type="text" id="${id}" ${extra}></label>`;
  return `
    <details class="crm-mais"><summary>Não tem conta Asaas? Criar pela SkinClinic</summary>
      <p class="view-hint">Criamos a conta da clínica no Asaas com as taxas negociadas pelo SkinClinic. Depois o Asaas pede os documentos por e-mail.</p>
      <div class="wa-campos">
        ${campo("pgNome", "Nome da clínica (razão social)")}
        ${campo("pgDoc", "CNPJ (ou CPF)", 'inputmode="numeric"')}
        <label>Tipo de empresa<select id="pgTipo"><option value="">—</option><option value="MEI">MEI</option><option value="LIMITED">Limitada (LTDA)</option><option value="INDIVIDUAL">Individual</option><option value="ASSOCIATION">Associação</option></select></label>
        ${campo("pgNasc", "Data de nascimento (só para CPF)", 'type="date"')}
        ${campo("pgEmail", "E-mail", 'type="email"')}
        ${campo("pgCel", "Celular com DDD", 'inputmode="tel"')}
        ${campo("pgCep", "CEP", 'inputmode="numeric"')}
        ${campo("pgEnd", "Endereço")}
        ${campo("pgNum", "Número")}
        ${campo("pgBairro", "Bairro")}
        ${campo("pgFat", "Faturamento mensal aproximado (R$)", 'inputmode="decimal"')}
      </div>
      <div class="wa-acoes"><button type="button" class="btn-secondary" id="pgCriar">Criar conta Asaas</button></div>
    </details>`;
}

export async function montarPagamentoConta(el) {
  if (!el) return;
  el.innerHTML = '<p class="view-hint">Carregando…</p>';
  let s;
  try {
    s = await chamar("GET");
  } catch (err) {
    el.innerHTML = `<p class="view-hint">${esc(err.message)}</p>`;
    return;
  }
  desenhar(el, s);
}

function desenhar(el, s) {
  const asaas = s.provedor === "asaas";
  const conectada = !!s.conta?.conectada;
  el.innerHTML = `
    <p class="pg-status"><strong>${esc(resumoRecebimentos(s))}</strong></p>
    ${s.teste && asaas ? '<p class="pix-aviso-teste">Ambiente de teste do Asaas (Sandbox): nada é cobrado de verdade.</p>' : ""}
    ${
      !asaas
        ? ""
        : conectada
          ? `<p class="view-hint">${s.conta.webhook_ok ? "Aviso de pagamento ligado: o Pix pago entra sozinho no financeiro." : "O aviso de pagamento não foi cadastrado no Asaas."}</p>
             <div class="wa-acoes">
               ${s.conta.webhook_ok ? "" : '<button type="button" class="btn-secondary" id="pgWebhook">Cadastrar aviso de pagamento</button>'}
               <button type="button" class="btn-link" id="pgDesligar">Desconectar</button>
             </div>`
          : formChave() + (s.pode_criar ? formCriar() : "")
    }`;

  const agir = async (corpo, msg) => {
    try {
      const novo = await chamar("POST", corpo);
      toast(novo.aviso || msg);
      desenhar(el, novo);
    } catch (err) {
      toast(err.message);
    }
  };
  const v = (id) => el.querySelector(`#${id}`)?.value?.trim() || "";
  el.querySelector("#pgConectar")?.addEventListener("click", () => agir({ acao: "conectar_chave", api_key: v("pgChave") }, "Conta Asaas conectada."));
  el.querySelector("#pgWebhook")?.addEventListener("click", () => agir({ acao: "webhook" }, "Aviso de pagamento cadastrado."));
  el.querySelector("#pgDesligar")?.addEventListener("click", () => {
    if (window.confirm("Desconectar a conta Asaas? O Pix e a nota pelo app param até conectar de novo.")) agir({ acao: "desligar" }, "Conta desconectada.");
  });
  el.querySelector("#pgCriar")?.addEventListener("click", () =>
    agir(
      {
        acao: "criar_conta",
        dados: {
          nome: v("pgNome"),
          cpf_cnpj: v("pgDoc"),
          tipo_empresa: v("pgTipo"),
          nascimento: v("pgNasc"),
          email: v("pgEmail"),
          celular: v("pgCel"),
          cep: v("pgCep"),
          endereco: v("pgEnd"),
          numero: v("pgNum"),
          bairro: v("pgBairro"),
          faturamento_mensal: Number(v("pgFat").replace(/\./g, "").replace(",", ".")),
        },
      },
      "Conta criada."
    )
  );
}
