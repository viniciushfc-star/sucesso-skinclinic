import { avisoConfiguracao } from "../core/errors.js";
import { carregandoHtml, vazioHtml, semResultadoHtml } from "../ui/estados.js";
import { t } from "../i18n/index.js";
import {
  getClientes,
  getClientById,
  createClient,
  getClientByCpf,
  uploadClientPhoto,
  updateClient,
  createClientPortalSession,
  CLIENT_STATES,
} from "../services/clientes.service.js";
import { getActiveOrg } from "../core/org.js";
import { audit } from "../services/audit.service.js";
import { checkPermission } from "../core/permissions.js";
import { openModal, closeModal, confirmar } from "../ui/modal.js";
import { abrirConvite } from "../ui/convite-profissional.js";
import { toast, toastErro } from "../ui/toast.js";
import { navigate } from "../core/spa.js";
import { irParaImportacaoComPrevia } from "../utils/import-ritmo.js";
import { listOrcamentosForSearch } from "../services/orcamentos.service.js";
import { parseClientesBusca, relacaoComercialLabel } from "../utils/cliente-relacao.js";
import { brl, statusOrcamentoLabel, totalOrcamento } from "../utils/orcamento.js";
import {
  htmlEnderecoCliente,
  bindEnderecoCliente,
  readEnderecoCliente,
  htmlFotoCadastro,
  htmlClientAvatar,
  captureIds,
  wireFotoCadastro,
  photoFileFromCadastro,
} from "../utils/cliente-cadastro.js";
import { bindCpfMask, bindPhoneMask } from "../utils/input-masks.js";
import { cadastroNovoNaoVisto, linkCadastro, textoWhatsCadastro } from "../utils/cadastro-publico.js";
import {
  htmlCheckLinkPortalCadastro,
  querLinkPortalNoCadastro,
  mostrarLinkPortalCadastro,
} from "../utils/portal-link-cadastro.js";
import { data as fmtData } from "../utils/formato.js";
import { recursoDisponivel } from "../core/regiao.js";
import { opcoesOrigemHtml, origemDoCampo } from "../utils/origem-valor.js";

let ultimaBuscaAbreOrcamento = false;

let clientes = [];
let canEdit = false;
/** Stream da câmera (controlado pela view para fechar ao salvar/cancelar) */
let fotoCadastroState = { stream: null, blob: null, dataUrl: null };
let fotoCadastroIds = captureIds("client");
let fotoCadastroWire = null;

export async function init() {
  canEdit = (await Promise.all([
    checkPermission("clientes:manage"),
    checkPermission("clientes:edit"),
  ])).some(Boolean);
  // Vindo do aviso do sino: já abre a lista só com os pré-cadastros.
  const filtroDoAviso = sessionStorage.getItem("clientesFiltroEstado");
  if (filtroDoAviso) {
    sessionStorage.removeItem("clientesFiltroEstado");
    const f = document.getElementById("clientesFilterState");
    if (f) f.value = filtroDoAviso;
  }
  await loadClientes();
  bindUI();
  // "+ Nova paciente" da barra do celular: abre o cadastro já ao chegar.
  if (sessionStorage.getItem("clientesAbrirNovo") === "1") {
    sessionStorage.removeItem("clientesAbrirNovo");
    if (canEdit) openCreateModal();
  }
}

/** Link para quem ainda não é paciente se cadastrar sozinha (o mesmo de Configurações). */
function bindLinkCadastroClientes() {
  const btn = document.getElementById("btnLinkCadastroClientes");
  const painel = document.getElementById("clientesLinkCadastro");
  const input = document.getElementById("clientesLinkCadastroUrl");
  const orgId = getActiveOrg();
  if (!btn || !painel || !input || !orgId) return;
  const url = linkCadastro(window.location.origin, orgId);
  input.value = url;
  btn.onclick = () => {
    const abrir = painel.classList.contains("hidden");
    painel.classList.toggle("hidden", !abrir);
    btn.setAttribute("aria-expanded", abrir ? "true" : "false");
  };
  document.getElementById("btnCopiarCadastroClientes").onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast("Link de cadastro copiado.");
    } catch (_) {
      input.select();
      toast("Selecione o link e copie.");
    }
  };
  document.getElementById("btnWhatsCadastroClientes").onclick = () => {
    const clinica = document.getElementById("mainHeaderTitle")?.textContent?.trim() || "";
    const t = textoWhatsCadastro(url, clinica);
    window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, "_blank", "noopener");
  };
}

function bindImportClientes() {
  // Um botão só: "Importar pacientes" abre a importação com prévia (planilha, CSV ou colar células).
  document.getElementById("btnTragaLista")?.addEventListener("click", () => {
    irParaImportacaoComPrevia("clientes", navigate);
  });
}

/* =========================
   LOAD
========================= */

async function loadClientes() {
  const rawSearch = document.getElementById("clientesSearch")?.value?.trim() || "";
  const parsed = parseClientesBusca(rawSearch);
  const state = document.getElementById("clientesFilterState")?.value || "";
  const relacaoFiltro = document.getElementById("clientesFilterRelacao")?.value || (!parsed.abrirOrcamento ? parsed.relacao : "") || "";
  ultimaBuscaAbreOrcamento = parsed.abrirOrcamento;

  try {
    clientes = await getClientes({
      search: parsed.texto || undefined,
      state: state || undefined,
      relacao_comercial: relacaoFiltro || undefined,
      limit: 250,
    });
    renderClientes();
    renderAvisoPreCadastro(!rawSearch && !state && !relacaoFiltro);
    await renderBuscaOrcamentos(parsed);
  } catch (err) {
    console.error("[Clientes] loadClientes falhou:", err);
    clientes = [];
    renderClientes();
    const msg = err?.message || err?.error_description || String(err);
    toast(msg.includes("app.org_id") ? avisoConfiguracao("Pacientes: falta supabase-rls-clients-fix.sql. " + msg) : "Não foi possível carregar os pacientes. Tente de novo.");
  }
}

/* =========================
   RENDER
========================= */

function stateLabel(stateOrStatus) {
  if (!stateOrStatus) return "—";
  return CLIENT_STATES[stateOrStatus] || (stateOrStatus === "active" ? "Em acompanhamento" : stateOrStatus === "archived" ? "Arquivado" : stateOrStatus);
}

/** Aviso de pré-cadastros (vindos do link) esperando a clínica aprovar. Só na lista sem filtro. */
function renderAvisoPreCadastro(semFiltro) {
  const el = document.getElementById("clientesPreCadastroAviso");
  if (!el) return;
  const n = semFiltro ? clientes.filter((c) => c.state === "pre_cadastro").length : 0;
  const novos = clientes.filter(cadastroNovoNaoVisto).length;
  if (!n) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  el.classList.remove("hidden");
  el.innerHTML = `<p class="view-hint"><strong>${n} pré-cadastro(s)</strong> esperando aprovação${novos ? ` (${novos} que ninguém abriu ainda, com o selo <span class="clientes-badge-novo">Novo</span>)` : ""}. Abra a ficha, confira os dados e toque em <strong>Aprovar cadastro</strong>.
    <button type="button" class="btn-secondary btn-sm" id="btnVerPreCadastros">Ver pré-cadastros</button></p>`;
  document.getElementById("btnVerPreCadastros")?.addEventListener("click", () => {
    const f = document.getElementById("clientesFilterState");
    if (f) f.value = "pre_cadastro";
    loadClientes();
  });
}

function renderClientes() {
  const tbody = document.getElementById("listaClientes");
  const emptyEl = document.getElementById("clientesEmpty");
  if (!tbody) return;

  if (!clientes.length) {
    tbody.innerHTML = "";
    if (emptyEl) {
      emptyEl.classList.remove("hidden");
      const termo = document.getElementById("clientesSearch")?.value?.trim() || "";
      const filtrando = !!(termo
        || document.getElementById("clientesFilterState")?.value
        || document.getElementById("clientesFilterRelacao")?.value);
      // Telefone digitado vai para o campo Telefone do cadastro; o resto vira o nome.
      const ehTelefone = /^[\d\s()+-]{8,}$/.test(termo);
      emptyEl.innerHTML = filtrando
        ? semResultadoHtml({
          termo,
          texto: termo ? t("Confira o nome ou o telefone. Se ela ainda não tem cadastro, cadastre agora.") : undefined,
          // Só o que está preenchido, para recarregar a lista uma vez só.
          limpar: ["clientesSearch", "clientesFilterState", "clientesFilterRelacao"].filter((id) => document.getElementById(id)?.value),
          rotuloLimpar: t("Limpar busca e filtros"),
          cadastrar: canEdit ? { alvo: "btnNovoCliente", campo: ehTelefone ? "phone" : "name" } : null,
        })
        : vazioHtml({ icone: "pessoa", titulo: "Cadastre sua primeira paciente", texto: "Com o cadastro você agenda, faz a ficha e envia o portal.", acao: { rotulo: "Novo paciente", alvo: "btnNovoCliente" } });
    }
    return;
  }

  if (emptyEl) emptyEl.classList.add("hidden");

  tbody.innerHTML = clientes
    .map(
      (c) => {
        const wa = waMeHref(c.phone);
        const novo = cadastroNovoNaoVisto(c);
        return `
    <tr class="clientes-row${novo ? " clientes-row--novo" : ""}" data-id="${c.id}" role="button" tabindex="0">
      <td class="clientes-td-nome">
        <div class="clientes-row-name">
          ${htmlClientAvatar(c.avatar_url, c.name)}
          <strong>${escapeHtml(c.name || "")}</strong>
          ${novo ? '<span class="clientes-badge-novo" title="Chegou pelo link e ninguém abriu ainda">Novo</span>' : ""}
        </div>
      </td>
      <td class="clientes-td-relacao"><span class="clientes-relacao clientes-relacao-${escapeHtml(c.relacao_comercial || "none")}">${escapeHtml(relacaoComercialLabel(c.relacao_comercial))}</span></td>
      <td class="clientes-td-estado"><span class="clientes-state clientes-state-${(c.state || c.status || "").replace("_", "-")}">${stateLabel(c.state || c.status)}</span></td>
      <td class="clientes-td-contato">${escapeHtml(c.phone || c.email || "—")}</td>
      <td class="clientes-td-desde">${formatDate(c.created_at)}</td>
      <td class="clientes-col-acoes">
        <div class="clientes-row-acoes">
          <button type="button" class="btn-link clientes-acao-ver" data-id="${c.id}">Ver</button>
          <button type="button" class="btn-link clientes-acao-agendar" data-id="${c.id}">Agendar</button>
          ${wa ? `<a class="btn-link clientes-acao-wa" href="${escapeHtml(wa)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : `<span class="clientes-acao-wa clientes-acao-wa--off" title="Sem telefone">WhatsApp</span>`}
          ${canEdit ? `<button type="button" class="btn-link btn-editar-cliente" data-id="${c.id}">Editar</button>` : ""}
        </div>
      </td>
    </tr>
  `;
      }
    )
    .join("");

  bindEditEvents();
}

function escapeHtml(s) {
  if (!s) return "";
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

function formatDate(iso) {
  if (!iso) return "—";
  try {
    return fmtData(new Date(iso));
  } catch {
    return "—";
  }
}

/* =========================
   UI BINDINGS
========================= */

function bindUI() {
  const btnNovo = document.getElementById("btnNovoCliente");
  if (btnNovo) btnNovo.addEventListener("click", openCreateModal);

  const searchEl = document.getElementById("clientesSearch");
  if (searchEl) {
    searchEl.addEventListener("input", debounce(loadClientes, 300));
    searchEl.addEventListener("keydown", (e) => e.key === "Enter" && loadClientes());
  }

  const filterRelacao = document.getElementById("clientesFilterRelacao");
  if (filterRelacao) filterRelacao.addEventListener("change", loadClientes);

  const filterState = document.getElementById("clientesFilterState");
  if (filterState) filterState.addEventListener("change", loadClientes);

  bindImportClientes();
  bindLinkCadastroClientes();

  const btnModelo = document.getElementById("btnModeloClientes");
  if (btnModelo) {
    btnModelo.onclick = (e) => {
      e.preventDefault();
      const headers = getTemplateHeaders("clientes");
      const line = headers.join(";");
      const blob = new Blob([line + "\n"], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "modelo_clientes.csv";
      a.click();
      toast("Modelo baixado!");
    };
  }
}

function waMeHref(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  if (d.length < 10) return "";
  const n = d.startsWith("55") ? d : `55${d}`;
  return `https://wa.me/${n}`;
}

function bindEditEvents() {
  document.querySelectorAll(".clientes-row").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest(".clientes-row-acoes")) return;
      openPerfil(row.dataset.id);
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openPerfil(row.dataset.id);
      }
    });
  });
  document.querySelectorAll(".clientes-acao-ver").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPerfil(btn.dataset.id);
    });
  });
  document.querySelectorAll(".clientes-acao-agendar").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!btn.dataset.id) return;
      sessionStorage.setItem("agendaPrefillClientId", btn.dataset.id);
      navigate("agenda");
      toast("Escolha o horário: a pessoa já vem selecionada.");
    });
  });
  document.querySelectorAll(".clientes-acao-wa").forEach((el) => {
    el.addEventListener("click", (e) => e.stopPropagation());
  });
  document.querySelectorAll(".btn-editar-cliente").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = btn.dataset.id;
      if (!id) return;
      sessionStorage.setItem("clientePerfilId", id);
      sessionStorage.setItem("clientePerfilOpenEdit", "1");
      navigate("cliente-perfil");
    });
  });
}

function openPerfil(clientId, tab) {
  if (!clientId) return;
  sessionStorage.setItem("clientePerfilId", clientId);
  if (tab) sessionStorage.setItem("clientePerfilOpenTab", tab);
  else if (ultimaBuscaAbreOrcamento) sessionStorage.setItem("clientePerfilOpenTab", "orcamentos");
  navigate("cliente-perfil");
}

async function renderBuscaOrcamentos(parsed) {
  const box = document.getElementById("clientesBuscaOrcamentos");
  if (!box) return;
  if (!parsed?.abrirOrcamento) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  try {
    let rows = await listOrcamentosForSearch({ search: parsed.texto, limit: 40 });
    const byId = Object.fromEntries((clientes || []).map((c) => [c.id, c]));
    const missing = [...new Set(rows.map((r) => r.client_id).filter((id) => id && !byId[id]))];
    for (const id of missing.slice(0, 20)) {
      try {
        const c = await getClientById(id);
        byId[c.id] = c;
      } catch {
        /* ignore */
      }
    }
    if (parsed.texto) {
      const t = parsed.texto.toLowerCase();
      rows = rows.filter((r) => {
        const nome = String(byId[r.client_id]?.name || "").toLowerCase();
        return nome.includes(t) || (Array.isArray(r.items) && r.items.some((it) => String(it?.name || "").toLowerCase().includes(t)));
      });
    }
    if (!rows.length) {
      box.classList.remove("hidden");
      box.innerHTML = `<p class="clientes-busca-orcamentos-empty">Nenhum orçamento bate com essa busca. Cadastros abaixo seguem o filtro.</p>`;
      return;
    }
    box.classList.remove("hidden");
    box.innerHTML = `<p class="clientes-busca-orcamentos-title">Orçamentos — clique para abrir</p>
      <ul class="clientes-busca-orcamentos-list">
        ${rows.slice(0, 12).map((o) => {
          const nome = escapeHtml(byId[o.client_id]?.name || "Cliente");
          const itens = (Array.isArray(o.items) ? o.items : []).map((it) => it.name).filter(Boolean).slice(0, 2).join(", ");
          return `<li>
            <button type="button" class="clientes-busca-orcamento-btn" data-client="${escapeHtml(o.client_id)}" data-orcamento="${escapeHtml(o.id)}">
              <strong>${nome}</strong>
              <span>${escapeHtml(statusOrcamentoLabel(o.status))} · ${brl(totalOrcamento(o.items))}</span>
              <span>${escapeHtml(itens || "—")}</span>
            </button>
          </li>`;
        }).join("")}
      </ul>`;
    box.querySelectorAll(".clientes-busca-orcamento-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        sessionStorage.setItem("clientePerfilOrcamentoId", btn.dataset.orcamento || "");
        openPerfil(btn.dataset.client, "orcamentos");
      });
    });
  } catch {
    box.classList.add("hidden");
  }
}

function debounce(fn, ms) {
  let t;
  return () => {
    clearTimeout(t);
    t = setTimeout(fn, ms);
  };
}

/** Converte data URL (base64) em Blob — versão síncrona para usar no momento da captura. */
function dataUrlToBlobSync(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const i = dataUrl.indexOf(",");
  if (i === -1) return null;
  const base64 = dataUrl.slice(i + 1);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j);
    return new Blob([bytes], { type: "image/jpeg" });
  } catch (e) {
    return null;
  }
}

/** Converte data URL (base64) em Blob — versão assíncrona (Promise). */
function dataUrlToBlob(dataUrl) {
  return Promise.resolve(dataUrlToBlobSync(dataUrl));
}

/* =========================
   MODAL: ADICIONAR CLIENTE
========================= */

/** Encerra o hardware: para cada track do MediaStream (limpa trilhos). Fechar o vídeo não desliga o LED da câmera. */
function fecharCamera() {
  fotoCadastroWire?.fechar?.();
  fotoCadastroState.stream = null;
}

function openCreateModal() {
  fotoCadastroState = { stream: null, blob: null, dataUrl: null };
  fotoCadastroIds = captureIds("client");

  openModal(
    "Adicionar cliente",
    `
    <p class="form-hint hidden" id="novoProfCompra">É profissional e compra produtos da clínica? <button type="button" class="btn-secondary btn-sm">Convidar pelo celular</button></p>
    ${htmlFotoCadastro(fotoCadastroIds)}
    <label>Nome completo <span class="required">*</span></label>
    <input id="name" required placeholder="Nome completo">
    ${recursoDisponivel("cpf") ? `<label class="field-label" for="cpf">CPF (evita duplicado)</label>
    <input id="cpf" type="text" placeholder="000.000.000-00" maxlength="14" inputmode="numeric" autocomplete="off">` : ""}
    <p id="cpfDuplicateWarning" class="form-warning hidden" role="alert"></p>
    <label class="field-label" for="phone">Telefone</label>
    <input id="phone" type="tel" placeholder="(00) 00000-0000" maxlength="15" inputmode="tel">
    <label>E-mail</label>
    <input id="email" type="email" placeholder="email@exemplo.com">
    <p class="form-hint">Informe pelo menos telefone ou e-mail.</p>
    ${htmlEnderecoCliente("client")}
    <label>Data de nascimento</label>
    <input id="birth_date" type="date">
    <label>Sexo</label>
    <select id="sex">
      <option value="">—</option>
      <option value="F">Feminino</option>
      <option value="M">Masculino</option>
      <option value="Outro">Outro</option>
    </select>
    <label>Observações iniciais</label>
    <textarea id="notes" rows="2" placeholder="Opcional"></textarea>
    <label for="origemCliente">Como conheceu a clínica?</label>
    <select id="origemCliente">${opcoesOrigemHtml("")}</select>
    <label>Relação comercial</label>
    <select id="relacaoComercial">
      <option value="">Não definido</option>
      <option value="orcamento">Só orçamento</option>
      <option value="comprou">Comprou</option>
      <option value="revenda">Revenda da clínica</option>
    </select>
    <label>Estado inicial</label>
    <select id="state">
      <option value="em_acompanhamento">Em acompanhamento</option>
      <option value="pre_cadastro">Pré-cadastro</option>
    </select>
    <label class="form-check"><input type="checkbox" id="agendarAposCadastro"> Após salvar, abrir a agenda com esta pessoa</label>
    ${htmlCheckLinkPortalCadastro()}
  `,
    createCliente,
    fecharCamera
  );
  const profCompra = document.getElementById("novoProfCompra");
  checkPermission("pedidos:cadastro").then((pode) => profCompra?.classList.toggle("hidden", !pode)).catch(() => {});
  profCompra?.querySelector("button").addEventListener("click", () => {
    const telefone = document.getElementById("phone").value;
    closeModal(); // desliga a câmera, se estiver aberta
    abrirConvite({ telefone });
  });
  const cpfInput = document.getElementById("cpf");
  const cpfWarning = document.getElementById("cpfDuplicateWarning");
  bindCpfMask(cpfInput);
  bindPhoneMask(document.getElementById("phone"));
  if (cpfInput) {
    cpfInput.addEventListener("input", () => {
      if (cpfWarning) {
        cpfWarning.classList.add("hidden");
        cpfWarning.textContent = "";
      }
    });
    cpfInput.addEventListener("blur", async () => {
      const raw = cpfInput.value.replace(/\D/g, "");
      if (raw.length !== 11 || !cpfWarning) return;
      try {
        const existing = await getClientByCpf(raw);
        if (existing) {
          cpfWarning.textContent = "Já existe um cliente com este CPF: " + (existing.name || "cliente cadastrado") + ". Evite cadastrar de novo.";
          cpfWarning.classList.remove("hidden");
        } else {
          cpfWarning.classList.add("hidden");
          cpfWarning.textContent = "";
        }
      } catch (e) {
        console.warn("[Clientes] Verificação CPF:", e);
      }
    });
  }
  bindEnderecoCliente("client", toast);
  fotoCadastroWire = wireFotoCadastro(fotoCadastroIds, fotoCadastroState, toast);
}

async function createCliente() {
  const name = document.getElementById("name")?.value?.trim();
  const cpf = document.getElementById("cpf")?.value?.trim() || null;
  const phone = document.getElementById("phone")?.value?.trim() || null;
  const email = document.getElementById("email")?.value?.trim() || null;
  const birth_date = document.getElementById("birth_date")?.value || null;
  const sex = document.getElementById("sex")?.value || null;
  const notes = document.getElementById("notes")?.value?.trim() || null;
  const state = document.getElementById("state")?.value || "em_acompanhamento";
  const relacao_comercial = document.getElementById("relacaoComercial")?.value || "";
  const endereco = readEnderecoCliente("client");
  const photoFile = await photoFileFromCadastro(fotoCadastroIds, fotoCadastroState);
  fecharCamera();

  if (!name) {
    toast("Nome é obrigatório");
    return;
  }
  if (!phone && !email) {
    toast("Informe telefone ou e-mail");
    return;
  }

  try {
    const client = await createClient({
      name,
      cpf: cpf || undefined,
      phone,
      email,
      birth_date: birth_date || undefined,
      sex: sex || undefined,
      notes: notes || undefined,
      state,
      relacao_comercial: relacao_comercial || undefined,
      origem: origemDoCampo(document.getElementById("origemCliente")?.value) || undefined,
      ...endereco,
    });

    let avatarUrlForList = null;
    if (photoFile && client?.id) {
      const orgId = getActiveOrg();
      if (orgId) {
        try {
          const uploaded = await uploadClientPhoto(orgId, client.id, photoFile);
          if (uploaded?.path) {
            await updateClient(client.id, { avatar_url: uploaded.path });
            avatarUrlForList = uploaded.url || uploaded.path;
          }
        } catch (e) {
          console.warn("[Clientes] Upload da foto falhou:", e);
          console.warn("[SkinClinic · configuração] foto: bucket client-photos / políticas de acesso");
          toast("Paciente criado, mas a foto não foi enviada. Tente de novo; se continuar, fale com o suporte.");
        }
      }
    }

    await audit({
      action: "cliente.create",
      tableName: "clients",
      recordId: client.id,
      permissionUsed: "clientes:manage",
    });

    const agendarApos = document.getElementById("agendarAposCadastro")?.checked;
    const gerarLink = querLinkPortalNoCadastro();
    closeModal();
    await new Promise((r) => setTimeout(r, 400));
    await loadClientes();
    toast("Cliente criado");

    const seguirAposCadastro = async () => {
      if (client?.id && agendarApos) {
        sessionStorage.setItem("agendaPrefillClientId", client.id);
        navigate("agenda");
        toast("Escolha o horário: a pessoa já vem selecionada.");
        return;
      }
      if (client?.id) {
        const abrirAnamnese = await confirmar("Deseja abrir a anamnese deste cliente agora?");
        if (abrirAnamnese) {
          sessionStorage.setItem("anamnese_client_id", client.id);
          sessionStorage.removeItem("anamnese_agenda_id");
          sessionStorage.removeItem("anamnese_procedimento");
          navigate("anamnese");
        }
      }
    };

    if (gerarLink && client?.id) {
      try {
        const { url } = await createClientPortalSession(client.id);
        mostrarLinkPortalCadastro({ url, nome: client.name, telefone: client.phone }, { toast, onClose: seguirAposCadastro, openModal });
        return;
      } catch (e) {
        console.warn("[Clientes] Link portal:", e);
        toastErro(e, "Paciente gravado. O link do portal não saiu — gere na ficha.");
      }
    }
    seguirAposCadastro();
  } catch (err) {
    console.error(err);
    const msg = err?.message || "Erro ao criar cliente";
    if (/CPF|duplicad|já existe/i.test(msg)) {
      toastErro(err, "Erro ao criar cliente", "warn");
    } else {
      toastErro(err, "Erro ao criar cliente");
    }
  }
}
