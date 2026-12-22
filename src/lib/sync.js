// Cloud sync with Supabase: accounts, pushing/pulling records, live updates and file uploads.
// Everything also works without an account; signing in pushes the local data into the account.
import { createClient } from '@supabase/supabase-js';
import { idb } from './db.js';
import * as S from './store.js';

export const SUPABASE_URL = 'https://ptqjjsuszmhginyasihd.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_2mv9Q2gqfvZUC9NYzAR6LA_3-GgRMBC';
export const MAX_UPLOAD = 50 * 1024 * 1024; // Supabase free plan per-file limit
export const FREE_STORAGE = 1024 * 1024 * 1024;

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'la-auth' },
});

export const sync = S.createStore({
  user: null, // {id, email}
  status: 'local', // local | idle | syncing | offline | error
  error: '',
  pending: 0,
  uploads: 0,
  lastSync: 0,
  ready: false,
});

let channel = null;
let timer = null;
let running = null;
let again = false;

export async function initSync() {
  S.setOnChange(() => {
    sync.set({ pending: S.dirty.size });
    schedule(1200);
  });
  S.setOnFilesAdded(() => scheduleUploads(1500));
  const { data } = await sb.auth.getSession();
  await adopt(data.session?.user || null);
  sb.auth.onAuthStateChange((_event, session) => {
    const u = session?.user || null;
    if ((u?.id || null) !== (sync.get().user?.id || null)) setTimeout(() => adopt(u), 0);
  });
  window.addEventListener('online', () => schedule(0));
  window.addEventListener('offline', () => sync.get().user && sync.set({ status: 'offline' }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(0); });
  setInterval(() => schedule(0), 120000);
  sync.set({ ready: true, pending: S.dirty.size });
}

async function adopt(user) {
  if (user) {
    const owner = await idb.get('meta', 'owner');
    if (owner && owner !== user.id) {
      // Another account's copy is on this device: start clean.
      await idb.clearAll();
      S.resetAll();
    }
    if (owner !== user.id) {
      await idb.put('meta', user.id, 'owner');
      await idb.put('meta', null, 'cursor');
      S.markAllDirty(); // anything made before signing in goes into the account
    }
    sync.set({ user: { id: user.id, email: user.email }, status: 'syncing', error: '' });
    S.setRemoteFetch(async (id) => {
      const { data, error } = await sb.storage.from('files').download(`${user.id}/${id}`);
      if (error) throw new Error(error.message);
      return data;
    });
    listen(user.id);
    schedule(0);
    scheduleUploads(800);
  } else {
    sync.set({ user: null, status: 'local', error: '' });
    S.setRemoteFetch(null);
    if (channel) sb.removeChannel(channel);
    channel = null;
  }
}

function listen(userId) {
  if (channel) sb.removeChannel(channel);
  channel = sb
    .channel('records:' + userId)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `user_id=eq.${userId}` }, () => schedule(300))
    .subscribe((status) => { if (status === 'SUBSCRIBED') schedule(0); });
}

export function schedule(ms = 800) {
  if (!sync.get().user) return;
  clearTimeout(timer);
  timer = setTimeout(run, ms);
}

export function syncNow() {
  clearTimeout(timer);
  return run();
}

async function run() {
  const user = sync.get().user;
  if (!user) return;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    sync.set({ status: 'syncing', error: '' });
    try {
      await push(user);
      await pull();
      await push(user);
      sync.set({ status: 'idle', lastSync: Date.now(), pending: S.dirty.size });
    } catch (e) {
      const msg = e?.message || String(e);
      const offline = !navigator.onLine || /fetch|network|load failed/i.test(msg);
      sync.set({ status: offline ? 'offline' : 'error', error: msg, pending: S.dirty.size });
      if (/jwt|token|session/i.test(msg)) await sb.auth.refreshSession().catch(() => {});
      clearTimeout(timer);
      timer = setTimeout(run, offline ? 10000 : 30000);
    }
  })();
  try {
    await running;
  } finally {
    running = null;
    if (again) {
      again = false;
      schedule(200);
    }
  }
}

const toRow = (userId, r) => ({ user_id: userId, id: r.id, type: r.type, data: r.data, updated_at: r.updated_at, deleted: r.deleted });

async function push(user) {
  for (let guard = 0; S.dirty.size && guard < 5000; guard++) {
    const batch = [];
    let bytes = 0;
    for (const id of S.dirty) {
      const r = S.get(id);
      if (!r) { S.dirty.delete(id); continue; }
      batch.push(r);
      bytes += JSON.stringify(r.data).length;
      if (batch.length >= 400 || bytes > 1500000) break;
    }
    if (!batch.length) break;
    const { error } = await sb.from('records').upsert(batch.map((r) => toRow(user.id, r)), { onConflict: 'user_id,id' });
    if (error) {
      // A record the server refuses must not block everything else: retry one by one and drop the bad ones.
      if (!/^(22|23)/.test(error.code || '')) throw new Error(error.message);
      for (const r of batch) {
        const one = await sb.from('records').upsert([toRow(user.id, r)], { onConflict: 'user_id,id' });
        if (one.error && !/^(22|23)/.test(one.error.code || '')) throw new Error(one.error.message);
        if (one.error) console.warn('Link Atlas: record not synced', r.id, one.error.message);
      }
    }
    S.markPushed(batch);
    if (error) for (const r of batch) S.dirty.delete(r.id);
    sync.set({ pending: S.dirty.size });
  }
}

async function pull() {
  let cur = (await idb.get('meta', 'cursor')) || { tx: '', id: '' };
  for (let guard = 0; guard < 2000; guard++) {
    const { data, error } = await sb.rpc('pull_records', { since_tx: cur.tx || null, since_id: cur.id || '', max_rows: 1000 });
    if (error) throw new Error(error.message);
    if (data.rows.length) {
      S.applyRemote(data.rows);
      await S.flush();
    }
    cur = { tx: data.tx, id: data.id };
    await idb.put('meta', cur, 'cursor');
    if (!data.more) break;
  }
}

// ---------------------------------------------------------------- files

let uploading = false;
let upTimer = null;
export function scheduleUploads(ms = 1500) {
  if (!sync.get().user) return;
  clearTimeout(upTimer);
  upTimer = setTimeout(uploadFiles, ms);
}

async function uploadFiles() {
  const user = sync.get().user;
  if (!user || uploading) return;
  uploading = true;
  let failedMsg = '';
  try {
    const queue = await idb.pendingBlobs();
    sync.set({ uploads: queue.length });
    const worker = async () => {
      while (queue.length && sync.get().user?.id === user.id) {
        const id = queue.shift();
        const row = await idb.get('blobs', id);
        if (row && row.up === 0) {
          if (row.blob.size > MAX_UPLOAD) {
            await idb.setUp(id, 2); // stays on this device only
          } else {
            const { error } = await sb.storage.from('files').upload(`${user.id}/${id}`, row.blob, {
              upsert: true, contentType: row.blob.type || 'application/octet-stream', cacheControl: '31536000',
            });
            if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message);
            await idb.setUp(id, 1);
          }
        }
        sync.set((s) => ({ uploads: Math.max(0, s.uploads - 1) }));
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  } catch (e) {
    failedMsg = e?.message || String(e);
  } finally {
    uploading = false;
  }
  if (failedMsg) {
    sync.set({ error: 'File upload failed: ' + failedMsg });
    scheduleUploads(60000);
    return;
  }
  const left = await idb.pendingBlobs();
  if (left.length) scheduleUploads(1000);
  else sync.set({ uploads: 0 });
}

export async function removeCloudFiles(ids) {
  const user = sync.get().user;
  if (!user || !ids.length) return;
  for (let i = 0; i < ids.length; i += 100) {
    await sb.storage.from('files').remove(ids.slice(i, i + 100).map((id) => `${user.id}/${id}`));
  }
}

// ---------------------------------------------------------------- account

export async function signUp(email, password) {
  const r = await fetch(`${SUPABASE_URL}/functions/v1/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify({ email, password }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Could not create the account.');
  await signIn(email, password);
}

export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) throw new Error(/invalid login/i.test(error.message) ? 'Wrong email or password.' : error.message);
}

export async function signOut() {
  await syncNow().catch(() => {});
  await sb.auth.signOut().catch(() => {});
  await idb.clearAll();
  S.resetAll();
  location.reload();
}

export async function changePassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw new Error(error.message);
}

export async function adminStatus() {
  const { data, error } = await sb.rpc('admin_status');
  if (error) throw new Error(error.message);
  return data;
}

export async function setSignupsOpen(open) {
  const { error } = await sb.rpc('set_signups_open', { open });
  if (error) throw new Error(error.message);
}

export async function storageUsage() {
  const { data, error } = await sb.rpc('storage_usage');
  if (error) throw new Error(error.message);
  return data;
}

// ---------------------------------------------------------------- link previews

const previews = new Map();
export async function pageRequest(url, action, signal) {
  const local = import.meta.env?.DEV || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const endpoint = import.meta.env?.VITE_UNFURL_URL || (local ? '/api/unfurl' : `${SUPABASE_URL}/functions/v1/unfurl`);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify({ url, action }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(18000)]) : AbortSignal.timeout(18000),
  });
  const result = await res.json();
  if (!res.ok || result.error) throw Error(result.error || 'Page service unavailable.');
  if ((action === 'archive' && !result.text) || (action === 'check' && !result.state)) throw Error('The page service needs an update.');
  return result;
}

export function unfurl(url) {
  if (!previews.has(url)) previews.set(url, pageRequest(url, 'preview').catch(() => { previews.delete(url); return null; }));
  return previews.get(url);
}
