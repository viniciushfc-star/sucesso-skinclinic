/**
 * Baixa do Pix: marca a cobrança como paga e lança a entrada no financeiro, uma vez só.
 * Usada pelo aviso da operadora (webhook) e pelo "Simular pagamento" do modo de teste.
 */
import { lancamentoDoPix } from "./pagamento-provedor.js";
import { sinalPago } from "./sinal-pix.js";
import { mensalidadePaga } from "./clube-assinatura.js";
import { valePago } from "./vale-presente.js";
import { TIPO_COBRANCA, pixDoAtendimentoPago } from "./finalizar-atendimento.js";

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
  const lancarAvulso = async () => {
    const lanc = lancamentoDoPix(cob, { valor_pago, pago_em });
    const ins = await admin.from("financeiro").insert(lanc).select("id").single();
    if (!ins.error) return { ok: true, financeiro_id: ins.data.id, valor: lanc.valor };
    if (String(ins.error.code) !== "23505") return { ok: false, erro: ins.error.message };
    const ja = await admin.from("financeiro").select("id").eq("webhook_event_id", lanc.webhook_event_id).maybeSingle();
    return { ok: true, financeiro_id: ja.data?.id || null, valor: lanc.valor, repetido: true };
  };

  let financeiroId = null;
  let valorLancado = Number(valor_pago) || Number(cob.valor) || 0;
  if (cob.tipo === TIPO_COBRANCA && cob.agenda_id) {
    // Pix do "Finalizar atendimento": a baixa completa (descontos, pacote, clube, vale, crédito).
    const r = await pixDoAtendimentoPago(admin, cob, { valor_pago: valorLancado, pago_em, lancarAvulso });
    if (!r.ok) return { ok: false, erro: r.erro || "erro" };
    if (r.ja_pago) return { ok: true, ja_pago: true, financeiro_id: cob.financeiro_id || null };
    financeiroId = r.financeiro_id || null;
  } else {
    const f = await lancarAvulso();
    if (!f.ok) return f;
    financeiroId = f.financeiro_id;
    valorLancado = f.valor;
  }

  await admin
    .from("cobrancas_app")
    .update({ status: "pago", financeiro_id: financeiroId, pago_em: pago_em || new Date().toISOString(), valor_pago: valorLancado })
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
