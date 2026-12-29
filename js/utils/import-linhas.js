/**
 * Regras da importação, linha por linha (sem banco e sem tela).
 * Recebe as linhas já mapeadas + o que a clínica já tem (ctx) + as respostas da pessoa (escolhas)
 * e diz, para cada linha: entra, já existia ou não entra (e por quê).
 *
 * preparar(...) → {
 *   lotes:     [{ tabela, linhas: [{ linha, dados }] }]   na ordem de gravação
 *   erros:     [{ linha, msg }]      não entram
 *   ignorados: [{ linha, msg }]      já existiam
 *   avisos:    [{ linha, msg }]      entram, mas com um detalhe
 *   perguntas: { pacientes: [...], produtos: [...] }
 *   prontas:   quantas linhas da planilha entram
 * }
 */
import { chaveProduto } from "./estoque-chave.js";
import { classificarNomeEntrada } from "./produto-parecido.js";
import { inferirCategoriaSaida } from "./categoria-financeiro.js";
import { financeFingerprint } from "./backup-restore.js";

/* ---------- Leitura de valores ---------- */

const texto = (v) => String(v ?? "").trim();
const semAcento = (v) => texto(v).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ");
export const chaveNome = semAcento;
const digitos = (v) => texto(v).replace(/\D/g, "");

const memoChaves = new Map();
function normChave(k) {
  if (!memoChaves.has(k)) {
    if (memoChaves.size > 2000) memoChaves.clear();
    memoChaves.set(k, semAcento(k).replace(/[^\w]+/g, "_").replace(/^_|_$/g, ""));
  }
  return memoChaves.get(k);
}

/** Valor da linha pelo primeiro nome de coluna que existir (nome exato, sem acento). */
function pegar(row, ...nomes) {
  const chaves = Object.keys(row || {});
  for (const n of nomes) {
    const k = chaves.find((c) => normChave(c) === n);
    if (k != null && texto(row[k])) return texto(row[k]);
  }
  return "";
}

const iso = (a, m, d) => {
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (a < 1900 || a > 2200 || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

/**
 * Data de planilha → "aaaa-mm-dd" ou null. Aceita dd/mm/aaaa, dd/mm/aa, aaaa-mm-dd (com hora junto)
 * e o número que o Excel guarda por dentro (46020 = 29/12/2025).
 * fimDoMes: aceita "12/2027" como o último dia do mês (validade).
 */
export function lerData(v, { fimDoMes = false, nascimento = false } = {}) {
  const s = texto(v);
  if (!s) return null;
  if (/^\d{4,5}([.,]\d+)?$/.test(s)) {
    const n = Math.floor(Number(s.replace(",", ".")));
    if (n < 2200) return null; // "2027" sozinho é um ano, não uma data
    return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[,\s].*)?$/);
  if (m) {
    let ano = +m[3];
    if (m[3].length === 2) {
      ano += 2000;
      if (nascimento && ano > new Date().getFullYear()) ano -= 100;
    }
    return iso(ano, +m[2], +m[1]);
  }
  if (fimDoMes) {
    m = s.match(/^(\d{1,2})[-/.](\d{4}|\d{2})$/);
    if (m && +m[1] >= 1 && +m[1] <= 12) {
      const ano = m[2].length === 2 ? 2000 + +m[2] : +m[2];
      return new Date(Date.UTC(ano, +m[1], 0)).toISOString().slice(0, 10);
    }
  }
  return null;
}

/** Hora → "hh:mm" ou null. Aceita 14:30, 14h30, 14h, 1430, 2:30 PM, data com hora junto e fração do Excel. */
export function lerHora(v) {
  let s = texto(v).toLowerCase();
  if (!s) return null;
  const n = /^\d*([.,]\d+)?(e-?\d+)?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
  if (n < 1 || n >= 10000) { // 0,604 (hora do Excel) ou 46020,604 (data e hora do Excel)
    const min = Math.round((n - Math.floor(n)) * 1440) % 1440;
    return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  }
  s = s.replace(/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}[t,\s]+/, "");
  const m = s.match(/^(\d{1,2})\s*[:h.]\s*(\d{2})?(?::\d{2}(?:\.\d+)?)?\s*(?:min)?\s*(am|pm)?/) || s.match(/^(\d{2})(\d{2})$/);
  if (!m) return null;
  let h = +m[1];
  const min = +(m[2] || 0);
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/**
 * Número de planilha → number, null (vazio) ou NaN (não deu para ler).
 * pontoDecimal: veio direto do Excel, onde "1.234" é 1,234. Em CSV brasileiro, é mil duzentos e trinta e quatro.
 */
export function lerNumero(v, { pontoDecimal = false } = {}) {
  let s = texto(v).replace(/^R\$\s*/i, "").replace(/^(-)\s*R\$\s*/i, "$1").replace(/[\s\u00a0]/g, "");
  if (!s) return null;
  if (/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(s)) return Number(s);
  if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (s.includes(",")) {
    s = s.replace(",", ".");
  } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s) && (!pontoDecimal || s.split(".").length > 2)) {
    s = s.replace(/\./g, "");
  }
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}

/** CPF só com números (o Excel come os zeros da frente) ou null se não fechar a conta. */
export function lerCpf(v) {
  let d = digitos(v);
  if (d.length < 9 || d.length > 11) return null;
  d = d.padStart(11, "0");
  if (/^(\d)\1+$/.test(d)) return null;
  const dv = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += +d[i] * (n + 1 - i);
    return ((soma * 10) % 11) % 10;
  };
  return dv(9) === +d[9] && dv(10) === +d[10] ? d : null;
}

/** Telefone para comparar: sem 55, sem zero na frente. */
export function chaveTelefone(v) {
  let d = digitos(v).replace(/^0+/, "");
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  return d.length >= 8 ? d : "";
}

/* ---------- Preparo por tipo ---------- */

const novo = () => ({ lotes: [], erros: [], ignorados: [], avisos: [], perguntas: { pacientes: [], produtos: [] }, prontas: 0 });
const ESTADOS = new Set(["pre_cadastro", "em_acompanhamento", "pausado", "alta", "arquivado"]);

/** Tira de dentro do que já existe na clínica: 2 iguais no arquivo e 1 no banco → entra 1. */
function contador(chaves) {
  const m = new Map();
  for (const k of chaves || []) m.set(k, (m.get(k) || 0) + 1);
  return (k) => {
    const n = m.get(k) || 0;
    if (!n) return false;
    m.set(k, n - 1);
    return true;
  };
}

function prepararClientes(rows, ctx, opts) {
  const out = novo();
  const prontas = [];
  const cpfs = new Map();
  const emails = new Map();
  const nomesTel = new Map();
  const guardar = (nome, email, tel, cpf, onde) => {
    if (cpf) cpfs.set(cpf, onde);
    if (email) emails.set(email.toLowerCase(), onde);
    if (tel) nomesTel.set(`${chaveNome(nome)}|${tel}`, onde);
  };
  for (const c of ctx.clientes || []) guardar(c.name, texto(c.email), chaveTelefone(c.phone), digitos(c.cpf), "já está cadastrada");

  const limite = Number(ctx.limiteClientes) || 0;
  let vagas = limite ? Math.max(0, limite - (ctx.totalClientes ?? (ctx.clientes || []).length)) : Infinity;

  rows.forEach((r, i) => {
    const linha = i + 2;
    const erro = (msg) => out.erros.push({ linha, msg });
    const name = pegar(r, "nome", "name", "cliente");
    if (!name) return erro("Falta o nome.");
    const email = pegar(r, "email", "e_mail") || null;
    const phone = pegar(r, "telefone", "phone", "celular", "tel", "whatsapp") || null;
    if (!email && !phone) return erro("Informe telefone ou e-mail.");
    const cpfTexto = pegar(r, "cpf");
    const cpf = cpfTexto ? lerCpf(cpfTexto) : null;
    const nascTexto = pegar(r, "data_nascimento", "nascimento", "birth_date");
    const birth_date = lerData(nascTexto, { nascimento: true });

    const tel = chaveTelefone(phone);
    const igualCpf = cpf && cpfs.get(cpf);
    if (igualCpf) return out.ignorados.push({ linha, msg: `Paciente com este CPF ${igualCpf}.` });
    if (opts.pularDuplicados) {
      const porEmail = email && emails.get(email.toLowerCase());
      if (porEmail) return out.ignorados.push({ linha, msg: `Paciente com este e-mail ${porEmail}.` });
      const porNome = tel && nomesTel.get(`${chaveNome(name)}|${tel}`);
      if (porNome) return out.ignorados.push({ linha, msg: `Paciente com este nome e telefone ${porNome}.` });
    }
    if (vagas <= 0) return erro(`O plano da clínica aceita até ${limite} pacientes.`);
    vagas -= 1;
    guardar(name, email, tel, cpf, `aparece antes, na linha ${linha}`);
    if (cpfTexto && !cpf) out.avisos.push({ linha, msg: "CPF inválido: entra sem o CPF." });
    if (nascTexto && !birth_date) out.avisos.push({ linha, msg: "Data de nascimento não reconhecida: entra sem ela." });

    const estado = [pegar(r, "state"), pegar(r, "estado")].map((e) => normChave(e)).find((e) => ESTADOS.has(e)) || "em_acompanhamento";
    prontas.push({
      linha,
      dados: {
        name, email, phone, cpf, birth_date,
        sex: pegar(r, "sexo", "sex") || null,
        notes: pegar(r, "observacoes", "notes", "observacao") || null,
        state: estado,
        status: estado === "arquivado" ? "archived" : "active",
      },
    });
  });
  out.lotes = [{ tabela: "clients", linhas: prontas }];
  out.prontas = prontas.length;
  return out;
}

function prepararProcedimentos(rows, ctx, opts) {
  const out = novo();
  const prontas = [];
  const nomes = new Map((ctx.procedimentos || []).map((p) => [chaveNome(p.name), "já está cadastrado"]));
  rows.forEach((r, i) => {
    const linha = i + 2;
    const erro = (msg) => out.erros.push({ linha, msg });
    const name = pegar(r, "nome", "name", "procedimento");
    if (!name) return erro("Falta o nome do procedimento.");
    const n = {
      valor_cobrado: lerNumero(pegar(r, "valor_cobrado", "valor", "preco"), opts),
      custo_material_estimado: lerNumero(pegar(r, "custo_material_estimado", "custo_material"), opts),
      margem_minima_desejada: lerNumero(pegar(r, "margem_minima_desejada", "margem").replace("%", ""), opts),
    };
    if (Object.values(n).some((x) => Number.isNaN(x) || x < 0)) return erro("Preço, custo ou margem não é um número.");
    const igual = nomes.get(chaveNome(name));
    if (igual && opts.pularDuplicados) return out.ignorados.push({ linha, msg: `Este procedimento ${igual}.` });
    nomes.set(chaveNome(name), `aparece antes, na linha ${linha}`);
    const duracao = lerDuracao(pegar(r, "duracao_minutos", "duration_minutes", "duracao"));
    if (duracao.aviso) out.avisos.push({ linha, msg: duracao.aviso });
    prontas.push({
      linha,
      dados: {
        name,
        description: pegar(r, "descricao", "description") || null,
        duration_minutes: duracao.minutos,
        active: true,
        codigo: pegar(r, "codigo", "cod") || null,
        tipo_procedimento: pegar(r, "tipo_procedimento", "tipo") || null,
        ...n,
      },
    });
  });
  out.lotes = [{ tabela: "procedures", linhas: prontas }];
  out.prontas = prontas.length;
  return out;
}

/** "60", "60 min", "1h30", "01:30" → minutos (vazio ou estranho = 60). */
function lerDuracao(v) {
  const s = semAcento(v);
  if (!s) return { minutos: 60 };
  let m = s.match(/^(\d{1,3})\s*(?:min\w*)?$/);
  if (m && +m[1] > 0) return { minutos: +m[1] };
  m = s.match(/^(\d{1,2})\s*(?:h\w*|:)\s*(\d{2})?/);
  if (m && +m[1] * 60 + +(m[2] || 0) > 0) return { minutos: +m[1] * 60 + +(m[2] || 0) };
  return { minutos: 60, aviso: "Duração não reconhecida: entra com 60 minutos." };
}

const ENTRADA = /^(entradas?|receitas?|recebimentos?|recebidos?|creditos?|c|vendas?)$/;
const SAIDA = /^(saidas?|despesas?|pagamentos?|pagos?|debitos?|d|gastos?|custos?)$/;
const CATEGORIAS = ["funcionario", "insumos", "custo_fixo", "outro"];

function prepararFinanceiro(rows, ctx, opts, custoFixo) {
  const out = novo();
  const prontas = [];
  const jaTem = contador((ctx.financeiro || []).map(financeFingerprint));
  rows.forEach((r, i) => {
    const linha = i + 2;
    const erro = (msg) => out.erros.push({ linha, msg });
    const data = lerData(pegar(r, "data", "date"));
    if (!data) return erro("Data vazia ou não reconhecida. Use dia/mês/ano.");
    const valor = lerNumero(pegar(r, "valor", "value"), opts);
    if (!valor) return erro("Valor vazio, zero ou não reconhecido.");
    const tipoTexto = semAcento(pegar(r, "tipo", "type"));
    let tipo = custoFixo ? "saida" : ENTRADA.test(tipoTexto) ? "entrada" : SAIDA.test(tipoTexto) ? "saida" : "";
    if (!tipo && tipoTexto) return erro(`Tipo "${tipoTexto.slice(0, 30)}" não reconhecido. Escreva entrada ou saída.`);
    if (!tipo) tipo = valor < 0 ? "saida" : "entrada";
    const descricao = pegar(r, "descricao", "historico", "desc").slice(0, 500) || "Importado";
    let categoria = null;
    if (custoFixo) categoria = "custo_fixo";
    else if (tipo === "saida") {
      const c = normChave(pegar(r, "categoria_saida", "categoria", "category"));
      categoria = c ? (CATEGORIAS.includes(c) ? c : "outro") : inferirCategoriaSaida(descricao) || null;
    }
    const dados = {
      data, valor: Math.abs(valor), tipo, descricao,
      importado: true,
      origem_importacao: custoFixo ? "csv_custo_fixo" : "csv",
      conta_origem: pegar(r, "conta_origem", "conta") || null,
      categoria_saida: categoria,
    };
    if (opts.pularDuplicados && jaTem(financeFingerprint(dados))) {
      return out.ignorados.push({ linha, msg: "Já existe um lançamento igual (mesma data, valor, tipo e descrição)." });
    }
    prontas.push({ linha, dados });
  });
  out.lotes = [{ tabela: "financeiro", linhas: prontas }];
  out.prontas = prontas.length;
  return out;
}

/* ---------- Agenda: achar a paciente certa ---------- */

/** Índice das pacientes por nome, telefone, e-mail, CPF e id. */
export function indicePacientes(clientes) {
  const idx = { nome: new Map(), tel: new Map(), email: new Map(), cpf: new Map(), id: new Map() };
  const por = (m, k, c) => k && (m.has(k) ? m.get(k).push(c) : m.set(k, [c]));
  for (const c of clientes || []) {
    por(idx.nome, chaveNome(c.name), c);
    por(idx.tel, chaveTelefone(c.phone), c);
    por(idx.email, texto(c.email).toLowerCase(), c);
    por(idx.cpf, digitos(c.cpf), c);
    por(idx.id, c.id, c);
  }
  return idx;
}

/**
 * Quem é a paciente desta linha? Só liga quando não há dúvida:
 *  achou / repetido (mais de uma com o nome) / nao_achou / sem_nome.
 * O telefone, quando vem, desempata nomes iguais. Nome parecido nunca liga sozinho.
 */
export function acharPaciente(ref, telefone, idx) {
  const s = texto(ref);
  const tel = chaveTelefone(telefone);
  if (!s && !tel) return { tipo: "sem_nome", candidatas: [] };
  const nomes = s ? idx.nome.get(chaveNome(s)) || [] : [];
  if (nomes.length) {
    const comTel = tel ? nomes.filter((c) => chaveTelefone(c.phone) === tel) : [];
    if (comTel.length === 1) return { tipo: "achou", paciente: comTel[0], candidatas: nomes };
    if (nomes.length === 1) return { tipo: "achou", paciente: nomes[0], candidatas: nomes };
    return { tipo: "repetido", candidatas: comTel.length ? comTel : nomes };
  }
  // A coluna pode trazer e-mail, CPF ou telefone no lugar do nome.
  const direto = s.includes("@")
    ? idx.email.get(s.toLowerCase())
    : /[a-z]/i.test(s) ? null : idx.cpf.get(digitos(s).padStart(11, "0")) || idx.tel.get(chaveTelefone(s));
  if (direto?.length === 1) return { tipo: "achou", paciente: direto[0], candidatas: direto };
  if (direto?.length > 1) return { tipo: "repetido", candidatas: direto };
  // Mesmo telefone com outro nome (mãe e filha, por exemplo): sugere, não liga.
  return { tipo: "nao_achou", candidatas: tel ? idx.tel.get(tel) || [] : [] };
}

export const chavePergunta = (nome, telefone) => `${chaveNome(nome)}|${chaveTelefone(telefone)}`;

function prepararAgenda(rows, ctx, opts, escolhas) {
  const out = novo();
  const prontas = [];
  const idx = ctx.indicePacientes || indicePacientes(ctx.clientes);
  const procs = new Map((ctx.procedimentos || []).map((p) => [chaveNome(p.name), p.id]));
  const chave = (a) => [String(a.data).slice(0, 10), String(a.hora).slice(0, 5), a.cliente_id || `:${chaveNome(a.procedimento)}`].join("|");
  const vistas = new Set((ctx.agenda || []).map(chave));
  const respostas = escolhas.pacientes || {};
  const perguntas = new Map();

  rows.forEach((r, i) => {
    const linha = i + 2;
    const erro = (msg) => out.erros.push({ linha, msg });
    const dataTexto = pegar(r, "data", "date");
    const data = lerData(dataTexto);
    if (!data) return erro("Data vazia ou não reconhecida. Use dia/mês/ano.");
    const horaTexto = pegar(r, "hora", "horario", "time");
    const hora = lerHora(horaTexto) || (!horaTexto && /[\s:.,t]\d/i.test(dataTexto.replace(/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/, "")) ? lerHora(dataTexto) : null);
    if (!hora || (!horaTexto && hora === "00:00")) return erro("Hora vazia ou não reconhecida. Use 14:30.");

    const nome = pegar(r, "cliente", "client", "nome_cliente", "paciente", "nome");
    const telefone = pegar(r, "telefone", "celular", "whatsapp", "phone");
    const idDireto = pegar(r, "cliente_id"); // só no backup do próprio sistema
    let cliente_id = null;
    let semFicha = false;
    if (idDireto) {
      cliente_id = idx.id.has(idDireto) ? idDireto : null;
      semFicha = !cliente_id;
    } else {
      const achado = acharPaciente(nome, telefone, idx);
      if (achado.tipo === "achou") cliente_id = achado.paciente.id;
      else if (achado.tipo === "sem_nome") {
        if (!opts.semFichaPadrao) return erro("Falta o nome da paciente.");
        semFicha = true;
      } else {
        const k = chavePergunta(nome, telefone);
        if (!perguntas.has(k)) {
          perguntas.set(k, { chave: k, nome: nome || telefone, telefone, tipo: achado.tipo, candidatas: achado.candidatas.slice(0, 20), linhas: [] });
        }
        perguntas.get(k).linhas.push(linha);
        const resp = respostas[k] || (opts.semFichaPadrao ? "sem_ficha" : "");
        if (resp === "sem_ficha") semFicha = true;
        else if (resp && idx.id.has(resp)) cliente_id = resp;
        else {
          return erro(achado.tipo === "repetido"
            ? `Há mais de uma paciente chamada "${nome}". Escolha qual é na conferência ou inclua o telefone.`
            : `"${nome || telefone}" não está no cadastro de pacientes. Traga as pacientes antes ou confira como o nome foi escrito.`);
        }
      }
    }

    const procTexto = pegar(r, "procedimento", "procedure", "servico");
    // Sem ficha, o nome fica escrito no horário para não se perder.
    const procedimento = semFicha && nome ? [procTexto, `(${nome})`].filter(Boolean).join(" ") : procTexto || null;
    const duracao = lerDuracao(pegar(r, "duracao_minutos", "duration_minutes", "duracao"));
    if (duracao.aviso) out.avisos.push({ linha, msg: duracao.aviso });
    const dados = {
      data, hora, procedimento,
      duration_minutes: duracao.minutos,
      item_type: "procedure",
      cliente_id,
      procedure_id: (procTexto && procs.get(chaveNome(procTexto))) || null,
    };
    if (opts.pularDuplicados && vistas.has(chave(dados))) {
      return out.ignorados.push({ linha, msg: "Este horário já está na agenda para a mesma paciente." });
    }
    vistas.add(chave(dados));
    if (procTexto && !dados.procedure_id) out.avisos.push({ linha, msg: `Procedimento "${procTexto}" não está no cadastro: fica só o texto no horário.` });
    prontas.push({ linha, dados });
  });
  out.perguntas.pacientes = [...perguntas.values()];
  out.lotes = [{ tabela: "agenda", linhas: prontas }];
  out.prontas = prontas.length;
  return out;
}

/* ---------- Estoque ---------- */

export const chaveEntrada = (e) =>
  [chaveProduto(e.produto_nome), semAcento(e.lote), texto(e.data_validade).slice(0, 10), Number(e.quantidade) || 0].join("|");

/**
 * Estoque: o produto novo vai para o cadastro; a quantidade vira uma ENTRADA (o saldo continua
 * sendo entradas − saídas). Produto que já existe não tem o cadastro alterado.
 */
function prepararEstoque(rows, ctx, opts, escolhas) {
  const out = novo();
  const catalogo = (ctx.produtos || []).filter((p) => p.ativo !== false);
  const inativos = new Set((ctx.produtos || []).filter((p) => p.ativo === false).map((p) => chaveProduto(p.nome)));
  const porId = new Map(catalogo.map((p) => [p.id, p]));
  const respostas = escolhas.produtos || {};
  // A comparação de nomes é a parte lenta: guarda o resultado enquanto a pessoa responde.
  const memo = (ctx.memoNomes ||= new Map());
  const classificar = (nome) => {
    const k = chaveProduto(nome);
    if (!memo.has(k)) memo.set(k, classificarNomeEntrada(nome, catalogo));
    return memo.get(k);
  };
  const jaTem = contador((ctx.entradasImportadas || []).map(chaveEntrada));
  const hoje = opts.hoje || new Date().toISOString().slice(0, 10);
  const novos = new Map();
  const entradas = [];
  const perguntas = new Map();
  const avisado = new Set();
  const linhasOk = new Set();

  rows.forEach((r, i) => {
    const linha = i + 2;
    const erro = (msg) => out.erros.push({ linha, msg });
    const nome = pegar(r, "produto", "nome", "produto_nome", "name");
    if (!nome) return erro("Falta o nome do produto.");
    const num = {};
    for (const [campo, rotulo, ...cols] of [
      ["quantidade", "Quantidade", "quantidade"],
      ["custo", "Custo", "custo", "custo_pago"],
      ["preco_cliente", "Preço para paciente", "preco_cliente"],
      ["preco_profissional", "Preço para profissional", "preco_profissional"],
      ["minimo", "Mínimo", "quantidade_minima"],
    ]) {
      num[campo] = lerNumero(pegar(r, ...cols), opts);
      if (Number.isNaN(num[campo])) return erro(`${rotulo} não é um número.`);
      if (num[campo] < 0) return erro(`${rotulo} está negativo.`);
    }
    const valTexto = pegar(r, "validade", "data_validade");
    const validade = lerData(valTexto, { fimDoMes: true });
    if (valTexto && !validade) return erro("Validade não reconhecida. Use dia/mês/ano ou mês/ano.");

    const k = chaveProduto(nome);
    if (inativos.has(k)) return erro("Este produto está desativado no cadastro. Reative em Estoque e envie de novo.");
    const c = classificar(nome);
    let produto = c.produto;
    if (c.tipo === "parecido") {
      if (!perguntas.has(k)) {
        perguntas.set(k, { chave: k, nome, candidatos: c.candidatos.map((x) => ({ id: x.produto.id, nome: x.produto.nome, motivo: x.motivo })), linhas: [] });
      }
      perguntas.get(k).linhas.push(linha);
      const resp = respostas[k];
      if (!resp) return erro(`Falta responder se "${nome}" é o mesmo que "${c.candidatos[0].produto.nome}".`);
      if (resp !== "outro") produto = porId.get(resp) || null;
      if (resp !== "outro" && !produto) return erro("O produto escolhido não está mais no cadastro.");
    }

    const lote = pegar(r, "lote") || null;
    const qtd = num.quantidade || 0;
    if (produto && !qtd) {
      return out.ignorados.push({ linha, msg: "Produto já cadastrado e sem quantidade para dar entrada." });
    }
    const nomeFinal = produto ? produto.nome : novos.get(k)?.dados.nome || nome;
    if (qtd) {
      const entrada = {
        produto_nome: nomeFinal,
        quantidade: qtd,
        valor_unitario: num.custo,
        valor_total: num.custo == null ? null : Math.round(num.custo * qtd * 10000) / 10000,
        fornecedor: pegar(r, "fornecedor") || null,
        data_entrada: hoje,
        data_validade: validade,
        lote,
        origem: "importacao",
      };
      if (opts.pularDuplicados && jaTem(chaveEntrada(entrada))) {
        return out.ignorados.push({ linha, msg: "Esta quantidade (mesmo produto, lote e validade) já entrou em outra importação." });
      }
      entradas.push({ linha, dados: entrada, chave: k });
      if (validade && validade < hoje) out.avisos.push({ linha, msg: "Produto vencido: entra no estoque, mas confira." });
    }
    linhasOk.add(linha);
    if (produto) {
      const temPreco = [num.preco_cliente, num.preco_profissional, num.minimo].some((x) => x != null);
      if (temPreco && !avisado.has(k)) {
        avisado.add(k);
        out.avisos.push({ linha, msg: `"${produto.nome}" já está no cadastro: só a quantidade entra; preços e mínimo continuam os de lá.` });
      }
      return;
    }
    const dados = {
      nome: nomeFinal,
      custo_pago: num.custo,
      preco_profissional: num.preco_profissional,
      preco_cliente: num.preco_cliente,
      unidade: pegar(r, "unidade") || null,
      quantidade_minima: num.minimo,
    };
    // Mesmo produto em várias linhas (um lote em cada): um cadastro só, completando o que faltava.
    const atual = novos.get(k);
    if (!atual) novos.set(k, { linha, dados, chave: k });
    else for (const campo of Object.keys(dados)) if (atual.dados[campo] == null) atual.dados[campo] = dados[campo];
  });

  out.perguntas.produtos = [...perguntas.values()];
  out.lotes = [
    { tabela: "estoque_produtos", linhas: [...novos.values()] },
    { tabela: "estoque_entradas", linhas: entradas },
  ];
  out.prontas = linhasOk.size;
  return out;
}

/** Porta única. opts: { pularDuplicados, pontoDecimal, semFichaPadrao, hoje } */
export function preparar(tipo, rows, ctx = {}, escolhas = {}, opts = {}) {
  const o = { ...opts, pularDuplicados: opts.pularDuplicados !== false };
  const linhas = rows || [];
  switch (tipo) {
    case "clientes": return prepararClientes(linhas, ctx, o);
    case "procedimentos": return prepararProcedimentos(linhas, ctx, o);
    case "financeiro": return prepararFinanceiro(linhas, ctx, o, false);
    case "custo_fixo": return prepararFinanceiro(linhas, ctx, o, true);
    case "agenda": return prepararAgenda(linhas, ctx, o, escolhas);
    case "estoque": return prepararEstoque(linhas, ctx, o, escolhas);
    default: throw new Error("Tipo de importação não suportado: " + tipo);
  }
}

/* ---------- Arquivo para corrigir ---------- */

export const COLUNA_MOTIVO = "Por que não entrou";

/** CSV só com as linhas que não entraram, nas colunas originais + o motivo. É o mesmo formato que a tela lê. */
export function csvParaCorrigir(headers, rowsBrutas, erros) {
  const cols = (headers || []).filter((h) => h !== COLUNA_MOTIVO);
  const cel = (v) => {
    let s = String(v ?? "");
    // Texto que o Excel leria como fórmula ganha um apóstrofo (número negativo fica como está).
    if (/^[=+@\t]/.test(s) || (/^-/.test(s) && !/^-?[\d.,\s]+$/.test(s))) s = "'" + s;
    return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const porLinha = new Map();
  for (const e of erros || []) porLinha.set(e.linha, porLinha.has(e.linha) ? `${porLinha.get(e.linha)} ${e.msg}` : e.msg);
  const corpo = [...porLinha].sort((a, b) => a[0] - b[0]).map(([linha, msg]) => {
    const r = (rowsBrutas || [])[linha - 2] || {};
    return [...cols.map((h) => cel(r[h])), cel(msg)].join(";");
  });
  return "\uFEFF" + [[...cols.map(cel), COLUNA_MOTIVO].join(";"), ...corpo].join("\r\n") + "\r\n";
}
