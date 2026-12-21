// Minimal ZIP support.
// Reader: random access through File.slice, so multi-GB archives never load into memory. ZIP64 aware.
// Writer: builds a Blob from parts (file blobs are referenced, not copied). Deflates text, stores the rest.

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_LOC64 = 0x07064b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

const u64 = (dv, o) => Number(dv.getBigUint64(o, true));
const utf8 = new TextDecoder();

/** @returns {Promise<Map<string, {name:string, method:number, compSize:number, size:number, offset:number}>>} */
export async function readZip(file) {
  const tailLen = Math.min(file.size, 65557 + 20);
  const tailStart = file.size - tailLen;
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not a ZIP file (or it is damaged).');
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== SIG_LOC64) throw new Error('Damaged ZIP64 archive.');
    const rec64 = u64(tail, loc + 8);
    const z = new DataView(await file.slice(rec64, rec64 + 56).arrayBuffer());
    if (z.getUint32(0, true) !== SIG_EOCD64) throw new Error('Damaged ZIP64 archive.');
    count = u64(z, 32);
    cdSize = u64(z, 40);
    cdOffset = u64(z, 48);
  }
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const entries = new Map();
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== SIG_CEN) break;
    const method = cd.getUint16(p + 10, true);
    let compSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let offset = cd.getUint32(p + 42, true);
    const name = utf8.decode(new Uint8Array(cd.buffer, p + 46, nameLen)).replace(/\\/g, '/');
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = cd.getUint16(e, true);
      const len = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) { size = u64(cd, q); q += 8; }
        if (compSize === 0xffffffff) { compSize = u64(cd, q); q += 8; }
        if (offset === 0xffffffff) { offset = u64(cd, q); q += 8; }
      }
      e += 4 + len;
    }
    if (!name.endsWith('/')) entries.set(name, { name, method, compSize, size, offset });
    p = extraEnd + commentLen;
  }
  return entries;
}

/** Contents of one entry as a Blob. */
export async function readEntry(file, entry, type = '') {
  const lh = new DataView(await file.slice(entry.offset, entry.offset + 30).arrayBuffer());
  if (lh.getUint32(0, true) !== SIG_LOC) throw new Error(`Damaged entry: ${entry.name}`);
  const start = entry.offset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const raw = file.slice(start, start + entry.compSize);
  if (entry.method === 0) return new Blob([raw], { type });
  if (entry.method === 8) {
    const out = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    return type ? new Blob([out], { type }) : out;
  }
  throw new Error(`Unsupported compression in ${entry.name}`);
}

// ---------------------------------------------------------------- writer

let CRC_TABLE = null;
function crc32(bytes, crc = 0) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  crc = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

async function crcOfBlob(blob) {
  let crc = 0;
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return crc;
    crc = crc32(value, crc);
  }
}

/**
 * Build a ZIP. Entries: [{name, data: Blob|string}]. Limit: 4 GB / 65535 entries (no ZIP64 when writing).
 * @returns {Promise<Blob>}
 */
export async function writeZip(entries, onProgress) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  let i = 0;
  for (const ent of entries) {
    const nameBytes = enc.encode(ent.name);
    const isText = typeof ent.data === 'string';
    const src = isText ? new Blob([ent.data]) : ent.data;
    const crc = await crcOfBlob(src);
    let body = src;
    let method = 0;
    if (isText && src.size > 512) {
      body = await new Response(src.stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
      method = 8;
    }
    if (offset + body.size > 0xfffffff0) throw new Error('The export is larger than 4 GB. Export one workspace at a time.');
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, SIG_LOC, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true);
    head.setUint16(8, method, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, body.size, true);
    head.setUint32(22, src.size, true);
    head.setUint16(26, nameBytes.length, true);
    parts.push(head.buffer, nameBytes, body);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, SIG_CEN, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, method, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, body.size, true);
    cen.setUint32(24, src.size, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(cen.buffer, nameBytes);
    offset += 30 + nameBytes.length + body.size;
    onProgress?.(++i, entries.length);
  }
  const cdSize = central.reduce((n, b) => n + b.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, SIG_EOCD, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
