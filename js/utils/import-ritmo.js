/**
 * Ritual do import: mapa e prévia antes de gravar.
 * Atalhos da Agenda/Financeiro/Procedimentos caem na mesma tela.
 * WhatsApp não sai. Cada importação tem número e pode ser desfeita.
 */

const ROTULO = {
  clientes: "clientes",
  procedimentos: "procedimentos",
  financeiro: "lançamentos",
  custo_fixo: "custo fixo",
  agenda: "horários",
  estoque: "estoque",
};

export function rotuloTipoImportacao(tipo) {
  return ROTULO[String(tipo || "")] || "linhas";
}

/** "Trazer 120 clientes" no botão; um só ou tipos sem plural simples falam em linhas. */
export function textoTrazer(tipo, n) {
  const q = Number(n) || 0;
  if (!q) return "Trazer";
  if (q > 1 && ["clientes", "procedimentos", "financeiro", "agenda"].includes(tipo)) return `Trazer ${q} ${rotuloTipoImportacao(tipo)}`;
  return `Trazer ${q} ${q === 1 ? "linha" : "linhas"}`;
}

export function irParaImportacaoComPrevia(tipo, navigate) {
  const t = String(tipo || "clientes").trim() || "clientes";
  if (typeof sessionStorage !== "undefined") {
    sessionStorage.setItem("importTipoPrefill", t);
  }
  if (typeof navigate === "function") navigate("export");
}

export function textoConfirmarImportacao({ tipo = "clientes", total = 0, okEstimado = 0 } = {}) {
  const n = Number(okEstimado) || 0;
  const t = Number(total) || 0;
  return `Entram ${n} de ${t} linhas de ${rotuloTipoImportacao(tipo)}. As outras ficam de fora, e você pode corrigir e mandar depois. WhatsApp não sai para ninguém. Se algo sair errado, dá para desfazer.`;
}

export function textoErroPlanilha(err) {
  const t = String(err?.message || err || "").toLowerCase();
  if ((t.includes(".xls") || t.includes("xls antigo")) && !t.includes("xlsx")) {
    return "Este Excel é de um formato antigo (.xls). Abra no Excel, use Arquivo › Salvar como, escolha “Pasta de Trabalho do Excel (.xlsx)” e mande de novo. Nada foi gravado.";
  }
  if (/zip|sheet|xlsx|deflate|corrupt|não deu para ler este excel/.test(t)) {
    return "Não consegui abrir este Excel. Abra o arquivo, copie as células e use “Prefiro copiar e colar”. Nada foi gravado.";
  }
  if (/nenhuma linha|empty|vazi|sem cabeçalho/.test(t)) {
    return "Não achei nenhuma linha nesta lista. Confira se é o arquivo certo. Nada foi gravado.";
  }
  return "Não consegui ler esta lista. Mande em Excel (.xlsx) ou CSV, ou copie e cole as células. Nada foi gravado.";
}
