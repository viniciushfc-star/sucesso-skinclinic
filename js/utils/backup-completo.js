/**
 * Backup completo da clínica: o que entra e como cada arquivo é escrito.
 * Sem DOM e sem banco (testável em Node). A leitura fica em services/backup-completo.service.js.
 */
import { storageObjectPath } from "../core/storage-path.js";
import { PORTAL_FICHA_CAMPOS } from "../constants/anamnese-portal-ficha.js";
import { CAMPOS_DEPILACAO_LASER } from "../constants/anamnese-depilacao-laser.js";
import { PERGUNTAS_SEGURANCA } from "./anamnese-ficha.js";
import { data as fmtData, dataHora as fmtDataHora } from "./formato.js";

export const BALDES = ["client-photos", "anamnese-fotos", "analise-pele-fotos"];

/**
 * ficha: título da seção na ficha da paciente (a tabela tem client_id).
 * pai: tabela sem org_id; só entram as linhas ligadas a um registro desta clínica.
 */
export const TABELAS_BACKUP = [
  { t: "clients", arquivo: "pacientes" },
  { t: "anamnesis_registros", arquivo: "anamneses", ficha: "Anamneses", balde: "anamnese-fotos" },
  { t: "anamnesis_funcoes", arquivo: "anamnese_areas" },
  { t: "anamnesis_campos_personalizados", arquivo: "anamnese_perguntas_da_clinica" },
  { t: "anamnesis_assinaturas", arquivo: "anamnese_assinaturas", pai: ["registro_id", "anamnesis_registros"] },
  { t: "anamnese_mapa_marcacoes", arquivo: "mapa_de_aplicacao", ficha: "Mapa de aplicação" },
  { t: "fichas_antigas", arquivo: "fichas_antigas", ficha: "Fichas antigas", balde: "anamnese-fotos" },
  { t: "paciente_alertas", arquivo: "alertas", ficha: "Alertas" },
  { t: "protocolos_aplicados", arquivo: "atendimentos_realizados", ficha: "O que foi feito" },
  { t: "client_events", arquivo: "acontecimentos", ficha: "Acontecimentos e mensagens" },
  { t: "consulta_transcricoes", arquivo: "consultas_transcritas", ficha: "Consultas transcritas" },
  { t: "client_evolution_photos", arquivo: "fotos_de_evolucao", ficha: "Fotos de evolução", balde: "client-photos" },
  { t: "simulacoes_resultado", arquivo: "simulacoes", ficha: "Simulações (imagem gerada por IA)", balde: "client-photos" },
  { t: "analise_pele", arquivo: "analises_de_pele", ficha: "Análises de pele", balde: "analise-pele-fotos" },
  { t: "skincare_rotinas", arquivo: "rotinas_de_cuidado", ficha: "Rotinas de cuidado" },
  { t: "contratos", arquivo: "termos_e_contratos", ficha: "Termos e contratos" },
  { t: "consentimentos_imagem", arquivo: "consentimentos_de_imagem", ficha: "Consentimento de uso de imagem" },
  { t: "client_packages", arquivo: "pacotes", ficha: "Pacotes" },
  { t: "package_consumptions", arquivo: "pacotes_sessoes_usadas", pai: ["package_id", "client_packages"] },
  { t: "sessao_assinaturas", arquivo: "assinaturas_por_sessao", ficha: "Assinaturas por sessão" },
  { t: "orcamentos", arquivo: "orcamentos", ficha: "Orçamentos" },
  { t: "agenda", arquivo: "agenda", ficha: "Agenda" },
  { t: "agenda_waitlist", arquivo: "lista_de_espera" },
  { t: "contrato_modelos", arquivo: "modelos_de_contrato" },
  { t: "organization_legal_documents", arquivo: "textos_dos_termos" },
  { t: "estoque_produtos", arquivo: "estoque_produtos", balde: "client-photos" },
  { t: "estoque_entradas", arquivo: "estoque_entradas" },
  { t: "estoque_consumo", arquivo: "estoque_saidas" },
  { t: "estoque_notas_entrada", arquivo: "estoque_notas" },
  { t: "procedure_categories", arquivo: "categorias_de_procedimento" },
  { t: "procedures", arquivo: "procedimentos" },
  { t: "procedure_stock_usage", arquivo: "procedimentos_produtos" },
  { t: "protocolos", arquivo: "protocolos" },
  { t: "protocolos_descartaveis", arquivo: "protocolos_descartaveis", pai: ["protocolo_id", "protocolos"] },
  { t: "planos_terapeuticos", arquivo: "planos_de_tratamento" },
  { t: "planos_terapeuticos_procedimentos", arquivo: "planos_de_tratamento_itens", pai: ["plano_id", "planos_terapeuticos"] },
  { t: "salas", arquivo: "salas" },
  { t: "financeiro", arquivo: "financeiro" },
  { t: "contas_a_pagar", arquivo: "contas_a_pagar" },
  { t: "contas_a_receber", arquivo: "contas_a_receber" },
  { t: "notas_fiscais", arquivo: "notas_fiscais" },
  { t: "clube_planos", arquivo: "clube_planos" },
  { t: "clube_assinaturas", arquivo: "clube_assinaturas" },
  { t: "clube_usos", arquivo: "clube_usos" },
  { t: "vales_presente", arquivo: "vales_presente" },
  { t: "vale_usos", arquivo: "vales_presente_usos" },
  { t: "creditos_paciente", arquivo: "creditos" },
  { t: "creditos_usos", arquivo: "creditos_usos" },
  { t: "leads", arquivo: "contatos_interessados" },
  { t: "lead_contatos", arquivo: "contatos_interessados_historico" },
];

/** Chaves de acesso e rascunho interno da IA não saem na cópia. */
const NUNCA_SAI = new Set(["token", "token_hash", "ia_preliminar"]);
export function limparLinha(linha) {
  return Object.fromEntries(Object.entries(linha || {}).filter(([k]) => !NUNCA_SAI.has(k)));
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const ehImagemEmbutida = (v) => /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(v);

/* ---------- planilhas ---------- */

function celula(v) {
  if (v == null) return "";
  let s = typeof v === "object" ? JSON.stringify(v) : String(v);
  s = s.replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, "[imagem: veja a ficha da paciente]");
  // Texto que o Excel executaria como fórmula; número e telefone (+55…) passam.
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().,-]*$/.test(s))) s = "'" + s;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV com ponto e vírgula e acentos certos no Excel em português. */
export function planilhaCsv(linhas) {
  const colunas = [...new Set((linhas || []).flatMap((l) => Object.keys(l)))];
  return "\ufeff" + [colunas, ...(linhas || []).map((l) => colunas.map((c) => l[c]))].map((l) => l.map(celula).join(";")).join("\r\n");
}

/* ---------- pastas e fotos ---------- */

/** Nome que Windows, Mac e celular aceitam. */
export function nomeSeguro(nome) {
  return String(nome || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "") || "Sem nome";
}

/** Pasta de cada paciente: o fim do código separa quem tem o mesmo nome. */
export function pastaDaPaciente(c) {
  return `pacientes/${nomeSeguro(c?.name)} (${String(c?.id || "").slice(0, 8)})`;
}

/**
 * Fotos guardadas dentro de uma linha, em qualquer campo.
 * @returns {{ balde: string, caminho: string, valor: string }[]} valor = o texto como está no banco
 */
export function fotosDaLinha(linha, orgId, baldePadrao = BALDES[0]) {
  const achadas = new Map();
  const olhar = (v) => {
    if (v && typeof v === "object") return Object.values(v).forEach(olhar);
    if (typeof v !== "string" || v.length > 4000) return;
    if (v.startsWith(`${orgId}/`)) return achadas.set(v, { balde: baldePadrao, caminho: v, valor: v });
    if (!/^https?:\/\//i.test(v)) return;
    for (const balde of BALDES) {
      const caminho = storageObjectPath(balde, v);
      if (caminho.startsWith(`${orgId}/`)) return achadas.set(v, { balde, caminho, valor: v });
    }
  };
  olhar(linha);
  return [...achadas.values()].filter((f) => !f.caminho.includes(".."));
}

/** Nome da foto dentro da pasta: usa o caminho original, que não se repete. */
export function nomeDaFoto(caminho) {
  return caminho.split("/").slice(2).join("_").replace(/[^\w.-]/g, "_") || "foto.jpg";
}

/* ---------- ficha da paciente ---------- */

const ROTULOS = {
  name: "Nome", phone: "Telefone", cpf: "CPF", email: "E-mail", birth_date: "Nascimento", sex: "Sexo", notes: "Observações", state: "Situação",
  created_at: "Registrado em", updated_at: "Alterado em", taken_at: "Data da foto", photo_url: "Foto", type: "Tipo", url: "Foto", data: "Data",
  conteudo: "Conteúdo", ficha: "Respostas", fotos: "Fotos", conduta_tratamento: "Conduta", observacao: "Observação", corpo: "Texto", corpo_hash: "Código de conferência do texto",
  assinado_em: "Assinado em", assinado_nome: "Assinado por", assinatura_img: "Assinatura", assinatura_ip: "Endereço IP da assinatura", assinatura_user_agent: "Aparelho da assinatura",
  aplicado_em: "Feito em", produtos_usados: "Produtos usados", parametros_sessao: "Parâmetros da sessão", descricao: "Descrição", description: "Descrição", event_date: "Data",
  event_type: "Tipo", nome_pacote: "Pacote", total_sessoes: "Sessões", sessoes_utilizadas: "Sessões usadas", valor_pago: "Valor pago", valido_ate: "Válido até",
  texto_validado: "Texto validado", texto_aprovado: "Texto aprovado", transcricao: "Transcrição", imagem_path: "Imagem", foto_path: "Foto", imagens: "Fotos", items: "Itens",
  payload: "Detalhes", titulo: "Título", data_ficha: "Data da ficha", arquivos: "Arquivos", saude_lida_em: "Alergias e remédios lidos em", saude_lida_por_nome: "Lidos por", retirado_em: "Retirada em", retirado_por_nome: "Retirada por", retirado_motivo: "Motivo da retirada", assinatura_paciente: "Assinatura da paciente", procedimento: "Procedimento", hora: "Hora", status: "Situação",
};
const PERGUNTAS = {};
for (const c of [...Object.values(PORTAL_FICHA_CAMPOS).flat(), ...CAMPOS_DEPILACAO_LASER, ...Object.values(PERGUNTAS_SEGURANCA)]) {
  if (c?.key && c.label && !PERGUNTAS[c.key]) PERGUNTAS[c.key] = c.label;
}

function rotulo(chave, extras) {
  const base = chave.replace(/_complement$/, "");
  const nome = extras[base] || ROTULOS[base] || PERGUNTAS[base] || base.replace(/_/g, " ").replace(/^./, (l) => l.toUpperCase());
  return base === chave ? nome : `${nome} (detalhe)`;
}

const CODIGO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Códigos internos e pontos técnicos do rosto ficam só no arquivo de dados. */
const pular = (k, v) => v == null || v === "" || k === "org_id" || k === "client_id" || k === "lm" || (typeof v === "string" && CODIGO.test(v)) || (typeof v === "object" && !Object.keys(v).length);

function valorHtml(v, ctx) {
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (Array.isArray(v)) return `<ul>${v.map((x) => `<li>${valorHtml(x, ctx)}</li>`).join("")}</ul>`;
  if (v && typeof v === "object") return camposHtml(v, ctx);
  const s = String(v ?? "");
  if (ehImagemEmbutida(s)) return `<img class="ass" src="${s}" alt="Assinatura">`;
  const foto = ctx.fotos.get(s);
  if (foto && /\.pdf$/i.test(foto)) return `<a href="fotos/${encodeURIComponent(foto)}">Abrir o PDF</a>`;
  if (foto) return `<img src="fotos/${encodeURIComponent(foto)}" alt="Foto">`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return esc(fmtData(`${s}T12:00:00`));
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return esc(fmtDataHora(s));
  return esc(s);
}

function camposHtml(o, ctx) {
  return `<dl>${Object.entries(o).filter(([k, v]) => !pular(k, v)).map(([k, v]) => `<dt>${esc(rotulo(k, ctx.rotulos))}</dt><dd>${valorHtml(v, ctx)}</dd>`).join("")}</dl>`;
}

const quandoDe = (l) => String(l.assinado_em || l.aplicado_em || l.taken_at || l.event_date || l.data || l.created_at || "");

/**
 * Ficha para abrir no navegador, imprimir ou entregar.
 * @param {object} o
 * @param {{ titulo: string, linhas: object[] }[]} o.secoes
 * @param {Map<string,string>} o.fotos valor no banco → nome do arquivo em fotos/
 * @param {object} [o.rotulos] perguntas criadas pela clínica
 */
export function fichaHtml({ clinica, paciente, secoes, fotos, rotulos = {} }) {
  const ctx = { fotos, rotulos };
  const corpo = secoes.filter((s) => s.linhas.length).map((s) => {
    const linhas = [...s.linhas].sort((a, b) => quandoDe(b).localeCompare(quandoDe(a)));
    return `<h2>${esc(s.titulo)} (${linhas.length})</h2>${linhas.map((l) => `<section>${camposHtml(l, ctx)}</section>`).join("")}`;
  }).join("");
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(paciente.name || "Paciente")}</title><style>
body{font-family:Segoe UI,Arial,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#222}h1{font-size:22px}h2{font-size:17px;margin-top:32px;border-bottom:1px solid #bbb}
section{border:1px solid #ddd;border-radius:8px;padding:4px 14px;margin:10px 0}dl{margin:8px 0}dt{color:#666;font-size:12px;margin-top:8px}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
dd dl{border-left:2px solid #eee;padding-left:12px}ul{margin:0;padding-left:18px}img{max-width:320px;max-height:420px;display:block;margin:4px 0}img.ass{max-height:120px;background:#fff}
</style></head><body><p>${esc(clinica)}</p><h1>${esc(paciente.name || "Paciente")}</h1><section>${camposHtml(paciente, ctx)}</section>${corpo}</body></html>`;
}

/* ---------- resumo ---------- */

export function resumoLegivel({ clinica, quando, contagens, fotos, falhas, fotosFalhas, partes, deTeste = 0 }) {
  const incompleto = falhas.length || fotosFalhas.length;
  return [
    `CÓPIA DOS DADOS — ${clinica}`,
    `Gerada em ${fmtDataHora(quando)}`,
    "",
    incompleto ? "ATENÇÃO: ESTA CÓPIA ESTÁ INCOMPLETA. Veja \"O que não veio\" e gere de novo." : "Tudo o que esta cópia procura foi lido sem erro.",
    "",
    "COMO USAR",
    ...(partes > 1 ? [`São ${partes} arquivos ZIP. Extraia todos NA MESMA PASTA: as fotos se juntam às fichas.`] : ["Extraia o ZIP antes de abrir as fichas, para as fotos aparecerem."]),
    "- pacientes: uma pasta por paciente, com a ficha (abre no navegador e pode ser impressa) e as fotos.",
    "- planilhas: abrem no Excel ou no Google Planilhas.",
    "- estoque: fotos dos produtos.",
    "- dados/completo.json: tudo num arquivo só, para levar a outro sistema.",
    "",
    "PARA RESTAURAR",
    "Em Backup > Restaurar, escolha este ZIP como foi baixado (todas as partes juntas). Só na mesma clínica.",
    "Volta o que não existe mais. Notas fiscais, clube, vales e créditos ficam só guardados aqui.",
    "O arquivo dados/restaurar.json leva só pacientes, procedimentos, financeiro e agenda, e serve em outra clínica.",
    "",
    "CUIDADO: aqui há dados de saúde. Guarde em lugar com senha e não mande por WhatsApp ou e-mail.",
    "",
    "O QUE VEIO",
    ...contagens.map(([nome, n]) => `- ${nome.replace(/_/g, " ")}: ${n}`),
    `- fotos: ${fotos}`,
    "",
    "O QUE NÃO VEIO",
    ...(incompleto ? [] : ["Nenhuma falha."]),
    ...falhas.map((f) => `- Planilha ${f.replace(/_/g, " ")}: não consegui ler.`),
    ...fotosFalhas.map((f) => `- Foto: ${f}`),
    "",
    "NÃO FAZ PARTE DESTA CÓPIA",
    "Conversas do WhatsApp, pedidos de profissionais, equipe e senhas, configurações, auditoria, rascunhos internos da IA e áudios de consulta.",
    ...(deTeste ? [`${deTeste} paciente(s) criada(s) por testes do sistema (nome começando com E2E-GF).`] : []),
  ].join("\r\n");
}
