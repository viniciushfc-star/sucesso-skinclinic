/**
 * Avisos legais mostrados na tela (um lugar só, para não divergirem).
 * Detalhes e fundamentos: docs/LEGAL-IA-E-ASSINATURA.md.
 * Não é parecer jurídico: a clínica deve revisar com o advogado dela.
 */

/** Versão do texto de consentimento das fotos para IA (citada na documentação; mude quando o texto mudar). */
export const VERSAO_CONSENTIMENTO_IA = "ia-fotos-2026-12";

/** Portal da paciente: antes de enviar fotos para a análise de pele. */
export const CONSENTIMENTO_IA_FOTOS =
  "Autorizo a clínica a usar minhas fotos e respostas para uma análise preliminar da pele. " +
  "As imagens são processadas por um serviço de inteligência artificial contratado (que pode ficar fora do Brasil), " +
  "com contrato de proteção de dados, sem uso para treinar a IA e sem meu nome junto. " +
  "O resultado só vale depois de revisado por um profissional da clínica. Posso pedir a exclusão a qualquer momento.";

/** Ficha da paciente (equipe): o que a clínica precisa saber antes de liberar a análise. */
export const AVISO_IA_CLINICA =
  "As fotos vão para o serviço de IA contratado pelo SkinClinic sem nome nem CPF, com contrato de proteção de dados e sem uso para treino. " +
  "A paciente autoriza no portal antes de enviar. A clínica continua responsável por revisar o resultado.";

/** Assinatura que o app oferece hoje (nome + desenho + data, IP, aparelho e código do texto). */
export const TIPO_ASSINATURA = "simples";

/** Aviso para a equipe, na tela de contratos. */
export const AVISO_ASSINATURA_CLINICA =
  "Esta é uma assinatura eletrônica simples: vale como prova de que a paciente leu e aceitou (data, hora, IP, aparelho e código do texto), " +
  "mas não é certificado digital ICP-Brasil. Para documentos que a lei ou o conselho exigem com certificado " +
  "(por exemplo, prontuário 100% sem papel ou receita de medicamento controlado), use uma plataforma com ICP-Brasil ou colha a assinatura em papel.";

/** Aviso para a paciente, no portal, antes de assinar. */
export const AVISO_ASSINATURA_PACIENTE =
  "Esta é uma assinatura eletrônica simples, aceita como prova do seu aceite. Não usa certificado digital (ICP-Brasil).";
