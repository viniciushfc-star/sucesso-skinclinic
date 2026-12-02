/**
 * Transforma um <select> longo (ex.: pacientes) em campo de busca por digitação.
 * O <select> continua existindo por trás: o valor, o evento "change" e o código
 * que já lê select.value seguem iguais. Busca ignora acento e maiúsculas e aceita
 * pedaços de palavras ("ana sil" acha "Ana Paula Silva"); também procura em
 * data-busca (telefone, CPF) quando a opção tiver.
 */

/** Texto sem acento, minúsculo, só letras/números/espaço. */
export function normalizarBusca(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9@. ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Filtra opções {value, label, busca?} pelo termo. Cada palavra do termo precisa
 * aparecer; quem começa com o termo vem primeiro. Números do termo também casam
 * com telefone/CPF sem pontuação.
 */
export function filtrarOpcoes(opcoes, termo, limite = 50) {
  const t = normalizarBusca(termo);
  const lista = (opcoes || []).filter((o) => o && o.value !== "");
  if (!t) return lista.slice(0, limite);
  const palavras = t.split(" ");
  const digitos = t.replace(/\D/g, "");
  const achados = [];
  for (const o of lista) {
    const nome = normalizarBusca(o.label);
    const extra = normalizarBusca(o.busca);
    const alvo = `${nome} ${extra}`;
    const casaPalavras = palavras.every((p) => alvo.includes(p));
    const casaDigitos = digitos.length >= 3 && String(o.busca || "").replace(/\D/g, "").includes(digitos);
    if (!casaPalavras && !casaDigitos) continue;
    const peso = nome.startsWith(t) ? 0 : nome.split(" ").some((w) => w.startsWith(palavras[0])) ? 1 : 2;
    achados.push({ o, peso });
  }
  achados.sort((a, b) => a.peso - b.peso || String(a.o.label).localeCompare(String(b.o.label), "pt-BR"));
  return achados.slice(0, limite).map((x) => x.o);
}

let seq = 0;

/** Liga a busca num <select>. Chamar de novo no mesmo select não duplica. */
export function tornarSelectBuscavel(select, { placeholder = "Digite o nome para buscar…", vazio = "Ninguém encontrado com esse nome." } = {}) {
  if (!select || select._buscaLigada) return select?._buscaApi;
  select._buscaLigada = true;
  const id = `busca-sel-${++seq}`;

  const wrap = document.createElement("div");
  wrap.className = "busca-select";
  const input = document.createElement("input");
  input.type = "search";
  input.className = "busca-select-input";
  input.id = select.id ? `${select.id}Busca` : `${id}-input`;
  input.placeholder = placeholder;
  input.autocomplete = "off";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", `${id}-lista`);
  const lista = document.createElement("ul");
  lista.className = "busca-select-lista";
  lista.id = `${id}-lista`;
  lista.setAttribute("role", "listbox");
  lista.hidden = true;

  select.parentNode.insertBefore(wrap, select);
  wrap.append(input, lista, select);
  select.classList.add("busca-select-original");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");
  // O rótulo passa a apontar para o campo de busca.
  if (select.id) {
    document.querySelectorAll(`label[for="${CSS.escape(select.id)}"]`).forEach((l) => { l.htmlFor = input.id; });
  }

  let atuais = [];
  let ativo = -1;

  const opcoes = () => [...select.options].map((op) => ({ value: op.value, label: op.textContent.trim(), busca: op.dataset.busca || "" }));
  const textoSelecionado = () => (select.value ? select.selectedOptions[0]?.textContent.trim() || "" : "");
  const sincronizar = () => { if (document.activeElement !== input) input.value = textoSelecionado(); };

  function fechar() {
    lista.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    ativo = -1;
  }
  function marcar(i) {
    ativo = i;
    [...lista.children].forEach((li, j) => li.classList.toggle("is-ativo", j === i));
    const li = lista.children[i];
    if (li?.id) { input.setAttribute("aria-activedescendant", li.id); li.scrollIntoView({ block: "nearest" }); }
  }
  function abrir() {
    const termo = input.value === textoSelecionado() ? "" : input.value;
    atuais = filtrarOpcoes(opcoes(), termo);
    lista.innerHTML = "";
    if (!atuais.length) {
      const li = document.createElement("li");
      li.className = "busca-select-vazio";
      li.textContent = vazio;
      lista.appendChild(li);
    }
    atuais.forEach((o, i) => {
      const li = document.createElement("li");
      li.id = `${id}-op-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", o.value === select.value ? "true" : "false");
      li.textContent = o.label;
      li.addEventListener("mousedown", (e) => { e.preventDefault(); escolher(o.value); });
      lista.appendChild(li);
    });
    lista.hidden = false;
    input.setAttribute("aria-expanded", "true");
    marcar(atuais.length ? 0 : -1);
  }
  function escolher(valor) {
    const mudou = select.value !== valor;
    select.value = valor;
    input.value = textoSelecionado();
    fechar();
    if (mudou) select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  input.addEventListener("focus", () => { input.select(); abrir(); });
  input.addEventListener("input", abrir);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (lista.hidden) abrir(); else marcar(Math.min(ativo + 1, atuais.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); marcar(Math.max(ativo - 1, 0)); }
    else if (e.key === "Enter") { if (!lista.hidden && atuais[ativo]) { e.preventDefault(); escolher(atuais[ativo].value); } }
    else if (e.key === "Escape") { e.preventDefault(); input.value = textoSelecionado(); fechar(); }
  });
  input.addEventListener("blur", () => {
    // Apagou tudo → limpa a escolha; texto solto → volta ao nome escolhido.
    if (!input.value.trim() && select.value && select.options[0]?.value === "") escolher("");
    else input.value = textoSelecionado();
    fechar();
  });
  select.addEventListener("change", sincronizar);

  // Código que faz select.value = x (sem evento) também atualiza o campo.
  const proto = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  Object.defineProperty(select, "value", {
    configurable: true,
    get() { return proto.get.call(this); },
    set(v) { proto.set.call(this, v); sincronizar(); },
  });
  // Opções trocadas depois (lista carregada, paciente cadastrado na hora).
  new MutationObserver(sincronizar).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["selected"] });

  sincronizar();
  select._buscaApi = { input, sincronizar };
  return select._buscaApi;
}
