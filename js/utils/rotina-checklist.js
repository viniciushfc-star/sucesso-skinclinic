/**
 * Transforma a rotina de skincare (texto livre da clínica) em checklist para o portal.
 * Reconhece "Manhã:", "Noite:", "Semanal:" e "Orientações:"; itens em linha (vírgula/ponto e vírgula)
 * ou em lista (-, •, 1.). Texto sem essas seções → null (o portal mostra o texto como está).
 * Sem DOM.
 */

// (?!\p{L}) no lugar de \b: \b do JS não entende letras acentuadas ("Manhã:" falhava).
const SECOES = [
  { id: "manha", rotulo: "Manhã", re: /^(rotina\s+(da\s+)?)?(manh[ãa]|ao acordar|de manh[ãa])(?!\p{L})/iu },
  { id: "noite", rotulo: "Noite", re: /^(rotina\s+(da\s+)?)?(noite|à noite|a noite|antes de dormir)(?!\p{L})/iu },
  { id: "semanal", rotulo: "Na semana", re: /^((cuidados?|rotina)\s+)?(semana(l|is)?|1x por semana|uma vez por semana|semanalmente)(?!\p{L})/iu },
  { id: "notas", rotulo: "Orientações", re: /^(orienta[çc][õo]es|cuidados( gerais)?|alertas?|observa[çc][õo]es|importante|dicas?)(?!\p{L})/iu },
];

function limpar(s) {
  return String(s || "")
    .replace(/\*\*/g, "")
    .replace(/^\s*(?:[-•*·]|\d+[.)])\s+/, "")
    .replace(/[.;]+\s*$/, "")
    .trim();
}

function secaoDaLinha(linha) {
  const t = linha.replace(/\*\*/g, "").replace(/^[#\s]+/, "");
  for (const s of SECOES) {
    const m = t.match(s.re);
    if (m) {
      const resto = t.slice(m[0].length).replace(/^[\s:–—-]+/, "");
      return { id: s.id, resto };
    }
  }
  return null;
}

function dividirEmLinha(texto) {
  return texto
    // Vírgula só separa quando vem espaço depois: "Retinol 0,3%" fica inteiro.
    .split(/\s*;\s*|,\s+(?![^()]*\))/)
    .map(limpar)
    .filter((p) => p.length > 1);
}

export function rotinaParaChecklist(texto) {
  const out = { manha: [], noite: [], semanal: [], notas: [] };
  let atual = null;
  const linhas = String(texto || "").replace(/\r\n/g, "\n").split("\n");
  for (const bruta of linhas) {
    const linha = bruta.trim();
    if (!linha) continue;
    const sec = secaoDaLinha(linha);
    if (sec) {
      atual = sec.id;
      if (sec.resto) {
        if (atual === "notas") out.notas.push(limpar(sec.resto));
        else out[atual].push(...dividirEmLinha(sec.resto));
      }
      continue;
    }
    const item = limpar(linha);
    if (!item) continue;
    if (!atual || atual === "notas") out.notas.push(item);
    else out[atual].push(item);
  }
  if (!out.manha.length && !out.noite.length && !out.semanal.length) return null;
  const comId = (lista, sec) => lista.map((texto, i) => ({ id: `${sec}-${i}`, texto }));
  return {
    manha: comId(out.manha, "manha"),
    noite: comId(out.noite, "noite"),
    semanal: comId(out.semanal, "semanal"),
    notas: out.notas,
  };
}

export const ROTULOS_SECAO = Object.fromEntries(SECOES.map((s) => [s.id, s.rotulo]));

/** Dia local AAAA-MM-DD (manhã e noite zeram todo dia). */
export function chaveDia(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Semana ISO AAAA-Wnn (itens semanais zeram toda segunda). */
export function chaveSemana(d = new Date()) {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dia = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() + 4 - dia);
  const inicio = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
  const semana = Math.ceil(((x - inicio) / 86400000 + 1) / 7);
  return `${x.getUTCFullYear()}-W${String(semana).padStart(2, "0")}`;
}

/** Quantos passos do dia (manhã + noite) estão feitos. */
export function progressoDoDia(checklist, feitos = []) {
  const doDia = [...(checklist?.manha || []), ...(checklist?.noite || [])];
  const set = new Set(feitos);
  return { feitos: doDia.filter((i) => set.has(i.id)).length, total: doDia.length };
}
