/**
 * Link de indicação (cadastro.html?org=…&ind=CÓDIGO). Sem login.
 * POST /api/indicacao-publica { org, ind, acao: "ver" | "registrar", telefone?, email? }
 *   ver        primeiro nome de quem indicou e o que a amiga ganha (se a clínica ligou)
 *   registrar  depois do cadastro: liga a ficha nova a quem indicou. Responde igual
 *              em qualquer caso, para não revelar quem já é paciente.
 */
import { getAdminClient } from "../lib/api-auth.js";
import { registrarIndicacaoCadastro, verIndicacaoPublica } from "../lib/avaliacoes-indicacao.js";
import { codigoIndicacaoValido } from "../js/utils/avaliacoes-indicacao.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function indicacaoPublica(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const orgId = String(req.body?.org || "").toLowerCase();
  const codigo = String(req.body?.ind || "").toUpperCase();
  if (!UUID.test(orgId) || !codigoIndicacaoValido(codigo)) return res.status(200).json({ ok: false });
  try {
    const admin = getAdminClient();
    if (req.body?.acao === "registrar") {
      await registrarIndicacaoCadastro(admin, { orgId, codigo, telefone: req.body?.telefone, email: req.body?.email });
      return res.status(200).json({ ok: true });
    }
    const r = await verIndicacaoPublica(admin, { orgId, codigo });
    return res.status(200).json(r.ok ? r : { ok: false });
  } catch (e) {
    console.error("[indicacao-publica]", e?.message || e);
    return res.status(200).json({ ok: false });
  }
}
