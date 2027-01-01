import { supabase } from "../core/supabase.js"
import { getActiveOrg, withOrg } from "../core/org.js"
import { lerTodas } from "../core/paginas.js"
import { isCadastroTesteE2e } from "../utils/cadastro-teste.js"

/**
 * Exporta todos os dados no formato de backup único (JSON) aceito em "Restaurar backup".
 * Permite ida e volta: exportar aqui e importar em outra org ou depois.
 * Lê em páginas: o banco devolve no máximo 1000 linhas por vez.
 */
export async function exportarBackupUnico(orgId = getActiveOrg()) {
  if (!orgId) throw new Error("Organização ativa não definida")
  const ler = async (tabela, colunas) => {
    const { data, error } = await lerTodas((de, ate) =>
      supabase.from(tabela).select(colunas).eq("org_id", orgId).order("id").range(de, ate))
    if (error) throw error
    return data
  }
  const [todas, procedimentos, financeiro, agendaRows] = await Promise.all([
    ler("clients", "id, name, email, phone, cpf, birth_date, sex, notes, state"),
    ler("procedures", "*"),
    ler("financeiro", "*"),
    ler("agenda", "id, data, hora, procedimento, duration_minutes, cliente_id"),
  ])
  const clientes = todas.filter((c) => !isCadastroTesteE2e(c.name))

  const clientesById = (clientes || []).reduce((acc, c) => { acc[c.id] = c; return acc }, {})

  const backup = {
    clientes: (clientes || []).map((c) => ({
      nome: c.name,
      email: c.email || "",
      telefone: c.phone || "",
      cpf: c.cpf || "",
      data_nascimento: c.birth_date || "",
      sexo: c.sex || "",
      observacoes: c.notes || "",
      estado: c.state || "em_acompanhamento",
    })),
    procedimentos: (procedimentos || []).map((p) => ({
      nome: p.name,
      descricao: p.description || "",
      duracao_minutos: p.duration_minutes ?? 60,
      valor_cobrado: p.valor_cobrado ?? "",
      codigo: p.codigo || "",
      custo_material_estimado: p.custo_material_estimado ?? "",
      margem_minima_desejada: p.margem_minima_desejada ?? "",
      tipo_procedimento: p.tipo_procedimento || "",
    })),
    financeiro: (financeiro || []).map((f) => ({
      data: f.data,
      valor: f.valor,
      tipo: f.tipo || "saida",
      descricao: f.descricao || "",
      categoria_saida: f.categoria_saida || "",
      conta_origem: f.conta_origem || "",
    })),
    agenda: (agendaRows || []).map((a) => {
      const cliente = a.cliente_id ? clientesById[a.cliente_id] : null
      return {
        data: a.data,
        hora: a.hora || "",
        cliente: cliente ? cliente.name : "",
        procedimento: a.procedimento || "",
        duracao_minutos: a.duration_minutes ?? 60,
      }
    }),
  }
  return backup
}

export async function exportarTabela(tabela){
 try{
  const { data, error } =
   await withOrg(
    supabase.from(tabela).select("*")
   )
  if(error) throw error
  return data
 }catch(err){
  console.error("[EXPORT]",err)
  throw err
 }
}
