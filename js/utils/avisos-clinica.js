/**
 * Avisos da clínica: fato da operação, com org. Sem WhatsApp em massa. Sem IA.
 */

export const TITULO_AVISO = {
  sem_responsavel: "Agendamentos sem responsável",
  espera: "Pessoas na lista de espera",
  pre_cadastro: "Novo cadastro pelo link",
  reenvio_cadastro: "Paciente preencheu o link de novo",
};

/**
 * Aviso que leva a algum lugar quando a pessoa toca nele.
 * @returns {"pre_cadastro" | "reenvio_cadastro" | null}
 */
export function destinoAviso(titulo) {
  const t = String(titulo || "").trim();
  if (t === TITULO_AVISO.pre_cadastro) return "pre_cadastro";
  if (t === TITULO_AVISO.reenvio_cadastro) return "reenvio_cadastro";
  return null;
}

/**
 * Para onde o toque no aviso leva: um cadastro só abre a ficha; vários abrem a lista filtrada.
 * @param {"pre_cadastro" | "reenvio_cadastro" | null} destino
 * @param {{ id: string }[]} fichas as mais recentes primeiro
 * @returns {{ view: string, clientId?: string, estado?: string } | null}
 */
export function rotaDoAviso(destino, fichas = []) {
  if (!destino) return null;
  const ids = (fichas || []).map((f) => f?.id).filter(Boolean);
  if (destino === "reenvio_cadastro") {
    return ids.length ? { view: "cliente-perfil", clientId: ids[0] } : { view: "clientes" };
  }
  if (ids.length === 1) return { view: "cliente-perfil", clientId: ids[0] };
  return { view: "clientes", estado: "pre_cadastro" };
}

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
    return `${n} pré-cadastro(s) esperando aprovação. Toque aqui para abrir em Pacientes, confira os dados e aprove na ficha.`;
  }
  return "";
}
