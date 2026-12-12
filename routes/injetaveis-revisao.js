import { askAI, COMPLEXITY, respostaLimiteIA } from "../ai/core/index.js";
import { requireStaffAccess, sendAuthError } from "../lib/api-auth.js";
import { SISTEMA_REVISAO_IA, lerRevisaoIa } from "../js/utils/revisao-injetaveis.js";

/**
 * Segunda opinião da IA sobre a segurança de um plano de injetáveis.
 * Recebe só o resumo de payloadRevisaoIa (sem nome, foto ou pontos do rosto).
 */
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  let auth;
  try {
    auth = await requireStaffAccess(req, { permission: "ia:assist" });
  } catch (e) {
    return sendAuthError(res, e);
  }
  const { user, orgId } = auth;

  const resumo = req.body?.resumo;
  if (!resumo || typeof resumo !== "object" || !Array.isArray(resumo.marcas) || !resumo.marcas.length) {
    return res.status(400).json({ error: "Plano sem marcações para revisar." });
  }
  const texto = JSON.stringify(resumo);
  if (texto.length > 24000) return res.status(413).json({ error: "Plano grande demais para revisar de uma vez." });

  try {
    const { content } = await askAI({
      userId: user.id,
      orgId,
      feature: "injetaveis_revisao",
      question: `Plano a revisar (JSON):\n${texto}`,
      complexity: COMPLEXITY.MEDIUM,
      checks: {},
      outputType: "analysis",
      systemInstruction: SISTEMA_REVISAO_IA,
      extraCreateOptions: { response_format: { type: "json_object" } },
    });
    res.json(lerRevisaoIa(content || "{}"));
  } catch (err) {
    if (respostaLimiteIA(res, err)) return;
    console.error("[INJETAVEIS_REVISAO]", err?.message || err);
    const msg = /orçamento/i.test(String(err?.message)) ? err.message : "A IA não respondeu agora. As regras de segurança continuam valendo.";
    res.status(502).json({ error: msg });
  }
}
