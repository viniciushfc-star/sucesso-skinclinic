import { supabase } from "../core/supabase.js";
import { COMO_CONHECEU, FOTO_CADASTRO_LADO, conferirFotoCadastro, normalizarCadastro } from "../utils/cadastro-publico.js";
import { getApiBase } from "../core/api-base.js";

const app = document.getElementById("cadastroApp");
const orgId = new URLSearchParams(window.location.search).get("org") || "";
// Link de indicação de uma paciente: cadastro.html?org=…&ind=CÓDIGO
const codigoIndicacao = (new URLSearchParams(window.location.search).get("ind") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);

async function indicacaoApi(acao, corpo = {}) {
  if (!codigoIndicacao) return { ok: false };
  try {
    const res = await fetch(`${getApiBase()}/api/indicacao-publica`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...corpo, org: orgId, ind: codigoIndicacao, acao }),
    });
    return await res.json().catch(() => ({ ok: false }));
  } catch (_) {
    return { ok: false };
  }
}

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
  const indicacao = await indicacaoApi("ver");
  const opcoes = COMO_CONHECEU.map((o) => `<option value="${esc(o.id)}"${indicacao.ok && o.id === "indicacao" ? " selected" : ""}>${esc(o.label)}</option>`).join("");

  app.innerHTML = `
    ${clinica.logo_url ? `<img class="cad-logo" src="${esc(clinica.logo_url)}" alt="">` : ""}
    <h1>Cadastro — ${esc(nomeClinica)}</h1>
    <p class="cad-hint">Preencha seus dados para agilizar o atendimento. Leva menos de 2 minutos.</p>
    ${indicacao.ok ? `<p class="cad-indicacao">Você foi indicada por <strong>${esc(indicacao.indicada_por)}</strong>.${indicacao.beneficio_amiga ? ` Ganha ${esc(indicacao.beneficio_amiga)} no primeiro atendimento.` : ""}</p>` : ""}
    <form id="cadForm" novalidate>
      <div class="cad-foto">
        <label class="cad-foto-circulo" id="cadFotoCirculo" for="cad_foto" aria-label="Escolher foto do rosto">Sua foto</label>
        <div>
          <strong>Foto do rosto</strong> <span class="cad-hint">(opcional)</span>
          <p class="cad-hint" style="margin:0.15rem 0 0">Como a foto de um contato: ajuda a clínica a te reconhecer. Só a clínica vê.</p>
          <div class="cad-foto-acoes">
            <label class="btn-secondary btn-sm" for="cad_foto" id="cadFotoBtn">Escolher ou tirar foto</label>
            <button type="button" class="btn-link hidden" id="cadFotoTirar">Remover</button>
          </div>
          <input type="file" id="cad_foto" accept="image/*">
          <div class="cad-erro" data-erro="foto"></div>
        </div>
      </div>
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

  ligarFoto();
  document.getElementById("cadForm").addEventListener("submit", (e) => {
    e.preventDefault();
    enviar(nomeClinica);
  });
}

/** Foto já reduzida (JPEG em data URL) esperando o envio. */
let fotoDataUrl = "";

/** Corta em quadrado no centro e reduz: fica leve e com cara de foto de contato. */
async function reduzirFoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, falha) => {
      img.onload = ok;
      img.onerror = falha;
      img.src = url;
    });
    const lado = Math.min(img.naturalWidth, img.naturalHeight);
    if (lado < 40) throw new Error("pequena");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(FOTO_CADASTRO_LADO, lado);
    canvas
      .getContext("2d")
      .drawImage(img, (img.naturalWidth - lado) / 2, (img.naturalHeight - lado) / 2, lado, lado, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ligarFoto() {
  const input = document.getElementById("cad_foto");
  const circulo = document.getElementById("cadFotoCirculo");
  const tirar = document.getElementById("cadFotoTirar");
  const erro = document.querySelector('[data-erro="foto"]');
  const mostrar = () => {
    circulo.style.backgroundImage = fotoDataUrl ? `url("${fotoDataUrl}")` : "";
    circulo.classList.toggle("tem-foto", !!fotoDataUrl);
    tirar.classList.toggle("hidden", !fotoDataUrl);
    document.getElementById("cadFotoBtn").textContent = fotoDataUrl ? "Trocar foto" : "Escolher ou tirar foto";
  };
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    erro.textContent = "";
    try {
      const dataUrl = await reduzirFoto(file);
      const conf = conferirFotoCadastro(dataUrl);
      if (!conf.ok) throw new Error(conf.erro);
      fotoDataUrl = dataUrl;
    } catch (_) {
      erro.textContent = "Não deu para usar esta foto. Tente outra (JPG ou PNG).";
    }
    mostrar();
  });
  tirar.addEventListener("click", () => {
    fotoDataUrl = "";
    mostrar();
  });
}

/** Envia a foto e devolve o código dela. Falhou? O cadastro segue sem foto. */
async function enviarFoto() {
  if (!fotoDataUrl) return null;
  try {
    const res = await fetch(`${getApiBase()}/api/cadastro-foto`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: orgId, foto: fotoDataUrl }),
    });
    const json = await res.json().catch(() => ({}));
    return res.ok && json.ref ? json.ref : null;
  } catch (_) {
    return null;
  }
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
  dados.foto_ref = await enviarFoto();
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
  // Veio pelo link de indicação: liga a ficha nova a quem indicou (não atrasa a tela).
  if (codigoIndicacao) await indicacaoApi("registrar", { telefone: dados.telefone, email: dados.email });
  app.innerHTML = `<div class="cad-ok"><h1>Cadastro enviado</h1>
    <p>Tudo certo, ${esc(dados.nome.split(" ")[0])}! ${esc(nomeClinica)} recebeu seus dados e vai confirmar pelo WhatsApp.</p></div>`;
}

boot();
