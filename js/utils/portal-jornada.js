/**
 * P2-6 — Minha jornada no portal. Só o validado; nunca ia_preliminar.
 */

export function nomePlanoPortal(protocol) {
  if (typeof protocol === "string") {
    const n = protocol.trim();
    if (!n || /ia_preliminar/i.test(n)) return "";
    return n.slice(0, 120);
  }
  if (!protocol || typeof protocol !== "object") return "";
  const n = String(protocol.nome || protocol.name || protocol.title || "").trim();
  if (!n || /ia_preliminar/i.test(n)) return "";
  return n.slice(0, 120);
}

export function proximoPassoJornada({
  today = "",
  cadastroCompleto = false,
  anamneses = [],
  analises = [],
  sessoes = [],
  analisesLiberadas = null,
} = {}) {
  const hoje = String(today || "").slice(0, 10);
  const lista = [...(sessoes || [])].filter((s) => s && s.data);
  const futuras = lista
    .filter((s) => String(s.data).slice(0, 10) >= hoje)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.hora || "").localeCompare(String(b.hora || "")));
  const proxima = futuras[0];
  if (proxima) {
    const hora = String(proxima.hora || "").slice(0, 5);
    return {
      estado: "feito",
      detalhe: `Comparecer em ${String(proxima.data).slice(0, 10)} às ${hora}.`,
      hash: "agenda",
    };
  }
  if (!cadastroCompleto) {
    return { estado: "pendente", detalhe: "Complete o cadastro.", hash: "completar-cadastro" };
  }
  if (!(anamneses || []).length) {
    return { estado: "pendente", detalhe: "Preencha a anamnese à distância.", hash: "anamnese" };
  }
  const limpas = (analises || []).map((a) => ({
    status: a?.status || "",
    texto_validado: a?.texto_validado || null,
  }));
  const validadas = limpas.filter((a) => a.texto_validado);
  const aguardando = limpas.filter((a) => a.status === "pending_validation" || a.status === "pendente");
  if (aguardando.length && !validadas.length) {
    return {
      estado: "aguardando",
      detalhe: "A clínica está validando sua análise de pele.",
      hash: "analise-pele",
    };
  }
  // A clínica liberou uma análise: é o próximo passo da paciente.
  if (Number(analisesLiberadas) > 0) {
    return {
      estado: "pendente",
      detalhe: "A clínica liberou sua análise de pele. Envie suas fotos.",
      hash: "analise-pele",
    };
  }
  return {
    estado: "pendente",
    detalhe: "Fale com a clínica para marcar o próximo horário.",
    hash: "agenda",
  };
}

export function buildPortalJornada({
  today = "",
  cadastroCompleto = false,
  anamneses = [],
  analises = [],
  sessoes = [],
  hasSkincare = false,
  protocol = null,
  planoNome = "",
  records = [],
  analisesLiberadas = null,
} = {}) {
  const hoje = String(today || "").slice(0, 10);
  const steps = [];

  steps.push({
    id: "cadastro",
    titulo: "Cadastro",
    estado: cadastroCompleto ? "feito" : "pendente",
    detalhe: cadastroCompleto ? "Seus dados estão com a clínica." : "Complete o cadastro pelo link que você recebeu.",
    hash: "completar-cadastro",
  });

  steps.push({
    id: "anamnese",
    titulo: "Anamnese",
    estado: (anamneses || []).length ? "feito" : "disponivel",
    detalhe: (anamneses || []).length
      ? `${anamneses.length} ficha(s) enviada(s).`
      : "Ficha de saúde para a clínica receber antes da consulta.",
    hash: "anamnese",
  });

  const limpas = (analises || []).map((a) => ({
    status: a?.status || "",
    texto_validado: a?.texto_validado || null,
  }));
  const validadas = limpas.filter((a) => a.texto_validado);
  const aguardando = limpas.filter((a) => a.status === "pending_validation" || a.status === "pendente");
  let peleEstado = "disponivel";
  let peleDetalhe = "Pré-análise com fotos. Não é diagnóstico; o profissional valida.";
  if (validadas.length) {
    peleEstado = "feito";
    peleDetalhe = "Devolutiva validada pela clínica.";
  } else if (aguardando.length) {
    peleEstado = "aguardando";
    peleDetalhe = "Aguardando validação da clínica.";
  } else if (analisesLiberadas !== null && Number(analisesLiberadas) > 0) {
    peleEstado = "pendente";
    peleDetalhe = "A clínica liberou: envie suas fotos.";
  } else if (analisesLiberadas !== null) {
    peleEstado = "aguardando";
    peleDetalhe = "A clínica libera a análise na hora certa.";
  }
  steps.push({
    id: "pele",
    titulo: "Análise de pele",
    estado: peleEstado,
    detalhe: peleDetalhe,
    hash: "analise-pele",
  });

  const nomePlano = nomePlanoPortal(protocol) || nomePlanoPortal(planoNome);
  if (nomePlano) {
    steps.push({
      id: "plano",
      titulo: "Plano de tratamento",
      estado: "feito",
      detalhe: nomePlano,
      hash: "evolucao",
    });
  }

  const nRec = (records || []).length;
  steps.push({
    id: "tratamentos",
    titulo: "Orientações",
    estado: nRec ? "feito" : "disponivel",
    detalhe: nRec ? `${nRec} orientação(ões) compartilhada(s) pela clínica.` : "Ainda sem orientação no portal.",
    hash: "",
  });

  const lista = [...(sessoes || [])].filter((s) => s && s.data);
  const futuras = lista
    .filter((s) => String(s.data).slice(0, 10) >= hoje)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.hora || "").localeCompare(String(b.hora || "")));
  const passadas = lista.filter((s) => String(s.data).slice(0, 10) < hoje);
  const proxima = futuras[0];
  let sessaoDetalhe = "Ainda sem horário marcado.";
  if (proxima) {
    const hora = String(proxima.hora || "").slice(0, 5);
    const proc = proxima.procedimento || proxima.name || "sessão";
    const planoTxt =
      proxima.sessao_plano && proxima.sessoes_plano
        ? ` (sessão ${proxima.sessao_plano} de ${proxima.sessoes_plano})`
        : "";
    sessaoDetalhe = `Próxima: ${String(proxima.data).slice(0, 10)} ${hora} — ${proc}${planoTxt}`;
  } else if (passadas.length) {
    sessaoDetalhe = `${passadas.length} sessão(ões) já realizadas.`;
  }
  steps.push({
    id: "sessoes",
    titulo: "Sessões",
    estado: proxima || passadas.length ? "feito" : "disponivel",
    detalhe: sessaoDetalhe,
    hash: "agenda",
  });

  if (hasSkincare) {
    steps.push({
      id: "skincare",
      titulo: "Skincare em casa",
      estado: "feito",
      detalhe: "Rotina liberada pela clínica.",
      hash: "skincare-rotina",
    });
  }

  const prox = proximoPassoJornada({
    today: hoje,
    cadastroCompleto,
    anamneses,
    analises,
    sessoes,
    analisesLiberadas,
  });
  steps.push({
    id: "proximo",
    titulo: "Próximo passo",
    estado: prox.estado,
    detalhe: prox.detalhe,
    hash: prox.hash,
  });

  return steps;
}

export function jornadaJsonProibido(steps) {
  return /ia_preliminar/i.test(JSON.stringify(steps || []));
}

const PRELIMINAR = "ia_" + "preliminar";

export function textoPortalSeguro(s) {
  const t = String(s ?? "");
  if (t.toLowerCase().includes(PRELIMINAR)) return "";
  return t;
}

export function dataHoraPortal(data, hora) {
  const d = String(data || "").slice(0, 10);
  const h = String(hora || "").slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return h || "";
  const [y, m, day] = d.split("-");
  const br = `${day}/${m}/${y}`;
  return h ? `${br} às ${h}` : br;
}

function rotuloAcaoHash(hash) {
  if (hash === "agenda") return "Ver agenda";
  if (hash === "anamnese") return "Abrir anamnese";
  if (hash === "analise-pele") return "Ver análise de pele";
  if (hash === "completar-cadastro") return "Completar cadastro";
  if (hash === "evolucao") return "Ver evolução";
  return "Continuar";
}

/**
 * Cartão do portal: próximo horário ou próximo passo.
 * Não inclui rascunho de IA.
 */
export function cartaoProximoPortal({
  today = "",
  cadastroCompleto = false,
  anamneses = [],
  analises = [],
  sessoes = [],
  analisesLiberadas = null,
} = {}) {
  const hoje = String(today || "").slice(0, 10);
  const futuras = [...(sessoes || [])]
    .filter((s) => s && s.data && String(s.data).slice(0, 10) >= hoje)
    .sort(
      (a, b) =>
        String(a.data).localeCompare(String(b.data)) ||
        String(a.hora || "").localeCompare(String(b.hora || ""))
    );
  const proxima = futuras[0];
  if (proxima) {
    const proc = String(proxima.procedimento || proxima.name || "sessão").trim() || "sessão";
    if (!textoPortalSeguro(proc)) {
      return {
        kicker: "Próximo horário",
        titulo: dataHoraPortal(proxima.data, proxima.hora),
        detalhe: "Sessão com a clínica",
        acao: "Ver agenda",
        hash: "agenda",
        tipo: "horario",
      };
    }
    return {
      kicker: "Próximo horário",
      titulo: dataHoraPortal(proxima.data, proxima.hora),
      detalhe: proc,
      acao: "Ver agenda",
      hash: "agenda",
      tipo: "horario",
    };
  }
  const passo = proximoPassoJornada({
    today: hoje,
    cadastroCompleto,
    anamneses,
    analises,
    sessoes,
    analisesLiberadas,
  });
  return {
    kicker: "Próximo passo",
    titulo: passo.detalhe,
    detalhe: "Só o que a clínica validou aparece aqui.",
    acao: rotuloAcaoHash(passo.hash),
    hash: passo.hash,
    tipo: passo.estado || "pendente",
  };
}

export function resumoSessoesPortal({ today = "", sessoes = [] } = {}) {
  const hoje = String(today || "").slice(0, 10);
  const lista = [...(sessoes || [])].filter((s) => s && s.data);
  const futuras = lista.filter((s) => String(s.data).slice(0, 10) >= hoje);
  const passadas = lista.filter((s) => String(s.data).slice(0, 10) < hoje);
  if (!lista.length) {
    return { futuras: 0, passadas: 0, texto: "Ainda sem sessões neste portal." };
  }
  if (futuras.length) {
    return {
      futuras: futuras.length,
      passadas: passadas.length,
      texto:
        passadas.length
          ? `${passadas.length} realizada(s) · ${futuras.length} à frente`
          : `${futuras.length} sessão(ões) à frente`,
    };
  }
  return {
    futuras: 0,
    passadas: passadas.length,
    texto: `${passadas.length} sessão(ões) já realizadas.`,
  };
}
