/** Texto para mandar à paciente com o Pix copia e cola (sem DOM). */
const brl = (v) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;

export function textoPixParaPaciente({ nome, clinica, valor, copiaECola }) {
  const primeiro = String(nome || "").trim().split(/\s+/)[0];
  return `${primeiro ? `Olá, ${primeiro}! ` : ""}Segue o Pix de ${brl(valor)}${clinica ? ` da ${clinica}` : ""}. Copie o código abaixo e cole no app do seu banco, na opção Pix Copia e Cola:\n\n${copiaECola}`;
}
