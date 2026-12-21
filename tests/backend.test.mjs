// Integration test of the live backend (Supabase): npm run test:backend
//
// Creates two throwaway accounts (la-test-…@example.com) and checks sync, conflict handling, privacy between
// accounts (database and files), realtime updates, owner controls and the edge functions. It removes its own
// records and files at the end and prints the two test accounts' ids. Deleting the accounts themselves needs the
// project's service role (Supabase dashboard → Authentication → Users, or SQL: delete from auth.users where id in (…)).
//
// Needs sign-ups to be possible: either no account exists yet (then test account A is the owner until it is
// deleted), or the owner has turned on "Allow new accounts".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const src = fs.readFileSync(new URL('../src/lib/sync.js', import.meta.url), 'utf8');
const URL_ = src.match(/SUPABASE_URL\s*=\s*['"]([^'"]+)/)[1];
const KEY = src.match(/SUPABASE_KEY\s*=\s*['"]([^'"]+)/)[1];

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (e) {
    failed++;
    console.log(`  \x1b[31m✗ ${name}\x1b[0m\n      ${String(e.stack || e).split("\n").slice(0, 10).join('\n      ')}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = () => createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const signup = (email, password) => fetch(`${URL_}/functions/v1/signup`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify({ email, password }),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const mk = () => ({ email: `la-test-${randomBytes(5).toString('hex')}@example.com`, password: randomBytes(18).toString('base64url') });
const pullAll = async (c, cursor = { tx: null, id: '' }) => {
  const rows = [];
  for (let i = 0; i < 50; i++) {
    const { data, error } = await c.rpc('pull_records', { since_tx: cursor.tx, since_id: cursor.id, max_rows: 1000 });
    if (error) throw error;
    rows.push(...data.rows);
    cursor = { tx: data.tx, id: data.id };
    if (!data.more) break;
  }
  return { rows, cursor };
};

const A = { ...mk(), c: client() };
const B = { ...mk(), c: client() };

console.log(`\nBackend: ${URL_}\n`);

await test('keep-alive works without an account', async () => {
  const { data, error } = await client().rpc('keepalive');
  assert.equal(error, null);
  assert.ok(Date.now() - Date.parse(data) < 120000);
});
await test('anonymous visitors cannot read or write anything', async () => {
  const anon = client();
  const pull = await anon.rpc('pull_records', {});
  assert.ok(pull.error, 'pull refused');
  const ins = await anon.from('records').insert({ user_id: '00000000-0000-0000-0000-000000000000', id: 'x', type: 'item' });
  assert.ok(ins.error, 'insert refused');
  const sel = await anon.from('records').select('*').limit(1);
  assert.deepEqual(sel.data || [], []);
  const set = await anon.from('app_settings').select('*');
  assert.deepEqual(set.data || [], []);
});
await test('sign-up checks its input', async () => {
  assert.equal((await signup('not-an-email', 'longenough')).status, 400);
  assert.equal((await signup(mk().email, 'short')).status, 400);
});

let signedUp = false;
await test('two accounts can be created and sign in', async () => {
  const a = await signup(A.email, A.password);
  if (a.status === 403) throw new Error('Sign-ups are closed: the owner must turn on "Allow new accounts" first.');
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const b = await signup(B.email, B.password);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal((await signup(A.email, A.password)).status, 409, 'duplicate email refused');
  for (const u of [A, B]) {
    const { data, error } = await u.c.auth.signInWithPassword({ email: u.email, password: u.password });
    assert.equal(error, null);
    u.id = data.user.id;
  }
  const bad = await client().auth.signInWithPassword({ email: A.email, password: 'wrong-password' });
  assert.ok(bad.error);
  signedUp = true;
});

if (signedUp) {
  const now = Date.now();
  const rec = (id, type, data, t = now, deleted = false) => ({ id, type, data, updated_at: t, deleted });
  const row = (u, r) => ({ user_id: u.id, ...r });
  let cursor;

  await test('records sync up and come back down through the pull cursor', async () => {
    const recs = [rec('ws1', 'workspace', { name: 'Test' }), rec('ch1', 'channel', { ws: 'ws1', name: 'general', kind: 'text' }),
      ...Array.from({ length: 30 }, (_, i) => rec('it' + i, 'item', { ws: 'ws1', ch: 'ch1', kind: 'note', html: `<p>${i}</p>` }))];
    const up = await A.c.from('records').upsert(recs.map((r) => row(A, r)), { onConflict: 'user_id,id' });
    assert.equal(up.error, null);
    let got;
    for (let i = 0; i < 10; i++) { // rows show up once their transaction is visible to every snapshot
      got = await pullAll(A.c);
      if (got.rows.length >= recs.length) break;
      await sleep(500);
    }
    assert.equal(got.rows.length, recs.length);
    assert.deepEqual(got.rows.find((r) => r.id === 'it7').data, { ws: 'ws1', ch: 'ch1', kind: 'note', html: '<p>7</p>' });
    cursor = got.cursor;
    const again = await pullAll(A.c, cursor);
    assert.equal(again.rows.length, 0, 'nothing new since the cursor');
  });
  await test('pulls page through large changes without skipping or repeating', async () => {
    const seen = new Set();
    let cur = { tx: null, id: '' };
    for (let i = 0; i < 20; i++) {
      const { data, error } = await A.c.rpc('pull_records', { since_tx: cur.tx, since_id: cur.id, max_rows: 7 });
      assert.equal(error, null);
      for (const r of data.rows) { assert.ok(!seen.has(r.id), 'no repeats'); seen.add(r.id); }
      cur = { tx: data.tx, id: data.id };
      if (!data.more) break;
    }
    assert.equal(seen.size, 32);
  });
  await test('last write wins: a stale edit from an offline device is ignored', async () => {
    const stale = await A.c.from('records').upsert([row(A, rec('it1', 'item', { kind: 'note', html: 'stale' }, now - 60000))], { onConflict: 'user_id,id' });
    assert.equal(stale.error, null);
    const newer = await A.c.from('records').upsert([row(A, rec('it2', 'item', { kind: 'note', html: 'newer' }, now + 1000))], { onConflict: 'user_id,id' });
    assert.equal(newer.error, null);
    const { data } = await A.c.from('records').select('id,data').in('id', ['it1', 'it2']).order('id');
    assert.equal(data[0].data.html, '<p>1</p>');
    assert.equal(data[1].data.html, 'newer');
    let rows = [];
    for (let i = 0; i < 10 && !rows.length; i++) { rows = (await pullAll(A.c, cursor)).rows; if (!rows.length) await sleep(500); }
    assert.deepEqual(rows.map((r) => r.id), ['it2'], 'only the real change is pulled');
  });
  await test('deletes sync as tombstones', async () => {
    const del = await A.c.from('records').upsert([row(A, rec('it3', 'item', { purged: 1 }, now + 2000, true))], { onConflict: 'user_id,id' });
    assert.equal(del.error, null);
    const { data } = await A.c.from('records').select('deleted').eq('id', 'it3').single();
    assert.equal(data.deleted, true);
  });
  await test('accounts are private from each other', async () => {
    const pulled = await pullAll(B.c);
    assert.equal(pulled.rows.length, 0, 'B pulls nothing of A');
    const sel = await B.c.from('records').select('*').eq('user_id', A.id);
    assert.deepEqual(sel.data, []);
    const write = await B.c.from('records').upsert([row(A, rec('ws1', 'workspace', { name: 'hijacked' }, now + 99999))], { onConflict: 'user_id,id' });
    assert.ok(write.error, 'B cannot write into A');
    const upd = await B.c.from('records').update({ data: { name: 'hijacked' } }).eq('user_id', A.id).select();
    assert.deepEqual(upd.data || [], []);
    const delr = await B.c.from('records').delete().eq('user_id', A.id).select();
    assert.deepEqual(delr.data || [], []);
    const own = await B.c.from('records').upsert([row(B, rec('ws1', 'workspace', { name: 'B has the same id' }))], { onConflict: 'user_id,id' });
    assert.equal(own.error, null, 'the same record id in another account is fine');
    const { data: mine } = await A.c.from('records').select('data').eq('id', 'ws1').single();
    assert.equal(mine.data.name, 'Test', 'A\'s record is untouched');
  });
  const bytes = randomBytes(300000);
  await test('files: upload, download, and nobody else can read or overwrite them', async () => {
    const up = await A.c.storage.from('files').upload(`${A.id}/f1`, new Blob([bytes], { type: 'image/png' }), { contentType: 'image/png' });
    assert.equal(up.error, null);
    const dl = await A.c.storage.from('files').download(`${A.id}/f1`);
    assert.equal(dl.error, null);
    assert.ok(Buffer.from(await dl.data.arrayBuffer()).equals(bytes));
    const spy = await B.c.storage.from('files').download(`${A.id}/f1`);
    assert.ok(spy.error, 'B cannot download A\'s file');
    const over = await B.c.storage.from('files').upload(`${A.id}/f1`, new Blob(['x']), { upsert: true });
    assert.ok(over.error, 'B cannot overwrite A\'s file');
    const into = await B.c.storage.from('files').upload(`${A.id}/f2`, new Blob(['x']));
    assert.ok(into.error, 'B cannot add files to A\'s folder');
    const pub = await fetch(`${URL_}/storage/v1/object/public/files/${A.id}/f1`);
    assert.ok(!pub.ok, 'no public links');
  });
  await test('realtime tells the other devices of the same account, and only them', async () => {
    const seenA = [];
    const seenB = [];
    // Resolves once the channel is joined and the server says the database subscription is live.
    const listen = (u, seen) => new Promise((resolve, reject) => {
      let joined = false;
      let live = false;
      const ch = u.c.channel('t-' + u.id + Math.random())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `user_id=eq.${A.id}` }, (p) => seen.push(p))
        .on('system', {}, (p) => { if (p?.extension === 'postgres_changes') { live = true; if (joined) resolve(ch); } })
        .subscribe((s) => {
          if (s === 'SUBSCRIBED') { joined = true; if (live) resolve(ch); } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') reject(new Error(s));
        });
      setTimeout(() => resolve(ch), 15000);
    });
    const [chA, chB] = await Promise.all([listen(A, seenA), listen(B, seenB)]);
    const other = client(); // a second device signed in to A
    await other.auth.signInWithPassword({ email: A.email, password: A.password });
    await other.from('records').upsert([row(A, rec('rt1', 'item', { kind: 'note', html: 'live' }, Date.now()))], { onConflict: 'user_id,id' });
    const t0 = Date.now();
    for (let i = 0; i < 50 && !seenA.length; i++) await sleep(200);
    if (seenA.length) console.log(`      (change arrived after ${Date.now() - t0} ms)`);
    await sleep(1500);
    await A.c.removeChannel(chA);
    await B.c.removeChannel(chB);
    assert.ok(seenA.some((p) => p.new?.id === 'rt1'), 'A\'s other device got the change');
    assert.equal(seenB.length, 0, 'B got nothing');
  });
  await test('owner controls: only the first account manages sign-ups', async () => {
    const a = (await A.c.rpc('admin_status')).data;
    const b = (await B.c.rpc('admin_status')).data;
    assert.equal(b.is_owner, false);
    const tryB = await B.c.rpc('set_signups_open', { open: true });
    assert.ok(tryB.error, 'B cannot change sign-ups');
    if (a.is_owner) {
      const wasOpen = a.signups_open;
      assert.equal((await A.c.rpc('set_signups_open', { open: false })).error, null);
      assert.equal((await signup(mk().email, 'longenough1')).status, 403, 'closed sign-ups refuse new accounts');
      assert.equal((await A.c.rpc('set_signups_open', { open: wasOpen })).error, null);
    } else {
      console.log('      (an owner account already exists, so the owner-only part was skipped)');
    }
  });
  await test('storage usage counts this account\'s files', async () => {
    const { data, error } = await A.c.rpc('storage_usage');
    assert.equal(error, null);
    assert.equal(data.files, 1);
    assert.equal(Number(data.bytes), bytes.length);
    const b = (await B.c.rpc('storage_usage')).data;
    assert.equal(b.files, 0);
    assert.equal(b.db_bytes ?? null, null, 'only the owner sees database size');
  });
  await test('changing the password works', async () => {
    const np = randomBytes(18).toString('base64url');
    assert.equal((await B.c.auth.updateUser({ password: np })).error, null);
    assert.equal((await client().auth.signInWithPassword({ email: B.email, password: np })).error, null);
  });

  // Clean up what the test made (the accounts themselves need the service role, see the top of this file).
  await A.c.storage.from('files').remove([`${A.id}/f1`]);
  await A.c.from('records').delete().eq('user_id', A.id);
  await B.c.from('records').delete().eq('user_id', B.id);
  console.log(`\n  Test accounts to delete: ${A.id}, ${B.id}`);
}

await test('link previews: title, description and image of a page', async () => {
  const r = await fetch(`${URL_}/functions/v1/unfurl`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify({ url: 'https://github.com' }),
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.match(j.title, /GitHub/i);
  assert.ok(j.image || j.icon);
});
await test('link previews refuse private network addresses', async () => {
  for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:5432', 'http://10.0.0.1/', 'file:///etc/passwd']) {
    const r = await fetch(`${URL_}/functions/v1/unfurl`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify({ url }),
    });
    assert.notEqual(r.status, 200, url);
  }
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
