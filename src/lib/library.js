import * as S from './store.js';
import { domain, findUrls, stripHtml } from './util.js';
import { matchesFilters, parseQuery } from './search.js';

export const readingStates = ['Unread', 'Reading', 'Finished', 'Archived'];
export const healthLabels = { ok: 'Healthy', redirect: 'Redirect', dead: 'Dead', unavailable: 'Unavailable', unchecked: 'Unchecked' };

export function linkKey(url) {
  if (!/^https?:\/\//i.test(url)) return '';
  try { return new URL(url).href; } catch { return ''; }
}

// Be more permissive for warnings than grouping. Keep meaningful query values and hash routes distinct.
export function duplicateKey(url) {
  const key = linkKey(url);
  if (!key) return '';
  const u = new URL(key);
  if (!/^#[!/]/.test(u.hash)) u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_.*|fbclid|gclid|msclkid)$/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  u.pathname = u.pathname.replace(/\/+$/, '');
  return u.href;
}

const cache = new WeakMap();
const warningKeys = new WeakMap();
export function sources(d) {
  if (cache.has(d)) return cache.get(d);
  const urls = new Map();
  const add = (url, preview = {}) => {
    const key = linkKey(url);
    if (key && !urls.has(key)) urls.set(key, { url, key, ...preview });
  };
  if (d.kind === 'link') add(d.url, { title: d.title, desc: d.desc, image: d.image, icon: d.icon, site: d.site, keywords: d.keywords });
  for (const e of d.embeds || []) {
    add(e.url, { title: e.title, desc: e.desc, image: e.thumb?.url || e.image?.url, keywords: e.keywords,
      imageRef: e.thumb?.id ? e.thumb : e.image?.id ? e.image : null, site: e.site, icon: e.icon });
  }
  if (d.kind === 'msg' || d.kind === 'post') findUrls(d.text).forEach(url => add(url));
  if (d.kind === 'note' && d.html) {
    for (const m of d.html.matchAll(/<a\b[^>]*?\bhref=["']([^"']+)["']/gi)) add(stripHtml(m[1]));
    findUrls(stripHtml(d.html)).forEach(url => add(url));
  }
  const result = [...urls.values()];
  cache.set(d, result);
  return result;
}

export function locationOf(r) {
  const p = S.pathOf(r);
  const post = S.live(r.data.post)?.data.title || (r.data.kind === 'post' && r.data.title);
  return [p.ws, '#' + p.channels.join(' › '), post].filter(Boolean).join(' › ');
}

export function duplicates(urls, except, records = S.allRecords()) {
  const keys = new Set(urls.map(duplicateKey).filter(Boolean));
  const hits = [];
  if (keys.size) for (const r of records) {
    if (r.deleted || r.type !== 'item' || r.id === except) continue;
    for (const l of sources(r.data)) {
      if (!warningKeys.has(l)) warningKeys.set(l, duplicateKey(l.url));
      if (keys.has(warningKeys.get(l))) hits.push({ r, url: l.url });
    }
  }
  return hits;
}

export function confirmNewLinks(urls, previous = [], except) {
  const old = new Set(previous.map(duplicateKey));
  const hits = duplicates(urls.filter(url => !old.has(duplicateKey(url))), except);
  if (!hits.length) return true;
  return window.confirm(['Already saved', ...hits.slice(0, 8).map(({ r, url }) => url + ' — ' + locationOf(r)),
    hits.length > 8 ? 'And ' + (hits.length - 8) + ' more' : '', 'Save again?'].join('\n'));
}

// Per-URL information lives with the source so edits, sync, trash, moves and exports stay together.
export function updateLink(r, url, patch, noUndo = false) {
  const cur = S.live(r.id);
  const key = linkKey(url);
  if (!cur || !sources(cur.data).some(l => l.key === key)) return false;
  const info = cur.data.linkInfo || {};
  const prev = info[key] || {};
  const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
  S.put(cur.id, 'item', { ...cur.data, linkInfo: { ...info, [key]: next } }, false, { noUndo });
  return true;
}

export function retainedInfo(d, urls) {
  const keys = new Set(urls.map(linkKey));
  return Object.fromEntries(Object.entries(d.linkInfo || {}).filter(([key]) => keys.has(key)));
}

export function visit(id, url) {
  const r = S.live(id);
  if (r) updateLink(r, url, info => ({ visits: (info.visits || 0) + 1, lastVisit: Date.now() }), true);
}

export function addTags(ids, tags) {
  S.transact(() => {
    for (const id of ids) {
      const r = S.live(id);
      if (!r) continue;
      const next = [...(r.data.tags || [])];
      for (const tag of tags) if (tag && !next.some(t => t.toLowerCase() === tag.toLowerCase())) next.push(tag);
      if (next.length !== (r.data.tags || []).length) S.update(id, { tags: next });
    }
  });
}

// Match a location before grouping. A tag or channel filter can select an older save.
export function libraryLinks(items, { q = '', status = '', health = '', separate = false } = {}) {
  const links = new Map();
  const f = parseQuery(q);
  const terms = [...f.terms, ...f.phrases];
  for (const r of items) {
    if (r.deleted) continue;
    const d = r.data;
    for (const l of sources(d)) {
      const info = d.linkInfo?.[l.key] || {};
      const reading = info.reading || 'Unread';
      const state = info.check?.state || 'unchecked';
      if (status && (status === 'offline' ? !info.archive : reading !== status)) continue;
      if (health && (health === 'issues' ? ['ok', 'unchecked'].includes(state) : state !== health)) continue;
      if (q) {
        if (!matchesFilters(r, f)) continue;
        const text = [l.title, l.url, l.site, l.desc, info.category, ...(d.tags || []), d.caption].filter(Boolean).join('\n').toLowerCase();
        if (!terms.every(t => text.includes(t)) || f.not.some(t => text.includes(t))) continue;
      }
      const group = separate ? JSON.stringify([r.id, l.key]) : l.key;
      const prev = links.get(group);
      const ts = d.ts || 0;
      const latest = !prev || ts > prev.ts || (ts === prev.ts && r.id > prev.r.id);
      const entry = prev || { locations: [], first: ts, visits: 0 };
      entry.locations.push(r);
      entry.visits += info.visits || 0;
      entry.first = Math.min(entry.first, ts);
      if (latest) Object.assign(entry, { r, ts });
      for (const [k, v] of Object.entries(l)) if (v && (latest || !entry[k])) entry[k] = v;
      if ((info.readAt || 0) > (entry.readAt || 0) || !entry.reading) Object.assign(entry, { reading, readAt: info.readAt });
      if (info.check && (!entry.check || info.check.at > entry.check.at)) entry.check = info.check;
      if (info.archive && (!entry.archive || info.archive.at > entry.archive.at)) entry.archive = info.archive;
      if (info.category && (latest || !entry.category)) entry.category = info.category;
      if (info.keywords) entry.keywords = info.keywords;
      links.set(group, entry);
    }
  }
  return [...links.values()].sort((a, b) => b.ts - a.ts || a.url.localeCompare(b.url));
}

const topics = {
  Development: 'javascript typescript programming python coding react github api developer development software code css html rust',
  Design: 'design typography figma fonts interface ux ui illustration palette graphic branding',
  Science: 'research study science physics chemistry biology astronomy scientific journal',
  Technology: 'technology machine learning intelligence robotics hardware computer ai',
  Education: 'tutorial guide education lessons courses course school learn teaching',
  Food: 'cooking food kitchen recipe recipes ingredients baking',
  Travel: 'travel hotels flights tourism itinerary destinations',
  Business: 'startup business finance marketing investing economics market',
  Entertainment: 'gaming game games movie film video music podcast youtube',
  News: 'news headlines politics report breaking',
};

export function suggestions(link, existing = []) {
  const words = [link.title, link.desc, ...(link.keywords || []), domain(link.url)].join(' ').toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}-]+/gu) || [];
  const scores = Object.entries(topics).map(([name, list]) => [name, list.split(' ').filter(t => words.includes(t))])
    .sort((a,b) => b[1].length - a[1].length);
  const [name, matches] = scores[0];
  const tags = [...new Set([...existing.filter(t => words.includes(t.toLowerCase())), ...matches,
    ...(link.keywords || []), ...words.filter(w => w.length >= 4 && !/^(https|http|with|from|that|this|your|about|what|more|have|their|will|home|page|into|than|here|they|which|these|using)$/.test(w))])];
  return { category: matches.length ? name : 'Reference', tags: tags.filter(t => t.length <= 40).slice(0, 6) };
}

export function linkStats(links, now = new Date()) {
  const counts = new Map();
  const months = Array.from({ length: 6 }, (_, i) => ({
    start: new Date(now.getFullYear(), now.getMonth() - 5 + i, 1), count: 0,
  }));
  for (const l of links) {
    const host = domain(l.url);
    counts.set(host, (counts.get(host) || 0) + 1);
    const month = months.findLast(m => l.first >= +m.start && l.first <= +now);
    if (month) month.count++;
  }
  return {
    months, domains: [...counts].sort((a,b) => b[1] - a[1]).slice(0, 8),
    frequent: links.filter(l => l.visits).sort((a,b) => b.visits - a.visits).slice(0, 8),
  };
}
