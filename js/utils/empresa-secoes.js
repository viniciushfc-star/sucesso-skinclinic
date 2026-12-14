/**
 * "Dados da empresa" dividido em páginas curtas.
 * Uma só tela (#view-empresa) e uma rota por página (empresa-clinica, empresa-pagamentos…):
 * cada rota mostra só os blocos marcados com o data-secao dela e grava só os campos dela,
 * para salvar numa página nunca apagar o que está em outra.
 */

export const SECOES_EMPRESA = Object.freeze({
  clinica: Object.freeze({
    rota: "empresa-clinica",
    titulo: "Minha clínica",
    frase: "Nome, logo, endereço, dados fiscais e salas da clínica.",
    campos: Object.freeze([
      "name", "cidade", "estado", "logo_url", "endereco", "cep", "complemento", "cnpj", "telefone",
      "menu_anamnese_visible", "brinde_aniversario_habilitado",
    ]),
  }),
  agendamento: Object.freeze({
    rota: "empresa-agendamento",
    titulo: "Agendamento online e cadastro",
    frase: "Links para a paciente marcar horário ou se cadastrar sozinha. Mande no Instagram ou no WhatsApp.",
    campos: Object.freeze([]),
  }),
  pagamentos: Object.freeze({
    rota: "empresa-pagamentos",
    titulo: "Receber pagamentos",
    frase: "Pix, sinal e nota fiscal: o dinheiro cai na conta da clínica e a baixa entra sozinha no Financeiro.",
    campos: Object.freeze(["nota_fiscal_emitir_url"]),
  }),
  whatsapp: Object.freeze({
    rota: "empresa-whatsapp",
    titulo: "WhatsApp",
    frase: "Conecte o número da clínica para a paciente receber o lembrete e confirmar sozinha.",
    campos: Object.freeze([]),
  }),
  fidelizar: Object.freeze({
    rota: "empresa-fidelizar",
    titulo: "Fidelizar pacientes",
    frase: "Clube de assinatura, avaliação no Google, indicação e cartão fidelidade: o que faz a paciente voltar.",
    campos: Object.freeze(["fidelidade_visitas"]),
  }),
  idioma: Object.freeze({
    rota: "empresa-idioma",
    titulo: "Idioma e país",
    frase: "O idioma do app, o país e a moeda da clínica.",
    campos: Object.freeze([]),
  }),
  assinatura: Object.freeze({
    rota: "empresa-assinatura",
    titulo: "Assinatura do SkinClinic",
    frase: "Seu plano no SkinClinic, a situação do pagamento e a troca de plano.",
    campos: Object.freeze([]),
  }),
});

/** Página aberta pela rota antiga "empresa" (links salvos, guia de primeiro uso). */
export const SECAO_PADRAO = "clinica";

/** Rotas do SPA → seção. Inclui a rota antiga "empresa". */
export const ROTAS_EMPRESA = Object.freeze(
  Object.fromEntries([
    ["empresa", SECAO_PADRAO],
    ...Object.entries(SECOES_EMPRESA).map(([secao, s]) => [s.rota, secao]),
  ])
);

export function secaoDaRota(rota) {
  return ROTAS_EMPRESA[rota] || SECAO_PADRAO;
}

export function rotaDaSecao(secao) {
  return SECOES_EMPRESA[secao]?.rota || SECOES_EMPRESA[SECAO_PADRAO].rota;
}

/** A página tem campos para o botão Salvar? */
export function secaoTemSalvar(secao) {
  return (SECOES_EMPRESA[secao]?.campos || []).length > 0;
}

/**
 * Só os campos da página. Os outros ficam de fora (undefined), e o serviço
 * do perfil não mexe no que não recebe.
 */
export function payloadDaSecao(secao, valores) {
  const campos = SECOES_EMPRESA[secao]?.campos || [];
  const out = {};
  for (const c of campos) {
    if (valores && Object.prototype.hasOwnProperty.call(valores, c)) out[c] = valores[c];
  }
  return out;
}
