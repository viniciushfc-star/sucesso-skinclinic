import { askAI, COMPLEXITY, respostaLimiteIA } from "../ai/core/index.js";
import { requireStaffAccess, sendAuthError } from "../lib/api-auth.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "ia:assist" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  const { user, orgId } = auth;

  const { analise, dados } = req.body || {};

  const prompt = `
Com base na análise:
${JSON.stringify(analise || {})}

E dados do cliente:
${JSON.stringify(dados || {})}

Crie um protocolo clínico: procedimentos, quantidade de sessões, intervalo, duração, cuidados pré e pós, tempo estimado. NÃO prescreva medicamentos.
Retorne APENAS um JSON válido, sem markdown:
{ "procedimentos": [], "cronograma": [], "cuidados": [], "tempo_estimado": "" }
`;

  try {
    const { content } = await askAI({
      userId: user.id,
      orgId,
      feature: "protocolo",
      question: prompt,
      complexity: COMPLEXITY.MEDIUM,
      checks: {},
      outputType: "analysis",
      systemInstruction: "Você é especialista em estética. Retorne somente o JSON solicitado.",
      extraCreateOptions: { response_format: { type: "json_object" } },
    });
    res.json({ content: content || "{}", role: "assistant" });
  } catch (err) {
    if (respostaLimiteIA(res, err)) return;
    console.error("[PROTOCOLO]", err);
    res.status(500).json({ content: "{}", role: "assistant", error: "Erro interno" });
  }
}

