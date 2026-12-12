/**
 * Baixa do Pix: marca a cobrança como paga e lança a entrada no financeiro, uma vez só.
 * Usada pelo aviso da operadora (webhook) e pelo "Simular pagamento" do modo de teste.
 */
import { lancamentoDoPix } from "./pagamento-provedor.js";
import { sinalPago } from "./sinal-pix.js";
import { mensalidadePaga } from "./clube-assinatura.js";
import { valePago } from "./vale-presente.js";

/**
 * @returns {{ ok: boolean, ja_pago?: boolean, financeiro_id?: string, erro?: string }}
 */
export async function darBaixaPix(admin, { provedor, ref, valor_pago, pago_em }) {
  const { data: cob, error } = await admin
    .from("cobrancas_app")
    .select("*")
    .eq("provedor", provedor)
    .eq("provedor_ref", ref)
    .maybeSingle();
  if (error) return { ok: false, erro: error.message };
  if (!cob) return { ok: false, erro: "cobranca_nao_encontrada" };
  if (cob.status === "pago" && cob.financeiro_id) return { ok: true, ja_pago: true, financeiro_id: cob.financeiro_id };

  // Lançamento com identidade única: um segundo aviso igual não duplica.
  const lanc = lancamentoDoPix(cob, { valor_pago, pago_em });
  let financeiroId = null;
  const ins = await admin.from("financeiro").insert(lanc).select("id").single();
  if (ins.error) {
    if (String(ins.error.code) !== "23505") return { ok: false, erro: ins.error.message };
    const ja = await admin.from("financeiro").select("id").eq("webhook_event_id", lanc.webhook_event_id).maybeSingle();
    financeiroId = ja.data?.id || null;
  } else {
    financeiroId = ins.data.id;
  }

  await admin
    .from("cobrancas_app")
    .update({ status: "pago", financeiro_id: financeiroId, pago_em: pago_em || new Date().toISOString(), valor_pago: lanc.valor })
    .eq("id", cob.id);
  if (cob.tipo === "sinal") {
    try {
      await sinalPago(admin, cob);
    } catch (e) {
      console.warn("[pix-baixa] sinal", e?.message || e);
    }
  }
  if (cob.tipo === "vale") {
    try {
      await valePago(admin, { ...cob, financeiro_id: financeiroId });
    } catch (e) {
      console.warn("[pix-baixa] vale", e?.message || e);
    }
  }
  if (cob.tipo === "clube") {
    try {
      await mensalidadePaga(admin, cob);
    } catch (e) {
      console.warn("[pix-baixa] clube", e?.message || e);
    }
  }
  return { ok: true, financeiro_id: financeiroId };
}
