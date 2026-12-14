/**
 * Barra fixa embaixo no celular (relatório de UX, item 19): regras puras.
 * Sem DOM e sem Supabase, para o teste ler direto.
 *
 * Botões: Hoje, Agenda, Pacientes, Financeiro e "+".
 * Quem não pode ver o financeiro fica com 4 botões (o resto está no menu ☰).
 */

/** Largura máxima em que a barra aparece. Igual à do menu em gaveta (☰). */
export const BARRA_LARGURA_MAX = 800;
export const BARRA_MEDIA = `(max-width: ${BARRA_LARGURA_MAX}px)`;

/** Botões da barra, na ordem. `rota` é a rota do SPA; `ativaEm` são as telas que acendem o botão. */
export const ITENS_BARRA = Object.freeze([
  Object.freeze({ id: "hoje", rota: "dashboard", menuItem: "dashboard", rotulo: "Hoje", aria: "Hoje: o que precisa de atenção", permissao: "dashboard:view", ativaEm: Object.freeze(["dashboard"]) }),
  Object.freeze({ id: "agenda", rota: "agenda", menuItem: "agenda", rotulo: "Agenda", aria: "Agenda", permissao: "agenda:view", ativaEm: Object.freeze(["agenda"]) }),
  Object.freeze({ id: "pacientes", rota: "clientes", menuItem: "clientes", rotulo: "Pacientes", aria: "Pacientes", permissao: "clientes:view", ativaEm: Object.freeze(["clientes", "cliente-perfil"]) }),
  Object.freeze({ id: "financeiro", rota: "financeiro", menuItem: "financeiro", rotulo: "Financeiro", aria: "Financeiro", permissao: "financeiro:view", ativaEm: Object.freeze(["financeiro"]) }),
]);

/**
 * Ações da folha "+". `permissoes`: basta uma delas. `recurso`: só aparece onde o país tem o recurso (Pix = Brasil).
 */
export const ACOES_RAPIDAS = Object.freeze([
  Object.freeze({ id: "novo-horario", rotulo: "Novo horário", menuItem: "agenda", permissoes: Object.freeze(["agenda:manage"]) }),
  Object.freeze({ id: "nova-paciente", rotulo: "Nova paciente", menuItem: "clientes", permissoes: Object.freeze(["clientes:manage", "clientes:edit"]) }),
  Object.freeze({ id: "cobrar-pix", rotulo: "Cobrar por Pix", menuItem: "financeiro", permissoes: Object.freeze(["financeiro:manage"]), recurso: "pix" }),
]);

/**
 * Botões que a pessoa vê. `pode(permissao)` → boolean.
 * `noMenu(menuItem)` → boolean: o item está no menu enxuto da função (item 20). Mesma regra do menu lateral.
 */
export function itensVisiveis(pode, noMenu = () => true) {
  return ITENS_BARRA.filter((i) => !!pode(i.permissao) && !!noMenu(i.menuItem));
}

/** Ações da folha "+" que a pessoa pode fazer. `temRecurso(recurso)` → boolean (ex.: recursoDisponivel). */
export function acoesVisiveis(pode, temRecurso = () => true, noMenu = () => true) {
  return ACOES_RAPIDAS.filter(
    (a) => a.permissoes.some((p) => !!pode(p)) && (!a.recurso || !!temRecurso(a.recurso)) && !!noMenu(a.menuItem)
  );
}

/** Qual botão fica aceso nesta tela (ou null). */
export function itemAtivo(rota) {
  return ITENS_BARRA.find((i) => i.ativaEm.includes(rota))?.id || null;
}
