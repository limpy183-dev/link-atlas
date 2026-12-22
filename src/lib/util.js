// Small shared helpers.

const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Time-sortable random id, e.g. "mbx9k2a3f0q7c1zp". */
export function uid() {
  const r = crypto.getRandomValues(new Uint8Array(9));
  let s = Date.now().toString(36);
  for (const b of r) s += ALPHA[b % 36];
  return s;
}

/** Stable short hash (FNV-1a, 52 bits) for deterministic ids. */
export function hashStr(str) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return ((h1 >>> 0).toString(36) + (h2 >>> 0).toString(36)).slice(0, 13);
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function fmtBytes(n) {
  if (n == null || isNaN(n)) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 1 : 0) : Math.round(n)) + ' ' + u[i];
}

export const fmtNum = (n) => (n ?? 0).toLocaleString();

export function domain(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url || ''; }
}

export function isUrl(s) {
  return typeof s === 'string' && /^https?:\/\/[^\s]+\.[^\s]+$/i.test(s.trim()) && s.trim().length < 2048;
}

/** Trim trailing punctuation a sentence adds after a link, keeping balanced brackets. */
export function trimUrl(u) {
  let out = u;
  for (;;) {
    const before = out;
    out = out.replace(/(?:[.,:;!?'"]|&quot;|&#39;|&gt;)+$/, '');
    if (/[)\]]$/.test(out)) {
      const open = (out.match(/[([]/g) || []).length, close = (out.match(/[)\]]/g) || []).length;
      if (close > open) out = out.slice(0, -1);
    }
    if (out === before) return out;
  }
}

export function findUrls(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s<>"'`]+/gi)) out.push(trimUrl(m[0]));
  return out.filter(isUrl);
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function stripHtml(html) {
  if (!html) return '';
  return String(html).replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

const DAY = 86400000;
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay(d, now)) return `Today at ${hm}`;
  if (sameDay(d, new Date(now - DAY))) return `Yesterday at ${hm}`;
  return `${d.toLocaleDateString()} ${hm}`;
}

export const fmtClock = (ts) => (ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
export const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' }) : '');
export const fmtShortDate = (ts) => (ts ? new Date(ts).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '');

export function timeAgo(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)}d ago`;
  return fmtShortDate(ts);
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

/** Discord snowflake id -> ms timestamp. */
export function snowflakeTs(id) {
  try { return Number(BigInt(id) >> 22n) + 1420070400000; } catch { return 0; }
}

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
  avif: 'image/avif', ico: 'image/x-icon', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', opus: 'audio/ogg',
  pdf: 'application/pdf', zip: 'application/zip', json: 'application/json', txt: 'text/plain', md: 'text/markdown',
  csv: 'text/csv', html: 'text/html', htm: 'text/html', js: 'text/javascript', css: 'text/css', py: 'text/x-python',
  log: 'text/plain', xml: 'text/xml', yaml: 'text/yaml', yml: 'text/yaml',
};
export function guessMime(name = '') {
  const ext = String(name).split('.').pop().toLowerCase();
  return MIME[ext] || '';
}

export function fileKind(type = '', name = '') {
  const t = type || guessMime(name);
  if (t.startsWith('image/')) return 'image';
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('audio/')) return 'audio';
  if (t === 'application/pdf') return 'pdf';
  if (t.startsWith('text/') || t === 'application/json') return 'text';
  if (/zip|rar|7z|tar|gzip/.test(t) || /\.(zip|rar|7z|tar|gz)$/i.test(name)) return 'archive';
  return 'file';
}

export function imageSize(blob) {
  if (typeof createImageBitmap === 'undefined') return Promise.resolve(null);
  return createImageBitmap(blob).then((b) => {
    const out = { w: b.width, h: b.height };
    b.close?.();
    return out;
  });
}

/** Re-encode big PNG/JPEG images as WebP when that makes them clearly smaller. */
export async function optimizeImage(blob, { max = 2560, quality = 0.86 } = {}) {
  if (!/^image\/(png|jpeg|bmp|webp)$/.test(blob.type) || blob.size < 150000 || typeof createImageBitmap === 'undefined') return blob;
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    let out;
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(w, h);
      c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      out = await c.convertToBlob({ type: 'image/webp', quality });
    } else {
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
      c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      out = await new Promise((r) => c.toBlob(r, 'image/webp', quality));
    }
    bmp.close?.();
    if (!out || out.type !== 'image/webp' || out.size >= blob.size * 0.9) return blob;
    out.w = w;
    out.h = h;
    return out;
  } catch {
    return blob;
  }
}

export const renameExt = (name, ext) => (name.includes('.') ? name.replace(/\.[^.]+$/, '.' + ext) : `${name}.${ext}`);

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? '⌘' : 'Ctrl';

export function youtubeId(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\.|^m\./, '');
    if (h === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (h === 'youtube.com' || h === 'music.youtube.com') {
      if (u.searchParams.get('v')) return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/);
      return m ? m[1] : null;
    }
  } catch { /* not a url */ }
  return null;
}

/** Players we can safely embed in an iframe. */
export function embedUrl(url) {
  const yt = youtubeId(url);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt}`;
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\./, '');
    if (h === 'vimeo.com' && /^\/\d+/.test(u.pathname)) return `https://player.vimeo.com/video/${u.pathname.split('/')[1]}`;
    if (h === 'open.spotify.com') return `https://open.spotify.com/embed${u.pathname}`;
    if (h === 'youtube-nocookie.com' || h === 'player.vimeo.com') return url;
  } catch { /* not a url */ }
  return null;
}

export const COLORS = [
  { id: 'default', label: 'Default', v: '' },
  { id: 'yellow', label: 'Yellow', v: '#fde68a' },
  { id: 'orange', label: 'Orange', v: '#fed7aa' },
  { id: 'pink', label: 'Pink', v: '#fbcfe8' },
  { id: 'red', label: 'Red', v: '#fecaca' },
  { id: 'purple', label: 'Purple', v: '#ddd6fe' },
  { id: 'blue', label: 'Blue', v: '#bfdbfe' },
  { id: 'teal', label: 'Teal', v: '#99f6e4' },
  { id: 'green', label: 'Green', v: '#bbf7d0' },
  { id: 'gray', label: 'Gray', v: '#e5e7eb' },
];

export const ACCENTS = {
  indigo: ['#5b5bf0', '#8b5cf6'],
  ocean: ['#0b84d8', '#06b6d4'],
  emerald: ['#0f9f6e', '#22c55e'],
  sunset: ['#f0533e', '#f59e0b'],
  rose: ['#e1306c', '#a855f7'],
  graphite: ['#3f3f46', '#71717a'],
};
