/**
 * Restauração da cópia completa: ordem, lotes e textos. Sem DOM e sem banco (testável em Node).
 * Quem decide o que pode entrar é o banco (função restaurar_copia).
 */
import { BALDES } from "./backup-completo.js";
import { dataHora } from "./formato.js";

/**
 * Na ordem em que entram: cada tabela vem depois das que ela cita.
 * Ficam fora, por dependerem de saldo ou de cobrança em outro sistema: notas fiscais, clube, vales e créditos.
 */
export const ORDEM_RESTAURAR = [
  "procedure_categories", "procedures", "procedure_stock_usage", "salas", "protocolos", "protocolos_descartaveis",
  "planos_terapeuticos", "planos_terapeuticos_procedimentos", "anamnesis_funcoes", "anamnesis_campos_personalizados",
  "contrato_modelos", "organization_legal_documents", "clients", "agenda", "agenda_waitlist",
  "anamnesis_registros", "anamnese_mapa_marcacoes", "client_evolution_photos", "simulacoes_resultado", "analise_pele",
  "skincare_rotinas", "client_events", "consulta_transcricoes",
  "orcamentos", "client_packages", "package_consumptions", "protocolos_aplicados",
  "contratos", "consentimentos_imagem", "anamnesis_assinaturas", "sessao_assinaturas", "paciente_alertas", "fichas_antigas",
  "estoque_produtos", "estoque_notas_entrada", "estoque_entradas", "estoque_consumo",
  "financeiro", "contas_a_pagar", "contas_a_receber", "leads", "lead_contatos",
];

const LIMITE_LINHAS = 200;
const LIMITE_TEXTO = 1_500_000; // o banco dá 8 segundos por pedido

/** Junta linhas em pedidos pequenos: assinatura em imagem pesa. */
export function emLotes(linhas) {
  const lotes = [];
  let atual = [];
  let peso = 0;
  for (const l of linhas) {
    const p = JSON.stringify(l).length;
    if (atual.length && (atual.length >= LIMITE_LINHAS || peso + p > LIMITE_TEXTO)) {
      lotes.push(atual);
      atual = [];
      peso = 0;
    }
    atual.push(l);
    peso += p;
  }
  if (atual.length) lotes.push(atual);
  return lotes;
}

/** Quem indicou entra antes de quem foi indicada, para a ligação não se perder. */
export function indicadoraPrimeiro(clientes) {
  const porId = new Map(clientes.map((c) => [c.id, c]));
  const prontas = new Set();
  for (const c of clientes) {
    const fila = [];
    for (let x = c; x && !prontas.has(x) && !fila.includes(x); x = porId.get(x.indicado_por)) fila.push(x);
    fila.reverse().forEach((x) => prontas.add(x));
  }
  return [...prontas];
}

const LIGACOES = ["client_id", "cliente_id", "indicado_por", "funcao_id"];
/** Cadastro refeito na clínica com outro código: as linhas passam a apontar para o atual. */
export function trocarCodigos(linha, trocas) {
  const nova = { ...linha };
  for (const c of LIGACOES) if (trocas[nova[c]]) nova[c] = trocas[nova[c]];
  return nova;
}

/** Só fotos desta clínica e dos lugares conhecidos. */
export function fotosValidas(fotos, orgId) {
  return (Array.isArray(fotos) ? fotos : []).filter(
    (f) => typeof f?.arquivo === "string" && BALDES.includes(f.balde) && typeof f.caminho === "string" && f.caminho.startsWith(`${orgId}/`) && !f.caminho.includes("..")
  );
}

export function tipoDaImagem(caminho) {
  const fim = caminho.split(".").pop().toLowerCase();
  return { png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf" }[fim] || "image/jpeg";
}

const nomeBonito = (arquivo) => arquivo.replace(/_/g, " ");

/** Texto da confirmação. @param {{ info: object, faltam: [string, number][], fotos: number, fotosForaDoZip: number }} p */
export function textoDaPrevia({ info, faltam, fotos, fotosForaDoZip }) {
  const itens = faltam.filter(([, n]) => n).map(([nome, n]) => `- ${nomeBonito(nome)}: ${n}`);
  return [
    `Restaurar a cópia de ${dataHora(info.gerada_em)}?`,
    "",
    "Vai voltar o que está na cópia e não existe mais na clínica:",
    ...itens,
    ...(fotos ? [`- fotos: ${fotos}`] : []),
    "",
    "O que já existe não muda. Atenção: o que alguém apagou de propósito depois da cópia também volta.",
    ...(info.completa === false ? ["", "Esta cópia saiu incompleta quando foi baixada. Veja o LEIA-ME.txt."] : []),
    ...(fotosForaDoZip ? ["", `${fotosForaDoZip} foto(s) não estão nos arquivos escolhidos. Se a cópia tem mais de uma parte, cancele e escolha todas juntas.`] : []),
  ].join("\n");
}

/** Resumo para a tela: uma linha por assunto. */
export function resumoDaRestauracao({ entraram, recusadas, fotos, fotosFalhas }) {
  const total = entraram.reduce((s, [, n]) => s + n, 0);
  const linhas = [`${total} registro(s) e ${fotos} foto(s) voltaram.`];
  for (const [nome, n] of entraram) if (n) linhas.push(`${nomeBonito(nome)}: ${n}`);
  const motivos = new Map();
  for (const r of recusadas) {
    const chave = `${nomeBonito(r.nome)}: ${r.motivo}`;
    motivos.set(chave, (motivos.get(chave) || 0) + 1);
  }
  if (motivos.size) linhas.push("Não voltaram:");
  for (const [m, n] of motivos) linhas.push(`${n} de ${m}`);
  if (fotosFalhas) linhas.push(`${fotosFalhas} foto(s) não voltaram. Tente de novo.`);
  return linhas;
}
