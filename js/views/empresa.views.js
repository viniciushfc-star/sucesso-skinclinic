/**
 * Cadastro da empresa — perfil da organização, dividido em páginas curtas
 * (Minha clínica, Receber pagamentos, WhatsApp, Fidelizar…; ver utils/empresa-secoes.js).
 * Cada rota empresa-* abre esta tela com a seção dela; só os blocos e os campos dela aparecem e são gravados.
 * Inclui quantidade de salas e tipos de procedimento por sala (para agendamento sem gargalo).
 */

import { CHAVE_LINK_AGENDA_COPIADO } from "../utils/golden-flow.js";
import { montarWhatsappClinica } from "./whatsapp-clinica-ficha.js";
import { montarAssinatura } from "./assinatura-ficha.js";
import { montarPagamentoConta } from "./pagamento-conta-ficha.js";
import { montarRegiao } from "./regiao-ficha.js";
import { recursoDisponivel } from "../core/regiao.js";
import { LOGO_TAMANHO_MAXIMO, logoEhVetor, tamanhoLogo } from "../utils/logo-clinica.js";
import { linkCadastro, textoWhatsCadastro } from "../utils/cadastro-publico.js";
import { getOrganizationProfile, updateOrganizationProfile, uploadOrgLogo } from "../services/organization-profile.service.js";
import { listSalas, createSala, updateSala, desativarSala } from "../services/salas.service.js";
import { buscarCep, maskCepInput, fillAddressFields } from "../utils/cep.service.js";
import { toast, toastErro } from "../ui/toast.js";
import { vazioHtml } from "../ui/estados.js";
import { t } from "../i18n/index.js";
import { getActiveOrg } from "../core/org.js";
import { apiFetch } from "../core/api-fetch.js";
import { openModal, closeModal, openConfirmModal } from "../ui/modal.js";
import { TIPOS_PROCEDIMENTO } from "../constants/tipos-procedimento.js";
import { montarClube } from "./clube.views.js";
import { montarAvaliacoesIndicacao } from "./avaliacoes-indicacao.views.js";
import { SECOES_EMPRESA, SECAO_PADRAO, secaoTemSalvar, payloadDaSecao } from "../utils/empresa-secoes.js";

/** A tela é aberta de novo a cada navegação: os ouvintes da vez anterior saem antes de ligar os novos. */
let ouvintes = null;

/** Mostra só os blocos da seção, troca título e frase, e esconde Salvar quando a página não tem campo. */
function aplicarSecao(secao) {
  const view = document.getElementById("view-empresa");
  if (!view) return;
  const info = SECOES_EMPRESA[secao] || SECOES_EMPRESA[SECAO_PADRAO];
  view.querySelectorAll("[data-secao]").forEach((el) => {
    el.classList.toggle("empresa-secao-oculta", el.dataset.secao !== secao);
  });
  const titulo = document.getElementById("empresaTitulo");
  const lead = document.getElementById("empresaLead");
  if (titulo) titulo.textContent = info.titulo;
  if (lead) lead.textContent = info.frase;
  document.getElementById("empresaFormAcoes")?.classList.toggle("empresa-secao-oculta", !secaoTemSalvar(secao));
}

export async function init() {
  const orgId = getActiveOrg();
  if (!orgId) {
    toast("Selecione uma organização");
    return;
  }

  const secaoPedida = document.getElementById("view-empresa")?.dataset?.secao;
  const secao = SECOES_EMPRESA[secaoPedida] ? secaoPedida : SECAO_PADRAO;
  aplicarSecao(secao);
  ouvintes?.abort();
  ouvintes = new AbortController();
  const signal = ouvintes.signal;

  const form = document.getElementById("empresaForm");
  const nome = document.getElementById("empresaNome");
  const cidade = document.getElementById("empresaCidade");
  const estado = document.getElementById("empresaEstado");
  const logoUrl = document.getElementById("empresaLogoUrl");
  const endereco = document.getElementById("empresaEndereco");
  const empresaCep = document.getElementById("empresaCep");
  const empresaComplemento = document.getElementById("empresaComplemento");
  const cnpj = document.getElementById("empresaCnpj");
  const telefone = document.getElementById("empresaTelefone");
  const btnSalvar = document.getElementById("empresaBtnSalvar");
  const empresaSalasCount = document.getElementById("empresaSalasCount");
  const empresaBtnGerenciarSalas = document.getElementById("empresaBtnGerenciarSalas");
  const empresaBtnNovaSala = document.getElementById("empresaBtnNovaSala");
  const empresaSalasLista = document.getElementById("empresaSalasLista");
  const empresaLogoFile = document.getElementById("empresaLogoFile");
  const empresaLogoPreview = document.getElementById("empresaLogoPreview");
  const empresaResumo = document.getElementById("empresaResumo");
  const empresaResumoContent = document.getElementById("empresaResumo")?.querySelector(".empresa-resumo-content");
  const empresaBtnEditar = document.getElementById("empresaBtnEditar");

  if (!form || !btnSalvar) return;

  const orgIdForLink = getActiveOrg();
  const linkAgendaEl = document.getElementById("empresaLinkAgenda");
  if (linkAgendaEl && orgIdForLink) {
    const bookingUrl = `${window.location.origin}/agendar.html?org=${encodeURIComponent(orgIdForLink)}`;
    linkAgendaEl.value = bookingUrl;
    document.getElementById("empresaBtnCopiarAgenda")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(bookingUrl);
        try { localStorage.setItem(CHAVE_LINK_AGENDA_COPIADO, "1"); } catch (_) {}
        toast("Link copiado. Cole no Instagram ou WhatsApp.");
      } catch (_) {
        linkAgendaEl.select();
        toast("Selecione o link e copie.");
      }
    }, { signal });
    document.getElementById("empresaBtnWhatsAgenda")?.addEventListener("click", () => {
      const t = `Olá! Para agendar na clínica, use este link: ${bookingUrl}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, "_blank", "noopener");
    }, { signal });
  }

  const linkCadastroEl = document.getElementById("empresaLinkCadastro");
  if (linkCadastroEl && orgIdForLink) {
    const cadastroUrl = linkCadastro(window.location.origin, orgIdForLink);
    linkCadastroEl.value = cadastroUrl;
    document.getElementById("empresaBtnCopiarCadastro")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(cadastroUrl);
        toast("Link de cadastro copiado.");
      } catch (_) {
        linkCadastroEl.select();
        toast("Selecione o link e copie.");
      }
    }, { signal });
    document.getElementById("empresaBtnWhatsCadastro")?.addEventListener("click", () => {
      const t = textoWhatsCadastro(cadastroUrl, nome?.value?.trim() || "");
      window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, "_blank", "noopener");
    }, { signal });
  }

  function getProfileForResumo() {
    return {
      name: nome?.value?.trim() || "",
      cidade: cidade?.value?.trim() || "",
      estado: estado?.value?.trim() || "",
      logo_url: logoUrl?.value?.trim() || "",
      endereco: endereco?.value?.trim() || "",
      cep: empresaCep?.value?.trim() || "",
      complemento: empresaComplemento?.value?.trim() || "",
      cnpj: cnpj?.value?.trim() || "",
      telefone: telefone?.value?.trim() || "",
      menu_anamnese_visible: empresaMenuAnamnese?.checked ?? false,
      brinde_aniversario_habilitado: empresaBrindeAniversario?.checked ?? false,
      nota_fiscal_emitir_url: empresaNotaFiscalEmitirUrl?.value?.trim() || "",
      google_review_url: document.getElementById("empresaGoogleReviewUrl")?.value?.trim() || "",
      fidelidade_visitas: document.getElementById("empresaFidelidadeVisitas")?.value || 10
    };
  }

  function renderResumo(p) {
    if (!empresaResumoContent) return;
    const linha = (label, val) => val ? `<p class="empresa-resumo-line"><strong>${escapeHtml(label)}</strong> ${escapeHtml(val)}</p>` : "";
    empresaResumoContent.innerHTML = `
      <div class="empresa-resumo-card">
        <h3 class="empresa-resumo-card-title">Identidade</h3>
        ${p.logo_url ? `<div class="empresa-resumo-logo"><img src="${escapeHtml(p.logo_url)}" alt="Logo"></div>` : ""}
        ${linha("Nome", p.name)}
        ${linha("Cidade / Estado", [p.cidade, p.estado].filter(Boolean).join(" — "))}
        ${linha("Telefone", p.telefone)}
      </div>
      <div class="empresa-resumo-card">
        <h3 class="empresa-resumo-card-title">Endereço e dados fiscais</h3>
        ${linha("CEP", p.cep)}
        ${linha("Endereço", p.endereco)}
        ${linha("Complemento", p.complemento)}
        ${linha("CNPJ", p.cnpj)}
      </div>
      <div class="empresa-resumo-card">
        <h3 class="empresa-resumo-card-title">Preferências</h3>
        <p class="empresa-resumo-line"><strong>Anamnese no menu</strong> ${p.menu_anamnese_visible ? "Sim" : "Não"}</p>
        <p class="empresa-resumo-line"><strong>Brinde aniversário</strong> ${p.brinde_aniversario_habilitado ? "Sim" : "Não"}</p>
      </div>`;
  }

  function showResumo() {
    const p = getProfileForResumo();
    renderResumo(p);
    if (form) form.classList.add("hidden");
    if (empresaResumo) empresaResumo.classList.remove("hidden");
  }

  function showForm() {
    if (empresaResumo) empresaResumo.classList.add("hidden");
    if (form) form.classList.remove("hidden");
  }

  if (empresaBtnEditar) {
    empresaBtnEditar.addEventListener("click", () => showForm(), { signal });
  }

  let logoFile = null;
  /** Reduz o logo para no máximo 512 px (PNG, mantém fundo transparente). SVG vai como está. */
  async function prepararLogo(file) {
    if (logoEhVetor(file.type)) return file;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, falha) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = () => falha(new Error("Não foi possível abrir esta imagem. Tente PNG ou JPG."));
        i.src = url;
      });
      const { largura, altura } = tamanhoLogo(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = largura;
      canvas.height = altura;
      canvas.getContext("2d").drawImage(img, 0, 0, largura, altura);
      const blob = await new Promise((ok) => canvas.toBlob(ok, "image/png"));
      if (!blob) throw new Error("Não foi possível preparar o logo. Tente outra imagem.");
      return new File([blob], "logo.png", { type: "image/png" });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (empresaLogoFile && empresaLogoPreview) {
    empresaLogoFile.addEventListener("change", async () => {
      const original = empresaLogoFile.files?.[0] || null;
      logoFile = null;
      empresaLogoPreview.innerHTML = "";
      if (!original) return;
      if (original.size > LOGO_TAMANHO_MAXIMO) {
        toast("Imagem grande demais (máx. 8 MB). Escolha outra.");
        empresaLogoFile.value = "";
        return;
      }
      try {
        logoFile = await prepararLogo(original);
        const img = document.createElement("img");
        img.src = URL.createObjectURL(logoFile);
        img.alt = "Pré-visualização do logo";
        img.className = "empresa-logo-preview-img";
        const dica = document.createElement("p");
        dica.className = "empresa-logo-hint";
        dica.textContent = "Pronto. O logo vai junto quando você salvar.";
        empresaLogoPreview.append(img, dica);
      } catch (err) {
        toastErro(err, "Não foi possível abrir esta imagem.");
        empresaLogoFile.value = "";
      }
    }, { signal });
  }

  function maskTelefone(el) {
    if (!el) return;
    let v = el.value.replace(/\D/g, "");
    if (v.length > 11) v = v.slice(0, 11);
    if (v.length <= 2) {
      el.value = v.length ? "(" + v : "";
      return;
    }
    v = "(" + v.slice(0, 2) + ") " + v.slice(2);
    if (v.length > 10) v = v.slice(0, 10) + "-" + v.slice(10);
    el.value = v;
  }
  function maskCnpj(el) {
    if (!el) return;
    let v = el.value.replace(/\D/g, "");
    if (v.length > 14) v = v.slice(0, 14);
    v = v.replace(/^(\d{2})(\d)/, "$1.$2").replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1/$2").replace(/(\d{4})(\d)/, "$1-$2");
    el.value = v;
  }
  if (telefone) {
    telefone.addEventListener("input", () => maskTelefone(telefone), { signal });
    telefone.addEventListener("blur", () => maskTelefone(telefone), { signal });
  }
  if (cnpj) {
    cnpj.addEventListener("input", () => maskCnpj(cnpj), { signal });
    cnpj.addEventListener("blur", () => maskCnpj(cnpj), { signal });
  }

  async function executarBuscaCep(overwrite = false, showToasts = true) {
    const raw = empresaCep?.value?.replace(/\D/g, "") || "";
    if (raw.length !== 8) {
      if (showToasts) toast("Informe um CEP válido (8 dígitos).");
      return;
    }
    try {
      if (showToasts) toast("Buscando CEP…");
      const result = await buscarCep(raw);
      if (!result) {
        if (showToasts) toast("CEP não encontrado.");
        return;
      }
      fillAddressFields(result, { cidade, estado, endereco }, overwrite);
      if (showToasts) toast("Endereço preenchido.");
    } catch (_) {
      if (showToasts) toast("Erro ao buscar CEP. Tente novamente.");
    }
  }

  if (empresaCep) {
    empresaCep.addEventListener("input", () => maskCepInput(empresaCep), { signal });
    empresaCep.addEventListener("blur", () => maskCepInput(empresaCep), { signal });
    empresaCep.addEventListener("blur", () => executarBuscaCep(false, false), { signal });
  }
  const empresaCepBuscar = document.getElementById("empresaCepBuscar");
  if (empresaCepBuscar) {
    empresaCepBuscar.addEventListener("click", () => executarBuscaCep(true, true), { signal });
  }

  const empresaMenuAnamnese = document.getElementById("empresaMenuAnamnese");
  const empresaBrindeAniversario = document.getElementById("empresaBrindeAniversario");
  const empresaNotaFiscalEmitirUrl = document.getElementById("empresaNotaFiscalEmitirUrl");

  try {
    const profile = await getOrganizationProfile();
    if (nome) nome.value = profile.name || "";
    if (cidade) cidade.value = profile.cidade || "";
    if (estado) estado.value = profile.estado || "";
    if (logoUrl) logoUrl.value = profile.logo_url || "";
    if (endereco) endereco.value = profile.endereco || "";
    if (empresaCep) empresaCep.value = profile.cep || "";
    if (empresaComplemento) empresaComplemento.value = profile.complemento || "";
    if (cnpj) { cnpj.value = profile.cnpj || ""; maskCnpj(cnpj); }
    if (telefone) { telefone.value = profile.telefone || ""; maskTelefone(telefone); }
    if (empresaMenuAnamnese) empresaMenuAnamnese.checked = !!profile.menu_anamnese_visible;
    if (empresaBrindeAniversario) empresaBrindeAniversario.checked = !!profile.brinde_aniversario_habilitado;
    if (empresaNotaFiscalEmitirUrl) empresaNotaFiscalEmitirUrl.value = profile.nota_fiscal_emitir_url || "";
    const empresaGoogleReviewUrl = document.getElementById("empresaGoogleReviewUrl");
    const empresaFidelidadeVisitas = document.getElementById("empresaFidelidadeVisitas");
    if (empresaGoogleReviewUrl) empresaGoogleReviewUrl.value = profile.google_review_url || "";
    if (empresaFidelidadeVisitas) empresaFidelidadeVisitas.value = profile.fidelidade_visitas || 10;
    if (profile.logo_url && empresaLogoPreview) {
      empresaLogoPreview.innerHTML = `<img src="${escapeHtml(profile.logo_url)}" alt="Logo atual" class="empresa-logo-preview-img">`;
    }
    if (secao === "clinica" && profile.name && profile.name.trim()) {
      showResumo();
    } else {
      showForm();
    }
  } catch (e) {
    console.error("[EMPRESA] erro carregar", e);
    toast("Erro ao carregar cadastro da empresa");
    showForm();
  }

  async function refreshSalasCount() {
    try {
      const salas = await listSalas(true);
      if (empresaSalasCount) empresaSalasCount.textContent = `Salas: ${salas.length} cadastrada(s)`;
      if (empresaSalasLista) {
        empresaSalasLista.innerHTML = salas.length === 0
          ? vazioHtml({ icone: "agenda", titulo: t("Nenhuma sala cadastrada"), texto: t("Com as salas, a agenda não marca duas pessoas no mesmo lugar ao mesmo tempo."), acao: { rotulo: t("Cadastrar primeira sala"), alvo: "empresaBtnNovaSala" }, compacto: true })
          : salas.map((s) => {
              const tipos = Array.isArray(s.procedimento_tipos) ? s.procedimento_tipos : [];
              const labelTipo = (t) => TIPOS_PROCEDIMENTO.find((x) => x.value === t)?.label || t;
              const chips = tipos.length ? tipos.map((t) => `<span class="empresa-sala-chip">${escapeHtml(labelTipo(t))}</span>`).join("") : "<span class=\"empresa-sala-chip empresa-sala-chip-empty\">Nenhum tipo</span>";
              const ativa = s.ativa !== false;
              const cardClass = ativa ? "empresa-sala-card" : "empresa-sala-card empresa-sala-card-inativa";
              const botoes = ativa
                ? `<button type="button" class="empresa-sala-btn-editar btn-edit-sala" data-id="${escapeHtml(s.id)}" title="Editar esta sala">Editar</button>
                   <button type="button" class="empresa-sala-btn-excluir btn-excluir-sala" data-id="${escapeHtml(s.id)}" data-nome="${escapeHtml(s.nome || "Sala")}" title="Excluir esta sala">Excluir</button>`
                : `<span class="empresa-sala-badge-inativa">Excluída</span>
                   <button type="button" class="empresa-sala-btn-reativar btn-reativar-sala" data-id="${escapeHtml(s.id)}" title="Reativar esta sala">Reativar</button>`;
              return `<div class="${cardClass}" data-id="${escapeHtml(s.id)}">
                <div class="empresa-sala-card-body">
                  <h4 class="empresa-sala-card-nome">${escapeHtml(s.nome || "Sala")}</h4>
                  <p class="empresa-sala-card-tipos-label">Procedimentos:</p>
                  <div class="empresa-sala-chips">${chips}</div>
                </div>
                <div class="empresa-sala-card-actions">${botoes}</div>
              </div>`;
            }).join("");
        empresaSalasLista.querySelectorAll(".btn-edit-sala").forEach((btn) => {
          btn.addEventListener("click", () => openSalaModal(btn.dataset.id));
        });
        empresaSalasLista.querySelectorAll(".btn-excluir-sala").forEach((btn) => {
          btn.addEventListener("click", () => {
            const id = btn.dataset.id;
            const nome = btn.dataset.nome || "esta sala";
            openConfirmModal(
              "Excluir sala?",
              `A sala "${nome}" deixará de aparecer na agenda. Você pode reativá-la depois. Deseja excluir?`,
              async () => {
                try {
                  await desativarSala(id);
                  toast("Sala excluída. Ela não aparecerá mais na agenda.");
                  await refreshSalasCount();
                } catch (e) {
                  toastErro(e, "Erro ao excluir sala");
                }
              }
            );
          });
        });
        empresaSalasLista.querySelectorAll(".btn-reativar-sala").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const id = btn.dataset.id;
            try {
              await updateSala(id, { ativa: true });
              toast("Sala reativada.");
              await refreshSalasCount();
            } catch (e) {
              toastErro(e, "Erro ao reativar sala");
            }
          });
        });
      }
      return true;
    } catch (e) {
      console.warn("[EMPRESA] listSalas", e);
      if (empresaSalasCount) empresaSalasCount.textContent = "Salas: erro ao carregar";
      if (empresaSalasLista) {
        empresaSalasLista.innerHTML = "<p class=\"empresa-salas-error\">Não foi possível carregar as salas agora. Tente de novo em instantes; se continuar, fale com o suporte. Você pode cadastrar uma sala em \"+ Nova sala\" acima.</p>";
      }
      toast("Erro ao carregar salas. Verifique o console.");
      return false;
    }
  }
  if (secao === "clinica") await refreshSalasCount();

  if (empresaBtnNovaSala) {
    empresaBtnNovaSala.addEventListener("click", () => openSalaModal(), { signal });
  }
  if (empresaBtnGerenciarSalas) {
    empresaBtnGerenciarSalas.addEventListener("click", () => {
      refreshSalasCount();
      if (empresaSalasLista) empresaSalasLista.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, { signal });
  }

  function openSalaModal(salaId = null) {
    const isEdit = !!salaId;
    const checkboxesHtml = TIPOS_PROCEDIMENTO.map((t) => `
      <label class="sala-tipo-chip">
        <input type="checkbox" name="salaTipo" value="${escapeHtml(t.value)}">
        <span class="sala-tipo-chip-label">${escapeHtml(t.label)}</span>
      </label>`).join("");
    openModal(
      isEdit ? "Editar sala" : "Nova sala",
      `
      <label>Nome da sala/cabine</label>
      <input type="text" id="salaNome" placeholder="Ex.: Sala 1, Cabine Facial" required>
      <label>Descrição (opcional)</label>
      <input type="text" id="salaDescricao" placeholder="Ex.: Equipamento X">
      <p class="sala-tipos-label">Que tipos de procedimento esta sala atende?</p>
      <p class="sala-tipos-sublabel">Marque todos que se aplicam. Na agenda só aparecem salas compatíveis com o procedimento.</p>
      <div class="sala-tipos-grid">${checkboxesHtml}</div>
      `,
      async () => {
        const nomeEl = document.getElementById("salaNome");
        const descEl = document.getElementById("salaDescricao");
        const checked = Array.from(document.querySelectorAll("input[name=salaTipo]:checked")).map((c) => c.value);
        if (!nomeEl?.value?.trim()) {
          toast("Nome da sala é obrigatório");
          return;
        }
        try {
          if (isEdit) {
            await updateSala(salaId, { nome: nomeEl.value.trim(), descricao: descEl?.value?.trim() || null, procedimento_tipos: checked });
            toast("Sala atualizada.");
          } else {
            await createSala({ nome: nomeEl.value.trim(), descricao: descEl?.value?.trim() || null, procedimento_tipos: checked });
            toast("Sala cadastrada.");
          }
          closeModal();
          await refreshSalasCount();
        } catch (e) {
          toastErro(e, "Erro ao salvar sala");
        }
      }
    );
    if (isEdit) {
      (async () => {
        const salas = await listSalas(true);
        const s = salas.find((x) => x.id === salaId);
        if (s) {
          const nomeEl = document.getElementById("salaNome");
          const descEl = document.getElementById("salaDescricao");
          if (nomeEl) nomeEl.value = s.nome || "";
          if (descEl) descEl.value = s.descricao || "";
          const tipos = s.procedimento_tipos || [];
          document.querySelectorAll("input[name=salaTipo]").forEach((cb) => {
            cb.checked = tipos.includes(cb.value);
          });
        }
      })();
    }
  }

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!btnSalvar) return;
    btnSalvar.disabled = true;
    btnSalvar.textContent = "Salvando…";
    try {
      // Se houver um arquivo de logo selecionado, faz upload antes de salvar o perfil (o logo é de Minha clínica)
      if (secao === "clinica" && logoFile) {
        try {
          const publicUrl = await uploadOrgLogo(logoFile);
          if (publicUrl && logoUrl) {
            logoUrl.value = publicUrl;
          }
          logoFile = null;
        } catch (errUpload) {
          console.warn("[EMPRESA] Upload logo falhou", errUpload);
          toast("Não foi possível enviar o logo. Os outros dados serão salvos; tente o logo de novo.");
        }
      }

      const menuAnamnese = empresaMenuAnamnese?.checked ?? false;
      const brindeAniversario = empresaBrindeAniversario?.checked ?? false;
      const valores = {
        name: nome?.value?.trim(),
        cidade: cidade?.value?.trim(),
        estado: estado?.value?.trim(),
        logo_url: logoUrl?.value?.trim(),
        endereco: endereco?.value?.trim(),
        cep: empresaCep?.value?.trim() || null,
        complemento: empresaComplemento?.value?.trim() || null,
        cnpj: cnpj?.value?.trim(),
        telefone: telefone?.value?.trim(),
        menu_anamnese_visible: menuAnamnese,
        brinde_aniversario_habilitado: brindeAniversario,
        nota_fiscal_emitir_url: empresaNotaFiscalEmitirUrl?.value?.trim() || null,
        google_review_url: document.getElementById("empresaGoogleReviewUrl")?.value?.trim() || "",
        fidelidade_visitas: document.getElementById("empresaFidelidadeVisitas")?.value || 10
      };
      // Só o que esta página mostra: o que fica nas outras páginas não é tocado.
      await updateOrganizationProfile(payloadDaSecao(secao, valores));
      toast("Salvo.");
      if (secao === "clinica") {
        const menuWrap = document.getElementById("menuWrapAnamnese");
        if (menuWrap) menuWrap.classList.toggle("menu-item-hidden", !menuAnamnese);
      }
      btnSalvar.textContent = "Salvar";
      if (secao === "clinica") showResumo();
    } catch (err) {
      console.error("[EMPRESA] erro salvar", err);
      toastErro(err, "Erro ao salvar");
      btnSalvar.textContent = "Salvar";
    } finally {
      btnSalvar.disabled = false;
    }
  }, { signal });

  if (secao === "assinatura") montarAssinatura(document.getElementById("empresaAssinatura"));
  if (secao === "idioma") montarRegiao(document.getElementById("empresaRegiao"));
  // WhatsApp da Meta (+55), Pix e nota fiscal pelo Asaas: só para clínica no Brasil.
  if (secao === "whatsapp" && recursoDisponivel("whatsapp_cloud")) {
    bindIntegracoes(orgId, signal);
    montarWhatsappClinica(document.getElementById("empresaWhatsappClinica"));
  }
  if (secao === "pagamentos" && recursoDisponivel("asaas")) montarPagamentoConta(document.getElementById("empresaPagamentoConta"));
  // Clube de assinatura cobra pelo Asaas: só para clínica no Brasil.
  if (secao === "fidelizar" && recursoDisponivel("asaas")) montarClube(document.getElementById("empresaClube"));
  // Avaliação no Google e indicação valem em qualquer país.
  if (secao === "fidelizar") montarAvaliacoesIndicacao(document.getElementById("empresaAvaliacoes"));
}

function linhaStatus(ok, sim, nao) {
  return ok ? sim : nao;
}

async function bindIntegracoes(orgId, signal) {
  const statusEl = document.getElementById("empresaIntegracoesStatus");
  const btnStatus = document.getElementById("empresaBtnStatusIntegracoes");
  const btnRun = document.getElementById("empresaBtnLembretesAgora");
  if (!statusEl) return;

  async function refreshStatus() {
    statusEl.textContent = "Checando o servidor…";
    try {
      const res = await apiFetch("/api/integracoes-status");
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        statusEl.textContent = json.error || "O servidor não respondeu. Tente de novo em instantes; se continuar, confira as variáveis de ambiente na Vercel.";
        return;
      }
      statusEl.innerHTML = [
        linhaStatus(json.supabase_admin, "Servidor: ok.", "Servidor: falta configurar. Fale com o suporte."),
        linhaStatus(json.cron_secret, "Lembrete diário (~8h): ligado.", "Lembrete diário: falta configurar. Fale com o suporte."),
        linhaStatus(json.whatsapp, "WhatsApp Cloud API: ligado.", "WhatsApp API: desligado (ainda abre o app no celular)."),
        linhaStatus(json.resend, "E-mail Resend: ligado.", "E-mail automático: desligado."),
      ].join(" ");
    } catch (_) {
      statusEl.textContent = "Não alcançou a API. Confira se o app está no ar.";
    }
  }

  btnStatus?.addEventListener("click", refreshStatus, { signal });
  btnRun?.addEventListener("click", async () => {
    btnRun.disabled = true;
    try {
      const res = await apiFetch(`/api/lembretes-auto?org=${encodeURIComponent(orgId)}`, {
        method: "POST",
        json: { org: orgId },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(json.error || "Não enviou. Confira as variáveis na Vercel.");
        return;
      }
      toast(`Lembretes: ${json.sent || 0} enviado(s) de ${json.scanned || 0} agendamento(s) hoje/amanhã.`);
    } catch (_) {
      toast("Falha de rede ao disparar lembretes.");
    } finally {
      btnRun.disabled = false;
    }
  }, { signal });

  await refreshStatus();
}

function escapeHtml(s) {
  if (s == null) return "";
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}
