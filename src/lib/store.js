// The in-memory data store (mirrors IndexedDB), undo/redo, file blobs, and UI state.
import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { idb } from './db.js';
import { uid, guessMime, imageSize } from './util.js';

// ---------------------------------------------------------------- tiny observable store

export function createStore(initial) {
  let state = initial;
  const ls = new Set();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...next };
      ls.forEach((l) => l());
    },
    sub(l) { ls.add(l); return () => ls.delete(l); },
  };
}
/** Subscribe to one slice. The selector must return a primitive or an existing object. */
export const useStore = (s, sel) => useSyncExternalStore(s.sub, () => sel(s.get()));

// ---------------------------------------------------------------- records

const recs = new Map(); // id -> {id, type, data, updated_at, deleted}
const kids = new Map(); // container key -> Set(id)   (live records only)
export const dirty = new Set(); // changed here, not yet pushed to the cloud
const listeners = new Set();
let version = 0;
let emitQueued = false;
let onChange = () => {};
export const setOnChange = (fn) => { onChange = fn; };

function emit() {
  if (emitQueued) return;
  emitQueued = true;
  queueMicrotask(() => {
    emitQueued = false;
    version++;
    listeners.forEach((l) => l());
  });
}
const subData = (l) => { listeners.add(l); return () => listeners.delete(l); };
/** Re-render when any record changes; returns a version number to key useMemo on. */
export const useData = () => useSyncExternalStore(subData, () => version);
export const subscribeData = subData;

function containerKey(r) {
  if (r.type === 'workspace') return 'root';
  if (r.type === 'channel') return 'ws:' + r.data.ws;
  return r.data.post ? 'post:' + r.data.post : 'ch:' + r.data.ch;
}
function reindex(r, prev) {
  if (prev && !prev.deleted) kids.get(containerKey(prev))?.delete(prev.id);
  if (r && !r.deleted) {
    const k = containerKey(r);
    if (!kids.has(k)) kids.set(k, new Set());
    kids.get(k).add(r.id);
  }
}

const toSave = new Map();
let saveTimer = null;
function queueSave(r) {
  toSave.set(r.id, r);
  if (!saveTimer) saveTimer = setTimeout(flush, 250);
}
/** Write pending changes to IndexedDB now. */
export async function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!toSave.size) return;
  const batch = [...toSave.values()].map((r) => ({ ...r, dirty: dirty.has(r.id) ? 1 : 0 }));
  toSave.clear();
  await idb.putMany('records', batch);
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
}

export async function loadAll() {
  const rows = await idb.all('records');
  for (const r of rows) {
    if (r.dirty) dirty.add(r.id);
    delete r.dirty;
    recs.set(r.id, r);
    reindex(r, null);
  }
  emit();
}

export function resetAll() {
  recs.clear();
  kids.clear();
  dirty.clear();
  toSave.clear();
  undoStack.length = 0;
  redoStack.length = 0;
  emit();
}

// ---------------------------------------------------------------- undo / redo

const undoStack = [];
const redoStack = [];
let group = null;
export const history = createStore({ undo: 0, redo: 0 });
const historyTick = () => history.set({ undo: undoStack.length, redo: redoStack.length });

/** Group every change made inside fn into one undo step. */
export function transact(fn) {
  if (group) return fn();
  group = new Map();
  try {
    return fn();
  } finally {
    const g = group;
    group = null;
    if (g.size) {
      undoStack.push(g);
      if (undoStack.length > 200) undoStack.shift();
      redoStack.length = 0;
      historyTick();
    }
  }
}

function restoreSnapshot(g) {
  const back = new Map();
  for (const [id, prev] of g) {
    const cur = recs.get(id);
    back.set(id, cur || null);
    if (prev) put(id, prev.type, prev.data, prev.deleted, { noUndo: true });
    else if (cur) put(id, cur.type, cur.data, true, { noUndo: true });
  }
  return back;
}
export function undo() {
  const g = undoStack.pop();
  if (!g) return false;
  redoStack.push(restoreSnapshot(g));
  historyTick();
  return true;
}
export function redo() {
  const g = redoStack.pop();
  if (!g) return false;
  undoStack.push(restoreSnapshot(g));
  historyTick();
  return true;
}

// ---------------------------------------------------------------- writes

export function put(id, type, data, deleted = false, opts = {}) {
  if (!opts.noUndo && !group) return transact(() => put(id, type, data, deleted, opts));
  const prev = recs.get(id);
  if (group && !opts.noUndo && !group.has(id)) group.set(id, prev || null);
  const r = { id, type, data, deleted, updated_at: Math.max(Date.now(), (prev?.updated_at || 0) + 1) };
  recs.set(id, r);
  reindex(r, prev);
  dirty.add(id);
  queueSave(r);
  emit();
  onChange();
  return r;
}

export function create(type, data, id = uid()) {
  put(id, type, data);
  return id;
}

export function update(id, patch) {
  const r = recs.get(id);
  if (!r) return;
  const p = typeof patch === 'function' ? patch(r.data) : patch;
  put(id, r.type, { ...r.data, ...p }, r.deleted);
}

/** Many records at once without undo (imports). Existing ids are skipped unless overwrite. */
export async function putMany(list, { overwrite = false } = {}) {
  const now = Date.now();
  let added = 0;
  for (const x of list) {
    const prev = recs.get(x.id);
    if (prev && !overwrite) continue;
    const r = { id: x.id, type: x.type, data: x.data, deleted: false, updated_at: Math.max(x.updated_at || now, (prev?.updated_at || 0) + 1) };
    recs.set(r.id, r);
    reindex(r, prev);
    dirty.add(r.id);
    toSave.set(r.id, r);
    added++;
  }
  emit();
  onChange();
  await flush();
  return added;
}

function childrenOf(r) {
  if (r.type === 'workspace') return listKids('ws:' + r.id);
  if (r.type === 'channel') {
    return [...listKids('ch:' + r.id), ...listKids('ws:' + r.data.ws).filter((c) => c.data.parent === r.id)];
  }
  const out = r.data.kind === 'post' ? listKids('post:' + r.id) : [];
  if (r.data.kind !== 'edge') {
    for (const e of listKids(r.data.post ? 'post:' + r.data.post : 'ch:' + r.data.ch)) {
      if (e.data.kind === 'edge' && (e.data.from === r.id || e.data.to === r.id)) out.push(e);
    }
  }
  return out;
}

/** Soft delete (goes to Trash) with everything inside it. */
export function remove(ids) {
  const at = Date.now();
  transact(() => {
    const walk = (id, root, tag) => {
      const r = recs.get(id);
      if (!r || r.deleted) return;
      const inside = childrenOf(r);
      const { delRoot, ...rest } = r.data;
      put(id, r.type, { ...rest, delTag: tag, delAt: at, ...(root ? { delRoot: 1 } : {}) }, true);
      for (const k of inside) walk(k.id, false, tag);
    };
    for (const id of [].concat(ids)) walk(id, true, uid());
  });
}

/** Bring a deleted record (and what was deleted with it) back. */
export function restore(id) {
  const root = recs.get(id);
  if (!root?.deleted) return;
  const tag = root.data.delTag;
  const under = (x) => {
    for (let cur = x, n = 0; cur && n < 50; n++) {
      if (cur.id === id) return true;
      const up = cur.type === 'item' ? cur.data.post || cur.data.ch : cur.type === 'channel' ? cur.data.parent || cur.data.ws : null;
      cur = up ? recs.get(up) : null;
    }
    return false;
  };
  // A connection was deleted with the card at either end of it.
  const inside = (x) => under(x) || (x.data.kind === 'edge' && (under(recs.get(x.data.from)) || under(recs.get(x.data.to))));
  transact(() => {
    for (const x of [...recs.values()]) {
      if (x.deleted && (x.id === id || (tag && x.data.delTag === tag && inside(x)))) {
        const { delTag, delAt, delRoot, ...data } = x.data;
        put(x.id, x.type, data, false);
      }
    }
  });
}

/** Delete forever: drops the content and returns the file ids no live record uses any more. */
export function purge(ids) {
  const files = new Set();
  const gone = new Set();
  for (const id of [].concat(ids)) {
    const root = recs.get(id);
    if (!root?.deleted) continue;
    for (const x of recs.values()) {
      if (x.deleted && (x.id === id || (root.data.delTag && x.data.delTag === root.data.delTag))) gone.add(x.id);
    }
  }
  for (const gid of gone) for (const f of fileIdsOf(recs.get(gid))) files.add(f);
  for (const x of recs.values()) if (!gone.has(x.id)) for (const f of fileIdsOf(x)) files.delete(f);
  for (const gid of gone) {
    const x = recs.get(gid);
    put(gid, x.type, { purged: 1 }, true, { noUndo: true });
  }
  return [...files];
}

export function fileIdsOf(r) {
  if (!r?.data) return [];
  const d = r.data;
  const out = [];
  for (const f of d.files || []) if (f?.id) out.push(f.id);
  for (const e of d.embeds || []) {
    for (const f of [e.thumb, e.image, e.video, e.authorIcon, e.footerIcon]) if (f?.id) out.push(f.id);
  }
  for (const k of ['thumb', 'cover', 'iconFile']) if (d[k]?.id) out.push(d[k].id);
  for (const info of Object.values(d.linkInfo || {})) if (info.archive?.id) out.push(info.archive.id);
  if (d.author?.avatar?.id) out.push(d.author.avatar.id);
  return out;
}

// ---------------------------------------------------------------- sync support

/** Apply rows pulled from the cloud. A newer local edit wins until it is pushed. */
export function applyRemote(rows) {
  let changed = 0;
  for (const row of rows) {
    const prev = recs.get(row.id);
    if (prev && prev.updated_at > row.updated_at) continue;
    dirty.delete(row.id);
    if (prev && prev.updated_at === row.updated_at && prev.deleted === row.deleted) continue;
    const r = { id: row.id, type: row.type, data: row.data || {}, updated_at: row.updated_at, deleted: row.deleted };
    recs.set(r.id, r);
    reindex(r, prev);
    queueSave(r);
    changed++;
  }
  if (changed) emit();
  return changed;
}

/** After a successful push: clear dirty for rows that didn't change again meanwhile. */
export function markPushed(rows) {
  for (const r of rows) {
    const cur = recs.get(r.id);
    if (cur && cur.updated_at === r.updated_at) {
      dirty.delete(r.id);
      queueSave(cur);
    }
  }
}

export function markAllDirty() {
  for (const r of recs.values()) {
    dirty.add(r.id);
    queueSave(r);
  }
  onChange();
}

// ---------------------------------------------------------------- reads

export const get = (id) => recs.get(id);
export const allRecords = () => recs.values();
export const recordCount = () => recs.size;

export function listKids(key) {
  const s = kids.get(key);
  if (!s) return [];
  const out = [];
  for (const id of s) out.push(recs.get(id));
  return out;
}

export const byPos = (a, b) => (a.data.pos ?? 0) - (b.data.pos ?? 0) || String(a.data.name || '').localeCompare(String(b.data.name || ''));
export const byTs = (a, b) => (a.data.ts || 0) - (b.data.ts || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const workspaces = () => listKids('root').sort(byPos);
export const channelsOf = (ws) => listKids('ws:' + ws);
export const itemsOf = (ch) => listKids('ch:' + ch);
export const countKids = (key) => kids.get(key)?.size || 0;
export const repliesOf = (post) => listKids('post:' + post);
export const live = (id) => {
  const r = recs.get(id);
  return r && !r.deleted ? r : null;
};

/** Channels of a workspace as a sorted tree: [{rec, children:[...]}]. */
export function channelTree(ws) {
  const all = channelsOf(ws);
  const byParent = new Map();
  const ids = new Set(all.map((c) => c.id));
  for (const c of all) {
    const p = c.data.parent && ids.has(c.data.parent) ? c.data.parent : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(c);
  }
  const build = (p, depth) => (byParent.get(p) || []).sort(byPos).map((rec) => ({ rec, depth, children: depth > 12 ? [] : build(rec.id, depth + 1) }));
  return build(null, 0);
}

export function firstChannel(ws) {
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.rec.data.kind !== 'category') return n.rec.id;
      const inner = walk(n.children);
      if (inner) return inner;
    }
    return null;
  };
  return walk(channelTree(ws));
}

/** Workspace › parent › channel names, for search results and breadcrumbs. */
export function pathOf(itemOrChannel) {
  const out = [];
  let ch = itemOrChannel.type === 'channel' ? itemOrChannel : recs.get(itemOrChannel.data.ch);
  for (let n = 0; ch && n < 20; n++) {
    out.unshift(ch.data.name);
    ch = ch.data.parent ? recs.get(ch.data.parent) : null;
  }
  const ws = recs.get(itemOrChannel.data.ws);
  return { ws: ws?.data.name || '', channels: out };
}

export function allTags(ws) {
  const count = new Map();
  for (const r of recs.values()) {
    if (r.deleted || r.type !== 'item' || (ws && r.data.ws !== ws)) continue;
    for (const t of r.data.tags || []) count.set(t, (count.get(t) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

// ---------------------------------------------------------------- files

const urls = new Map();
const loadingFiles = new Map();
const failed = new Set();
let remoteFetch = null;
let fileVersion = 0;
const fileLs = new Set();
let onFilesAdded = () => {};
export const setOnFilesAdded = (fn) => { onFilesAdded = fn; };
const fileTick = () => { fileVersion++; fileLs.forEach((l) => l()); };
const subFiles = (l) => { fileLs.add(l); return () => fileLs.delete(l); };

export function setRemoteFetch(fn) {
  remoteFetch = fn;
  failed.clear();
  fileTick();
}

/** Store a file locally (and queue it for upload). Returns a file ref to keep in a record. */
export async function addFile(blob, name, { id = uid(), up = 0, w, h } = {}) {
  const type = blob.type || guessMime(name) || 'application/octet-stream';
  const ref = { id, name: name || blob.name || 'file', size: blob.size, type };
  if (w && h) Object.assign(ref, { w, h });
  else if (type.startsWith('image/') && !type.includes('svg')) {
    const d = await imageSize(blob).catch(() => null);
    if (d) Object.assign(ref, d);
  }
  await idb.put('blobs', { id, blob, up });
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob));
  failed.delete(id);
  onFilesAdded();
  fileTick();
  return ref;
}

export async function hasLocalFile(id) {
  return !!(await idb.get('blobs', id));
}

export function loadFile(id) {
  if (!id || urls.has(id)) return Promise.resolve(true);
  if (failed.has(id)) return Promise.resolve(false);
  if (loadingFiles.has(id)) return loadingFiles.get(id);
  const p = (async () => {
    let blob = (await idb.get('blobs', id))?.blob;
    if (!blob && remoteFetch) {
      blob = await remoteFetch(id).catch(() => null);
      if (blob) await idb.put('blobs', { id, blob, up: 1 });
    }
    if (!blob) { failed.add(id); return false; }
    urls.set(id, URL.createObjectURL(blob));
    return true;
  })().finally(() => loadingFiles.delete(id));
  loadingFiles.set(id, p);
  return p;
}

export async function getBlob(id) {
  // An explicit read can retry after reconnecting or after the upload completes.
  failed.delete(id);
  await loadFile(id);
  return (await idb.get('blobs', id))?.blob || null;
}

export const fileUrlNow = (id) => urls.get(id) || null;
export const useFilesVersion = () => useSyncExternalStore(subFiles, () => fileVersion);
export const bumpFiles = () => fileTick();
export const fileFailed = (id) => failed.has(id);

/** Object URL for a stored file, loading it (from this device or the cloud) when needed. */
export function useFileUrl(id) {
  const fv = useSyncExternalStore(subFiles, () => fileVersion);
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    if (!id || urls.has(id)) return;
    let alive = true;
    loadFile(id).then(() => alive && force());
    return () => { alive = false; };
  }, [id, fv]);
  return id ? urls.get(id) || null : null;
}

export async function deleteLocalBlobs(ids) {
  for (const id of ids) {
    await idb.del('blobs', id);
    const u = urls.get(id);
    if (u) URL.revokeObjectURL(u);
    urls.delete(id);
  }
}

// ---------------------------------------------------------------- UI state

const saved = (() => {
  try { return JSON.parse(localStorage.getItem('la-ui') || '{}'); } catch { return {}; }
})();

export const ui = createStore({
  ws: saved.ws || null,
  ch: saved.ch || null,
  lastCh: saved.lastCh || {},
  mode: saved.mode || 'canvas', // the current channel's view: canvas | chat
  modes: saved.modes || {}, // the view last used in each channel
  view: 'channel', // channel | library
  post: null,
  sel: [],
  editing: null,
  highlight: null,
  modal: null,
  menu: null,
  search: null,
  lightbox: null,
  toasts: [],
  inspector: saved.inspector ?? (typeof innerWidth === 'number' && innerWidth >= 1440),
  sidebar: saved.sidebar ?? true,
  sidebarWidth: saved.sidebarWidth ?? 268,
  collapsed: saved.collapsed || {},
  theme: saved.theme || 'light',
  accent: saved.accent || 'indigo',
  wheel: saved.wheel || 'pan',
  motion: saved.motion ?? true,
  grid: saved.grid || 'dots', // dots | lines | none
  snap: saved.snap ?? false,
  canvasControlsHidden: saved.canvasControlsHidden ?? false,
  showCanvasToolbar: saved.showCanvasToolbar ?? true,
  showCanvasHint: saved.showCanvasHint ?? true,
  showMinimap: saved.showMinimap ?? true,
  welcomed: saved.welcomed || false,
});

/** The view a channel opens in: the one last used there, else chat for forums, imports and chat-style channels. */
export function modeFor(ch) {
  const c = live(ch);
  return ui.get().modes[ch] || c?.data.view || (c && (c.data.kind === 'forum' || c.data.discord) ? 'chat' : 'canvas');
}

let uiSaveT;
ui.sub(() => {
  const s = ui.get();
  if (s.ch && s.view === 'channel' && s.modes[s.ch] !== s.mode) ui.set({ modes: { ...s.modes, [s.ch]: s.mode } });
  clearTimeout(uiSaveT);
  uiSaveT = setTimeout(() => {
    const s = ui.get();
    const keep = ['ws', 'ch', 'lastCh', 'mode', 'modes', 'inspector', 'sidebar', 'sidebarWidth', 'collapsed', 'theme', 'accent', 'wheel', 'motion', 'grid', 'snap', 'canvasControlsHidden', 'showCanvasToolbar', 'showCanvasHint', 'showMinimap', 'welcomed'];
    localStorage.setItem('la-ui', JSON.stringify(Object.fromEntries(keep.map((k) => [k, s[k]]))));
  }, 200);
});

/** Run a UI change inside a View Transition when the browser supports it. */
export function smooth(fn) {
  if (document.startViewTransition && ui.get().motion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.startViewTransition(fn);
  } else fn();
}

export function openChannel(ch, extra = {}) {
  const c = live(ch);
  if (!c) return;
  if (c.data.kind === 'category') return;
  smooth(() => ui.set((s) => ({
    ws: c.data.ws, ch, post: null, view: 'channel', sel: [], editing: null, mode: modeFor(ch),
    lastCh: { ...s.lastCh, [c.data.ws]: ch }, ...extra,
  })));
}

export function openWorkspace(ws) {
  const last = ui.get().lastCh[ws];
  const ch = last && live(last) && live(last).data.ws === ws ? last : firstChannel(ws);
  smooth(() => ui.set({ ws, ch, post: null, view: 'channel', sel: [], editing: null, ...(ch ? { mode: modeFor(ch) } : {}) }));
}

/** Go to an item wherever it lives and flash it. */
export function jumpTo(id, { fromSearch = false } = {}) {
  const r = live(id);
  if (!r) return;
  const ch = live(r.data.ch);
  if (!ch) return;
  const post = r.data.kind === 'post' ? null : r.data.post || null;
  const forum = ch.data.kind === 'forum';
  let mode = ui.get().ch === ch.id && ui.get().view === 'channel' ? ui.get().mode : modeFor(ch.id);
  if (fromSearch) {
    if (forum) mode = post || r.data.kind === 'post' ? 'chat' : 'canvas';
    else if (r.data.kind === 'msg') mode = 'chat';
  }
  ui.set((s) => ({
    ws: r.data.ws, ch: ch.id, view: 'channel', editing: null, search: null, mode,
    post: forum && mode !== 'canvas' ? post || (r.data.kind === 'post' ? r.id : null) : null,
    sel: [mode === 'canvas' && post ? post : id], highlight: { id, t: Date.now() },
    lastCh: { ...s.lastCh, [r.data.ws]: ch.id },
  }));
}

let toastN = 0;
export function toast(text, opts = {}) {
  const id = ++toastN;
  ui.set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, ...opts }] }));
  setTimeout(() => ui.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), opts.ms || 3800);
  return id;
}

export const openModal = (type, props = {}) => ui.set({ modal: { type, ...props }, menu: null });
export const closeModal = () => ui.set({ modal: null });
export function openMenu(e, items) {
  e.preventDefault?.();
  e.stopPropagation?.();
  const x = e.clientX ?? e.x ?? 0;
  const y = e.clientY ?? e.y ?? 0;
  ui.set({ menu: { x, y, items } });
}
