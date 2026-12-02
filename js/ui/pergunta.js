/**
 * Pergunta com botões (diálogo nativo, fica por cima de qualquer modal).
 * perguntar({ titulo, texto, opcoes: [{ valor, rotulo, detalhe?, principal? }] })
 * → Promise com o valor escolhido (ou null se fechar com Esc).
 */
function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function perguntar({ titulo, texto = "", opcoes = [] } = {}) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "sc-pergunta";
    d.setAttribute("aria-labelledby", "scPerguntaTitulo");
    d.innerHTML = `
      <h2 id="scPerguntaTitulo" class="sc-pergunta-titulo">${esc(titulo)}</h2>
      ${texto ? `<p class="sc-pergunta-texto">${esc(texto)}</p>` : ""}
      <div class="sc-pergunta-opcoes">
        ${opcoes
          .map(
            (o, i) => `<button type="button" class="${o.principal ? "btn-primary" : "btn-secondary"} sc-pergunta-opcao" data-i="${i}">
              <span>${esc(o.rotulo)}</span>${o.detalhe ? `<small>${esc(o.detalhe)}</small>` : ""}
            </button>`
          )
          .join("")}
      </div>`;
    let respondido = false;
    const fechar = (valor) => {
      if (respondido) return;
      respondido = true;
      d.close();
      d.remove();
      resolve(valor);
    };
    d.addEventListener("click", (e) => {
      const b = e.target.closest?.(".sc-pergunta-opcao");
      if (b) fechar(opcoes[Number(b.dataset.i)]?.valor ?? null);
    });
    d.addEventListener("cancel", (e) => {
      e.preventDefault();
      fechar(null);
    });
    document.body.appendChild(d);
    d.showModal();
    d.querySelector(".sc-pergunta-opcao")?.focus();
  });
}
