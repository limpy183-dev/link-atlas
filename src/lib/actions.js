// Creating and changing items, shared by the canvas, chat and forum views.
import DOMPurify from 'dompurify';
import * as S from './store.js';
import { confirmNewLinks, linkKey, visit } from './library.js';
import { offerArchive } from './linkActions.js';
import { unfurl } from './sync.js';
import { embedUrl, escapeHtml, findUrls, isUrl, uid, youtubeId } from './util.js';

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  // No remote loads from note styles (background:url(...) could track whoever views an imported note).
  if (/url\s*\(|expression|@import/i.test(node.getAttribute?.('style') || '')) node.removeAttribute('style');
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/** Notes are stored as HTML: only formatting survives (no scripts, handlers, frames or forms). */
export const cleanHtml = (html) => DOMPurify.sanitize(String(html || ''), {
  ALLOWED_TAGS: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'span', 'div', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li',
    'blockquote', 'pre', 'code', 'a', 'hr', 'font', 'mark', 'sub', 'sup'],
  ALLOWED_ATTR: ['href', 'style', 'class', 'color', 'face', 'size', 'target', 'rel'],
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#)/i,
});

export const textToHtml = (text) => String(text || '').split('\n').map((l) => `<p>${escapeHtml(l) || '<br>'}</p>`).join('');

/** Which link previews are being fetched right now (item id -> true). */
export const previewing = S.createStore({});

export async function fillPreview(id) {
  const r = S.get(id);
  if (!r?.data.url) return;
  previewing.set({ [id]: true });
  const p = await unfurl(r.data.url);
  previewing.set({ [id]: false });
  const cur = S.get(id);
  if (!cur || cur.data.url !== r.data.url || !p || p.error) return;
  S.put(id, cur.type, {
    ...cur.data,
    title: cur.data.title || p.title || '',
    desc: cur.data.desc || p.desc || '',
    site: p.site || cur.data.site, keywords: p.keywords,
    image: cur.data.image || p.image || '',
    icon: p.icon || cur.data.icon,
    color: p.color || cur.data.color,
    embed: p.embed || embedUrl(cur.data.url) || undefined,
  }, cur.deleted, { noUndo: true });
}

/** Turn the links in a message into preview embeds. */
export async function fillEmbeds(id) {
  const r = S.get(id);
  const urls = [...new Set(findUrls(r?.data.text))].slice(0, 4);
  if (!urls.length) return;
  previewing.set({ [id]: true });
  const ps = await Promise.all(urls.map(unfurl));
  previewing.set({ [id]: false });
  const embeds = ps.map((p, i) => p && !p.error && {
    url: urls[i], keywords: p.keywords, title: p.title, desc: p.desc, site: p.site, color: p.color, icon: p.icon,
    thumb: p.image && p.kind !== 'image' ? { url: p.image } : undefined,
    image: p.kind === 'image' ? { url: p.image } : undefined,
    embed: p.embed || embedUrl(urls[i]) || undefined,
  }).filter(Boolean);
  const cur = S.get(id);
  if (cur && cur.data.text === r?.data.text && embeds.length) S.put(id, cur.type, { ...cur.data, embeds }, cur.deleted, { noUndo: true });
}

const where = (ctx) => ({ ws: ctx.ws, ch: ctx.ch, ...(ctx.post ? { post: ctx.post } : {}) });

export function createNote(ctx, { html = '', pos, color, style } = {}) {
  return S.create('item', { ...where(ctx), kind: 'note', html, ts: Date.now(), tags: [], ...(pos ? { pos } : {}), ...(color ? { color } : {}), ...(style ? { style } : {}) });
}

export function openLink(id, url) {
  if (!linkKey(url)) return;
  visit(id, url);
  window.open(url, '_blank', 'noopener');
}

export function createLink(ctx, url, { pos, title, reviewed = false, tags = [], category, caption } = {}) {
  if (!linkKey(url)) { S.toast('Invalid link', { type: 'error' }); return null; }
  if (!reviewed && !confirmNewLinks([url])) return null;
  const id = S.create('item', {
    ...where(ctx), kind: 'link', url: url.trim(), title: title || '', ts: Date.now(), tags, caption,
    ...(category ? { linkInfo: { [linkKey(url)]: { category } } } : {}),
    layout: youtubeId(url) ? 'embed' : 'card', ...(pos ? { pos } : {}),
  });
  fillPreview(id);
  if (!reviewed) offerArchive(id);
  return id;
}

export function createMessage(ctx, { text = '', files = [], replyTo } = {}) {
  const id = S.create('item', {
    ...where(ctx), kind: 'msg', text, ts: Date.now(), tags: [],
    ...(files.length ? { files } : {}), ...(replyTo ? { replyTo } : {}),
  });
  if (findUrls(text).length) { fillEmbeds(id); offerArchive(id); }
  return id;
}

/** Store dropped/pasted files and create one card per file (canvas) at pos. */
export async function createFileItems(ctx, files, pos) {
  const ids = [];
  let x = pos?.x ?? 0;
  let y = pos?.y ?? 0;
  for (const f of files) {
    const ref = await S.addFile(f, f.name || `pasted-${Date.now()}.${(f.type.split('/')[1] || 'bin').replace('jpeg', 'jpg')}`);
    const isImg = ref.type.startsWith('image/');
    const w = isImg ? 320 : 300;
    const h = isImg && ref.w && ref.h ? Math.round((w * ref.h) / ref.w) : undefined;
    ids.push(S.create('item', {
      ...where(ctx), kind: isImg ? 'image' : 'file', files: [ref], ts: Date.now(), tags: [],
      ...(isImg ? { layout: 'cover' } : {}), ...(pos ? { pos: { x, y, w, ...(h ? { h } : {}) } } : {}),
    }));
    x += 28;
    y += 28;
  }
  return ids;
}

/** Paste handling shared by canvas and chat: returns true if handled. */
export async function pasteInto(ctx, data, pos) {
  const files = [...(data.files || [])];
  if (files.length) {
    await createFileItems(ctx, files, pos);
    return true;
  }
  const text = data.getData('text/plain');
  if (!text?.trim()) return false;
  if (isUrl(text)) createLink(ctx, text.trim(), { pos });
  else if (confirmNewLinks(findUrls(text))) createNote(ctx, { html: textToHtml(text), pos });
  return true;
}

export function createEdge(ctx, from, to, extra = {}) {
  return S.create('item', { ...where(ctx), kind: 'edge', from, to, arrow: 'end', curve: 'curved', ts: Date.now(), ...extra });
}

/** Tick / untick the n-th checklist entry of a note. */
export function toggleChecklist(id, li) {
  const r = S.live(id);
  const root = li.closest('.rt');
  if (!r || !root) return;
  const index = [...root.querySelectorAll('ul.checklist > li')].indexOf(li);
  const tpl = document.createElement('template');
  tpl.innerHTML = cleanHtml(r.data.html);
  const target = tpl.content.querySelectorAll('ul.checklist > li')[index];
  if (!target) return;
  target.classList.toggle('done');
  S.update(id, { html: tpl.innerHTML });
}

export function duplicate(ids, offset = 32) {
  const out = [];
  S.transact(() => {
    for (const id of ids) {
      const r = S.live(id);
      if (!r || r.type !== 'item' || r.data.kind === 'edge') continue;
      const data = structuredClone(r.data);
      for (const info of Object.values(data.linkInfo || {})) { delete info.visits; delete info.lastVisit; }
      if (data.pos) data.pos = { ...data.pos, x: data.pos.x + offset, y: data.pos.y + offset };
      data.ts = Date.now();
      out.push(S.create('item', data));
    }
  });
  return out;
}

export function moveToChannel(ids, chId) {
  const ch = S.live(chId);
  if (!ch || ch.type !== 'channel' || ch.data.kind === 'category') return;
  const moving = new Set(ids);
  const touched = new Set();
  S.transact(() => {
    for (const id of ids) {
      const r = S.live(id);
      if (!r || r.type !== 'item') continue;
      if ((r.data.post && moving.has(r.data.post)) || (!r.data.post && r.data.ch === chId)) continue;
      touched.add(r.data.post ? 'post:' + r.data.post : 'ch:' + r.data.ch);
      const { post, pos, ...rest } = r.data;
      S.put(id, 'item', { ...rest, ws: ch.data.ws, ch: chId }, false);
      if (r.data.kind === 'post') for (const rep of S.repliesOf(id)) S.update(rep.id, { ws: ch.data.ws, ch: chId });
    }
    // Keep connections between moved cards, and drop connections that would span canvases.
    for (const key of touched) for (const edge of S.listKids(key)) {
      const d = edge.data;
      if (d.kind !== 'edge' || (!moving.has(d.from) && !moving.has(d.to))) continue;
      if (moving.has(d.from) && moving.has(d.to)) {
        S.update(edge.id, { ws: ch.data.ws, ch: chId, post: undefined });
      } else S.put(edge.id, 'item', d, true);
    }
  });
}

export function toggleFlag(id, flag) {
  const r = S.live(id);
  if (r) S.update(id, { [flag]: !r.data[flag] });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    S.toast('Copied to clipboard', { type: 'success', ms: 1800 });
  } catch {
    S.toast('Could not copy', { type: 'error' });
  }
}

export function newChannel(ws, { name = 'new-channel', kind = 'text', parent = null, emoji } = {}) {
  const siblings = S.channelsOf(ws).filter((c) => (c.data.parent || null) === parent);
  const pos = siblings.reduce((m, c) => Math.max(m, c.data.pos ?? 0), 0) + 1;
  const id = S.create('channel', { ws, parent, name, kind, pos, ...(emoji ? { emoji } : {}), ...(kind === 'forum' ? { tags: [] } : {}) });
  return id;
}

export function newWorkspace({ name, icon, color, iconFile } = {}) {
  const pos = S.workspaces().reduce((m, w) => Math.max(m, w.data.pos ?? 0), 0) + 1;
  let id;
  S.transact(() => {
    id = S.create('workspace', { name: name || 'New workspace', icon: icon || '', color: color || '', pos, ...(iconFile ? { iconFile } : {}) });
    const cat = S.create('channel', { ws: id, parent: null, name: 'Channels', kind: 'category', pos: 0 });
    S.create('channel', { ws: id, parent: cat, name: 'board', emoji: '🧭', kind: 'text', pos: 0, topic: 'A canvas for anything.' });
    S.create('channel', { ws: id, parent: cat, name: 'saved-links', emoji: '🔗', kind: 'text', pos: 1, view: 'chat' });
    S.create('channel', { ws: id, parent: cat, name: 'library', emoji: '📚', kind: 'forum', pos: 2, tags: [] });
  });
  return id;
}

export const newId = uid;
