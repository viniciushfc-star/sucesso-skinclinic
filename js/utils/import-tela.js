/**
 * Pedaços da tela de importação (só HTML, sem banco): roteiro "Vim de outro sistema",
 * perguntas antes de gravar, relatório do fim e lista de importações com Desfazer.
 */
import { rotuloTipoImportacao } from "./import-ritmo.js";
import { dataHora, numero } from "./formato.js";

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n) => numero(n || 0);

/* ---------- Roteiro ---------- */

export const PASSOS_ROTEIRO = Object.freeze([
  { tipo: "procedimentos", titulo: "Procedimentos", porque: "Vêm primeiro: a agenda usa os nomes daqui." },
  { tipo: "clientes", titulo: "Pacientes", porque: "Com telefone, para a agenda achar a pessoa certa." },
  { tipo: "estoque", titulo: "Estoque", porque: "Produto, quantidade de hoje, lote e validade." },
  { tipo: "agenda", titulo: "Agenda", porque: "Os horários já marcados, ligados às pacientes.", precisa: "clientes" },
  { tipo: "financeiro", titulo: "Financeiro", porque: "Entradas e saídas antigas, para o histórico." },
]);

/** Situação de cada passo: feito, pulado, falta, ou "null" quando não deu para ler. */
export function situacaoRoteiro(contagens = {}, pulados = []) {
  return PASSOS_ROTEIRO.map((p) => {
    const n = contagens[p.tipo];
    const situacao = n > 0 ? "feito" : pulados.includes(p.tipo) ? "pulado" : n == null ? "sem_leitura" : "falta";
    const espera = p.precisa && situacao === "falta" && contagens[p.precisa] === 0 && !pulados.includes(p.precisa) ? p.precisa : "";
    return { ...p, n, situacao, espera };
  });
}

export function htmlRoteiro(contagens, pulados) {
  const passos = situacaoRoteiro(contagens, pulados);
  const proximo = passos.find((p) => p.situacao === "falta");
  const faltam = passos.filter((p) => p.situacao === "falta").length;
  const itens = passos.map((p) => {
    const status = {
      feito: `Já tem ${num(p.n)}`,
      pulado: "Não vou trazer",
      falta: p.espera ? "Falta. Traga as pacientes antes" : "Falta trazer",
      sem_leitura: "Sem acesso para conferir",
    }[p.situacao];
    const botoes = p.situacao === "pulado"
      ? `<button type="button" class="btn-secondary" data-roteiro-voltar="${p.tipo}">Quero trazer</button>`
      : `<button type="button" class="${p === proximo ? "btn-primary" : "btn-secondary"}" data-roteiro-trazer="${p.tipo}">${p.situacao === "feito" ? "Trazer mais" : "Trazer"}</button>` +
        (p.situacao === "falta" ? `<button type="button" class="btn-secondary" data-roteiro-pular="${p.tipo}">Não tenho</button>` : "");
    return `<li class="import-passo import-passo-${p.situacao}">
      <div><strong>${p.titulo}</strong> <span class="import-passo-status">${status}</span><br><span class="view-hint">${p.porque}</span></div>
      <div class="import-passo-acoes">${botoes}</div>
    </li>`;
  }).join("");
  const resumo = faltam ? `Faltam ${faltam} de ${passos.length}. Siga a ordem: cada passo usa o anterior.` : "Tudo trazido. Confira uma ou duas fichas para ter certeza.";
  return `<p class="view-hint">${resumo}</p><ol class="import-roteiro">${itens}</ol>`;
}

/* ---------- Entender a lista ---------- */

const O_QUE_E = [
  ["clientes", "Clientes (pacientes)"],
  ["procedimentos", "Procedimentos e preços"],
  ["estoque", "Produtos do estoque"],
  ["agenda", "Horários da agenda"],
  ["financeiro", "Entradas e saídas"],
];

/** Só aparece quando o aplicativo não descobriu sozinho. */
export function htmlPerguntaTipo(linhas) {
  return `<div class="import-perguntas"><p class="import-mapa-title">O que tem nesta lista?</p>
    <p class="view-hint">Li ${num(linhas)} ${linhas === 1 ? "linha" : "linhas"}, mas não deu para saber só pelas colunas.</p>
    <div class="import-tipos">${O_QUE_E.map(([t, r]) => `<button type="button" class="btn-secondary" data-lista-tipo="${t}">${r}</button>`).join("")}</div></div>`;
}

/** Contas da conferência, na linguagem de quem está trazendo. */
export function htmlContas(tipo, { okEstimado = 0, ignorados = 0, problemas = 0 }) {
  return `<ul class="import-contas">
    <li class="import-conta import-conta-ok"><strong>${num(okEstimado)}</strong> ${okEstimado === 1 ? "pronta para entrar" : "prontas para entrar"}</li>
    ${ignorados ? `<li class="import-conta"><strong>${num(ignorados)}</strong> ${ignorados === 1 ? "já existe e será pulada" : "já existem e serão puladas"}</li>` : ""}
    ${problemas ? `<li class="import-conta import-conta-fora"><strong>${num(problemas)}</strong> ${problemas === 1 ? "fica de fora" : "ficam de fora"}</li>` : ""}
  </ul><p class="view-hint">Linhas da sua lista de ${rotuloTipoImportacao(tipo)}. Nada foi gravado ainda.</p>`;
}

/** Depois de trazer uma lista: qual é a próxima. "" quando não falta nada. */
export function htmlProximoPasso(contagens, pulados) {
  const p = situacaoRoteiro(contagens || {}, pulados).find((x) => x.situacao === "falta" && !x.espera);
  return p ? `<p><button type="button" class="btn-primary" data-roteiro-trazer="${p.tipo}">Próxima lista: ${p.titulo}</button></p>` : "";
}

/* ---------- Perguntas antes de gravar ---------- */

const MAX_PERGUNTAS = 100;
const linhasTxt = (l) => (l.length === 1 ? `linha ${l[0]}` : `${l.length} linhas`);

/** Pacientes da agenda não encontradas ou com nome repetido. escolhas: { chave: id | "sem_ficha" } */
export function htmlPerguntasPacientes(perguntas, escolhas = {}) {
  if (!perguntas?.length) return "";
  const repetidas = perguntas.filter((p) => p.tipo === "repetido").length;
  const ausentes = perguntas.length - repetidas;
  const semResposta = perguntas.filter((p) => !escolhas[p.chave]).length;
  const itens = perguntas.slice(0, MAX_PERGUNTAS).map((p) => {
    const atual = escolhas[p.chave] || "";
    const op = (v, t) => `<option value="${esc(v)}"${v === atual ? " selected" : ""}>${esc(t)}</option>`;
    const candidatas = p.candidatas.map((c) => op(c.id, `É ${c.name}${c.phone ? ` (${c.phone})` : c.email ? ` (${c.email})` : ""}`)).join("");
    const motivo = p.tipo === "repetido" ? `há ${p.candidatas.length} com este nome` : "não está no cadastro";
    return `<label class="import-pergunta"><span><strong>${esc(p.nome)}</strong> — ${motivo} (${linhasTxt(p.linhas)})</span>
      <select data-pergunta-paciente="${esc(p.chave)}">${op("", "Deixar de fora por enquanto")}${candidatas}${op("sem_ficha", "Trazer sem ligar a uma ficha")}</select></label>`;
  }).join("");
  return `<div class="import-perguntas" id="importPerguntas">
    <p class="import-mapa-title">Confira as pacientes antes de gravar</p>
    <p class="view-hint">${ausentes ? `${num(ausentes)} não encontrada(s). ` : ""}${repetidas ? `${num(repetidas)} com nome repetido. ` : ""}Nada é ligado no palpite: o que ficar sem resposta não entra e vai para o arquivo de correção.</p>
    ${itens}
    ${perguntas.length > MAX_PERGUNTAS ? `<p class="view-hint">… e mais ${num(perguntas.length - MAX_PERGUNTAS)}. Se forem muitas, traga as pacientes antes.</p>` : ""}
    ${semResposta ? `<button type="button" class="btn-secondary" data-responder-todas="pacientes">Trazer as ${num(semResposta)} sem resposta sem ligar a uma ficha</button>` : ""}
  </div>`;
}

/** Produtos com nome parecido com um do cadastro. escolhas: { chave: id | "outro" } */
export function htmlPerguntasProdutos(perguntas, escolhas = {}) {
  if (!perguntas?.length) return "";
  const semResposta = perguntas.filter((p) => !escolhas[p.chave]).length;
  const itens = perguntas.slice(0, MAX_PERGUNTAS).map((p) => {
    const atual = escolhas[p.chave] || "";
    const op = (v, t) => `<option value="${esc(v)}"${v === atual ? " selected" : ""}>${esc(t)}</option>`;
    return `<label class="import-pergunta"><span><strong>${esc(p.nome)}</strong> — parece um produto que você já tem (${linhasTxt(p.linhas)})</span>
      <select data-pergunta-produto="${esc(p.chave)}">${op("", "Escolha…")}${p.candidatos.map((c) => op(c.id, `É o mesmo que ${c.nome}`)).join("")}${op("outro", "É outro produto")}</select></label>`;
  }).join("");
  return `<div class="import-perguntas" id="importPerguntas">
    <p class="import-mapa-title">É o mesmo produto?</p>
    <p class="view-hint">Responda para o saldo não se dividir em dois nomes. O que ficar sem resposta não entra.</p>
    ${itens}
    ${perguntas.length > MAX_PERGUNTAS ? `<p class="view-hint">… e mais ${num(perguntas.length - MAX_PERGUNTAS)}.</p>` : ""}
    ${semResposta ? `<button type="button" class="btn-secondary" data-responder-todas="produtos">Os ${num(semResposta)} sem resposta são outros produtos</button>` : ""}
  </div>`;
}

/* ---------- Andamento e relatório ---------- */

export function htmlAndamento({ feitas = 0, total = 0 } = {}) {
  const pct = total ? Math.round((feitas / total) * 100) : 0;
  return `<p><strong>Gravando… ${pct}%</strong> (${num(feitas)} de ${num(total)}). Deixe esta tela aberta.</p>
    <progress max="100" value="${pct}" aria-label="Andamento da importação"></progress>
    <button type="button" class="btn-secondary" id="btnPararImportacao">Parar</button>`;
}

const MAX_LISTA = 20;
const lista = (itens) =>
  `<ul class="import-previa-issues">${itens.slice(0, MAX_LISTA).map((x) => `<li>Linha ${x.linha}: ${esc(x.msg)}</li>`).join("")}${
    itens.length > MAX_LISTA ? `<li>… e mais ${num(itens.length - MAX_LISTA)}.</li>` : ""}</ul>`;

export function htmlRelatorio(tipo, r) {
  const fora = new Set((r.erros || []).map((e) => e.linha)).size;
  const partes = [
    `<p class="import-result-ok"><strong>${r.numero ? `Importação nº ${r.numero}: ` : ""}${num(r.inseridos)} linha(s) de ${rotuloTipoImportacao(tipo)} entraram.</strong></p>`,
  ];
  if (r.interrompida) partes.push(`<p class="import-result-err">A importação parou antes do fim. O que entrou está salvo; o resto está no arquivo para reenviar.</p>`);
  if (r.ignorados?.length) partes.push(`<details><summary>${num(r.ignorados.length)} já existiam e foram puladas</summary>${lista(r.ignorados)}</details>`);
  if (r.avisos?.length) partes.push(`<details><summary>${num(r.avisos.length)} com algo para conferir</summary>${lista(r.avisos)}</details>`);
  if (fora) {
    partes.push(`<p class="import-result-err"><strong>${num(fora)} linha(s) não entraram:</strong></p>${lista(r.erros)}
      <p class="view-hint">Baixe o arquivo, corrija as colunas e envie de novo aqui. Ele só tem o que faltou, com o motivo na última coluna.</p>
      <button type="button" class="btn-primary" id="btnBaixarCorrigir">Baixar linhas para corrigir</button>`);
  } else partes.push("<p>Nenhuma linha ficou de fora.</p>");
  if (r.id) partes.push(`<button type="button" class="btn-secondary" data-desfazer="${esc(r.id)}" data-numero="${r.numero}">Desfazer esta importação</button>`);
  return partes.join("");
}

/* ---------- Lista de importações ---------- */

const STATUS = {
  gravando: "Parou no meio",
  concluida: "Gravada",
  desfazendo: "Desfazer parou no meio",
  desfeita: "Desfeita",
  desfeita_em_parte: "Desfeita em parte",
};

export function htmlListaImportacoes(lista) {
  if (!lista?.length) return `<p class="view-hint">Nenhuma importação ainda. Quando fizer a primeira, ela aparece aqui com a opção de desfazer.</p>`;
  return `<ul class="import-historico">${lista.map((i) => {
    const data = dataHora(i.created_at, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const contas = i.status === "gravando" ? `${num(i.total)} linhas no arquivo` : `${num(i.inseridos)} entraram${i.nao_entraram ? `, ${num(i.nao_entraram)} não` : ""}`;
    return `<li><div><strong>Nº ${i.numero} — ${esc(rotuloTipoImportacao(i.tipo))}</strong> <span class="import-passo-status">${STATUS[i.status] || ""}</span><br>
      <span class="view-hint">${data} · ${contas}${i.arquivo ? ` · ${esc(i.arquivo)}` : ""}</span></div>
      ${i.status === "desfeita" ? "" : `<button type="button" class="btn-secondary" data-desfazer="${esc(i.id)}" data-numero="${i.numero}">Desfazer</button>`}</li>`;
  }).join("")}</ul>`;
}

/** Texto da confirmação de desfazer, com o que fica e por quê. */
export function textoConfirmarDesfazer(numero, c) {
  const motivos = (c.motivos || []).map((m) => `• ${num(m.total)}: ${m.motivo} (linha ${m.linhas.slice(0, 5).join(", ")}${m.total > 5 ? "…" : ""})`).join("\n");
  return `Importação nº ${numero}: ${num(c.saem)} registro(s) saem de vez.` +
    (c.ficam ? `\n\n${num(c.ficam)} ficam, porque já foram usados:\n${motivos}` : "") +
    "\n\nO que você cadastrou à mão não muda.";
}
