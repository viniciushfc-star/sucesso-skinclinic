/**
 * Avisos da clínica: fato da operação, com org. Sem WhatsApp em massa. Sem IA.
 */

export const TITULO_AVISO = {
  sem_responsavel: "Agendamentos sem responsável",
  espera: "Pessoas na lista de espera",
  pre_cadastro: "Novo cadastro pelo link",
  reenvio_cadastro: "Paciente preencheu o link de novo",
};

/** De quanto em quanto tempo o app procura cadastro novo enquanto está aberto. */
export const INTERVALO_PRE_CADASTRO_MS = 2 * 60 * 1000;

export function recusarAvisoSemOrg(orgId) {
  return !String(orgId || "").trim();
}

export function deveCriarAviso({ qtd = 0, jaExisteNaoLida = false } = {}) {
  return Number(qtd) > 0 && !jaExisteNaoLida;
}

/**
 * Cadastro pelo link: avisa só quando chegou gente nova desde o último aviso
 * (não repete o mesmo aviso depois de lido enquanto a clínica não aprova).
 * @returns {{ criar: boolean, guardar: number|null }} guardar = nova contagem a lembrar (null = não mexe)
 */
export function decisaoAvisoPreCadastro({ qtd = 0, ultimaQtd = 0, jaExisteNaoLida = false } = {}) {
  const n = Math.max(0, Number(qtd) || 0);
  const ultima = Math.max(0, Number(ultimaQtd) || 0);
  if (n < ultima) return { criar: false, guardar: n };
  if (n > ultima && !jaExisteNaoLida) return { criar: true, guardar: n };
  return { criar: false, guardar: null };
}

/**
 * Quem já é paciente preencheu o link de novo: a ficha não muda, a clínica é avisada.
 * @param {{ name: string, cadastro_link_reenviado_em: string }[]} linhas reenvios mais novos que o último aviso
 * @returns {{ mensagem: string, ate: string } | null} ate = data do reenvio mais recente (para não repetir)
 */
export function avisoReenvioCadastro(linhas = []) {
  const lista = (linhas || []).filter((l) => l && l.cadastro_link_reenviado_em);
  if (!lista.length) return null;
  const ate = lista.map((l) => String(l.cadastro_link_reenviado_em)).sort().pop();
  const nomes = lista.map((l) => String(l.name || "").trim()).filter(Boolean);
  const quem = nomes.length > 1 ? `${nomes[0]} e mais ${nomes.length - 1}` : nomes[0] || "Uma paciente";
  const verbo = nomes.length > 1 ? "já são pacientes e preencheram" : "já é paciente e preencheu";
  return {
    mensagem: `${quem} ${verbo} o link de cadastro de novo. A ficha não foi alterada: confirme se algum dado mudou e atualize na ficha.`,
    ate,
  };
}

export function mensagemAviso(tipo, qtd) {
  const n = Math.max(0, Number(qtd) || 0);
  if (tipo === "sem_responsavel") {
    return `${n} horário(s) nos próximos 7 dias ainda sem responsável. Atribua na agenda. O sistema não acusa e não bloqueia.`;
  }
  if (tipo === "espera") {
    return `${n} pessoa(s) na espera. Quando abrir vaga, o encaixe sugere; você confirma. WhatsApp não sai daqui.`;
  }
  if (tipo === "pre_cadastro") {
    return `${n} pré-cadastro(s) esperando aprovação. Abra Pacientes, toque em "Ver pré-cadastros", confira os dados e aprove na ficha.`;
  }
  return "";
}
