/**
 * Link de cadastro: a paciente preenche os próprios dados e a clínica aprova.
 * Regras puras, usadas pela página pública (cadastro.html) e pelos testes.
 * O banco confere de novo (create_public_pre_cadastro); aqui é para avisar cedo.
 */

export const VERSAO_TERMO_CADASTRO = "cadastro-link-1";

export const COMO_CONHECEU = [
  { id: "instagram", label: "Instagram" },
  { id: "indicacao", label: "Indicação de alguém" },
  { id: "google", label: "Google" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "passou_em_frente", label: "Passei em frente" },
  { id: "outro", label: "Outro" },
];

const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

export const soDigitos = (s) => String(s ?? "").replace(/\D/g, "");

/** CPF com dígitos verificadores válidos. */
export function cpfValido(cpf) {
  const d = soDigitos(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

function dataNascimentoOk(iso, hoje) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return false;
  return iso >= "1900-01-01" && iso <= hoje;
}

/**
 * Confere e limpa o formulário.
 * @returns {{ ok: boolean, erros: Record<string,string>, dados: object }}
 */
export function normalizarCadastro(input = {}, hoje = new Date().toISOString().slice(0, 10)) {
  const erros = {};
  const nome = String(input.nome ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (nome.length < 3 || !nome.includes(" ")) erros.nome = "Escreva nome e sobrenome.";

  const telefone = soDigitos(input.telefone);
  if (telefone.length < 10 || telefone.length > 13) erros.telefone = "WhatsApp com DDD, só números.";

  const email = String(input.email ?? "").trim().toLowerCase();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) erros.email = "E-mail inválido.";

  const nascimento = String(input.nascimento ?? "").trim();
  if (nascimento && !dataNascimentoOk(nascimento, hoje)) erros.nascimento = "Data de nascimento inválida.";

  const cpf = soDigitos(input.cpf);
  if (cpf && !cpfValido(cpf)) erros.cpf = "CPF inválido.";

  const cep = soDigitos(input.cep);
  if (cep && cep.length !== 8) erros.cep = "CEP com 8 números.";

  const estado = String(input.estado ?? "").trim().toUpperCase();
  if (estado && !UFS.includes(estado)) erros.estado = "Use a sigla do estado (ex.: SP).";

  const comoConheceu = COMO_CONHECEU.some((o) => o.id === input.como_conheceu) ? input.como_conheceu : "";

  if (input.aceite !== true) erros.aceite = "Para enviar, aceite o uso dos seus dados pela clínica.";

  const texto = (v, max) => String(v ?? "").trim().slice(0, max) || null;
  return {
    ok: Object.keys(erros).length === 0,
    erros,
    dados: {
      nome,
      telefone,
      email: email || null,
      nascimento: nascimento || null,
      cpf: cpf || null,
      cep: cep || null,
      endereco: texto(input.endereco, 200),
      complemento: texto(input.complemento, 100),
      cidade: texto(input.cidade, 100),
      estado: estado || null,
      como_conheceu: comoConheceu || null,
      queixa: texto(input.queixa, 300),
      resultado_esperado: texto(input.resultado_esperado, 300),
      musicas: texto(input.musicas, 200),
      aceite: input.aceite === true,
      termo_versao: VERSAO_TERMO_CADASTRO,
    },
  };
}

export function linkCadastro(origin, orgId) {
  return `${String(origin || "").replace(/\/$/, "")}/cadastro.html?org=${encodeURIComponent(orgId || "")}`;
}

export function textoWhatsCadastro(url, clinica = "") {
  const quem = String(clinica || "").trim();
  return `Olá! Para agilizar seu atendimento${quem ? ` na ${quem}` : ""}, preencha seu cadastro por este link: ${url}`;
}
