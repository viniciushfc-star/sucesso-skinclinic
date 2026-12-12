/**
 * Simulação de resultado sobre a foto da paciente (equipe).
 *   GET  /api/simulacao-resultado?org=&client_id=   → simulações salvas no prontuário (URL assinada)
 *   POST /api/simulacao-resultado  { acao: consentir | gerar | salvar }
 * Só no plano Com IA (permissão ia:assist). Ver lib/simulacao-resultado.js.
 */
import { getAdminClient, requireStaffAccess, sendAuthError, ApiAuthError } from "../lib/api-auth.js";
import {
  SimulacaoErro,
  gerarSimulacao,
  registrarConsentimentoSimulacao,
  salvarSimulacao,
  simulacoesSalvas,
} from "../lib/simulacao-resultado.js";
import { nomeDaPessoa } from "../lib/transcricao-consulta.js";

function responderErro(res, e) {
  if (e?.limiteIA) return res.status(e.status).json({ error: e.message, motivo: e.motivo });
  if (e instanceof SimulacaoErro) return res.status(e.status).json({ error: e.message, motivo: e.motivo });
  if (e instanceof ApiAuthError || e?.status === 401 || e?.status === 403 || e?.status === 400) return sendAuthError(res, e);
  console.error("[simulacao-resultado]", e?.message || e);
  return res.status(500).json({ error: "Não foi possível concluir agora. Tente de novo." });
}

export default async function handler(req, res, deps = {}) {
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).end();
  try {
    const { user, orgId } = deps.auth || (await requireStaffAccess(req, { permission: "ia:assist" }));
    const admin = deps.admin || getAdminClient();

    if (req.method === "GET") {
      return res.status(200).json({ salvas: await simulacoesSalvas(admin, { orgId, clientId: String(req.query?.client_id || "") }) });
    }

    const b = req.body || {};
    const nome = await nomeDaPessoa(admin, user);
    switch (b.acao) {
      case "consentir":
        return res
          .status(200)
          .json(await registrarConsentimentoSimulacao(admin, { orgId, user, nome, clientId: b.client_id, fotoId: b.foto_id, resposta: b.resposta }));
      case "gerar":
        return res.status(200).json(
          await gerarSimulacao(admin, {
            orgId,
            user,
            nome,
            id: b.id,
            tipo: b.tipo,
            intensidade: b.intensidade,
            recorte: b.recorte,
            ...(deps.ia ? { ia: deps.ia } : {}),
          })
        );
      case "salvar":
        return res.status(200).json(await salvarSimulacao(admin, { orgId, user, nome, id: b.id, imagem: b.imagem, avisoGravado: b.aviso_gravado }));
      default:
        return res.status(400).json({ error: "Ação desconhecida." });
    }
  } catch (e) {
    return responderErro(res, e);
  }
}
