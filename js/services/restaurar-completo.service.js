/**
 * Restaura a cópia completa (ZIP) na mesma clínica. Só entra o que falta; nada é alterado nem apagado.
 * Pode parar no meio e ser repetida: o que já entrou é pulado.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { ehDonaDaClinica } from "../core/permissions.js";
import { lerTodas } from "../core/paginas.js";
import { audit } from "./audit.service.js";
import { abrirZips } from "../utils/zip-ler.js";
import { TABELAS_BACKUP } from "../utils/backup-completo.js";
import { ORDEM_RESTAURAR, emLotes, fotosValidas, indicadoraPrimeiro, tipoDaImagem, trocarCodigos } from "../utils/restaurar-completo.js";

const FOTOS_POR_VEZ = 4;
const ARQUIVO = Object.fromEntries(TABELAS_BACKUP.map((d) => [d.t, d.arquivo]));

const lerJson = async (zip, nome) => JSON.parse(new TextDecoder().decode(await zip.ler(nome)));

/** Códigos que já estão no banco. As tabelas sem org_id são pequenas e o banco já filtra pela pessoa. */
async function codigosAtuais(tabela, orgId) {
  const semOrg = TABELAS_BACKUP.find((d) => d.t === tabela)?.pai;
  const { data, error } = await lerTodas((de, ate) => {
    const q = supabase.from(tabela).select(tabela === "clients" ? "id, lgpd_erased_at" : "id");
    return (semOrg ? q : q.eq("org_id", orgId)).order("id").range(de, ate);
  });
  if (error) throw error;
  return data;
}

async function fotosQueFaltam(fotos) {
  const faltam = [];
  const porBalde = Map.groupBy ? Map.groupBy(fotos, (f) => f.balde) : fotos.reduce((m, f) => m.set(f.balde, [...(m.get(f.balde) || []), f]), new Map());
  for (const [balde, lista] of porBalde) {
    for (let i = 0; i < lista.length; i += 100) {
      const parte = lista.slice(i, i + 100);
      const { data, error } = await supabase.storage.from(balde).createSignedUrls(parte.map((f) => f.caminho), 60);
      if (error) throw error;
      parte.forEach((f, k) => { if (!data?.[k]?.signedUrl) faltam.push(f); });
    }
  }
  return faltam;
}

/**
 * Abre a cópia e compara com a clínica, sem gravar nada.
 * @param {Blob[]} arquivos todas as partes do ZIP
 */
export async function prepararRestauracao(arquivos, avisar = () => {}) {
  if (!(await ehDonaDaClinica())) throw new Error("Só a administradora da clínica pode restaurar a cópia completa.");
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  avisar("Abrindo a cópia…");
  const zip = await abrirZips(arquivos);
  if (!zip.tem("dados/copia.json") || !zip.tem("dados/completo.json")) {
    throw new Error("Não achei os dados da cópia. Escolha o ZIP da cópia completa; se ela tem mais de uma parte, selecione todas juntas.");
  }
  const info = await lerJson(zip, "dados/copia.json");
  if (info.org_id !== orgId) throw new Error("Esta cópia é de outra clínica. Só dá para restaurar na clínica de onde ela saiu.");
  const dados = await lerJson(zip, "dados/completo.json");

  const faltam = {};
  const pacientesFora = new Set();
  for (const [i, t] of ORDEM_RESTAURAR.entries()) {
    avisar(`Comparando com a clínica… ${i + 1} de ${ORDEM_RESTAURAR.length}`);
    const linhas = Array.isArray(dados[ARQUIVO[t]]) ? dados[ARQUIVO[t]] : [];
    const atuais = linhas.length || t === "clients" ? await codigosAtuais(t, orgId) : [];
    if (t === "clients") atuais.forEach((c) => c.lgpd_erased_at && pacientesFora.add(c.id));
    const tem = new Set(atuais.map((l) => l.id));
    faltam[t] = linhas.filter((l) => l?.id && !tem.has(l.id));
  }
  const todas = fotosValidas(info.fotos, orgId).filter((f) => !pacientesFora.has(f.caminho.split("/")[1]));
  const noZip = todas.filter((f) => zip.tem(f.arquivo));
  const fotos = await fotosQueFaltam(noZip);
  return {
    orgId, zip, info, faltam, fotos,
    previa: { info, faltam: ORDEM_RESTAURAR.map((t) => [ARQUIVO[t], faltam[t].length]), fotos: fotos.length, fotosForaDoZip: todas.length - noZip.length },
    vazia: !fotos.length && ORDEM_RESTAURAR.every((t) => !faltam[t].length),
  };
}

async function enviarLote(orgId, tabela, linhas) {
  for (let vez = 1; ; vez++) {
    const { data, error } = await supabase.rpc("restaurar_copia", { p_org: orgId, p_tabela: tabela, p_linhas: linhas });
    if (!error) return data;
    if (error.code === "PGRST202") throw new Error("A restauração ainda não foi ligada no banco. Fale com o suporte.");
    if (vez === 2) {
      console.error("[RESTAURAR]", tabela, error);
      throw new Error(`A restauração parou em "${ARQUIVO[tabela].replace(/_/g, " ")}". O que já entrou está salvo: escolha o mesmo arquivo para continuar.`);
    }
  }
}

/** @param {Awaited<ReturnType<typeof prepararRestauracao>>} copia */
export async function restaurarCopia(copia, avisar = () => {}) {
  const { orgId, zip, faltam } = copia;
  if (getActiveOrg() !== orgId) throw new Error("A clínica aberta mudou. Escolha o arquivo de novo.");
  await audit({ action: "backup.restaurar_completo", permissionUsed: "backup:restore", metadata: { copia_de: copia.info.gerada_em } });
  const entraram = [];
  const recusadas = [];
  const pacientesFora = new Set();
  let trocas = {};
  for (const [i, t] of ORDEM_RESTAURAR.entries()) {
    avisar(`Restaurando os dados… ${i + 1} de ${ORDEM_RESTAURAR.length}`);
    const linhas = (t === "clients" ? indicadoraPrimeiro(faltam[t]) : faltam[t]).map((l) => trocarCodigos(l, trocas));
    let n = 0;
    for (const lote of emLotes(linhas)) {
      const r = await enviarLote(orgId, t, lote);
      n += r.entraram;
      trocas = { ...trocas, ...r.trocas };
      for (const x of r.recusadas) {
        recusadas.push({ nome: ARQUIVO[t], motivo: x.motivo });
        if (t === "clients") pacientesFora.add(x.id);
      }
    }
    entraram.push([ARQUIVO[t], n]);
  }

  const fila = copia.fotos.filter((f) => !pacientesFora.has(f.caminho.split("/")[1]));
  let fotos = 0;
  let fotosFalhas = 0;
  for (let i = 0; i < fila.length; i += FOTOS_POR_VEZ) {
    avisar(`Enviando as fotos… ${i} de ${fila.length}`);
    await Promise.all(fila.slice(i, i + FOTOS_POR_VEZ).map(async (f) => {
      try {
        const tipo = tipoDaImagem(f.caminho);
        const { error } = await supabase.storage.from(f.balde).upload(f.caminho, new Blob([await zip.ler(f.arquivo)], { type: tipo }), { upsert: false, contentType: tipo });
        if (error) throw error;
        fotos += 1;
      } catch (e) {
        console.error("[RESTAURAR] foto", e);
        fotosFalhas += 1;
      }
    }));
  }
  return { entraram, recusadas, fotos, fotosFalhas };
}
