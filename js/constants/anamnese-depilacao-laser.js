/**
 * Ficha de anamnese para depilação a laser (função da anamnese, como Pele, Corporal e Capilar).
 * Perguntas de segurança antes do disparo: fototipo, pelo, sol, remédios que deixam a pele
 * sensível à luz, gestação, tatuagem/mancha na área, queloide, herpes e epilepsia.
 *
 * Os alertas que saem daqui são lembretes para a profissional conferir — não são diagnóstico
 * e não bloqueiam o atendimento.
 */

import { PERGUNTAS_SEGURANCA as PS } from "../utils/anamnese-ficha.js";

export const SLUG_DEPILACAO_LASER = "depilacao_laser";
export const NOME_DEPILACAO_LASER = "Depilação a laser";

export const FOTOTIPO_OPCOES = [
  { value: "I", label: "I — pele muito clara, sempre queima, nunca bronzeia" },
  { value: "II", label: "II — clara, queima fácil, bronzeia pouco" },
  { value: "III", label: "III — morena clara, queima às vezes, bronzeia aos poucos" },
  { value: "IV", label: "IV — morena moderada, queima pouco, bronzeia fácil" },
  { value: "V", label: "V — morena escura, raramente queima" },
  { value: "VI", label: "VI — negra, nunca queima" },
];

export const COR_PELO_OPCOES = [
  { value: "preto", label: "Preto" },
  { value: "castanho_escuro", label: "Castanho-escuro" },
  { value: "castanho_claro", label: "Castanho-claro" },
  { value: "ruivo", label: "Ruivo" },
  { value: "loiro", label: "Loiro" },
  { value: "branco_grisalho", label: "Branco ou grisalho" },
];

export const ESPESSURA_PELO_OPCOES = [
  { value: "fino", label: "Fino" },
  { value: "medio", label: "Médio" },
  { value: "grosso", label: "Grosso" },
];

const fotossensibilizante = {
  key: "medicamento_fotossensibilizante",
  label: "Usa remédio ou ácido que deixa a pele sensível ao sol? (antibiótico como tetraciclina/doxiciclina, anti-inflamatório, diurético, ácido retinoico, erva-de-são-joão)",
  type: "sim_nao_complement",
  complementPlaceholder: "Qual e desde quando?",
};
const sol = { key: "exposicao_solar_recente", label: "Tomou sol, fez bronzeamento (natural, artificial ou autobronzeador) nas últimas 4 semanas?", type: "sim_nao_complement", complementPlaceholder: "Quando e onde?" };
const tatuagem = { key: "tatuagem_mancha_area", label: "Tem tatuagem, maquiagem definitiva, pinta ou mancha na área a tratar?", type: "sim_nao_complement", complementPlaceholder: "Onde?" };
const metodo = { key: "metodo_depilacao_recente", label: "Usou cera, pinça, linha ou epilador nas últimas 4 semanas? (lâmina e creme podem)", type: "sim_nao_complement", complementPlaceholder: "Qual método e quando?" };
const sessoes = { key: "sessoes_anteriores", label: "Já fez sessões de laser ou luz pulsada antes?", type: "sim_nao_complement", complementPlaceholder: "Quantas, onde e há quanto tempo?" };
const reacoes = { key: "reacoes_anteriores", label: "Teve reação em sessões anteriores (queimadura, mancha, bolha, coceira)?", type: "sim_nao_complement", complementPlaceholder: "O que aconteceu?" };
const gestante = { key: "gestante", label: "Está grávida ou suspeita de gestação?", type: "sim_nao_complement", complementPlaceholder: "Quanto tempo de gestação?" };
const epilepsia = { key: "epiletico", label: "Tem epilepsia ou já teve convulsão (inclusive com luz)?", type: "sim_nao" };
const herpes = { key: "herpes", label: "Tem herpes (labial ou genital) com frequência?", type: "sim_nao_complement", complementPlaceholder: "Em qual região?" };

/** Ficha da clínica (profissional preenche com a paciente). */
export const CAMPOS_DEPILACAO_LASER = [
  { key: "sec_laser_pele_pelo", label: "Pele e pelo", type: "section" },
  { key: "areas_tratar", label: "Áreas a tratar", type: "textarea", placeholder: "Ex.: axila, virilha completa, buço, pernas inteiras…" },
  { key: "fototipo", label: "Fototipo (Fitzpatrick)", type: "select", options: FOTOTIPO_OPCOES },
  { key: "cor_pelo", label: "Cor do pelo", type: "select", options: COR_PELO_OPCOES },
  { key: "espessura_pelo", label: "Espessura do pelo", type: "select", options: ESPESSURA_PELO_OPCOES },
  { key: "sec_laser_sol", label: "Sol e medicamentos", type: "section" },
  sol,
  fotossensibilizante,
  PS.isotretinoina,
  { key: "medicacao_habitual", label: "Outra medicação de uso contínuo?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
  { key: "sec_laser_seguranca", label: "Segurança", type: "section" },
  gestante,
  PS.amamentando,
  tatuagem,
  PS.queloide,
  herpes,
  epilepsia,
  PS.autoimune,
  { key: "problema_pele", label: "Tem ferida, infecção ou doença de pele na área (vitiligo, psoríase)?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
  { key: "sec_laser_historico", label: "Depilação e sessões anteriores", type: "section" },
  metodo,
  sessoes,
  reacoes,
  { key: "outras_informacoes", label: "Outras informações", type: "textarea", placeholder: "Hormônios, ovário policístico, cirurgias…" },
];

/** Ficha do portal: a paciente preenche à distância (sem fototipo técnico; a clínica avalia). */
export const PORTAL_CAMPOS_DEPILACAO_LASER = [
  { key: "areas_tratar", label: "Quais áreas você quer depilar?", type: "textarea", placeholder: "Ex.: axila, virilha, buço, pernas…" },
  { key: "cor_pelo", label: "Qual a cor do seu pelo?", type: "select", options: COR_PELO_OPCOES },
  { key: "espessura_pelo", label: "Seu pelo é fino, médio ou grosso?", type: "select", options: ESPESSURA_PELO_OPCOES },
  sol,
  fotossensibilizante,
  PS.isotretinoina,
  gestante,
  PS.amamentando,
  tatuagem,
  PS.queloide,
  herpes,
  epilepsia,
  metodo,
  sessoes,
  reacoes,
  { key: "outras_informacoes", label: "Outras informações que gostaria de contar", type: "textarea", placeholder: "Remédios, hormônios, alergias…" },
];

export const PORTAL_ETAPAS_DEPILACAO_LASER = [
  { titulo: "Áreas e pelo", keys: ["areas_tratar", "cor_pelo", "espessura_pelo"] },
  { titulo: "Sol e remédios", keys: ["exposicao_solar_recente", "medicamento_fotossensibilizante", "isotretinoina"] },
  { titulo: "Saúde", keys: ["gestante", "amamentando", "tatuagem_mancha_area", "queloide", "herpes", "epiletico"] },
  { titulo: "Depilação anterior", keys: ["metodo_depilacao_recente", "sessoes_anteriores", "reacoes_anteriores", "outras_informacoes"] },
];

const SIM = (v) => String(v || "").toLowerCase() === "sim";

/** Alertas próprios do laser (somados aos gerais de alertasContraindicacao). */
export function alertasDepilacaoLaser(f = {}) {
  const out = [];
  const add = (nivel, chave, texto) => out.push({ nivel, chave, texto });
  if (SIM(f.exposicao_solar_recente)) add("alto", "exposicao_solar_recente", "Sol ou bronzeamento nas últimas 4 semanas: risco de queimadura e mancha. Costuma-se adiar a sessão ou baixar a energia.");
  if (SIM(f.medicamento_fotossensibilizante)) add("alto", "medicamento_fotossensibilizante", "Remédio ou ácido fotossensibilizante: confira o tempo de suspensão antes de disparar.");
  if (SIM(f.tatuagem_mancha_area)) add("alto", "tatuagem_mancha_area", "Tatuagem, maquiagem definitiva ou mancha na área: não disparar sobre ela (proteja ou desvie).");
  if (["V", "VI"].includes(String(f.fototipo || "").toUpperCase())) add("atencao", "fototipo", "Fototipo V ou VI: use o laser e os parâmetros indicados para pele escura e faça teste em área pequena.");
  if (["loiro", "branco_grisalho", "ruivo"].includes(String(f.cor_pelo || ""))) add("atencao", "cor_pelo", "Pelo claro, ruivo ou branco responde pouco ao laser: alinhe a expectativa com a paciente.");
  if (SIM(f.metodo_depilacao_recente)) add("atencao", "metodo_depilacao_recente", "Cera, pinça ou linha recentes tiram a raiz que o laser precisa: oriente só lâmina ou creme entre as sessões.");
  if (SIM(f.reacoes_anteriores)) add("atencao", "reacoes_anteriores", "Reação em sessão anterior: revise os parâmetros usados e faça teste antes.");
  return out;
}
