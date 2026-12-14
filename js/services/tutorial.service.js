/**
 * Modo tutorial — passo a passo para implementação e familiarização com o app.
 * Cada passo navega para uma view e exibe um cartão com título e texto.
 */

const STORAGE_KEY = "skinclinic_tutorial";
const STORAGE_KEY_DONE = "skinclinic_tutorial_done";

/** Passos do tutorial: view + título + texto */
export const TUTORIAL_STEPS = [
  {
    view: "dashboard",
    title: "Hoje",
    body: "O que fazer agora: os horários do dia, quem já chegou e o que falta. A aba «Mês» mostra o resumo do mês.",
  },
  {
    view: "clientes",
    title: "Pacientes",
    body: "Cadastre pelo botão «Novo paciente». Para trazer muitos de uma vez, use «Importar pacientes»: aceita planilha e mostra uma prévia antes de gravar.",
  },
  {
    view: "agenda",
    title: "Agenda",
    body: "Toque num espaço vazio da grade para marcar um horário. Os aniversariantes aparecem embaixo da lista do dia.",
  },
  {
    view: "agenda",
    title: "Dar baixa e cobrar por Pix",
    body: "Toque no horário: o painel mostra a próxima ação. No fim, «Finalizar atendimento» anota o que foi feito e mostra o total já com os descontos; com Pix, o código sai ali mesmo e a baixa entra sozinha no Financeiro.",
  },
  {
    view: "procedimento",
    title: "Procedimentos",
    body: "Cadastre cada serviço e o valor. Use o bloco «Apoio à precificação» ao criar/editar para sugerir preço com base em custo e margem.",
  },
  {
    view: "empresa-clinica",
    title: "Minha clínica",
    body: "Nome, endereço e logo da clínica. Em Configurações cada assunto tem a sua página: «Agendamento online» tem o link para mandar às pacientes, «Receber pagamentos» liga o Pix e «WhatsApp» conecta o número da clínica.",
  },
  {
    view: "financeiro",
    title: "Custo fixo",
    body: "No Financeiro, use a aba «Custo fixo» para marcar os custos da clínica (aluguel, luz, etc.) e criar os lançamentos. Depois você ajusta na aba «Visão geral».",
    openTab: "custo-fixo",
  },
  {
    view: "financeiro",
    title: "Financeiro",
    body: "Entradas e saídas da clínica. A baixa e o Pix já lançam aqui sozinhos; o resto você lança à mão ou importa o extrato do banco.",
  },
  {
    view: "para-clinicas",
    title: "Central de ajuda",
    body: "Dúvidas frequentes e atalhos para as telas. Você pode iniciar este tutorial de novo a qualquer momento pelo menu.",
  },
];

export function getTotalSteps() {
  return TUTORIAL_STEPS.length;
}

export function getStep(index) {
  if (index < 0 || index >= TUTORIAL_STEPS.length) return null;
  return { index, ...TUTORIAL_STEPS[index] };
}

/** Retorna o último passo em que o usuário parou (0 se nunca fez). */
export function getSavedStep() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return 0;
    const n = parseInt(raw, 10);
    if (Number.isNaN(n) || n < 0) return 0;
    return Math.min(n, TUTORIAL_STEPS.length - 1);
  } catch (_) {
    return 0;
  }
}

export function setSavedStep(index) {
  try {
    localStorage.setItem(STORAGE_KEY, String(index));
  } catch (_) {}
}

/** Marca o tutorial como concluído (para não forçar no primeiro acesso, só guardar preferência). */
export function markTutorialDone() {
  try {
    localStorage.setItem(STORAGE_KEY_DONE, "1");
  } catch (_) {}
}

export function wasTutorialDone() {
  try {
    return localStorage.getItem(STORAGE_KEY_DONE) === "1";
  } catch (_) {
    return false;
  }
}

/** Limpa o passo salvo e o “concluído” (útil para “Refazer tutorial”). */
export function resetTutorial() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY_DONE);
  } catch (_) {}
}
