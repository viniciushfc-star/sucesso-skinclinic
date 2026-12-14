/**
 * Fotos padronizadas: ângulos, foto-guia ("fantasma"), autorização de uso da imagem
 * e regras da montagem antes/depois. Sem DOM (usado na ficha, no portal e nos testes).
 *
 * Regras:
 *  - A autorização de uso da imagem é separada do prontuário (LGPD). Sem registro = só prontuário.
 *  - Montagem para divulgação só com autorização de publicação; sem ela, só uso interno com marca d'água.
 *  - Divulgação no Brasil: caráter educativo, sem promessa de resultado e sem filtro (CFM 2.336/2023).
 *    O app não aplica filtro nem retoque: desenha os pixels como vieram da câmera.
 */

/** Ângulos por região. A chave é o que fica gravado na foto (coluna angulo). */
export const ANGULOS = Object.freeze([
  { chave: "frente", rotulo: "Frente", regiao: "rosto" },
  { chave: "45_direita", rotulo: "45° direita", regiao: "rosto" },
  { chave: "45_esquerda", rotulo: "45° esquerda", regiao: "rosto" },
  { chave: "perfil_direito", rotulo: "Perfil direito", regiao: "rosto" },
  { chave: "perfil_esquerdo", rotulo: "Perfil esquerdo", regiao: "rosto" },
  { chave: "olhos", rotulo: "Olhos (de perto)", regiao: "rosto" },
  { chave: "labios", rotulo: "Lábios (de perto)", regiao: "rosto" },
  { chave: "pescoco_colo", rotulo: "Pescoço e colo", regiao: "rosto" },
  { chave: "corpo_frente", rotulo: "Corpo de frente", regiao: "corpo" },
  { chave: "corpo_costas", rotulo: "Corpo de costas", regiao: "corpo" },
  { chave: "corpo_lado_direito", rotulo: "Corpo lado direito", regiao: "corpo" },
  { chave: "corpo_lado_esquerdo", rotulo: "Corpo lado esquerdo", regiao: "corpo" },
  { chave: "abdome", rotulo: "Abdome", regiao: "corpo" },
  { chave: "gluteos", rotulo: "Glúteos", regiao: "corpo" },
  { chave: "coxas", rotulo: "Coxas", regiao: "corpo" },
  { chave: "bracos", rotulo: "Braços", regiao: "corpo" },
  { chave: "maos", rotulo: "Mãos", regiao: "corpo" },
]);

export const REGIOES_ANGULO = Object.freeze([
  { chave: "rosto", rotulo: "Rosto" },
  { chave: "corpo", rotulo: "Corpo" },
]);

export const DICA_LUZ = "Mesma luz, sem flash, fundo neutro. Mesma distância e cabelo preso.";

export function anguloValido(chave) {
  return ANGULOS.some((a) => a.chave === chave);
}

export function rotuloAngulo(chave) {
  return ANGULOS.find((a) => a.chave === chave)?.rotulo || "";
}

export function angulosDaRegiao(regiao) {
  return ANGULOS.filter((a) => !regiao || a.regiao === regiao);
}

const dia = (v) => String(v || "").slice(0, 10);
const quando = (p) => `${dia(p?.taken_at)}|${String(p?.created_at || "")}`;

/**
 * Foto-guia para a câmera: a mais recente da mesma paciente no mesmo ângulo.
 * Prefere o mesmo procedimento; sem ele, qualquer foto do ângulo serve.
 */
export function fotoGuia(photos = [], { angulo, procedureId = null } = {}) {
  if (!angulo) return null;
  const doAngulo = (photos || []).filter((p) => p && p.angulo === angulo && p.photo_url);
  if (!doAngulo.length) return null;
  const ordenar = (lista) => [...lista].sort((a, b) => quando(b).localeCompare(quando(a)));
  if (procedureId) {
    const mesmo = doAngulo.filter((p) => p.procedure_id === procedureId);
    if (mesmo.length) return ordenar(mesmo)[0];
  }
  return ordenar(doAngulo)[0];
}

/** Opacidade da foto-guia (0,1 a 0,9). Padrão 0,4. */
export function opacidadeGuia(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return 0.4;
  return Math.min(0.9, Math.max(0.1, n));
}

/** Posição do controle deslizante da comparação (0 a 100). */
export function posicaoDeslizante(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(0, n));
}

/* ---------------- Autorização de uso da imagem ---------------- */

export const VERSAO_CONSENTIMENTO_IMAGEM = "imagem-2026-12";

export const NIVEIS_IMAGEM = Object.freeze([
  {
    chave: "prontuario",
    rotulo: "Só no prontuário",
    texto: "As fotos ficam só no meu prontuário, para o meu acompanhamento. Não podem ser mostradas a outras pessoas nem divulgadas.",
  },
  {
    chave: "interno",
    rotulo: "Uso interno e educativo",
    texto: "Além do prontuário, autorizo usar as fotos para estudo e aulas da equipe, sem divulgar em redes, site ou anúncios.",
  },
  {
    chave: "publicar_rosto",
    rotulo: "Divulgação com o rosto",
    texto: "Autorizo divulgar o antes e depois (redes sociais, site e materiais da clínica) com o meu rosto, sem o meu nome.",
  },
  {
    chave: "publicar_sem_rosto",
    rotulo: "Divulgação sem o rosto",
    texto: "Autorizo divulgar o antes e depois sem me identificar: sem o rosto ou com os olhos cobertos, e sem o meu nome.",
  },
]);

export function nivelValido(nivel) {
  return NIVEIS_IMAGEM.some((n) => n.chave === nivel);
}

export function rotuloNivel(nivel) {
  return NIVEIS_IMAGEM.find((n) => n.chave === nivel)?.rotulo || "Só no prontuário";
}

/** Texto que a paciente lê e assina. O mesmo texto vira o código (hash) guardado. */
export function textoConsentimentoImagem(nivel, { nome = "", clinica = "" } = {}) {
  const n = NIVEIS_IMAGEM.find((x) => x.chave === nivel) || NIVEIS_IMAGEM[0];
  const quem = String(nome || "").trim() || "A paciente";
  const onde = String(clinica || "").trim() || "a clínica";
  return [
    `${quem} — uso da imagem com ${onde}.`,
    `Opção escolhida: ${n.rotulo}.`,
    n.texto,
    "Esta autorização é separada do consentimento do prontuário. Posso mudar ou revogar a qualquer momento, pelo portal ou na clínica. A revogação não apaga o que já foi publicado antes do pedido, mas a clínica não publica de novo.",
    "Fotos para divulgação não recebem filtro nem retoque e não prometem resultado.",
  ].join("\n");
}

/**
 * Autorização que vale hoje: o registro mais recente.
 * Sem nenhum registro = só prontuário.
 */
export function consentimentoAtual(historico = []) {
  const lista = [...(historico || [])].filter((r) => r && nivelValido(r.nivel));
  lista.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  const r = lista[0];
  if (!r) return { nivel: "prontuario", registro: null };
  return { nivel: r.acao === "revogou" ? "prontuario" : r.nivel, registro: r };
}

export function podeDivulgar(nivel) {
  return nivel === "publicar_rosto" || nivel === "publicar_sem_rosto";
}

/** Linha do histórico: "12/12/2026 · Divulgação sem o rosto · pelo portal · Ana Souza". */
export function linhaHistoricoImagem(r = {}, fmtData = (iso) => dia(iso).split("-").reverse().join("/"), tr = (s) => s) {
  const acao = r.acao === "revogou" ? tr("Revogou: só no prontuário") : tr(rotuloNivel(r.nivel));
  const origem = r.origem === "portal" ? tr("pelo portal") : tr("na clínica");
  const quem = r.assinado_nome || r.registrado_por_nome || "";
  return [fmtData(r.created_at), acao, origem, quem].filter(Boolean).join(" · ");
}

/* ---------------- Montagem antes/depois ---------------- */

export const MARCA_USO_INTERNO = "USO INTERNO";

export const AVISO_CFM_DIVULGACAO =
  "Resolução CFM 2.336/2023: antes e depois só com caráter educativo, sem promessa de resultado e sem filtro ou retoque. Resultados variam de pessoa para pessoa.";

/**
 * O que a montagem pode ter, conforme a finalidade e a autorização.
 * @param {{ finalidade: "interno"|"divulgacao", nivel: string, pais?: string }} p
 * @returns {{ permitido: boolean, finalidade: string, marcaDagua: string|null, cobrirOlhos: boolean, avisoCfm: boolean, motivo: string }}
 */
export function regrasMontagem({ finalidade = "interno", nivel = "prontuario", pais = "BR" } = {}) {
  const brasil = String(pais || "BR").toUpperCase() === "BR";
  if (finalidade === "divulgacao") {
    if (!podeDivulgar(nivel)) {
      return {
        permitido: false,
        finalidade,
        marcaDagua: MARCA_USO_INTERNO,
        cobrirOlhos: false,
        avisoCfm: brasil,
        motivo: "Sem autorização de divulgação. Baixe só para uso interno ou peça a autorização da paciente.",
      };
    }
    return {
      permitido: true,
      finalidade,
      marcaDagua: null,
      cobrirOlhos: nivel === "publicar_sem_rosto",
      avisoCfm: brasil,
      motivo: "",
    };
  }
  return { permitido: true, finalidade: "interno", marcaDagua: MARCA_USO_INTERNO, cobrirOlhos: false, avisoCfm: false, motivo: "" };
}

/**
 * Sessões entre o antes e o depois: atendimentos registrados com data do antes (inclusive)
 * até o depois (exclusive). Sem registros, conta 1.
 */
export function contarSessoes(par, aplicados = [], campoData = (a) => a?.aplicado_em || a?.data || a?.created_at) {
  const ini = dia(par?.antes?.taken_at);
  const fim = dia(par?.depois?.taken_at);
  if (!ini || !fim) return 1;
  const dias = new Set();
  for (const a of aplicados || []) {
    const d = dia(campoData(a));
    if (d && d >= ini && d < fim) dias.add(d);
  }
  return Math.max(1, dias.size);
}

/** Legenda da montagem: só fatos (procedimento, datas, sessões). Nunca promessa de resultado. */
const trPadrao = (s, v = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v[k] != null ? String(v[k]) : `{${k}}`));

export function legendaMontagem({ procedimento = "", antes, depois, sessoes = null, fmtData, tr = trPadrao } = {}) {
  const f = fmtData || ((iso) => dia(iso).split("-").reverse().join("/"));
  const bits = [];
  if (procedimento) bits.push(String(procedimento).trim());
  if (antes?.taken_at) bits.push(`${tr("Antes")}: ${f(antes.taken_at)}`);
  if (depois?.taken_at) bits.push(`${tr("Depois")}: ${f(depois.taken_at)}`);
  const n = Number(sessoes);
  if (Number.isFinite(n) && n > 0) bits.push(n === 1 ? tr("1 sessão") : tr("{n} sessões", { n }));
  return bits.join(" · ");
}

/** Palavras de promessa que não podem ir na legenda de divulgação. */
const PROMESSA = /\b(garantid[oa]s?|garante|100\s?%|resultado (certo|definitivo|permanente)|milagr\w*|sem dor|para sempre|definitiv[oa])\b/i;

export function temPromessaDeResultado(texto) {
  return PROMESSA.test(String(texto || ""));
}

/** Nome do arquivo baixado: sem o nome da paciente. */
export function nomeArquivoMontagem({ finalidade = "interno", depois } = {}) {
  const d = dia(depois?.taken_at) || "sem-data";
  return `antes-depois-${finalidade === "divulgacao" ? "divulgacao" : "uso-interno"}-${d}.jpg`;
}

/**
 * Posição da faixa sobre os olhos (fração da altura, 0,15 a 0,7) e espessura.
 * Como as fotos foram tiradas no mesmo enquadramento, a mesma faixa serve para as duas.
 */
export function faixaOlhos(posicao = 0.38) {
  const y = Math.min(0.7, Math.max(0.15, Number(posicao) || 0.38));
  return { y, altura: 0.11 };
}

/* =========================================================
   Um lugar só para fotos (ficha, anamnese, agenda)
========================================================= */

const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

/**
 * Procedimento pelo nome (o horário da agenda e a anamnese guardam o nome, a foto guarda o id).
 * Igual primeiro; depois o nome do horário que começa com o do cadastro (ex.: "Botox — retorno").
 * @returns {string|null}
 */
export function procedimentoIdPorNome(procedures = [], nome = "") {
  const alvo = semAcento(nome);
  if (!alvo) return null;
  const lista = (procedures || []).filter((p) => p && p.id);
  const nomeDe = (p) => semAcento(p.name ?? p.nome);
  const igual = lista.find((p) => nomeDe(p) === alvo);
  if (igual) return igual.id;
  const comeca = lista
    .filter((p) => nomeDe(p) && alvo.startsWith(nomeDe(p)))
    .sort((a, b) => nomeDe(b).length - nomeDe(a).length)[0];
  return comeca ? comeca.id : null;
}

/** Tipo da foto: só "antes" ou "depois" (qualquer outra coisa vira "antes"). */
export function tipoFotoValido(tipo) {
  return tipo === "depois" ? "depois" : "antes";
}
