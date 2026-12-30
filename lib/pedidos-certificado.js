/** Certificado da profissional que compra: guardar, mostrar e avaliar. */
import { randomUUID } from "node:crypto";
import { avisarClinica, ehUuid, ErroPedido, ler } from "./pedidos-profissionais.js";

export const BUCKET_DOCS = "profissionais-docs";
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_DOCS = 10;
const LINK_SEG = 600;

/** Vale o que está dentro do arquivo, não o nome nem o tipo que o navegador diz. */
export function lerArquivo(dataUrl) {
  const m = /^data:[\w/+.-]+;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  const buf = m && Buffer.from(m[1], "base64");
  if (!buf?.length) throw new ErroPedido(400, "Anexe uma foto ou o PDF do seu certificado.", "certificado");
  if (buf.length > MAX_BYTES) throw new ErroPedido(400, "O arquivo passa de 3 MB. Mande uma foto do certificado.", "certificado");
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { buf, ext: "jpg", tipo: "image/jpeg" };
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return { buf, ext: "pdf", tipo: "application/pdf" };
  throw new ErroPedido(400, "Este arquivo não abre aqui. Mande uma foto ou um PDF.", "certificado");
}

export const nomeArquivo = (v) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 120) || "Certificado";

/** Sobe o arquivo e roda `gravar(caminho)`; se a gravação falhar, o arquivo não fica sobrando. */
export async function subirArquivo(admin, orgId, compradoraId, arquivo, gravar) {
  const { buf, ext, tipo } = lerArquivo(arquivo);
  const caminho = `${orgId}/${compradoraId}/${randomUUID()}.${ext}`;
  const { error } = await admin.storage.from(BUCKET_DOCS).upload(caminho, buf, { contentType: tipo, upsert: false });
  if (error) throw new ErroPedido(502, "O arquivo não subiu. Tente de novo.");
  try {
    return await gravar(caminho);
  } catch (e) {
    await admin.storage.from(BUCKET_DOCS).remove([caminho]);
    throw e;
  }
}

const CAMPOS = "id, compradora_id, nome_arquivo, situacao, motivo, created_at";

/** O que ela vê dos próprios certificados (sem o arquivo de volta). */
export async function documentosDela(admin, { orgId, compradoraId }) {
  const r = (await ler(admin.from("compradora_documentos").select(CAMPOS).eq("org_id", orgId).eq("compradora_id", compradoraId).order("created_at", { ascending: false }).limit(MAX_DOCS))) || [];
  return r.map(({ nome_arquivo, situacao, motivo, created_at }) => ({ nome_arquivo, situacao, motivo, created_at }));
}

/** Ela manda (ou manda outro) depois de já ter entrado. */
export async function enviarDocumento(admin, sessao, { arquivo, nome }) {
  const { orgId, compradoraId } = sessao;
  if ((await documentosDela(admin, sessao)).length >= MAX_DOCS) throw new ErroPedido(400, "Você já mandou muitos arquivos. Fale com a clínica.");
  await subirArquivo(admin, orgId, compradoraId, arquivo, (caminho) =>
    ler(admin.from("compradora_documentos").insert({ org_id: orgId, compradora_id: compradoraId, caminho, nome_arquivo: nomeArquivo(nome) }))
  );
  await avisarClinica(admin, orgId, "Certificado de profissional", `${sessao.nome} mandou o certificado. Confira em Pedidos de profissionais, na aba Profissionais.`);
}

/** Link curto para a clínica abrir o arquivo. */
export async function abrirDocumento(admin, orgId, id) {
  const d = ehUuid(id) && (await ler(admin.from("compradora_documentos").select("caminho").eq("id", id).eq("org_id", orgId).maybeSingle()));
  if (!d) throw new ErroPedido(404, "Certificado não encontrado.");
  const { data, error } = await admin.storage.from(BUCKET_DOCS).createSignedUrl(d.caminho, LINK_SEG);
  if (error || !data?.signedUrl) throw new ErroPedido(502, "Não consegui abrir o arquivo. Tente de novo.");
  return { url: data.signedUrl };
}

export async function avaliarDocumento(admin, orgId, userId, id, aceito, motivo) {
  const porque = String(motivo ?? "").trim().slice(0, 300);
  if (aceito !== true && porque.length < 5) throw new ErroPedido(400, "Escreva o que falta (pelo menos 5 letras). Ela vai ler.");
  const d = ehUuid(id) && (await ler(
    admin
      .from("compradora_documentos")
      .update({ situacao: aceito === true ? "aceito" : "recusado", motivo: aceito === true ? null : porque, avaliado_por: userId, avaliado_em: new Date().toISOString() })
      .eq("id", id)
      .eq("org_id", orgId)
      .select("id")
      .maybeSingle()
  ));
  if (!d) throw new ErroPedido(404, "Certificado não encontrado.");
}
