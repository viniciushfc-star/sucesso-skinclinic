/**
 * Backup completo: lê tudo da clínica, baixa as fotos e entrega em ZIP.
 * Roda no navegador com o login da pessoa: valem as mesmas travas do banco.
 * Só lê. O que falhar aparece no resultado; nunca passa por completo.
 */
import { supabase } from "../core/supabase.js";
import { getActiveOrg } from "../core/org.js";
import { ehDonaDaClinica } from "../core/permissions.js";
import { lerTodas } from "../core/paginas.js";
import { audit } from "./audit.service.js";
import { exportarBackupUnico } from "./export.service.js";
import { GravadorZip } from "../utils/zip-gravar.js";
import { isCadastroTesteE2e } from "../utils/cadastro-teste.js";
import {
  BALDES,
  TABELAS_BACKUP,
  fichaHtml,
  fotosDaLinha,
  limparLinha,
  nomeDaFoto,
  pastaDaPaciente,
  planilhaCsv,
  resumoLegivel,
} from "../utils/backup-completo.js";

const FOTOS_POR_VEZ = 4;

async function lerTabelas(orgId, avisar) {
  const dados = {};
  const falhas = [];
  for (const [i, def] of TABELAS_BACKUP.entries()) {
    avisar(`Lendo os dados… ${i + 1} de ${TABELAS_BACKUP.length}`);
    const { data, error } = await lerTodas((de, ate) => {
      const q = supabase.from(def.t).select("*");
      return (def.pai ? q : q.eq("org_id", orgId)).order("id").range(de, ate);
    });
    if (error) {
      console.error("[BACKUP]", def.t, error);
      falhas.push(def.arquivo);
    }
    let linhas = (data || []).map(limparLinha);
    if (def.pai) {
      // Quem trabalha em duas clínicas enxerga as duas: fica só o desta.
      const daqui = new Set(dados[def.pai[1]].map((l) => l.id));
      linhas = linhas.filter((l) => daqui.has(l[def.pai[0]]));
    }
    dados[def.t] = linhas;
  }
  // Pacientes criadas pelos testes do sistema não vão, nem o que estiver ligado a elas.
  const deTeste = new Set(dados.clients.filter((c) => isCadastroTesteE2e(c.name)).map((c) => c.id));
  if (deTeste.size) {
    for (const def of TABELAS_BACKUP) {
      dados[def.t] = dados[def.t].filter((l) => !deTeste.has(def.t === "clients" ? l.id : l.client_id || l.cliente_id));
      if (def.pai) {
        const ficou = new Set(dados[def.pai[1]].map((l) => l.id));
        dados[def.t] = dados[def.t].filter((l) => ficou.has(l[def.pai[0]]));
      }
    }
  }
  return { dados, falhas, deTeste: deTeste.size };
}

/** @returns {Promise<{ bytes: Uint8Array, balde: string }|null>} balde onde a foto estava de verdade */
async function baixarFoto({ balde, caminho }) {
  for (const b of [balde, balde, ...BALDES.filter((x) => x !== balde)]) {
    const { data } = await supabase.storage.from(b).download(caminho).catch(() => ({ data: null }));
    if (data) return { bytes: new Uint8Array(await data.arrayBuffer()), balde: b };
  }
  return null;
}

/**
 * @param {object} o
 * @param {(zip: Blob, parte: number) => any} o.salvar recebe cada ZIP pronto
 * @param {(texto: string) => void} [o.avisar] andamento
 */
export async function gerarBackupCompleto({ salvar, avisar = () => {} }) {
  if (!(await ehDonaDaClinica())) throw new Error("Só a administradora da clínica pode baixar a cópia completa.");
  const orgId = getActiveOrg();
  if (!orgId) throw new Error("Organização ativa não definida");
  await audit({ action: "backup.completo", permissionUsed: "backup:view" });

  const { data: org } = await supabase.from("organizations").select("name").eq("id", orgId).maybeSingle();
  const clinica = org?.name || "Clínica";
  const { dados, falhas, deTeste } = await lerTabelas(orgId, avisar);
  const zip = new GravadorZip(salvar);

  for (const def of TABELAS_BACKUP) {
    if (dados[def.t].length) await zip.adicionar(`planilhas/${def.arquivo}.csv`, planilhaCsv(dados[def.t]));
  }
  await zip.adicionar("dados/completo.json", JSON.stringify(Object.fromEntries(TABELAS_BACKUP.map((d) => [d.arquivo, dados[d.t]]))));
  try {
    await zip.adicionar("dados/restaurar.json", JSON.stringify(await exportarBackupUnico(orgId), null, 2));
  } catch (e) {
    console.error("[BACKUP] restaurar", e);
    falhas.push("arquivo_de_restaurar");
  }

  // Cada tabela separada por paciente uma vez só.
  const defsFicha = TABELAS_BACKUP.filter((d) => d.ficha);
  const porPaciente = new Map();
  for (const d of defsFicha) {
    const grupos = new Map();
    for (const l of dados[d.t]) {
      const id = l.client_id || l.cliente_id;
      if (!grupos.has(id)) grupos.set(id, []);
      grupos.get(id).push(l);
    }
    porPaciente.set(d.t, grupos);
  }
  const areas = new Map(dados.anamnesis_funcoes.map((f) => [f.id, f.nome]));
  const rotulos = Object.fromEntries(dados.anamnesis_campos_personalizados.map((c) => [c.key, c.label]));
  const baixar = new Map(); // destino no ZIP → foto
  const conhecidas = new Set();
  const guardar = (pasta, f) => {
    const nome = nomeDaFoto(f.caminho);
    baixar.set(`${pasta}/${nome}`, f);
    conhecidas.add(f.valor);
    return nome;
  };

  avisar("Montando as fichas…");
  for (const c of dados.clients) {
    const pasta = pastaDaPaciente(c);
    const fotos = new Map();
    const juntar = (linha, balde) => fotosDaLinha(linha, orgId, balde).forEach((f) => fotos.set(f.valor, guardar(`${pasta}/fotos`, f)));
    juntar(c, "client-photos");
    const secoes = defsFicha.map((d) => {
      const linhas = porPaciente.get(d.t).get(c.id) || [];
      linhas.forEach((l) => juntar(l, d.balde));
      return { titulo: d.ficha, linhas: d.t === "anamnesis_registros" ? linhas.map((l) => ({ area: areas.get(l.funcao_id), ...l })) : linhas };
    });
    await zip.adicionar(`${pasta}/ficha.html`, fichaHtml({ clinica, paciente: c, secoes, fotos, rotulos }));
  }
  // Fotos de produto e de registros sem paciente ligada também vão.
  for (const d of TABELAS_BACKUP.filter((x) => x.balde)) {
    for (const l of dados[d.t]) {
      for (const f of fotosDaLinha(l, orgId, d.balde)) {
        if (!conhecidas.has(f.valor)) guardar(d.t === "estoque_produtos" ? "estoque/fotos" : "fotos_sem_paciente", f);
      }
    }
  }

  const fila = [...baixar];
  const fotosFalhas = [];
  const guardadas = [];
  for (let i = 0; i < fila.length; i += FOTOS_POR_VEZ) {
    avisar(`Baixando as fotos… ${i} de ${fila.length}`);
    const lote = await Promise.all(fila.slice(i, i + FOTOS_POR_VEZ).map(async ([destino, f]) => [destino, f, await baixarFoto(f)]));
    for (const [destino, f, foto] of lote) {
      if (!foto) {
        fotosFalhas.push(destino);
        continue;
      }
      await zip.adicionar(destino, foto.bytes);
      guardadas.push({ arquivo: destino, balde: foto.balde, caminho: f.caminho });
    }
  }

  const contagens = TABELAS_BACKUP.map((d) => [d.arquivo, dados[d.t].length]);
  const quando = new Date();
  // Usado por "Restaurar": de qual clínica é e onde cada foto ficava.
  await zip.adicionar("dados/copia.json", JSON.stringify({ versao: 1, org_id: orgId, clinica, gerada_em: quando.toISOString(), completa: !falhas.length && !fotosFalhas.length, fotos: guardadas }));
  await zip.adicionar("LEIA-ME.txt", "\ufeff" + resumoLegivel({ clinica, quando, contagens, fotos: guardadas.length, falhas, fotosFalhas, partes: zip.partes + 1, deTeste }));
  const partes = await zip.terminar();
  return { pacientes: dados.clients.length, fotos: guardadas.length, partes, falhas, fotosFalhas };
}
