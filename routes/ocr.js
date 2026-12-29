import { askAI, COMPLEXITY } from "../ai/core/index.js";
import { requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { completarPelaChave, normalizeParsedNota } from "../js/utils/ocr-nota.js";
import { existsSync } from "node:fs";

/** PDF em base64 começa sempre assim ("%PDF"). */
export const ehPdfBase64 = (b64) => /^JVBER/.test(String(b64 || ""));

/** A leitura de imagem recusa PDF; ele tem um pedido próprio (até 5 páginas por vez). */
export async function textoDoPdf(client, base64) {
  const [result] = await client.batchAnnotateFiles({
    requests: [{
      inputConfig: { mimeType: "application/pdf", content: base64 },
      features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
    }],
  });
  const arquivo = result?.responses?.[0];
  if (arquivo?.error?.message) throw new Error(arquivo.error.message);
  const paginas = arquivo?.responses || [];
  return {
    text: paginas.map((p) => p?.fullTextAnnotation?.text || "").join("\n").trim(),
    aviso: Number(arquivo?.totalPages) > paginas.length
      ? `Li só as ${paginas.length} primeiras páginas do PDF. Confira se faltou algum item.`
      : null,
  };
}

async function readImageText(imageBase64) {
  const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS || "google-key.json";
  if (!existsSync(keyFile) && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return { text: "", visionError: "Vision não configurada. Cole o texto da nota ou use foto com a chave Google." };
  }
  try {
    const vision = (await import("@google-cloud/vision")).default;
    const client = new vision.ImageAnnotatorClient(
      existsSync(keyFile) ? { keyFilename: keyFile } : undefined
    );
    if (ehPdfBase64(imageBase64)) {
      const pdf = await textoDoPdf(client, imageBase64);
      return {
        ...pdf,
        visionError: pdf.text ? null : "Não achei texto neste PDF. Use o arquivo XML da nota ou uma foto.",
      };
    }
    const [result] = await client.textDetection({
      image: { content: imageBase64 },
    });
    return { text: result.fullTextAnnotation?.text ?? "", visionError: null };
  } catch (err) {
    console.error("[OCR] Vision", err);
    return { text: "", visionError: ehPdfBase64(imageBase64)
      ? "Não foi possível ler este PDF. Use o arquivo XML da nota ou uma foto."
      : "Não foi possível ler a imagem. Cole o texto da nota." };
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "ia:assist" });
  } catch (e) {
    return sendAuthError(res, e);
  }

  const { imageBase64, parseOnly } = req.body || {};

  let text = "";
  let visionError = null;
  let aviso = null;
  if (imageBase64 && !parseOnly) {
    const read = await readImageText(imageBase64);
    text = read.text;
    visionError = read.visionError;
    aviso = read.aviso || null;
  } else if (req.body?.text && parseOnly) {
    text = String(req.body.text || "");
  } else if (!imageBase64 && !req.body?.text) {
    return res.status(400).json({ error: "Envie imageBase64 ou text (com parseOnly)." });
  }

  let parsed = null;
  if (text) {
    try {
      const systemInstruction = `Extraia dados de nota fiscal / compra. Retorne APENAS um JSON válido, sem markdown:
{ "fornecedor": "nome de quem vendeu ou null", "fornecedor_doc": "CNPJ de quem vendeu ou null", "numero": "número da nota ou null", "data": "YYYY-MM-DD ou null", "valor_total": number ou null, "itens": [ { "produto_nome": "string", "quantidade": number, "unidade": "como está na nota (UN, CX, PCT) ou null", "valor_unitario": number ou null, "valor_total": number ou null, "lote": "string ou null", "data_validade": "YYYY-MM-DD ou null", "codigo_barras": "string ou null", "codigo_fornecedor": "código do produto na nota ou null" } ] }
Validade só com mês e ano: use o último dia do mês. Validade é o vencimento do produto (VAL, VENC), nunca a data de fabricação nem a da nota.
Produto com mais de um lote: um item por lote, com a quantidade e o valor total de cada lote.
Quantidade é a que está na nota: não multiplique caixa por unidades.
Use null quando não conseguir identificar; nos itens, omita os campos null. Quantidades e valores em números. Não invente produto que não esteja no texto.`;
      const { content } = await askAI({
        userId: auth.user.id,
        orgId: auth.orgId,
        feature: "ocr",
        question: text.slice(0, 16000),
        complexity: COMPLEXITY.SIMPLE,
        checks: {},
        outputType: "short",
        systemInstruction,
        cacheTtlMs: 0,
        // O teto padrão (250) corta ao meio o JSON de uma nota com poucos itens.
        extraCreateOptions: { response_format: { type: "json_object" }, max_tokens: 4000 },
      });
      if (content) parsed = completarPelaChave(normalizeParsedNota(JSON.parse(content)), text);
    } catch (e) {
      console.warn("[OCR] Parse", e);
    }
  }

  res.json({
    text,
    parsed,
    error: !text && visionError ? visionError : undefined,
    visionError: visionError || undefined,
    aviso: aviso || undefined,
  });
}
