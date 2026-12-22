// Search across everything: message text, link titles/urls, notes, post titles, file names, tags, authors.
// Supports filters: in:channel from:name tag:x has:link|image|file|video|audio|embed is:pinned|starred|post|note|link|image|file|message
// before:2024-01-31 after:2023-12-01 "exact phrase" -exclude
import { allRecords, get, live } from './store.js';
import { escapeHtml, stripHtml } from './util.js';

const FILTERS = new Set(['in', 'from', 'tag', 'has', 'is', 'type', 'before', 'after', 'during']);

export function parseQuery(q) {
  const f = { terms: [], phrases: [], not: [], in: [], from: [], tag: [], has: [], is: [], before: null, after: null };
  for (const m of String(q || '').matchAll(/(-)?(?:([a-zA-Z]+):)?(?:"([^"]*)"|(\S+))/g)) {
    const [, neg, rawKey, quoted, word] = m;
    const key = rawKey?.toLowerCase();
    const val = (quoted ?? word ?? '').toLowerCase().trim();
    if (!val) continue;
    if (key && FILTERS.has(key)) {
      if (key === 'before' || key === 'after' || key === 'during') {
        const t = Date.parse(val);
        if (isNaN(t)) continue;
        if (key === 'before') f.before = t;
        else if (key === 'after') f.after = t + 86399999;
        else { f.after = t - 1; f.before = t + 86400000; }
      } else {
        f[key === 'type' ? 'is' : key].push(key === 'in' || key === 'tag' ? val.replace(/^[#]/, '') : val);
      }
    } else {
      const text = rawKey ? `${rawKey.toLowerCase()}:${val}` : val;
      if (neg) f.not.push(text);
      else if (quoted != null) f.phrases.push(text);
      else f.terms.push(text);
    }
  }
  return f;
}

export const hasFilters = (f) => !!(f.in.length || f.from.length || f.tag.length || f.has.length || f.is.length || f.before || f.after);

const textCache = new WeakMap();
export function textOf(r) {
  const d = r.data;
  let t = textCache.get(d);
  if (t != null) return t;
  const parts = [d.title, d.text, d.caption, d.url, d.desc, d.site, d.label, d.html ? stripHtml(d.html) : '', d.author?.name, ...(d.tags || [])];
  for (const info of Object.values(d.linkInfo || {})) parts.push(info.category);
  for (const f of d.files || []) parts.push(f?.name);
  for (const e of d.embeds || []) {
    parts.push(e.title, e.desc, e.url, e.site, e.author);
    for (const x of e.fields || []) parts.push(x.name, x.value);
  }
  t = parts.filter(Boolean).join('\n').toLowerCase();
  textCache.set(d, t);
  return t;
}

export function titleOf(r) {
  const d = r.data;
  return String(d.title || d.label || d.files?.[0]?.name || (d.html ? stripHtml(d.html) : '') || d.text || d.url || '').split('\n')[0].slice(0, 140);
}

const isImage = (f) => f?.type?.startsWith('image/');
function hasCheck(r, h) {
  const d = r.data;
  const files = d.files || [];
  switch (h) {
    case 'link': return d.kind === 'link' || /https?:\/\//i.test(d.text || d.html || '') || (d.embeds || []).some((e) => e.url);
    case 'image': return files.some(isImage) || d.kind === 'image' || (d.embeds || []).some((e) => e.image || e.thumb);
    case 'file': case 'attachment': return files.length > 0;
    case 'video': return files.some((f) => f?.type?.startsWith('video/')) || (d.embeds || []).some((e) => e.video || e.embed);
    case 'audio': case 'sound': return files.some((f) => f?.type?.startsWith('audio/'));
    case 'embed': return (d.embeds || []).length > 0;
    case 'tag': case 'tags': return (d.tags || []).length > 0;
    default: return false;
  }
}
function isCheck(r, k) {
  const d = r.data;
  switch (k) {
    case 'pinned': return !!d.pinned;
    case 'starred': case 'star': return !!d.starred;
    case 'post': case 'thread': return d.kind === 'post';
    case 'reply': return !!d.post || !!d.replyTo;
    case 'message': case 'msg': return d.kind === 'msg';
    case 'imported': return String(r.id).startsWith('dc-');
    default: return d.kind === k;
  }
}

function channelNameOf(r) {
  const ch = get(r.data.ch);
  return (ch?.data.name || '').toLowerCase();
}

export function matchesFilters(r, f) {
  const d = r.data;
  if (f.in.length) {
    const name = channelNameOf(r);
    const postTitle = d.post ? (get(d.post)?.data.title || '').toLowerCase() : '';
    if (!f.in.some((v) => name === v || name.includes(v) || (postTitle && postTitle.includes(v)))) return false;
  }
  if (f.from.length && !f.from.some((v) => (d.author?.name || 'me').toLowerCase().includes(v))) return false;
  if (f.tag.length && !f.tag.every((t) => (d.tags || []).some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(t)))) return false;
  if (f.has.length && !f.has.every((h) => hasCheck(r, h))) return false;
  if (f.is.length && !f.is.every((k) => isCheck(r, k))) return false;
  if (f.before && !((d.ts || 0) < f.before)) return false;
  if (f.after && !((d.ts || 0) > f.after)) return false;
  return true;
}

/**
 * @returns {{results: {r:any, score:number}[], total:number, words:string[]}}
 */
export function search(query, { ws = null, limit = 80 } = {}) {
  const f = parseQuery(query);
  const words = [...f.phrases, ...f.terms];
  if (!words.length && !hasFilters(f)) return { results: [], total: 0, words };
  const results = [];
  for (const r of allRecords()) {
    if (r.deleted || r.type !== 'item') continue;
    const d = r.data;
    if (d.kind === 'edge' || (ws && d.ws !== ws)) continue;
    if (!matchesFilters(r, f)) continue;
    const text = textOf(r);
    if (f.not.some((n) => text.includes(n))) continue;
    let score = 0;
    let ok = true;
    const title = titleOf(r).toLowerCase();
    for (const w of words) {
      const i = text.indexOf(w);
      if (i < 0) { ok = false; break; }
      const boundary = i === 0 || /[^\p{L}\p{N}]/u.test(text[i - 1]);
      score += 4 + (boundary ? 3 : 0) + (title.includes(w) ? 8 : 0) + (d.kind === 'post' || d.kind === 'link' ? 2 : 0);
    }
    if (!ok) continue;
    if (!words.length) score = 1;
    const ageDays = (Date.now() - (d.ts || 0)) / 86400000;
    score += Math.max(0, 2 - ageDays / 365);
    if (d.pinned || d.starred) score += 1.5;
    results.push({ r, score });
  }
  results.sort((a, b) => b.score - a.score || (b.r.data.ts || 0) - (a.r.data.ts || 0));
  return { results: results.slice(0, limit), total: results.length, words };
}

/** Channels and posts whose names match (for "go to" results). */
export function searchPlaces(query, { ws = null, limit = 6 } = {}) {
  const q = String(query || '').toLowerCase().trim().replace(/^#/, '');
  if (!q || /\w+:/.test(q)) return [];
  const out = [];
  for (const r of allRecords()) {
    if (r.deleted) continue;
    if (r.type === 'channel' && r.data.kind !== 'category' && (!ws || r.data.ws === ws) && r.data.name?.toLowerCase().includes(q)) out.push(r);
    if (r.type === 'workspace' && r.data.name?.toLowerCase().includes(q)) out.push(r);
  }
  return out.sort((a, b) => (a.data.name.toLowerCase().startsWith(q) ? -1 : 0) - (b.data.name.toLowerCase().startsWith(q) ? -1 : 0)).slice(0, limit);
}

/** Escaped snippet of the record's text around the first match, with <mark> highlights. */
export function snippet(r, words, len = 150) {
  const d = r.data;
  const raw = String((d.html ? stripHtml(d.html) : '') || d.text || d.desc || d.caption || (d.embeds || []).map((e) => [e.title, e.desc].filter(Boolean).join(' — ')).join(' ') || d.url || (d.files || []).map((f) => f.name).join(', '))
    .replace(/\*\*|__|~~|\|\||`+/g, '') // Markdown markers read as noise in a one-line preview
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/\s+/g, ' ').trim();
  const lower = raw.toLowerCase();
  let at = -1;
  for (const w of words) {
    const i = lower.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const start = Math.max(0, at - Math.floor(len / 3));
  const cut = raw.slice(start, start + len);
  return (start > 0 ? '…' : '') + highlight(cut, words) + (start + len < raw.length ? '…' : '');
}

export function highlight(text, words) {
  let html = escapeHtml(text);
  const ws = [...new Set(words.filter((w) => w.length > 0))].sort((a, b) => b.length - a.length);
  if (!ws.length) return html;
  const re = new RegExp(ws.map((w) => escapeHtml(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  return html.replace(re, (m) => `<mark>${m}</mark>`);
}

export const isLive = (id) => !!live(id);
