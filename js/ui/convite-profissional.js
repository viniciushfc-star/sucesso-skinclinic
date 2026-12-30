/**
 * Convite para a profissional que compra da clínica: só o celular, e ela mesma preenche o resto.
 * Usado em Pedidos de profissionais e no cadastro de paciente.
 */
import { pedidosApi } from "../services/pedidos-profissionais.service.js";
import { openModal, closeModal } from "./modal.js";
import { toast, toastErro } from "./toast.js";
import { data as fmtData } from "../utils/formato.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function abrirConvite({ depois, telefone = "" } = {}) {
  let enviando = false;
  openModal(
    "Convidar profissional que compra",
    `<p class="form-hint">Você põe só o celular. O WhatsApp abre com a mensagem pronta para mandar. Ela preenche os próprios dados, anexa o certificado e cria a senha. Só vê produtos e preços depois que você aprovar.</p>
     <label for="convTel">Celular da profissional, com DDD</label><input type="tel" id="convTel" required maxlength="20" autocomplete="off" placeholder="(11) 90000-0000" value="${esc(telefone)}">`,
    async () => {
      if (enviando) return;
      enviando = true;
      const janela = window.open("", "_blank"); // aberta no toque: o celular não bloqueia
      try {
        const r = await pedidosApi("compradora_convidar", { telefone: document.getElementById("convTel").value });
        mostrarLink(r.convidada, r, { convite: true });
        if (janela) {
          janela.opener = null;
          janela.location.href = document.getElementById("ppLinkWhats").href;
        }
        await depois?.();
      } catch (e) {
        janela?.close();
        toastErro(e);
      } finally {
        enviando = false;
      }
    },
    null,
    { submitLabel: "Mandar no WhatsApp" }
  );
}

/** O link em claro só existe agora: copiar, WhatsApp ou e-mail. */
export function mostrarLink(c, { url, entrada, expira, loja_pronta }, { convite = false } = {}) {
  const tel = String(c.telefone || "").replace(/\D/g, "");
  const ola = c.nome && c.nome !== c.email ? `Olá, ${c.nome}!` : "Olá!";
  const msg = convite
    ? `${ola} Este é o seu convite para comprar produtos de uso profissional da clínica. Abra, preencha seu cadastro e anexe a foto do certificado profissional ou da carteira de estudante da área: ${url}\n\nTenha em mãos CPF, RG e o endereço de entrega com CEP.\n\nO link é só seu, funciona uma vez e vale até ${fmtData(expira)}. Depois que a clínica aprovar, é só entrar em ${entrada}`
    : `${ola} Este é o seu primeiro acesso para pedir produtos da clínica. Abra, crie sua senha e, se quiser, instale no celular: ${url}\n\nO link é só seu, funciona uma vez e vale até ${fmtData(expira)}. Depois é só entrar em ${entrada}`;
  openModal(
    convite ? "Convite pronto" : "Link de primeiro acesso",
    `<p class="form-hint">Vale até ${esc(fmtData(expira))}. Funciona uma vez. Por segurança, só aparece agora: confira se mandou antes de fechar.</p>
     ${convite && loja_pronta === false ? `<p class="form-hint"><strong>Atenção:</strong> a venda ainda está desligada ou sem produto liberado. Antes de aprovar, vá em Pedidos de profissionais, aba Produtos liberados.</p>` : ""}
     <label for="ppLinkUrl">Link</label><input type="text" id="ppLinkUrl" readonly value="${esc(url)}">
     <p><a class="btn-secondary btn-sm" id="ppLinkWhats" target="_blank" rel="noopener" href="https://wa.me/${tel && tel.length <= 11 ? "55" : ""}${tel}?text=${encodeURIComponent(msg)}">Mandar no WhatsApp</a>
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
