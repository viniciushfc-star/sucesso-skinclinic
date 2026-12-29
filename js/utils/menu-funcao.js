/**
 * Menu enxuto por função da equipe (relatório de UX, item 20): regras puras.
 * Sem DOM e sem Supabase, para o teste ler direto.
 *
 * Esconder do menu NÃO é segurança: cada tela continua protegida pela permissão
 * da rota (spa.js → navigate confere antes de abrir) e pelo banco (RLS). Aqui só se
 * decide o que aparece primeiro; o resto que a pessoa pode abrir vai para "Mais".
 */

/**
 * Itens do menu lateral, na ordem do menu. `chave` = data-view do botão
 * (o grupo Financeiro inteiro é uma chave só). `permissao` = a mesma da rota no spa.js.
 */
export const ITENS_MENU = Object.freeze([
  Object.freeze({ chave: "dashboard", rotulo: "Hoje", permissao: "dashboard:view" }),
  Object.freeze({ chave: "clientes", rotulo: "Pacientes", permissao: "clientes:view" }),
  Object.freeze({ chave: "agenda", rotulo: "Agenda", permissao: "agenda:view" }),
  Object.freeze({ chave: "financeiro", rotulo: "Financeiro", permissao: "financeiro:view" }),
  Object.freeze({ chave: "chamar-de-volta", rotulo: "Chamar de volta", permissao: "clientes:manage" }),
  Object.freeze({ chave: "vale-presente", rotulo: "Vale-presente", permissao: "clientes:manage", recurso: "pix" }),
  Object.freeze({ chave: "anamnese", rotulo: "Anamnese", permissao: "clientes:view" }),
  Object.freeze({ chave: "protocolo", rotulo: "Protocolo", permissao: "ia:assist" }),
  Object.freeze({ chave: "skincare", rotulo: "Skincare", permissao: "ia:assist" }),
  Object.freeze({ chave: "analise-pele", rotulo: "Análises de pele", permissao: "ia:assist" }),
  Object.freeze({ chave: "procedimento", rotulo: "Procedimentos", permissao: "procedimentos:view" }),
  Object.freeze({ chave: "estoque", rotulo: "Estoque", permissao: "estoque:view" }),
  Object.freeze({ chave: "pedidos-profissionais", rotulo: "Pedidos de profissionais", permissao: "pedidos:manage" }),
  Object.freeze({ chave: "team", rotulo: "Equipe", permissao: "team:view" }),
  Object.freeze({ chave: "market-radar", rotulo: "Radar de mercado", permissao: "financeiro:view" }),
  Object.freeze({ chave: "precificacao-taxas", rotulo: "Taxas", permissao: "financeiro:view" }),
  Object.freeze({ chave: "auditoria", rotulo: "Auditoria", permissao: "auditoria:view" }),
  Object.freeze({ chave: "export", rotulo: "Exportar e importar", permissao: "clientes:edit" }),
  Object.freeze({ chave: "copiloto", rotulo: "Copiloto", permissao: "ia:copilot" }),
  Object.freeze({ chave: "marketing", rotulo: "Sugestões", permissao: "ia:copilot" }),
  Object.freeze({ chave: "calendario-conteudo", rotulo: "Calendário", permissao: "ia:copilot" }),
  Object.freeze({ chave: "campanhas", rotulo: "Campanhas", permissao: "clientes:manage" }),
]);

export const CHAVES_MENU = Object.freeze(ITENS_MENU.map((i) => i.chave));

/** Funções que a dona configura (a dona mesma vê tudo). */
export const FUNCOES = Object.freeze([
  Object.freeze({ id: "recepcao", rotulo: "Recepção" }),
  Object.freeze({ id: "profissional", rotulo: "Profissional" }),
  Object.freeze({ id: "gestora", rotulo: "Gestora" }),
  Object.freeze({ id: "contador", rotulo: "Contador" }),
  Object.freeze({ id: "limitado", rotulo: "Acesso limitado" }),
]);

/** Menu enxuto padrão de cada função. Gestora: tudo (o raro já fica nos grupos de baixo). */
export const PADRAO_POR_FUNCAO = Object.freeze({
  recepcao: Object.freeze(["dashboard", "agenda", "clientes", "chamar-de-volta", "vale-presente"]),
  profissional: Object.freeze(["dashboard", "agenda", "clientes", "anamnese", "protocolo"]),
  gestora: CHAVES_MENU,
  contador: Object.freeze(["financeiro"]),
  limitado: Object.freeze(["dashboard", "agenda", "clientes"]),
});

/**
 * Papel gravado no banco → função do menu.
 * master/admin = dona; gestor = gestora; recepção e profissional têm a sua;
 * staff/funcionario/viewer (e qualquer papel desconhecido) = acesso limitado.
 */
export function funcaoDoPapel(papel) {
  const p = String(papel || "").trim().toLowerCase();
  if (p === "master" || p === "admin") return "dona";
  if (p === "gestor" || p === "gestora") return "gestora";
  if (p === "recepcao" || p === "recepção" || p === "receptionist") return "recepcao";
  if (p === "profissional" || p === "professional") return "profissional";
  if (p === "contador" || p === "accountant") return "contador";
  return "limitado";
}

/** Limpa a escolha salva: só funções e itens conhecidos, sem repetição. */
/** Chaves que mudaram de nome: a escolha já gravada pela dona continua valendo. */
const CHAVES_ANTIGAS = Object.freeze({ crm: "chamar-de-volta" });

export function normalizarEscolha(escolha) {
  const saida = {};
  if (!escolha || typeof escolha !== "object" || Array.isArray(escolha)) return saida;
  for (const { id } of FUNCOES) {
    const lista = escolha[id];
    if (!Array.isArray(lista)) continue;
    saida[id] = [...new Set(lista.map((c) => CHAVES_ANTIGAS[c] || c).filter((c) => CHAVES_MENU.includes(c)))];
  }
  return saida;
}

/** Itens do menu principal (enxuto) de uma função, já com a escolha da dona. */
export function itensDaFuncao(funcao, escolha) {
  if (funcao === "dona") return [...CHAVES_MENU];
  const limpa = normalizarEscolha(escolha);
  const lista = limpa[funcao] || PADRAO_POR_FUNCAO[funcao] || PADRAO_POR_FUNCAO.limitado;
  return CHAVES_MENU.filter((c) => lista.includes(c));
}

/**
 * Separa o menu de quem está usando.
 * `permitido(chave)` → boolean: a pessoa pode abrir a tela (permissão + país + Anamnese ligada).
 * Devolve { principal, mais }. O que não é permitido não entra em nenhum dos dois:
 * o "Mais" nunca mostra o que a permissão não deixa.
 */
export function montarMenu(papel, escolha, permitido) {
  const pode = typeof permitido === "function" ? permitido : (c) => !!permitido?.has?.(c);
  const enxuto = new Set(itensDaFuncao(funcaoDoPapel(papel), escolha));
  const principal = [];
  const mais = [];
  for (const chave of CHAVES_MENU) {
    if (!pode(chave)) continue;
    (enxuto.has(chave) ? principal : mais).push(chave);
  }
  return { principal, mais };
}

/** A função pode ter este item? Usa as permissões básicas do papel (sem as exceções por pessoa). */
export function itensPossiveisDaFuncao(funcao, permissoesDoPapel) {
  if (funcao === "dona") return [...CHAVES_MENU];
  const lista = permissoesDoPapel || [];
  return ITENS_MENU.filter((i) => lista.includes("*") || lista.includes(i.permissao)).map((i) => i.chave);
}

/** Papel do banco que representa cada função (para ler as permissões básicas). */
export const PAPEL_DA_FUNCAO = Object.freeze({
  recepcao: "recepcao",
  profissional: "profissional",
  gestora: "gestor",
  contador: "contador",
  limitado: "funcionario",
});
