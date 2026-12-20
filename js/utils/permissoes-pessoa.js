/**
 * Permissões de uma pessoa da equipe = as da função + exceções só dela
 * (tabela organization_user_permissions). Regras puras, sem DOM nem Supabase.
 *
 * Ex.: a profissional virou líder da equipe. Continua "Profissional" e ganha,
 * só ela, "Ver equipe" e "Ver relatórios".
 */
import { PERMISSIONS, ROLE_PERMISSIONS, normalizeRole } from "../core/permissions.map.js";

/** Grupos da tela, na ordem; a permissão cai no grupo pelo começo da chave. */
export const GRUPOS_PERMISSAO = Object.freeze([
  { titulo: "Agenda e início", prefixos: ["dashboard:", "agenda:"] },
  { titulo: "Pacientes", prefixos: ["clientes:", "planos:"] },
  { titulo: "Financeiro e relatórios", prefixos: ["financeiro:", "relatorios:"] },
  { titulo: "Equipe", prefixos: ["team:"] },
  { titulo: "Estoque e procedimentos", prefixos: ["estoque:", "procedimentos:"] },
  { titulo: "WhatsApp e IA", prefixos: ["whatsapp:", "ia:"] },
  { titulo: "Auditoria e backup", prefixos: ["auditoria:", "logs:", "backup:"] },
]);

/** Permissões antigas que a tela não mostra (a auditoria nova cobre). */
const OCULTAS = new Set(["logs:view", "logs:acknowledge"]);

export function permissoesPorGrupo() {
  return GRUPOS_PERMISSAO.map((g) => ({
    titulo: g.titulo,
    itens: PERMISSIONS.filter((p) => !OCULTAS.has(p.key) && g.prefixos.some((pre) => p.key.startsWith(pre))),
  })).filter((g) => g.itens.length);
}

/** O que a função dá, sem exceções. Administrador: tudo. */
export function permissoesDaFuncao(papel) {
  const lista = ROLE_PERMISSIONS[normalizeRole(papel)] || [];
  if (lista.includes("*")) return new Set(PERMISSIONS.map((p) => p.key));
  return new Set(lista);
}

/**
 * O que a pessoa tem hoje: a função, mais/menos as exceções.
 * @param {{ permission: string, allowed: boolean }[]} excecoes
 */
export function permissoesEfetivas(papel, excecoes = []) {
  const set = permissoesDaFuncao(papel);
  for (const e of excecoes || []) {
    if (e.allowed) set.add(e.permission);
    else set.delete(e.permission);
  }
  return set;
}

/**
 * Do que foi marcado na tela para o que gravar: só guarda exceção onde a marcação
 * difere da função; onde voltou a ser igual, a exceção é apagada.
 * @returns {{ gravar: { permission: string, allowed: boolean }[], apagar: string[] }}
 */
export function mudancasDePermissao(papel, marcadas, excecoesAtuais = []) {
  const daFuncao = permissoesDaFuncao(papel);
  const marcadasSet = new Set(marcadas || []);
  const atuais = new Map((excecoesAtuais || []).map((e) => [e.permission, !!e.allowed]));
  const gravar = [];
  const apagar = [];
  for (const { key } of PERMISSIONS) {
    if (OCULTAS.has(key)) continue;
    const quer = marcadasSet.has(key);
    const padrao = daFuncao.has(key);
    if (quer === padrao) {
      if (atuais.has(key)) apagar.push(key);
    } else if (atuais.get(key) !== quer) {
      gravar.push({ permission: key, allowed: quer });
    }
  }
  return { gravar, apagar };
}

/** A tela de permissões não edita o administrador (já tem tudo) nem a própria pessoa. */
export function podeEditarPermissoesDe(papelAlvo, userIdAlvo, meuUserId) {
  if (!userIdAlvo || userIdAlvo === meuUserId) return false;
  return normalizeRole(papelAlvo) !== "master";
}
