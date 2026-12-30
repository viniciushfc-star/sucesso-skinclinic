/**
 * Lê ZIPs sem biblioteca e sem carregar tudo na memória: só o índice e o arquivo pedido.
 * Aceita o ZIP do app e o mesmo conteúdo compactado de novo pelo Windows ou pelo Mac.
 */
import { crc32 } from "./zip-gravar.js";

const INVALIDO = "O arquivo ZIP está danificado ou incompleto. Baixe a cópia de novo.";
/** Ignora a pasta extra que o computador cria ao compactar de novo. */
const RAIZ = /(?:^|\/)((?:pacientes|planilhas|dados|estoque|fotos_sem_paciente)\/.+)$/;

async function pedaco(blob, de, ate) {
  return new Uint8Array(await blob.slice(de, ate).arrayBuffer());
}

async function lerIndice(arquivo, entradas) {
  const inicioFim = Math.max(0, arquivo.size - 65557);
  const fim = await pedaco(arquivo, inicioFim, arquivo.size);
  let p = fim.length - 22;
  while (p >= 0 && !(fim[p] === 0x50 && fim[p + 1] === 0x4b && fim[p + 2] === 5 && fim[p + 3] === 6)) p--;
  if (p < 0) throw new Error(INVALIDO);
  const v = new DataView(fim.buffer, p);
  const total = v.getUint16(10, true);
  const tam = v.getUint32(12, true);
  const inicio = v.getUint32(16, true);
  if (inicio + tam > arquivo.size) throw new Error(INVALIDO);
  const ind = await pedaco(arquivo, inicio, inicio + tam);
  const d = new DataView(ind.buffer);
  for (let i = 0, q = 0; i < total; i++) {
    if (q + 46 > ind.length || d.getUint32(q, true) !== 0x02014b50) throw new Error(INVALIDO);
    const n = d.getUint16(q + 28, true);
    const nome = new TextDecoder().decode(ind.subarray(q + 46, q + 46 + n)).replace(/\\/g, "/").match(RAIZ)?.[1];
    if (nome) {
      entradas.set(nome, {
        arquivo,
        metodo: d.getUint16(q + 10, true),
        crc: d.getUint32(q + 16, true),
        guardado: d.getUint32(q + 20, true),
        tamanho: d.getUint32(q + 24, true),
        inicio: d.getUint32(q + 42, true),
      });
    }
    q += 46 + n + d.getUint16(q + 30, true) + d.getUint16(q + 32, true);
  }
}

/** @param {Blob[]} arquivos todas as partes da mesma cópia */
export async function abrirZips(arquivos) {
  const entradas = new Map();
  for (const a of arquivos) await lerIndice(a, entradas);
  return {
    tem: (nome) => entradas.has(nome),
    /** @returns {Promise<Uint8Array>} */
    async ler(nome) {
      const e = entradas.get(nome);
      if (!e) throw new Error(`Falta no ZIP: ${nome}`);
      const cab = await pedaco(e.arquivo, e.inicio, e.inicio + 30);
      if (cab.length < 30) throw new Error(INVALIDO);
      const v = new DataView(cab.buffer);
      const de = e.inicio + 30 + v.getUint16(26, true) + v.getUint16(28, true);
      const cru = e.arquivo.slice(de, de + e.guardado);
      let bytes;
      if (e.metodo === 0) bytes = new Uint8Array(await cru.arrayBuffer());
      else if (e.metodo === 8) bytes = new Uint8Array(await new Response(cru.stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
      else throw new Error(INVALIDO);
      if (bytes.length !== e.tamanho || crc32(bytes) !== e.crc) throw new Error(INVALIDO);
      return bytes;
    },
  };
}
