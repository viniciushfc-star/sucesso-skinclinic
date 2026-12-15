/**
 * De onde vêm as pacientes: regras puras (sem banco), usadas pela tela e pelos testes.
 * A soma pesada (pacientes, atendimentos, pacotes, clube, vales e entradas do financeiro)
 * é feita no banco pela função relatorio_origem_pacientes; aqui só arrumamos o resultado.
 */
import { LEAD_ORIGENS, origemValida } from "./crm-origem.js";

export const NAO_INFORMADO = "nao_informado";

/** O que entra em "Faturaram" (mesma regra da função relatorio_origem_pacientes). */
export const FATURARAM_AJUDA =
  "Faturaram = tudo o que cada uma pagou desde que chegou: atendimentos, pacotes, clube, vale-presente usado e entradas com o nome dela. Pacote pago em parcelas ou Pix com o nome dela conta uma vez só.";

/** Opções do campo "Como conheceu a clínica?" na ficha (mesmos ids do funil). */
export const ORIGENS_PACIENTE = LEAD_ORIGENS.map((o) =>
  o.id === "whatsapp" ? { id: o.id, label: "WhatsApp" } : { id: o.id, label: o.label }
);

export function labelOrigemPaciente(id) {
  if (!id || id === NAO_INFORMADO) return "Não informado";
  return ORIGENS_PACIENTE.find((o) => o.id === id)?.label || "Não informado";
}

function semAcento(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/^[\s.]+|[\s.]+$/g, "");
}

/**
 * "Como conheceu" do link (id ou texto) → origem. Mesma regra do banco
 * (public.origem_de_como_conheceu). Vazio → "".
 */
export function origemDeComoConheceu(valor) {
  const v = semAcento(valor);
  if (!v) return "";
  if (v.startsWith("insta")) return "instagram";
  if (v.startsWith("indica")) return "indicacao";
  if (v.startsWith("google")) return "google";
  if (v.startsWith("whats")) return "whatsapp";
  if (v.startsWith("portal") || v.startsWith("site")) return "portal";
  return "outro";
}

/** Lê "Como conheceu: ..." das observações (fichas feitas pelo link). */
export function origemDasObservacoes(notes) {
  const m = /Como conheceu: ([^\n.]+)/.exec(String(notes ?? ""));
  return m ? origemDeComoConheceu(m[1]) : "";
}

/** Campos de origem que o lead leva quando vira paciente. */
export function origemDoLead(lead = {}) {
  const origem = origemValida(lead.origem);
  const campanha = String(lead.campanha ?? "").trim().slice(0, 120);
  const out = {};
  if (origem) out.origem = origem;
  if (campanha) out.origem_campanha = campanha;
  return out;
}

/** <option>s do campo da ficha (rótulos fixos, sem texto de usuário). */
export function opcoesOrigemHtml(selecionada = "") {
  const sel = origemValida(selecionada);
  return (
    `<option value=""${sel ? "" : " selected"}>Não informado</option>` +
    ORIGENS_PACIENTE.map((o) => `<option value="${o.id}"${o.id === sel ? " selected" : ""}>${o.label}</option>`).join("")
  );
}

/** Valor do select da ficha → coluna (vazio = não informado → null). */
export function origemDoCampo(valor) {
  return origemValida(valor) || null;
}

/**
 * Período para o banco: últimos N dias até agora, em horário local
 * (início à meia-noite local de N-1 dias atrás; fim = amanhã à meia-noite local).
 */
export function periodoDoRelatorio(dias, agora = new Date()) {
  const n = Math.max(1, Math.round(Number(dias) || 90));
  const fim = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + 1);
  const inicio = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - (n - 1));
  return { desde: inicio.toISOString(), ate: fim.toISOString(), dias: n };
}

const arred = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Gasto do período a partir do gasto por mês (mês = 30 dias). */
export function gastoNoPeriodo(valorMes, dias) {
  const v = Number(valorMes);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return arred((v * Math.max(1, Number(dias) || 0)) / 30);
}

/** Confere o valor digitado de gasto por mês. Vazio = 0. Lança Error com texto para a tela. */
export function normalizarGastoMensal(valor) {
  const s = String(valor ?? "").trim().replace(/\s/g, "");
  if (!s) return 0;
  const num = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
  if (!Number.isFinite(num) || num < 0) throw new Error("Gasto por mês inválido.");
  if (num > 10000000) throw new Error("Gasto por mês alto demais. Confira o valor.");
  return arred(num);
}

/**
 * Junta as linhas do banco com o gasto informado e calcula os números.
 * @param {Array<{origem:string,pacientes:number,voltaram:number,pagantes:number,faturado:number}>} linhas
 * @param {{ gastoMensal?: Record<string, number>, dias?: number, verDinheiro?: boolean }} opts
 */
export function resumirOrigemValor(linhas = [], { gastoMensal = {}, dias = 90, verDinheiro = false } = {}) {
  const por = new Map();
  for (const r of linhas || []) {
    const id = origemValida(r?.origem) || NAO_INFORMADO;
    const atual = por.get(id) || { origem: id, pacientes: 0, voltaram: 0, pagantes: 0, faturado: 0 };
    atual.pacientes += Number(r?.pacientes) || 0;
    atual.voltaram += Number(r?.voltaram) || 0;
    atual.pagantes += Number(r?.pagantes) || 0;
    atual.faturado += Number(r?.faturado) || 0;
    por.set(id, atual);
  }
  const ordem = [...ORIGENS_PACIENTE.map((o) => o.id), NAO_INFORMADO];
  const out = ordem
    .filter((id) => por.has(id) && por.get(id).pacientes > 0)
    .map((id) => {
      const r = por.get(id);
      const faturado = arred(r.faturado);
      const investido = id === NAO_INFORMADO ? 0 : gastoNoPeriodo(gastoMensal?.[id], dias);
      const linha = {
        origem: id,
        label: labelOrigemPaciente(id),
        pacientes: r.pacientes,
        voltaram: r.voltaram,
        pctVoltaram: Math.round((r.voltaram / r.pacientes) * 100),
      };
      if (verDinheiro) {
        linha.faturado = faturado;
        linha.ticket = arred(faturado / r.pacientes);
        linha.investido = investido;
        linha.retornoPorReal = investido > 0 ? arred(faturado / investido) : null;
      }
      return linha;
    });

  const totalPacientes = out.reduce((s, r) => s + r.pacientes, 0);
  const totalVoltaram = out.reduce((s, r) => s + r.voltaram, 0);
  const naoInformado = out.find((r) => r.origem === NAO_INFORMADO)?.pacientes || 0;
  const total = {
    pacientes: totalPacientes,
    voltaram: totalVoltaram,
    pctVoltaram: totalPacientes ? Math.round((totalVoltaram / totalPacientes) * 100) : 0,
    naoInformado,
    pctNaoInformado: totalPacientes ? Math.round((naoInformado / totalPacientes) * 100) : 0,
  };
  if (verDinheiro) {
    total.faturado = arred(out.reduce((s, r) => s + r.faturado, 0));
    total.ticket = totalPacientes ? arred(total.faturado / totalPacientes) : 0;
    total.investido = arred(out.reduce((s, r) => s + r.investido, 0));
  }
  return { linhas: out, total, campea: origemCampea(out, { verDinheiro }) };
}

/**
 * Origem campeã: entre as informadas, a que mais faturou (quem vê dinheiro)
 * ou a que mais trouxe pacientes (quem não vê). Empate: mais pacientes, depois mais retornos.
 */
export function origemCampea(linhas = [], { verDinheiro = false } = {}) {
  const cands = (linhas || []).filter((r) => r.origem !== NAO_INFORMADO && r.pacientes > 0);
  if (!cands.length) return null;
  const chave = (r) => [verDinheiro ? Number(r.faturado) || 0 : r.pacientes, r.pacientes, r.voltaram];
  let melhor = cands[0];
  for (const r of cands.slice(1)) {
    const a = chave(r);
    const b = chave(melhor);
    if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) melhor = r;
  }
  if (verDinheiro && !(Number(melhor.faturado) > 0)) {
    // Ninguém faturou ainda: vale quem trouxe mais pacientes.
    return origemCampea(linhas, { verDinheiro: false });
  }
  return { origem: melhor.origem, label: melhor.label, criterio: verDinheiro ? "faturado" : "pacientes" };
}

/** Mapa { origem: valor_mes } a partir das linhas da tabela origem_gasto_mensal. */
export function mapaGastoMensal(rows = []) {
  const map = {};
  for (const r of rows || []) {
    const id = origemValida(r?.origem);
    const v = Number(r?.valor_mes);
    if (id && Number.isFinite(v) && v > 0) map[id] = v;
  }
  return map;
}
