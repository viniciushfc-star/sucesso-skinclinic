/**
 * Planos do próprio SkinClinic (o que cada clínica assina). Regras puras,
 * usadas pela tela (Empresa → Assinatura) e pelo servidor (trava da IA).
 *
 * Valores são referência inicial, não preço definitivo: mude aqui e o app
 * inteiro acompanha. A cobrança automática ainda está em stand by
 * (ASSINATURA_COBRANCA_ENABLED); hoje o plano é ligado pela equipe SkinClinic.
 */

export const ASSINATURA_COBRANCA_ENABLED = false;

/** Dias de teste grátis e de tolerância depois do vencimento. */
export const DIAS_TESTE = 14;
export const DIAS_TOLERANCIA = 7;

export const PLANOS = {
  essencial: {
    id: "essencial",
    nome: "Essencial",
    preco: 98,
    ia: false,
    resumo: "Agenda, pacientes, financeiro, estoque, portal e relacionamento.",
    limites: { membros: 5, ia_mes: 0 },
  },
  ia: {
    id: "ia",
    nome: "Com IA",
    preco: 149,
    ia: true,
    resumo: "Tudo do Essencial + copiloto, análise de pele, protocolo, marketing e leitura de notas com IA.",
    limites: { membros: 10, ia_mes: 300 },
  },
};

export const LISTA_PLANOS = Object.values(PLANOS);

export const STATUS_ASSINATURA = {
  piloto: "Clínica piloto (sem cobrança)",
  teste: "Em teste grátis",
  ativa: "Ativa",
  atrasada: "Pagamento atrasado",
  suspensa: "Suspensa",
  cancelada: "Cancelada",
};

export function planoValido(id) {
  return PLANOS[id] ? id : "";
}

export function precoBrl(n) {
  return "R$ " + Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function somarDias(iso, dias) {
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Situação real da assinatura hoje (aplica fim do teste e tolerância).
 * Sem linha no banco = clínica piloto com tudo liberado (não quebra quem já usa).
 * @returns {{ plano, status, liberado, ia, aviso, diasRestantes }}
 */
export function situacaoAssinatura(row, hoje) {
  const h = String(hoje || new Date().toISOString()).slice(0, 10);
  if (!row) {
    return { plano: PLANOS.ia, status: "piloto", liberado: true, ia: true, aviso: "", diasRestantes: null };
  }
  const plano = PLANOS[planoValido(row.plano) || "essencial"];
  let status = STATUS_ASSINATURA[row.status] ? row.status : "ativa";
  let aviso = "";
  let diasRestantes = null;
  const diff = (a, b) => Math.round((new Date(`${a}T12:00:00Z`) - new Date(`${b}T12:00:00Z`)) / 86400000);

  if (status === "teste") {
    const fim = row.teste_ate ? String(row.teste_ate).slice(0, 10) : somarDias(row.created_at || h, DIAS_TESTE);
    diasRestantes = diff(fim, h);
    if (diasRestantes < 0) {
      status = "suspensa";
      aviso = "O teste grátis terminou. Escolha um plano para continuar.";
    } else {
      aviso = diasRestantes === 0 ? "Último dia de teste grátis." : `Faltam ${diasRestantes} dia(s) de teste grátis.`;
    }
  } else if ((status === "ativa" || status === "atrasada") && row.vence_em) {
    const venc = String(row.vence_em).slice(0, 10);
    const atraso = diff(h, venc);
    if (atraso > DIAS_TOLERANCIA) {
      status = "suspensa";
      aviso = "Pagamento em atraso há mais de uma semana. Regularize para voltar a usar.";
    } else if (atraso > 0) {
      status = "atrasada";
      diasRestantes = DIAS_TOLERANCIA - atraso;
      aviso = `Mensalidade venceu em ${venc.split("-").reverse().join("/")}. Faltam ${diasRestantes} dia(s) de tolerância.`;
    } else {
      diasRestantes = -atraso;
    }
  } else if (status === "atrasada") {
    aviso = "Pagamento atrasado. Regularize para não suspender.";
  }

  const liberado = status !== "suspensa" && status !== "cancelada";
  return { plano, status, liberado, ia: liberado && plano.ia, aviso, diasRestantes };
}

/** Recurso dentro do limite do plano? `uso` = quantidade atual. */
export function dentroDoLimite(plano, recurso, uso) {
  const lim = plano?.limites?.[recurso];
  if (lim == null) return true;
  return Number(uso || 0) < lim;
}

/** Texto para quando a IA está bloqueada pelo plano. */
export function mensagemSemIA(sit) {
  if (sit && !sit.liberado) return sit.aviso || "Assinatura suspensa. Regularize em Configurações › Assinatura do SkinClinic.";
  return "O plano Essencial não inclui IA. Troque para o plano Com IA em Configurações › Assinatura do SkinClinic.";
}
