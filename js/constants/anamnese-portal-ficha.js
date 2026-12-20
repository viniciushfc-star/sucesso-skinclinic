import { PERGUNTAS_SEGURANCA as PS } from "../utils/anamnese-ficha.js";
import {
  SLUG_DEPILACAO_LASER,
  NOME_DEPILACAO_LASER,
  PORTAL_CAMPOS_DEPILACAO_LASER,
  PORTAL_ETAPAS_DEPILACAO_LASER,
} from "./anamnese-depilacao-laser.js";

/** Campos da ficha que o cliente preenche no portal (anamnese à distância). */
export const PORTAL_FICHA_CAMPOS = {
  rosto_pele: [
    { key: "queixa_principal", label: "Qual é a sua queixa principal?", type: "textarea", placeholder: "Ex.: manchas, acne, oleosidade…" },
    { key: "quando_comecou", label: "Quando começou ou quando percebeu?", type: "text", placeholder: "Ex.: há alguns meses" },
    { key: "ja_tratamento_facial", label: "Já fez algum tratamento facial?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
    { key: "filtro_solar_diario", label: "Utiliza filtro solar diariamente?", type: "sim_nao" },
    { key: "usa_acidos_peelings", label: "Usa ácidos (peelings)?", type: "sim_nao_complement", complementPlaceholder: "Há quanto tempo?" },
    { key: "alergias_cremes", label: "Alergias a cremes, loções ou anestésico?", type: "sim_nao_complement", complementPlaceholder: "Quais?" },
    { key: "gestante", label: "Está grávida ou suspeita de gestação?", type: "sim_nao_complement", complementPlaceholder: "Quanto tempo de gestação?" },
    PS.amamentando,
    { key: "medicacao_habitual", label: "Usa medicação contínua?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
    PS.isotretinoina,
    PS.anticoagulante,
    PS.herpes,
    PS.autoimune,
    PS.queloide,
    { key: "problema_pele", label: "Tem algum problema de pele diagnosticado?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
    { key: "diabetico", label: "É diabético(a)?", type: "sim_nao" },
    { key: "fumante", label: "Fumante?", type: "sim_nao_complement", complementPlaceholder: "Quantos maços por dia?" },
    { key: "outras_informacoes", label: "Outras informações que gostaria de relatar", type: "textarea", placeholder: "Alergias, cirurgias, hábitos…" }
  ],
  capilar: [
    { key: "queixa_principal", label: "Queixa principal", type: "textarea", placeholder: "Ex.: queda, oleosidade, caspa…" },
    { key: "tipo_cabelo", label: "Tipo de cabelo", type: "text", placeholder: "Ex.: liso, cacheado, químico…" },
    { key: "condicao_couro", label: "Condição do couro cabeludo", type: "text", placeholder: "Ex.: sensível, oleoso…" },
    { key: "produtos_uso", label: "Produtos em uso", type: "textarea", placeholder: "Shampoo, condicionador, outros…" }
  ],
  corporal: [
    { key: "afecacao_interesse", label: "O que você gostaria de tratar no corpo?", type: "textarea", placeholder: "Ex.: gordura localizada, flacidez…" },
    { key: "ja_tratamento_corporal", label: "Já fez algum tratamento corporal?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
    { key: "pratica_atividade_fisica", label: "Pratica atividade física?", type: "sim_nao_complement", complementPlaceholder: "Com que frequência?" },
    { key: "gestante", label: "Está grávida ou suspeita de gestação?", type: "sim_nao_complement", complementPlaceholder: "Quanto tempo de gestação?" },
    { key: "marca_passo", label: "Usa marca-passo?", type: "sim_nao" },
    { key: "cirurgia_recente", label: "Fez cirurgia recente?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
    PS.anticoagulante,
    { key: "outras_informacoes", label: "Outras informações", type: "textarea", placeholder: "Cirurgias, hábitos, restrições…" }
  ],
  [SLUG_DEPILACAO_LASER]: PORTAL_CAMPOS_DEPILACAO_LASER
};

export const PORTAL_FUNCAO_OPCOES = [
  { slug: "rosto_pele", label: "Rosto / pele" },
  { slug: "capilar", label: "Cabelo / couro cabeludo" },
  { slug: "corporal", label: "Corpo" },
  { slug: SLUG_DEPILACAO_LASER, label: NOME_DEPILACAO_LASER }
];

/**
 * Etapas da ficha no portal: poucas perguntas por tela, no celular.
 * Pergunta que não estiver listada cai na última etapa (nada some).
 */
export const PORTAL_FICHA_ETAPAS = {
  rosto_pele: [
    { titulo: "Sua pele hoje", keys: ["queixa_principal", "quando_comecou", "ja_tratamento_facial", "filtro_solar_diario", "usa_acidos_peelings"] },
    { titulo: "Saúde", keys: ["gestante", "amamentando", "medicacao_habitual", "isotretinoina", "anticoagulante", "diabetico", "fumante"] },
    { titulo: "Pele e alergias", keys: ["alergias_cremes", "herpes", "autoimune", "queloide", "problema_pele"] },
    { titulo: "Para terminar", keys: ["outras_informacoes"] },
  ],
  capilar: [
    { titulo: "Seu cabelo hoje", keys: ["queixa_principal", "tipo_cabelo", "condicao_couro"] },
    { titulo: "Para terminar", keys: ["produtos_uso"] },
  ],
  corporal: [
    { titulo: "O que tratar", keys: ["afecacao_interesse", "ja_tratamento_corporal", "pratica_atividade_fisica"] },
    { titulo: "Saúde e segurança", keys: ["gestante", "marca_passo", "cirurgia_recente", "anticoagulante"] },
    { titulo: "Para terminar", keys: ["outras_informacoes"] },
  ],
  [SLUG_DEPILACAO_LASER]: PORTAL_ETAPAS_DEPILACAO_LASER,
};

/** Campos de cada etapa, na ordem; sobras vão para a última. */
export function etapasDaFichaPortal(slug) {
  const campos = PORTAL_FICHA_CAMPOS[slug] || PORTAL_FICHA_CAMPOS.rosto_pele;
  const definicao = PORTAL_FICHA_ETAPAS[slug] || [{ titulo: "Ficha", keys: campos.map((c) => c.key) }];
  const porChave = new Map(campos.map((c) => [c.key, c]));
  const usados = new Set();
  const etapas = definicao.map((e) => ({
    titulo: e.titulo,
    campos: e.keys.filter((k) => porChave.has(k)).map((k) => (usados.add(k), porChave.get(k))),
  }));
  const sobras = campos.filter((c) => !usados.has(c.key));
  if (sobras.length) etapas[etapas.length - 1].campos.push(...sobras);
  return etapas.filter((e) => e.campos.length);
}
