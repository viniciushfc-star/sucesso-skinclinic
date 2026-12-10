/** Situação dos recebimentos (Pix e nota) em uma frase, para a tela de Empresa. */

export function resumoRecebimentos(s) {
  if (!s?.pix_ligado && !s?.nfse_ligado) return "Pix e nota fiscal pelo app ainda não foram ligados pelo SkinClinic.";
  if (s.provedor !== "asaas") return s.teste ? "Modo de teste: Pix e nota não valem de verdade." : "Recebimentos ligados.";
  if (!s.conta?.conectada) return "Falta conectar a conta Asaas da clínica.";
  const partes = [s.pix_ligado ? "Pix" : "", s.nfse_ligado ? "nota fiscal" : ""].filter(Boolean).join(" e ");
  return `${partes} pela conta Asaas ${s.conta.nome_conta ? `“${s.conta.nome_conta}”` : "da clínica"}${s.teste ? " (ambiente de teste)" : ""}.`;
}
