/**
 * Fichas antigas da paciente: arquivos no balde privado "anamnese-fotos" e a lista em fichas_antigas.
 * Precisa de supabase/supabase-fichas-antigas-colar.sql; sem ele, listar devolve null e a tela não aparece.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { signedStorageUrl } from "../core/storage-url.js";
import { fotoParaEnviar } from "../utils/foto-jpeg.js";
import { MAX_ARQUIVOS, TITULO_PADRAO, ehPdf, problemaDoArquivo } from "../utils/fichas-antigas.js";
import { audit } from "./audit.service.js";
import { criarAlertas, meuNome } from "./jornada.service.js";

const BALDE = "anamnese-fotos";

function orgOuErro() {
  const org = getActiveOrg();
  if (!org) throw new Error("Organização ativa não definida");
  return org;
}

const registrar = (action, id, metadata) =>
  audit({ action, tableName: "fichas_antigas", recordId: id, permissionUsed: "clientes:edit", metadata }).catch(() => {});

export async function listarFichasAntigas(clientId) {
  const { data, error } = await supabase
    .from("fichas_antigas")
    .select("id, titulo, data_ficha, arquivos, criado_por_nome, criado_em, saude_lida_em, saude_lida_por_nome, retirado_em, retirado_por_nome, retirado_motivo")
    .eq("org_id", orgOuErro())
    .eq("client_id", clientId)
    .order("data_ficha", { ascending: false, nullsFirst: false })
    .order("criado_em", { ascending: false });
  if (error) {
    if (["42P01", "PGRST205"].includes(String(error.code))) return null;
    throw error;
  }
  return data || [];
}

async function prontoParaEnviar(arquivo) {
  if (ehPdf(arquivo)) return new Blob([arquivo], { type: "application/pdf" });
  const [, base64] = (await fotoParaEnviar(arquivo, 2400)).split(",");
  return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "image/jpeg" });
}

/** Sobe os arquivos e guarda a ficha. Se algo falhar, não fica nada pela metade. */
export async function guardarFichaAntiga({ clientId, arquivos, titulo, dataFicha, aoProgresso }) {
  const org = orgOuErro();
  if (!arquivos?.length) throw new Error("Escolha a foto ou o PDF da ficha.");
  if (arquivos.length > MAX_ARQUIVOS) throw new Error(`São no máximo ${MAX_ARQUIVOS} arquivos por ficha.`);
  const ruim = arquivos.map(problemaDoArquivo).find(Boolean);
  if (ruim) throw new Error(ruim);
  const { nome } = await meuNome();
  const lote = crypto.randomUUID();
  const enviados = [];
  try {
    for (const [i, arquivo] of arquivos.entries()) {
      aoProgresso?.(i + 1, arquivos.length);
      const corpo = await prontoParaEnviar(arquivo);
      const caminho = `${org}/${clientId}/ficha-antiga/${lote}-${i + 1}.${corpo.type === "application/pdf" ? "pdf" : "jpg"}`;
      const { error } = await supabase.storage.from(BALDE).upload(caminho, corpo, { contentType: corpo.type, upsert: false });
      if (error) throw error;
      enviados.push(caminho);
    }
    const { data, error } = await supabase
      .from("fichas_antigas")
      .insert({ org_id: org, client_id: clientId, titulo: String(titulo || "").trim().slice(0, 120) || TITULO_PADRAO, data_ficha: dataFicha || null, arquivos: enviados, criado_por_nome: nome })
      .select("id")
      .single();
    if (error) throw error;
    registrar("ficha_antiga.guardar", data.id, { client_id: clientId, arquivos: enviados.length });
    return data.id;
  } catch (e) {
    if (enviados.length) await supabase.storage.from(BALDE).remove(enviados).catch(() => {});
    throw e;
  }
}

async function mudar(id, campos) {
  const { data, error } = await supabase.from("fichas_antigas").update(campos).eq("id", id).eq("org_id", orgOuErro()).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("Não encontrei esta ficha. Atualize a página.");
}

/** Cria os alertas (todos ou nenhum) e marca que alguém leu a parte de saúde. */
export async function anotarSaudeDaFicha({ fichaId, clientId, alertas }) {
  if (alertas.length) await criarAlertas(clientId, alertas);
  const { nome } = await meuNome();
  await mudar(fichaId, { saude_lida_em: new Date().toISOString(), saude_lida_por_nome: nome });
  registrar("ficha_antiga.saude_lida", fichaId, { client_id: clientId, alertas: alertas.length });
}

export async function retirarFichaAntiga({ fichaId, clientId, motivo }) {
  const m = String(motivo || "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (m.length < 2) throw new Error("Diga por que esta ficha vai sair daqui.");
  const { nome } = await meuNome();
  await mudar(fichaId, { retirado_em: new Date().toISOString(), retirado_por_nome: nome, retirado_motivo: m });
  registrar("ficha_antiga.retirar", fichaId, { client_id: clientId, motivo: m });
}

/** Endereços temporários para ver os arquivos. url null = não abriu. */
export function abrirArquivos(caminhos) {
  return Promise.all(caminhos.map(async (c) => ({ pdf: ehPdf(c), url: await signedStorageUrl(BALDE, c) })));
}
