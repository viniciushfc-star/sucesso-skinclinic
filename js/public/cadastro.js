import { supabase } from "../core/supabase.js";
import { COMO_CONHECEU, normalizarCadastro } from "../utils/cadastro-publico.js";

const app = document.getElementById("cadastroApp");
const orgId = new URLSearchParams(window.location.search).get("org") || "";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const campo = (id, label, attrs = "") =>
  `<label for="cad_${id}">${label}</label><input id="cad_${id}" name="${id}" ${attrs}><div class="cad-erro" data-erro="${id}"></div>`;

async function boot() {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) {
    app.innerHTML = "<p>Link inválido. Peça o link de cadastro para a clínica.</p>";
    return;
  }
  const { data, error } = await supabase.rpc("get_public_clinic", { p_org_id: orgId });
  const clinica = data?.[0];
  if (error || !clinica) {
    app.innerHTML = "<p>Não foi possível abrir o cadastro agora. Tente de novo em instantes ou fale com a clínica.</p>";
    return;
  }
  const nomeClinica = clinica.name || "a clínica";
  const opcoes = COMO_CONHECEU.map((o) => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join("");

  app.innerHTML = `
    ${clinica.logo_url ? `<img class="cad-logo" src="${esc(clinica.logo_url)}" alt="">` : ""}
    <h1>Cadastro — ${esc(nomeClinica)}</h1>
    <p class="cad-hint">Preencha seus dados para agilizar o atendimento. Leva menos de 2 minutos.</p>
    <form id="cadForm" novalidate>
      ${campo("nome", "Nome completo *", 'autocomplete="name" required')}
      ${campo("telefone", "WhatsApp com DDD *", 'type="tel" inputmode="tel" autocomplete="tel" placeholder="(11) 91234-5678" required')}
      ${campo("email", "E-mail", 'type="email" autocomplete="email"')}
      <div class="cad-linha">
        <div>${campo("nascimento", "Nascimento", 'type="date" autocomplete="bday"')}</div>
        <div>${campo("cpf", "CPF", 'inputmode="numeric" placeholder="Só números"')}</div>
      </div>
      <h2>Endereço <span class="cad-hint">(opcional)</span></h2>
      <div class="cad-linha">
        <div>${campo("cep", "CEP", 'inputmode="numeric" autocomplete="postal-code"')}</div>
        <div>${campo("estado", "Estado (UF)", 'maxlength="2" placeholder="SP"')}</div>
      </div>
      ${campo("endereco", "Rua e número", 'autocomplete="street-address"')}
      <div class="cad-linha">
        <div>${campo("complemento", "Complemento")}</div>
        <div>${campo("cidade", "Cidade", 'autocomplete="address-level2"')}</div>
      </div>
      <h2>Para te atender melhor <span class="cad-hint">(opcional)</span></h2>
      ${campo("queixa", "Queixa principal", 'maxlength="300" placeholder="O que mais te incomoda hoje?"')}
      ${campo("resultado_esperado", "Qual o resultado que você espera?", 'maxlength="300"')}
      ${campo("musicas", "Cite 3 bandas ou cantores de sua preferência", 'maxlength="200"')}
      <label for="cad_como_conheceu">Como conheceu a clínica?</label>
      <select id="cad_como_conheceu" name="como_conheceu"><option value="">Prefiro não dizer</option>${opcoes}</select>
      <label class="cad-aceite"><input type="checkbox" id="cad_aceite" name="aceite">
        <span>Autorizo ${esc(nomeClinica)} a guardar estes dados para meu atendimento e contato. Posso pedir para ver, corrigir ou apagar quando quiser (LGPD).</span>
      </label>
      <div class="cad-erro" data-erro="aceite"></div>
      <button type="submit" class="btn-primary" id="cadEnviar">Enviar cadastro</button>
      <p class="cad-hint" id="cadMsg" role="alert"></p>
    </form>`;

  document.getElementById("cadForm").addEventListener("submit", (e) => {
    e.preventDefault();
    enviar(nomeClinica);
  });
}

async function enviar(nomeClinica) {
  const form = document.getElementById("cadForm");
  const fd = new FormData(form);
  const input = Object.fromEntries(fd.entries());
  input.aceite = document.getElementById("cad_aceite").checked;
  const { ok, erros, dados } = normalizarCadastro(input);
  form.querySelectorAll("[data-erro]").forEach((el) => {
    el.textContent = erros[el.dataset.erro] || "";
  });
  const msg = document.getElementById("cadMsg");
  if (!ok) {
    msg.textContent = "Confira os campos marcados.";
    form.querySelector(`[name="${Object.keys(erros)[0]}"]`)?.focus();
    return;
  }
  const btn = document.getElementById("cadEnviar");
  btn.disabled = true;
  btn.textContent = "Enviando…";
  msg.textContent = "";
  const { error } = await supabase.rpc("create_public_pre_cadastro", { p_org_id: orgId, p_dados: dados });
  if (error) {
    btn.disabled = false;
    btn.textContent = "Enviar cadastro";
    const texto = String(error.message || "");
    msg.textContent = /function|schema cache|does not exist/i.test(texto)
      ? "O cadastro pelo link ainda não está ligado nesta clínica. Avise a clínica."
      : texto || "Não foi possível enviar. Tente de novo.";
    return;
  }
  app.innerHTML = `<div class="cad-ok"><h1>Cadastro enviado</h1>
    <p>Tudo certo, ${esc(dados.nome.split(" ")[0])}! ${esc(nomeClinica)} recebeu seus dados e vai confirmar pelo WhatsApp.</p></div>`;
}

boot();
