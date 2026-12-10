/**
 * Emissão de NFS-e a partir de um recebimento do Financeiro (servidor).
 * Uma nota por recebimento: financeiro_id é único em notas_fiscais.
 * Nota com erro ou cancelada pode ser emitida de novo na mesma linha.
 */
import { montarNota, pendenciasClinica, recebimentosParaEmitir } from "../js/utils/nota-fiscal.js";
import { nfseProvedor, nfseProvedorAtivo } from "./nfse-provedor.js";
import { contaDaClinica } from "./conta-pagamento.js";

/** Conta da clínica no emissor (Asaas). null quando o emissor não precisa. */
async function contaSePrecisar(admin, prov, orgId, env) {
  if (!prov?.precisaConta) return { conta: null };
  const conta = await contaDaClinica(admin, orgId, env);
  if (!conta) return { erro: "Conecte a conta Asaas da clínica em Configurações › Empresa › Recebimentos." };
  return { conta };
}

const COLUNAS_ORG =
  "id, name, cnpj, cidade, estado, regime_tributario, nfse_inscricao_municipal, nfse_codigo_servico, nfse_aliquota_iss, nfse_descricao_padrao, nfse_emissao_auto";

export async function dadosFiscaisClinica(admin, orgId) {
  const { data, error } = await admin.from("organizations").select(COLUNAS_ORG).eq("id", orgId).maybeSingle();
  if (error) throw error;
  return data || {};
}

/** Paciente do recebimento: pela agenda ou pela parcela de contas a receber. */
export async function tomadorDoLancamento(admin, orgId, lanc) {
  let clientId = null;
  if (lanc.agenda_id) {
    const { data: ag } = await admin.from("agenda").select("*").eq("id", lanc.agenda_id).eq("org_id", orgId).maybeSingle();
    clientId = ag?.client_id || ag?.cliente_id || null;
  }
  if (!clientId) {
    const { data: rec } = await admin.from("contas_a_receber").select("client_id").eq("financeiro_id", lanc.id).eq("org_id", orgId).maybeSingle();
    clientId = rec?.client_id || null;
  }
  if (!clientId) return { client_id: null, nome: "", cpf: "", email: "" };
  const { data: c } = await admin.from("clients").select("id, name, cpf, email").eq("id", clientId).eq("org_id", orgId).maybeSingle();
  return { client_id: c?.id || null, nome: c?.name || "", cpf: c?.cpf || "", email: c?.email || "" };
}

async function lancamentoDaClinica(admin, orgId, financeiroId) {
  const { data } = await admin
    .from("financeiro")
    .select("id, org_id, tipo, descricao, valor, valor_recebido, data, agenda_id, importado")
    .eq("id", financeiroId)
    .eq("org_id", orgId)
    .maybeSingle();
  return data || null;
}

/** Prévia para a tela de revisão (não grava nada). */
export async function previaNota(admin, { orgId, financeiroId }) {
  const lanc = await lancamentoDaClinica(admin, orgId, financeiroId);
  if (!lanc || lanc.tipo !== "entrada") return { erro: "Recebimento não encontrado nesta clínica." };
  const [org, tomador] = await Promise.all([dadosFiscaisClinica(admin, orgId), tomadorDoLancamento(admin, orgId, lanc)]);
  const { nota, pendencias } = montarNota({ org, lancamento: lanc, tomador });
  return { lancamento: lanc, tomador, nota, pendencias };
}

/**
 * Emite (ou devolve a nota já emitida). Nunca cria duas notas para o mesmo recebimento.
 * @returns {{ ok:boolean, nota?:object, erro?:string, pendencias?:string[], ja_emitida?:boolean }}
 */
export async function emitirNota(admin, { orgId, financeiroId, userId = null, descricao = "", tomador: tomadorTela = null, origem = "manual", env = process.env }) {
  const nomeProv = nfseProvedorAtivo(env);
  if (!nomeProv) return { ok: false, erro: "A emissão de nota pelo app ainda não está ligada." };
  const prov = nfseProvedor(nomeProv);
  const { conta, erro: erroConta } = await contaSePrecisar(admin, prov, orgId, env);
  if (erroConta) return { ok: false, erro: erroConta };

  const lanc = await lancamentoDaClinica(admin, orgId, financeiroId);
  if (!lanc || lanc.tipo !== "entrada") return { ok: false, erro: "Recebimento não encontrado nesta clínica." };

  const { data: existente } = await admin.from("notas_fiscais").select("*").eq("financeiro_id", lanc.id).maybeSingle();
  if (existente && (existente.status === "autorizada" || existente.status === "processando")) {
    return { ok: true, nota: existente, ja_emitida: true };
  }

  const org = await dadosFiscaisClinica(admin, orgId);
  const doBanco = await tomadorDoLancamento(admin, orgId, lanc);
  const tomador = tomadorTela ? { ...doBanco, ...tomadorTela } : doBanco;
  const { nota, pendencias } = montarNota({ org, lancamento: lanc, tomador, descricao });
  if (!nota) return { ok: false, pendencias, erro: "Faltam dados para emitir: " + pendencias.join(", ") + "." };

  const linha = {
    org_id: orgId,
    financeiro_id: lanc.id,
    client_id: tomador.client_id || null,
    valor: nota.servico.valor,
    descricao: nota.servico.descricao,
    tomador_nome: nota.tomador?.nome || null,
    tomador_cpf: nota.tomador?.cpf || null,
    codigo_servico: nota.servico.codigo,
    aliquota_iss: nota.servico.aliquota_iss,
    status: "processando",
    provedor: nomeProv,
    teste: !!prov.teste,
    origem,
    erro: null,
    created_by: userId,
    updated_at: new Date().toISOString(),
  };

  let reg;
  if (existente) {
    const { data, error } = await admin.from("notas_fiscais").update(linha).eq("id", existente.id).in("status", ["erro", "cancelada"]).select("*").maybeSingle();
    if (error) throw error;
    if (!data) return { ok: true, nota: existente, ja_emitida: true };
    reg = data;
  } else {
    const { data, error } = await admin.from("notas_fiscais").insert(linha).select("*").single();
    if (error) {
      if (error.code === "23505") {
        const { data: outra } = await admin.from("notas_fiscais").select("*").eq("financeiro_id", lanc.id).maybeSingle();
        return { ok: true, nota: outra, ja_emitida: true };
      }
      throw error;
    }
    reg = data;
  }

  let r;
  try {
    r = await prov.emitir(nota, { referencia: reg.id, conta, tomadorId: tomador.client_id || null });
  } catch (e) {
    r = { status: "erro", erro: String(e?.message || e).slice(0, 300) };
  }
  const fim = {
    status: r.status === "autorizada" || r.status === "processando" ? r.status : "erro",
    provedor_ref: r.ref || null,
    numero: r.numero || null,
    codigo_verificacao: r.codigo_verificacao || null,
    pdf_url: r.pdf_url || null,
    xml_url: r.xml_url || null,
    erro: r.status === "erro" ? r.erro || "O emissor recusou a nota." : null,
    emitida_em: r.status === "autorizada" ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  };
  const { data: final } = await admin.from("notas_fiscais").update(fim).eq("id", reg.id).select("*").single();
  return fim.status === "erro" ? { ok: false, nota: final, erro: fim.erro } : { ok: true, nota: final };
}

export async function cancelarNota(admin, { orgId, notaId, motivo, env = process.env }) {
  const texto = String(motivo || "").trim();
  if (texto.length < 15) return { ok: false, erro: "Escreva o motivo do cancelamento (pelo menos 15 letras)." };
  const { data: n } = await admin.from("notas_fiscais").select("*").eq("id", notaId).eq("org_id", orgId).maybeSingle();
  if (!n) return { ok: false, erro: "Nota não encontrada." };
  if (n.status !== "autorizada") return { ok: false, erro: "Só nota emitida pode ser cancelada." };
  const prov = nfseProvedor(n.provedor) || nfseProvedor(nfseProvedorAtivo(env));
  if (!prov) return { ok: false, erro: "O emissor desta nota não está disponível." };
  const { conta, erro: erroConta } = await contaSePrecisar(admin, prov, orgId, env);
  if (erroConta) return { ok: false, erro: erroConta };
  const r = await prov.cancelar(n.provedor_ref, texto, { conta });
  if (!r?.ok) return { ok: false, erro: r?.erro || "O emissor não aceitou o cancelamento." };
  const { data } = await admin
    .from("notas_fiscais")
    .update({ status: "cancelada", cancelada_em: new Date().toISOString(), cancel_motivo: texto.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("id", n.id)
    .select("*")
    .single();
  return { ok: true, nota: data };
}

/**
 * Emissão automática: só para a clínica que ligou, recebimentos dos últimos dias
 * que tenham paciente. Os sem paciente ficam para emitir na tela, com revisão.
 */
export async function emitirAutomaticas(admin, { orgId, dias = 3, limite = 30, env = process.env }) {
  if (!nfseProvedorAtivo(env)) return { emitidas: 0, pendentes: 0, erros: 0 };
  const org = await dadosFiscaisClinica(admin, orgId);
  if (!org.nfse_emissao_auto || pendenciasClinica(org).length) return { emitidas: 0, pendentes: 0, erros: 0 };
  const desde = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);
  const { data: lancs } = await admin
    .from("financeiro")
    .select("id, tipo, valor, valor_recebido, data, agenda_id, importado")
    .eq("org_id", orgId)
    .eq("tipo", "entrada")
    .gte("data", desde)
    .limit(500);
  const ids = (lancs || []).map((l) => l.id);
  const { data: notas } = ids.length ? await admin.from("notas_fiscais").select("financeiro_id").in("financeiro_id", ids) : { data: [] };
  const fila = recebimentosParaEmitir(lancs || [], new Set((notas || []).map((n) => n.financeiro_id)), { desde }).slice(0, limite);
  let emitidas = 0;
  let pendentes = 0;
  let erros = 0;
  for (const l of fila) {
    const tomador = await tomadorDoLancamento(admin, orgId, l);
    if (!tomador.client_id) {
      pendentes++;
      continue;
    }
    const r = await emitirNota(admin, { orgId, financeiroId: l.id, origem: "automatica", env });
    if (r.ok) emitidas++;
    else if (r.pendencias?.length && !r.nota) pendentes++;
    else erros++;
  }
  return { emitidas, pendentes, erros };
}

/** Aviso do emissor (webhook do Asaas): atualiza a nota pela referência dele. */
export async function atualizarNotaPorAviso(admin, { provedor, ref, nota }) {
  if (!ref || !nota) return { ok: false };
  const fim = {
    status: nota.status,
    numero: nota.numero || null,
    codigo_verificacao: nota.codigo_verificacao || null,
    pdf_url: nota.pdf_url || null,
    xml_url: nota.xml_url || null,
    erro: nota.status === "erro" ? nota.erro : null,
    updated_at: new Date().toISOString(),
  };
  if (nota.status === "autorizada") fim.emitida_em = new Date().toISOString();
  if (nota.status === "cancelada") fim.cancelada_em = new Date().toISOString();
  const { data } = await admin.from("notas_fiscais").update(fim).eq("provedor", provedor).eq("provedor_ref", ref).select("id").maybeSingle();
  return { ok: !!data };
}

/** Notas "processando" da clínica: pergunta ao emissor como estão (rede de segurança do aviso). */
export async function sincronizarProcessando(admin, { orgId, env = process.env, limite = 20 }) {
  const nomeProv = nfseProvedorAtivo(env);
  const prov = nfseProvedor(nomeProv);
  if (!prov?.consultar) return { atualizadas: 0 };
  const { conta, erro } = await contaSePrecisar(admin, prov, orgId, env);
  if (erro) return { atualizadas: 0 };
  const { data: notas } = await admin
    .from("notas_fiscais")
    .select("id, provedor_ref")
    .eq("org_id", orgId)
    .eq("provedor", nomeProv)
    .eq("status", "processando")
    .not("provedor_ref", "is", null)
    .limit(limite);
  let atualizadas = 0;
  for (const n of notas || []) {
    try {
      const r = await prov.consultar(n.provedor_ref, { conta });
      if (r?.status && r.status !== "processando") {
        await atualizarNotaPorAviso(admin, { provedor: nomeProv, ref: n.provedor_ref, nota: r });
        atualizadas++;
      }
    } catch (e) {
      console.warn("[nfse] consultar", n.id, e?.message || e);
    }
  }
  return { atualizadas };
}
