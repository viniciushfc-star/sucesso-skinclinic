/**
 * Cron diário (fim do dia): emite as notas das clínicas que ligaram o automático.
 * Só com CRON_SECRET e com o emissor ligado (NFSE_PROVEDOR).
 */
import { getAdminClient, isCronAuthorized } from "../lib/api-auth.js";
import { nfseProvedorAtivo } from "../lib/nfse-provedor.js";
import { emitirAutomaticas, sincronizarProcessando } from "../lib/nfse-emitir.js";

export default async function nfseAuto(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: "Não autorizado" });
  const admin = getAdminClient();
  // Robô de atendimento: mensagens com mais de 180 dias saem (LGPD: guardar só o necessário).
  try {
    await admin.rpc("robo_limpar_antigas");
  } catch (e) {
    console.warn("[nfse-auto] limpeza robô", e?.message || e);
  }
  if (!nfseProvedorAtivo()) return res.status(200).json({ ok: true, ligado: false, clinicas: 0 });
  const { data: orgs, error } = await admin.from("organizations").select("id").eq("nfse_emissao_auto", true).limit(500);
  if (error) return res.status(200).json({ ok: true, ligado: true, clinicas: 0, aviso: "Falta o SQL da nota fiscal." });
  const total = { clinicas: 0, emitidas: 0, pendentes: 0, erros: 0 };
  for (const o of orgs || []) {
    try {
      await sincronizarProcessando(admin, { orgId: o.id });
      const r = await emitirAutomaticas(admin, { orgId: o.id });
      total.clinicas++;
      total.emitidas += r.emitidas;
      total.pendentes += r.pendentes;
      total.erros += r.erros;
    } catch (e) {
      console.error("[nfse-auto]", o.id, e?.message || e);
      total.erros++;
    }
  }
  return res.status(200).json({ ok: true, ligado: true, ...total });
}
