/**
 * Erros da Meta (WhatsApp Cloud API) em português simples, com o que fazer.
 * Códigos: developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
 */
const POR_CODIGO = {
  0: "A Meta não conseguiu confirmar a conta. Conecte de novo.",
  10: "A chave não tem permissão para o WhatsApp. Gere a chave com whatsapp_business_messaging e whatsapp_business_management.",
  100: "Algum dado não confere (ID do número ou da conta). Copie de novo em WhatsApp › Configuração da API.",
  190: "A chave de acesso venceu ou foi revogada. Gere uma chave permanente (usuário do sistema) e conecte de novo.",
  200: "A chave não tem permissão para esta conta do WhatsApp. Confira se o usuário do sistema foi adicionado à conta.",
  368: "A Meta bloqueou temporariamente este número por violação de política. Veja o aviso no Gerenciador do WhatsApp.",
  4: "Muitas tentativas em pouco tempo. Espere alguns minutos e tente de novo.",
  80007: "Limite de envios da Meta atingido. Espere alguns minutos e tente de novo.",
  130429: "Limite de envios da Meta atingido. Espere alguns minutos e tente de novo.",
  131000: "A Meta teve um erro do lado dela. Tente de novo em instantes.",
  131005: "A chave não tem permissão para enviar por este número.",
  131008: "Faltou um dado obrigatório no envio.",
  131009: "Algum dado do envio não confere.",
  131021: "O número de destino é o próprio número da clínica.",
  131026: "A mensagem não chegou: o número não tem WhatsApp ou não aceita mensagens agora.",
  131030: "Número de teste da Meta: só envia para os números cadastrados na lista de teste (WhatsApp › Configuração da API › Para).",
  131031: "A conta do WhatsApp da clínica está bloqueada pela Meta. Veja o aviso no Gerenciador do WhatsApp.",
  131042: "Falta forma de pagamento na conta do WhatsApp Business. Cadastre em business.facebook.com › Cobrança.",
  131045: "O número ainda não foi registrado. Termine o cadastro do número no Gerenciador do WhatsApp.",
  131047: "Já passaram 24 horas da última mensagem da paciente. Fora dessa janela só dá para enviar modelo aprovado.",
  131051: "Tipo de mensagem não suportado.",
  131056: "Muitas mensagens para o mesmo número em pouco tempo. Espere um pouco.",
  132000: "O número de dados do modelo não confere com o modelo aprovado.",
  132001: "O modelo de mensagem não existe ou ainda não foi aprovado neste idioma.",
  132005: "O texto do modelo ficou grande demais.",
  132007: "O modelo foi recusado por violar a política da Meta.",
  132012: "Os dados do modelo estão em formato errado.",
  132015: "O modelo foi pausado pela Meta por baixa qualidade.",
  133000: "O cadastro do número não terminou. Refaça a verificação do número.",
  133004: "O servidor da Meta está indisponível. Tente de novo em instantes.",
  133005: "PIN de duas etapas errado.",
  133010: "O número ainda não está registrado na Meta. Termine o cadastro do número.",
  135000: "Erro genérico da Meta. Tente de novo; se continuar, reconecte o número.",
};

/** Recebe o objeto `error` da Meta (ou o JSON inteiro) e devolve texto em português. */
export function erroMetaPt(erro) {
  const e = erro?.error || erro || {};
  const codigo = Number(e.code);
  const sub = Number(e.error_subcode);
  if (codigo === 190 && sub === 463) return "A chave de acesso venceu. Gere uma chave permanente (usuário do sistema) e conecte de novo.";
  if (POR_CODIGO[codigo]) return POR_CODIGO[codigo];
  const det = e.error_data?.details || e.error_user_msg || e.message;
  return det ? `A Meta recusou: ${String(det).slice(0, 200)}` : "A Meta recusou o pedido. Tente de novo em instantes.";
}
