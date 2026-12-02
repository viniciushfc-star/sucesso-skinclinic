/**
 * Regras da ficha de anamnese (sem DOM): perguntas de segurança, opções de água,
 * alertas de contraindicação, campos só para quem pode gestar e cópia da última ficha.
 *
 * Os alertas são lembretes para a profissional conferir — não são diagnóstico nem
 * bloqueiam o atendimento. A decisão é sempre de quem atende.
 */

/** Ingestão de água sem faixas sobrepostas. Valores antigos continuam legíveis. */
export const AGUA_OPCOES = [
  { value: "menos_1l", label: "Menos de 1 L (até 4 copos)" },
  { value: "1_2l", label: "De 1 a 2 L (5 a 8 copos)" },
  { value: "mais_2l", label: "Mais de 2 L (mais de 8 copos)" },
  // Respostas de fichas antigas: só aparecem ao abrir uma ficha que as usou.
  { value: "2_4_copos", label: "2 a 4 copos (ficha antiga)", legado: true },
  { value: "3_5_copos", label: "3 a 5 copos (ficha antiga)", legado: true },
  { value: "5_7_copos", label: "5 a 7 copos (ficha antiga)", legado: true },
  { value: "menos_2l", label: "Menos de 2 L (ficha antiga)", legado: true },
];

/** Perguntas que dependem de poder gestar (escondidas para sexo masculino). */
export const CAMPOS_SO_GESTACAO = new Set(["gestante", "amamentando", "ciclo_menstrual", "dum", "contraceptivo"]);

/** Perguntas de segurança que faltavam (reaproveitadas nas três áreas). */
export const PERGUNTAS_SEGURANCA = {
  amamentando: { key: "amamentando", label: "Está amamentando?", type: "sim_nao" },
  isotretinoina: { key: "isotretinoina", label: "Usa ou usou isotretinoína (Roacutan) nos últimos 6 meses?", type: "sim_nao_complement", complementPlaceholder: "Quando parou?" },
  anticoagulante: { key: "anticoagulante", label: "Usa anticoagulante ou AAS (aspirina) com frequência?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
  herpes: { key: "herpes", label: "Tem herpes labial com frequência?", type: "sim_nao" },
  autoimune: { key: "autoimune", label: "Tem doença autoimune (lúpus, vitiligo, psoríase, outra)?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
  queloide: { key: "queloide", label: "Tem tendência a queloide ou cicatriz alta?", type: "sim_nao" },
  alergia_anestesico: { key: "alergia_anestesico", label: "Alergia a anestésico (lidocaína) ou a algum produto injetável?", type: "sim_nao_complement", complementPlaceholder: "Qual?" },
};

const SIM = (v) => String(v || "").toLowerCase() === "sim";

/** Sexo masculino no cadastro ("masculino", "M", "homem"). Vazio ou outro → mostra tudo. */
export function ehMasculino(sexo) {
  const s = String(sexo || "").trim().toLowerCase();
  return s === "m" || s.startsWith("masc") || s === "homem";
}

/** Remove as perguntas de gestação para quem é do sexo masculino. */
export function camposParaSexo(campos, sexo) {
  if (!ehMasculino(sexo)) return campos;
  return campos.filter((c) => !CAMPOS_SO_GESTACAO.has(c.key));
}

/**
 * Alertas de contraindicação a partir das respostas.
 * nivel "alto" = conferir antes de qualquer procedimento; "atencao" = cuidado específico.
 * area: "rosto_pele" | "rosto_injetaveis" | "corporal" | "capilar" (ajusta o texto quando faz sentido).
 */
export function alertasContraindicacao(ficha = {}, { area = "" } = {}) {
  const f = ficha || {};
  const out = [];
  const add = (nivel, chave, texto) => out.push({ nivel, chave, texto });
  const injetavel = area === "rosto_injetaveis";

  if (SIM(f.gestante)) {
    add("alto", "gestante", injetavel
      ? "Gestante: toxina, preenchimento e bioestimulador costumam ser adiados. Confirme com a profissional responsável."
      : "Gestante: evitar ácidos e peelings químicos, laser e eletroterapia. Confirme com a profissional responsável.");
  }
  if (SIM(f.amamentando)) {
    add("atencao", "amamentando", "Amamentando: costuma-se adiar toxina, preenchimento e ácidos mais fortes. Confirme a conduta.");
  }
  if (SIM(f.isotretinoina)) {
    add("alto", "isotretinoina", "Isotretinoína nos últimos 6 meses: evitar peelings, laser, microagulhamento e procedimentos ablativos.");
  }
  if (SIM(f.marca_passo)) {
    add("alto", "marca_passo", "Marca-passo: não usar radiofrequência, corrente elétrica nem eletroestimulação.");
  }
  if (SIM(f.tumor_lesao_cancerosa)) {
    add("alto", "tumor_lesao_cancerosa", "Lesão cancerosa ou tumor: não tratar a região sem liberação médica.");
  }
  if (SIM(f.anticoagulante)) {
    add("atencao", "anticoagulante", "Anticoagulante ou AAS: mais risco de hematoma em injetáveis e microagulhamento.");
  }
  if (SIM(f.alergia_anestesico)) {
    add("alto", "alergia_anestesico", "Alergia a anestésico ou injetável: conferir a composição de cada produto antes de aplicar.");
  }
  if (SIM(f.alergias_cremes)) {
    add("atencao", "alergias_cremes", "Alergia a cremes ou loções: conferir os produtos que serão usados.");
  }
  if (SIM(f.herpes)) {
    add("atencao", "herpes", "Herpes labial frequente: avaliar prevenção antes de procedimentos perto da boca (lábios, peeling, laser).");
  }
  if (SIM(f.autoimune)) {
    add("atencao", "autoimune", "Doença autoimune: avaliar com cuidado bioestimuladores, preenchimentos e procedimentos que inflamam a pele.");
  }
  if (SIM(f.queloide)) {
    add("atencao", "queloide", "Tendência a queloide: cuidado com microagulhamento, peelings profundos e laser.");
  }
  if (SIM(f.diabetico)) {
    add("atencao", "diabetico", "Diabetes: cicatrização pode ser mais lenta; cuidado com procedimentos que ferem a pele.");
  }
  if (SIM(f.epiletico)) {
    add("atencao", "epiletico", "Epilepsia: evitar luz pulsada e estímulos luminosos intensos.");
  }
  if (SIM(f.cirurgia_recente)) {
    add("atencao", "cirurgia_recente", "Cirurgia recente: confirmar a liberação médica para a área a ser tratada.");
  }
  return out.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === "alto" ? -1 : 1));
}

/** Campos que não fazem sentido copiar de uma ficha antiga (são da sessão, não da pessoa). */
const NAO_COPIAR = new Set(["pontos_aplicacao", "prontuario_visual_3d", "dum", "resultado_atendeu"]);

/** Respostas da última ficha prontas para preencher a nova (só texto, sem os pontos do mapa). */
export function respostasParaCopiar(fichaAnterior = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fichaAnterior || {})) {
    if (NAO_COPIAR.has(k)) continue;
    if (v == null || typeof v === "object") continue;
    const s = String(v).trim();
    if (s) out[k] = s;
  }
  return out;
}

/* ---------- Assinatura da paciente na ficha ---------- */

export const DECLARACAO_ANAMNESE =
  "Declaro que as informações desta ficha são verdadeiras e completas. " +
  "Fui orientada a avisar a clínica se algo mudar (gestação, medicamentos, alergias ou doenças).";

/** Chave onde a assinatura fica dentro da ficha (não entra no texto assinado). */
export const CHAVE_ASSINATURA = "assinatura_paciente";

/** Texto estável das respostas (ordem das chaves fixa), sem a própria assinatura. */
export function textoAssinadoAnamnese(ficha = {}) {
  const ordenar = (v) => {
    if (v == null) return null;
    if (Array.isArray(v)) return v.map(ordenar);
    if (typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v).sort()) out[k] = ordenar(v[k]);
      return out;
    }
    return v;
  };
  const sem = { ...(ficha || {}) };
  delete sem[CHAVE_ASSINATURA];
  return JSON.stringify(ordenar(sem));
}

/** SHA-256 (hex) das respostas, para ver depois se algo mudou após assinar. */
export async function hashAnamnese(ficha = {}) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return "";
  const buf = await subtle.digest("SHA-256", new TextEncoder().encode(textoAssinadoAnamnese(ficha)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Monta o bloco de assinatura que vai junto da ficha salva. */
export async function montarAssinaturaAnamnese({ ficha, nome, imagem, agora = new Date() }) {
  return {
    nome: String(nome || "").trim(),
    imagem,
    assinado_em: agora.toISOString(),
    declaracao: DECLARACAO_ANAMNESE,
    hash: await hashAnamnese(ficha),
  };
}

/** "ok" = respostas iguais às assinadas; "mudou" = algo diferente; "" = sem assinatura. */
export async function conferirAssinaturaAnamnese(ficha = {}) {
  const a = ficha?.[CHAVE_ASSINATURA];
  if (!a?.hash) return "";
  return (await hashAnamnese(ficha)) === a.hash ? "ok" : "mudou";
}

/** Ficha sem a assinatura (imagem): para mandar à IA ou comparar respostas. */
export function fichaSemAssinatura(ficha) {
  if (!ficha || typeof ficha !== "object" || !(CHAVE_ASSINATURA in ficha)) return ficha;
  const { [CHAVE_ASSINATURA]: _a, ...resto } = ficha;
  return resto;
}
