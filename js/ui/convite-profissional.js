/**
 * Convite para a profissional que compra da clínica: só o e-mail, e ela mesma preenche o resto.
 * Usado em Pedidos de profissionais e no cadastro de paciente.
 */
import { pedidosApi } from "../services/pedidos-profissionais.service.js";
import { openModal, closeModal } from "./modal.js";
import { toast, toastErro } from "./toast.js";
import { data as fmtData } from "../utils/formato.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function abrirConvite({ depois } = {}) {
  let enviando = false;
  openModal(
    "Convidar profissional que compra",
    `<p class="form-hint">Você põe só o e-mail. Ela abre o link, preenche os próprios dados, anexa o certificado e cria a senha. Só vê produtos e preços depois que você aprovar.</p>
     <label for="convEmail">E-mail da profissional</label><input type="email" id="convEmail" required maxlength="160" autocomplete="off" inputmode="email">
     <label for="convTel">WhatsApp dela (opcional)</label><input type="tel" id="convTel" maxlength="40" autocomplete="off">`,
    async () => {
      if (enviando) return;
      enviando = true;
      try {
        const r = await pedidosApi("compradora_convidar", { email: document.getElementById("convEmail").value, telefone: document.getElementById("convTel").value });
        mostrarLink(r.convidada, r, { convite: true });
        await depois?.();
      } catch (e) {
        toastErro(e);
      } finally {
        enviando = false;
      }
    },
    null,
    { submitLabel: "Criar link" }
  );
}

/** O link em claro só existe agora: copiar, WhatsApp ou e-mail. */
export function mostrarLink(c, { url, entrada, expira, loja_pronta }, { convite = false } = {}) {
  const tel = String(c.telefone || "").replace(/\D/g, "");
  const ola = c.nome && c.nome !== c.email ? `Olá, ${c.nome}!` : "Olá!";
  const msg = convite
    ? `${ola} Este é o seu convite para comprar produtos de uso profissional da clínica. Abra, preencha seu cadastro e anexe seu certificado: ${url}\n\nO link é só seu, funciona uma vez e vale até ${fmtData(expira)}. Depois que a clínica aprovar, é só entrar em ${entrada}`
    : `${ola} Este é o seu primeiro acesso para pedir produtos da clínica. Abra, crie sua senha e, se quiser, instale no celular: ${url}\n\nO link é só seu, funciona uma vez e vale até ${fmtData(expira)}. Depois é só entrar em ${entrada}`;
  openModal(
    convite ? "Convite pronto: mande para ela" : "Link de primeiro acesso",
    `<p class="form-hint">Vale até ${esc(fmtData(expira))}. Funciona uma vez. Por segurança, só aparece agora: mande antes de fechar.</p>
     ${convite && loja_pronta === false ? `<p class="form-hint"><strong>Atenção:</strong> a venda ainda está desligada ou sem produto liberado. Antes de aprovar, vá em Pedidos de profissionais, aba Produtos liberados.</p>` : ""}
     <label for="ppLinkUrl">Link</label><input type="text" id="ppLinkUrl" readonly value="${esc(url)}">
     <p><a class="btn-secondary btn-sm" target="_blank" rel="noopener" href="https://wa.me/${tel && tel.length <= 11 ? "55" : ""}${tel}?text=${encodeURIComponent(msg)}">Mandar no WhatsApp</a>
     ${c.email ? `<a class="btn-secondary btn-sm" href="mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent("Seu acesso para comprar da clínica")}&body=${encodeURIComponent(msg)}">Mandar por e-mail</a>` : ""}</p>`,
    async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast("Link copiado.");
      } catch (_) {
        document.getElementById("ppLinkUrl")?.select();
        toast("Copie o link marcado.");
        return;
      }
      closeModal();
    },
    null,
    { submitLabel: "Copiar e fechar" }
  );
}
