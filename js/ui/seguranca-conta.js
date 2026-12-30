/** "Minha segurança": liga e desliga as duas etapas e diz se o aparelho é só da pessoa. */
import { supabase } from "../core/supabase.js";
import { aparelhoPessoal, marcarAparelhoPessoal, mensagemDoCodigo } from "../core/entrada-segura.js";
import { limparCodigo } from "../utils/entrada-segura.js";
import { openModal, closeModal, confirmar } from "./modal.js";
import { toast, toastErro } from "./toast.js";
import { data as fmtData } from "../utils/formato.js";

const $ = (s) => document.querySelector(`#modalFields ${s}`);

export async function abrirSegurancaConta() {
  try {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) throw error;
    const ligados = data.totp || [];
    openModal("Minha segurança", `
      <h3>Entrada em duas etapas</h3>
      <p>${ligados.length
        ? "<strong>Ligada.</strong> Para entrar, além da senha, é preciso o código do seu celular."
        : "<strong>Desligada.</strong> Hoje, quem souber a sua senha entra. Com as duas etapas, também precisa do código que aparece no seu celular."}</p>
      <ul id="segAparelhos"></ul>
      ${ligados.length === 1 ? `<p class="view-hint">Cadastre um segundo aparelho. Se perder o celular, você entra pelo outro.</p>` : ""}
      ${ligados.length < 5 ? `<button type="button" class="btn-primary" id="segLigar">${ligados.length ? "Cadastrar outro aparelho" : "Ligar duas etapas"}</button>` : ""}
      <h3>Este aparelho</h3>
      <label><input type="checkbox" id="segPessoal" ${aparelhoPessoal() ? "checked" : ""}> Só eu uso este aparelho</label>
      <p class="view-hint">Marcado: a tela trava depois de 7 dias sem uso. Desmarcado: trava depois de 30 minutos. No computador da recepção, deixe desmarcado.</p>`,
      () => {}, null, { hideSubmit: true });
    ligados.forEach((f, n) => {
      const li = document.createElement("li");
      li.textContent = `Aparelho ${n + 1}, cadastrado em ${fmtData(f.created_at)} `;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-secondary btn-sm";
      b.textContent = "Remover";
      b.onclick = () => remover(f.id, ligados.length === 1);
      li.appendChild(b);
      $("#segAparelhos").appendChild(li);
    });
    $("#segPessoal").onchange = (e) => {
      marcarAparelhoPessoal(e.target.checked);
      toast(e.target.checked ? "Pronto. Aqui a tela trava só depois de 7 dias sem uso." : "Pronto. Aqui a tela trava depois de 30 minutos sem uso.");
    };
    if ($("#segLigar")) $("#segLigar").onclick = (e) => { e.target.disabled = true; cadastrar(); };
  } catch (e) {
    toastErro(e, "Não foi possível abrir a segurança da conta.");
  }
}

async function remover(factorId, ultimo) {
  const ok = await confirmar(
    ultimo ? "A conta volta a abrir só com a senha." : "Este aparelho deixa de gerar o código.",
    { titulo: ultimo ? "Desligar as duas etapas?" : "Remover aparelho?", ok: ultimo ? "Desligar" : "Remover" }
  );
  if (!ok) return;
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) return toastErro(error, "Não foi possível remover.");
  await supabase.auth.refreshSession();
  toast(ultimo ? "Duas etapas desligadas." : "Aparelho removido.");
  abrirSegurancaConta();
}

async function cadastrar() {
  try {
    // Tentativas abandonadas não contam como ligadas; saem para não acumular.
    const { data: lista } = await supabase.auth.mfa.listFactors();
    for (const f of lista?.all || []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: "SkinClinic", friendlyName: `aparelho-${Date.now()}` });
    if (error) throw error;
    openModal("Ligar duas etapas", `
      <ol>
        <li>No celular, instale um aplicativo autenticador (Google Authenticator, Microsoft Authenticator ou o próprio Senhas do iPhone).</li>
        <li>Nele, toque em adicionar e aponte a câmera para o desenho abaixo.</li>
        <li>Digite aqui os 6 números que aparecerem.</li>
      </ol>
      <p style="text-align:center"><img id="segQr" alt="Código QR para o aplicativo autenticador" width="200" height="200" style="background:#fff;padding:8px;border-radius:8px"></p>
      <details><summary>Estou no próprio celular, ou a câmera não lê</summary>
        <p class="view-hint">No aplicativo, escolha digitar a chave e cole esta. Não mostre para ninguém.</p>
        <p><code id="segChave" style="word-break:break-all"></code></p>
      </details>
      <label for="segCodigo">Código de 6 números</label>
      <input id="segCodigo" inputmode="numeric" autocomplete="one-time-code" maxlength="7">
      <p id="segErro" role="alert" style="color:#b91c1c"></p>`,
      async () => {
        const code = limparCodigo($("#segCodigo").value);
        if (!code) return void ($("#segErro").textContent = "O código tem 6 números.");
        const r = await supabase.auth.mfa.challengeAndVerify({ factorId: data.id, code });
        if (r.error) return void ($("#segErro").textContent = mensagemDoCodigo(r.error));
        closeModal();
        toast("Duas etapas ligadas neste aparelho.");
        abrirSegurancaConta();
      }, null, { submitLabel: "Conferir e ligar" });
    $("#segQr").src = data.totp.qr_code;
    $("#segChave").textContent = data.totp.secret;
  } catch (e) {
    toastErro(e, "Não foi possível começar. Tente de novo.");
  }
}
