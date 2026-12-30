/**
 * Monta arquivos ZIP sem biblioteca (sem comprimir: foto já é comprimida).
 * Acima do limite por parte, começa outro ZIP: nada fica preso na memória
 * e nenhum arquivo passa dos 4 GB que o formato aceita.
 */

export const LIMITE_PARTE = 400 * 1024 * 1024;
const MAX_ARQUIVOS = 60000; // o formato aceita até 65.535

const TABELA = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABELA[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dataDos(d) {
  const ano = Math.max(1980, d.getFullYear());
  return {
    hora: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    dia: ((ano - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function cabecalho(central, e) {
  const b = new Uint8Array((central ? 46 : 30) + e.nome.length);
  const v = new DataView(b.buffer);
  let p = 0;
  const u16 = (n) => { v.setUint16(p, n, true); p += 2; };
  const u32 = (n) => { v.setUint32(p, n, true); p += 4; };
  u32(central ? 0x02014b50 : 0x04034b50);
  if (central) u16(20);
  u16(20);
  u16(0x0800); // nomes em UTF-8
  u16(0); // sem compressão
  u16(e.quando.hora);
  u16(e.quando.dia);
  u32(e.crc);
  u32(e.tamanho);
  u32(e.tamanho);
  u16(e.nome.length);
  u16(0);
  if (central) {
    u16(0);
    u16(0);
    u16(0);
    u32(0);
    u32(e.inicio);
  }
  b.set(e.nome, p);
  return b;
}

export class GravadorZip {
  /** @param {(zip: Blob, parte: number) => any} aoFecharParte recebe cada ZIP pronto */
  constructor(aoFecharParte, { limite = LIMITE_PARTE, agora = new Date() } = {}) {
    this.aoFecharParte = aoFecharParte;
    this.limite = limite;
    this.quando = dataDos(agora);
    this.partes = 0;
    this.#zerar();
  }

  #zerar() {
    this.pedacos = [];
    this.entradas = [];
    this.tamanho = 0;
  }

  /** @param {string|Uint8Array} conteudo */
  async adicionar(caminho, conteudo) {
    const bytes = typeof conteudo === "string" ? new TextEncoder().encode(conteudo) : conteudo;
    if (this.entradas.length && (this.tamanho + bytes.length > this.limite || this.entradas.length >= MAX_ARQUIVOS)) {
      await this.#fecharParte();
    }
    const e = { nome: new TextEncoder().encode(caminho), crc: crc32(bytes), tamanho: bytes.length, inicio: this.tamanho, quando: this.quando };
    const cab = cabecalho(false, e);
    this.pedacos.push(new Blob([cab, bytes]));
    this.tamanho += cab.length + bytes.length;
    this.entradas.push(e);
  }

  async #fecharParte() {
    const indice = this.entradas.map((e) => cabecalho(true, e));
    const tamIndice = indice.reduce((s, b) => s + b.length, 0);
    const fim = new Uint8Array(22);
    const v = new DataView(fim.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, this.entradas.length, true);
    v.setUint16(10, this.entradas.length, true);
    v.setUint32(12, tamIndice, true);
    v.setUint32(16, this.tamanho, true);
    const zip = new Blob([...this.pedacos, ...indice, fim], { type: "application/zip" });
    this.#zerar();
    this.partes += 1;
    await this.aoFecharParte(zip, this.partes);
  }

  async terminar() {
    if (this.entradas.length) await this.#fecharParte();
    return this.partes;
  }
}
