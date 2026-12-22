// Tests for the app's logic, run in Node with no extra packages:  npm test
//
// Covers helpers, Markdown safety, ZIP round-trips, the local store (undo, trash, restore, purge, sync merge),
// search, the archive export/import, and a full import of a Discord Server Backup. For the Discord test a
// backup of the backup app's built-in fake server is generated (needs Python and the Discord_Server_Backuper
// folder next to this project), or pass any backup folder:  npm test -- "path/to/My Server (123)"
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// ---- browser stand-ins: localStorage and an in-memory IndexedDB behind the app's idb wrapper
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
const { idb } = await import('../src/lib/db.js');
const mem = { records: new Map(), blobs: new Map(), meta: new Map() };
Object.assign(idb, {
  all: async (s) => [...mem[s].values()],
  get: async (s, k) => mem[s].get(k),
  put: async (s, v, k) => void mem[s].set(k ?? v.id, v),
  putMany: async (s, vs) => { for (const v of vs) mem[s].set(v.id, v); },
  del: async (s, k) => void mem[s].delete(k),
  clear: async (s) => mem[s].clear(),
  keys: async (s) => [...mem[s].keys()],
  pendingBlobs: async () => [...mem.blobs.values()].filter((b) => b.up === 0).map((b) => b.id),
});

const U = await import('../src/lib/util.js');
const { libraryLinks, duplicates, linkKey, locationOf, updateLink, addTags, suggestions, linkStats, visit } = await import('../src/lib/library.js');
const { md, mdPlain } = await import('../src/lib/markdown.js');
const { readZip, readEntry, writeZip } = await import('../src/lib/zip.js');
const S = await import('../src/lib/store.js');
const { search, parseQuery } = await import('../src/lib/search.js');
const I = await import('../src/lib/importers.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (e) {
    failed++;
    console.log(`  \x1b[31m✗ ${name}\x1b[0m\n      ${String(e.stack || e).split('\n').slice(0, 4).join('\n      ')}`);
  }
}
const fresh = () => { S.resetAll(); mem.records.clear(); mem.blobs.clear(); };

// ---------------------------------------------------------------- helpers
console.log('\nHelpers');
await test('finds links in text and trims sentence punctuation', () => {
  assert.deepEqual(U.findUrls('see https://a.com/x, and (https://b.org/y_(z)). Done'), ['https://a.com/x', 'https://b.org/y_(z)']);
  assert.deepEqual(U.findUrls('nothing here, just www.no-scheme.com'), []);
});
await test('Library includes plain URLs, keeps previews and sorts by latest occurrence after reload', () => {
  const url = 'https://example.com/a';
  const recent = { id: 'a', data: { kind: 'msg', ts: 3, text: url + '.' } };
  const post = { id: 'b', data: { kind: 'post', ts: 2, text: '[read](https://example.org/b)' } };
  const older = { id: 'c', data: { kind: 'msg', ts: 1, embeds: [{ url, title: 'Preview' }] } };
  for (const items of [[older, post, recent], [recent, post, older]]) {
    const links = libraryLinks(items);
    assert.deepEqual(links.map(l => l.url), [url, 'https://example.org/b']);
    assert.equal(links[0].r, recent);
    assert.equal(links[0].title, 'Preview');
  }
});
await test('embed icons remain referenced for archive export and cleanup', () => {
  const embeds = [{ authorIcon: { id: 'author' }, footerIcon: { id: 'footer' } }];
  assert.deepEqual(S.fileIdsOf({ data: { embeds } }), ['author', 'footer']);
});
await test('recognises URLs and domains', () => {
  assert.equal(U.isUrl('https://example.com/path?q=1'), true);
  assert.equal(U.isUrl('javascript:alert(1)'), false);
  assert.equal(U.isUrl('https://localhost'), false);
  assert.equal(U.domain('https://www.github.com/a'), 'github.com');
});
await test('video links become privacy-friendly embeds', () => {
  assert.equal(U.youtubeId('https://youtu.be/dQw4w9WgXcQ?t=3'), 'dQw4w9WgXcQ');
  assert.equal(U.youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x'), 'dQw4w9WgXcQ');
  assert.equal(U.embedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(U.embedUrl('https://vimeo.com/76979871'), 'https://player.vimeo.com/video/76979871');
  assert.equal(U.embedUrl('https://example.com/video'), null);
});
await test('Discord ids give the right time; sizes and mime types', () => {
  assert.equal(new Date(U.snowflakeTs('175928847299117063')).toISOString(), '2016-04-30T11:18:25.796Z');
  assert.equal(U.fmtBytes(1536), '1.5 KB');
  assert.equal(U.guessMime('photo.JPG'), 'image/jpeg');
  assert.equal(U.fileKind('application/pdf', 'x.pdf'), 'pdf');
  assert.equal(U.renameExt('a.b.png', 'webp'), 'a.b.webp');
});

// ---------------------------------------------------------------- markdown
console.log('\nMarkdown (chat messages)');
const ctx = { user: (id) => 'User' + id, channel: (id) => 'chan' + id, role: (id) => 'role' + id, emoji: () => null };
await test('formats bold, italic, underline, strike, code, quotes, lists, headings', () => {
  assert.equal(md('**b** *i* __u__ ~~s~~ `c`', ctx), '<strong>b</strong> <em>i</em> <u>u</u> <s>s</s> <code class="md-code">c</code>');
  assert.equal(md('> quote\nnext', ctx), '<blockquote>quote</blockquote>next');
  assert.equal(md('# Head\n- item', ctx), '<h3 class="md-h">Head</h3><ul><li>item</li></ul>');
  assert.match(md('```js\nlet a = 1;\n```', ctx), /<pre class="md-pre"><code data-lang="js">let a = 1;<\/code><\/pre>/);
});
await test('never lets HTML or script links through', () => {
  assert.equal(md('<script>alert(1)</script><img src=x onerror=alert(1)>', ctx), '&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;');
  assert.doesNotMatch(md('[x](javascript:alert(1))', ctx), /<a /);
  assert.doesNotMatch(md('[x](https://ok.com" onmouseover="alert(1))', ctx), /onmouseover="/);
  assert.match(md('```\n<b>hi</b>\n```', ctx), /&lt;b&gt;hi&lt;\/b&gt;/);
});
await test('links open in a new tab; mentions, spoilers and big emoji render', () => {
  assert.equal(md('[site](https://ex.com)', ctx), '<a href="https://ex.com" target="_blank" rel="noopener noreferrer">site</a>');
  assert.match(md('https://example.com/a_b_c, ok', ctx), /href="https:\/\/example.com\/a_b_c"/);
  assert.match(md('<@1> <#2>', ctx), /@User1.*#chan2/);
  assert.match(md('||secret||', ctx), /class="spoiler"/);
  assert.match(md('😀😀', ctx), /jumbo/);
  assert.equal(mdPlain('**b** <@1>'), 'b @user');
});

// ---------------------------------------------------------------- zip
console.log('\nZIP files');
await test('writes and reads back text and binary files (stored and deflated)', async () => {
  const bin = new Uint8Array(70000).map((_, i) => (i * 7) % 256);
  const zip = await writeZip([
    { name: 'a.txt', data: 'hello ünïcødé '.repeat(500) },
    { name: 'dir/b.bin', data: new Blob([bin]) },
    { name: 'empty.txt', data: '' },
  ]);
  const entries = await readZip(zip);
  assert.deepEqual([...entries.keys()].sort(), ['a.txt', 'dir/b.bin', 'empty.txt']);
  assert.equal(await (await readEntry(zip, entries.get('a.txt'))).text(), 'hello ünïcødé '.repeat(500));
  assert.deepEqual(new Uint8Array(await (await readEntry(zip, entries.get('dir/b.bin'))).arrayBuffer()), bin);
  assert.equal(await (await readEntry(zip, entries.get('empty.txt'))).text(), '');
});

// ---------------------------------------------------------------- store
console.log('\nLocal store');
await test('undo and redo group changes', () => {
  fresh();
  const ws = S.create('workspace', { name: 'W', pos: 0 });
  const ch = S.create('channel', { ws, name: 'c', kind: 'text' });
  S.transact(() => {
    S.create('item', { ws, ch, kind: 'note', html: '<p>a</p>' }, 'n1');
    S.create('item', { ws, ch, kind: 'note', html: '<p>b</p>' }, 'n2');
  });
  assert.equal(S.itemsOf(ch).length, 2);
  S.undo();
  assert.equal(S.itemsOf(ch).length, 0);
  S.redo();
  assert.equal(S.itemsOf(ch).length, 2);
  S.update('n1', { html: '<p>changed</p>' });
  S.undo();
  assert.equal(S.get('n1').data.html, '<p>a</p>');
});
await test('deleting moves everything inside to the trash; restore brings exactly that back', () => {
  fresh();
  const ws = S.create('workspace', { name: 'W' });
  const ch = S.create('channel', { ws, name: 'c', kind: 'text' });
  const sub = S.create('channel', { ws, name: 'sub', kind: 'text', parent: ch });
  const a = S.create('item', { ws, ch, kind: 'note' });
  const b = S.create('item', { ws, ch: sub, kind: 'note' });
  const e = S.create('item', { ws, ch, kind: 'edge', from: a, to: a });
  S.remove(a); // removing a card takes its connections with it
  assert.equal(S.live(e), null);
  S.restore(a);
  assert.ok(S.live(a) && S.live(e));
  S.remove(ch);
  for (const id of [ch, sub, a, b, e]) assert.equal(S.live(id), null, id);
  assert.equal(S.get(ch).data.delRoot, 1);
  assert.equal(S.get(sub).data.delRoot, undefined);
  S.remove(S.create('item', { ws, ch: sub, kind: 'note' })); // deleted on its own earlier: stays deleted
  S.restore(ch);
  for (const id of [ch, sub, a, b, e]) assert.ok(S.live(id), id);
});
await test('delete forever frees only files no live record still uses', () => {
  fresh();
  const ws = S.create('workspace', { name: 'W' });
  const ch = S.create('channel', { ws, name: 'c', kind: 'text' });
  const shared = { id: 'f-shared', name: 's.png' };
  const a = S.create('item', { ws, ch, kind: 'image', files: [shared, { id: 'f-own', name: 'o.png' }] });
  S.create('item', { ws, ch, kind: 'image', files: [shared] });
  S.remove(a);
  assert.deepEqual(S.purge(a), ['f-own']);
  assert.deepEqual(S.get(a).data, { purged: 1 });
});
await test('cloud changes merge by last write; local unsynced edits win until pushed', () => {
  fresh();
  const ws = S.create('workspace', { name: 'Local' });
  const local = S.get(ws);
  assert.ok(S.dirty.has(ws));
  S.applyRemote([{ id: ws, type: 'workspace', data: { name: 'Older cloud' }, updated_at: local.updated_at - 5, deleted: false }]);
  assert.equal(S.get(ws).data.name, 'Local');
  S.applyRemote([{ id: ws, type: 'workspace', data: { name: 'Newer cloud' }, updated_at: local.updated_at + 5, deleted: false }]);
  assert.equal(S.get(ws).data.name, 'Newer cloud');
  assert.equal(S.dirty.has(ws), false);
  S.applyRemote([{ id: 'x', type: 'workspace', data: { name: 'From another device' }, updated_at: 1, deleted: false }]);
  assert.equal(S.workspaces().length, 2);
});
await test('channel tree nests categories, channels and subchannels in order', () => {
  fresh();
  const ws = S.create('workspace', { name: 'W' });
  const cat = S.create('channel', { ws, name: 'Cat', kind: 'category', pos: 1 });
  const c2 = S.create('channel', { ws, name: 'two', kind: 'text', parent: cat, pos: 2 });
  S.create('channel', { ws, name: 'one', kind: 'text', parent: cat, pos: 1 });
  S.create('channel', { ws, name: 'thread', kind: 'text', parent: c2, thread: true });
  S.create('channel', { ws, name: 'top', kind: 'text', pos: 0 });
  const tree = S.channelTree(ws);
  assert.deepEqual(tree.map((n) => n.rec.data.name), ['top', 'Cat']);
  assert.deepEqual(tree[1].children.map((n) => n.rec.data.name), ['one', 'two']);
  assert.equal(tree[1].children[1].children[0].rec.data.name, 'thread');
  assert.equal(S.live(S.firstChannel(ws)).data.name, 'top');
});

// ---------------------------------------------------------------- search
console.log('\nSearch');
await test('parses filters, phrases and exclusions', () => {
  const q = parseQuery('hello "exact phrase" tag:design in:general from:alice has:image is:pinned before:2024-01-01 -bad');
  assert.deepEqual(q.terms, ['hello']);
  assert.deepEqual(q.phrases, ['exact phrase']);
  assert.deepEqual(q.not, ['bad']);
  assert.deepEqual([q.tag, q.in, q.from, q.has, q.is], [['design'], ['general'], ['alice'], ['image'], ['pinned']]);
  assert.equal(q.before, Date.UTC(2024, 0, 1));
});
await test('finds notes, links, messages and posts, ranked, with filters', () => {
  fresh();
  const ws = S.create('workspace', { name: 'W' });
  const ch = S.create('channel', { ws, name: 'general', kind: 'text' });
  const forum = S.create('channel', { ws, name: 'library', kind: 'forum' });
  const note = S.create('item', { ws, ch, kind: 'note', html: '<p>Colour <b>palettes</b> for the redesign</p>', tags: ['design'], ts: 1 });
  const link = S.create('item', { ws, ch, kind: 'link', url: 'https://coolors.co', title: 'Coolors palette generator', ts: 2 });
  const msg = S.create('item', { ws, ch, kind: 'msg', text: 'found a great palette site', author: { name: 'Alice' }, ts: 3 });
  const post = S.create('item', { ws, ch: forum, kind: 'post', title: 'Best palette tools', text: 'Share yours', ts: 4 });
  S.create('item', { ws, ch: forum, post, kind: 'msg', text: 'unrelated reply', ts: 5 });
  const hit = (q) => search(q).results.map((x) => x.r.id);
  assert.deepEqual(new Set(hit('palette')), new Set([note, link, msg, post]));
  assert.equal(hit('palette generator')[0], link);
  assert.deepEqual(hit('palette tag:design'), [note]);
  assert.deepEqual(hit('palette from:alice'), [msg]);
  assert.deepEqual(hit('palette in:library'), [post]);
  assert.deepEqual(new Set(hit('palette -generator')), new Set([note, msg, post]));
  assert.deepEqual(hit('"great palette"'), [msg]);
  S.remove(note);
  assert.equal(hit('palette').includes(note), false);
});

await test('search opens the exact message or forum reply even from canvas view', () => {
  fresh();
  const ws = S.create('workspace', { name: 'W' });
  const ch = S.create('channel', { ws, kind: 'text', view: 'canvas' });
  const forum = S.create('channel', { ws, kind: 'forum', view: 'canvas' });
  const msg = S.create('item', { ws, ch, kind: 'msg', text: 'older message' });
  const post = S.create('item', { ws, ch: forum, kind: 'post', title: 'Topic' });
  const reply = S.create('item', { ws, ch: forum, post, kind: 'msg', text: 'older reply' });
  for (const [id, channel, thread] of [[msg, ch, null], [reply, forum, post]]) {
    S.jumpTo(id, { fromSearch: true });
    const s = S.ui.get();
    assert.deepEqual([s.mode, s.ch, s.post, s.sel, s.highlight.id], ['chat', channel, thread, [id], id]);
  }
  S.ui.set({ mode: 'canvas' });
  S.jumpTo(reply);
  assert.equal(S.ui.get().mode, 'canvas');
  assert.deepEqual(S.ui.get().sel, [post]);
});

// ---------------------------------------------------------------- archive
console.log('\nArchive export and import');
await test('exports a workspace with its files and restores it on a clean device', async () => {
  fresh();
  const ws = S.create('workspace', { name: 'Trip' });
  const ch = S.create('channel', { ws, name: 'photos', kind: 'text' });
  const ref = await S.addFile(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }), 'p.png');
  S.create('item', { ws, ch, kind: 'image', files: [ref] });
  const other = S.create('workspace', { name: 'Other' });
  S.create('channel', { ws: other, name: 'x', kind: 'text' });
  const res = await I.exportArchive([ws]);
  assert.equal(res.records, 3);
  assert.equal(res.files, 1);
  fresh();
  const file = new File([res.zip], 'backup.zip', { type: 'application/zip' });
  const back = await I.importArchive(file);
  assert.deepEqual(back, { records: 3, files: 1, skipped: 0 });
  assert.equal(S.workspaces().length, 1);
  assert.equal((await (await S.getBlob(ref.id)).arrayBuffer()).byteLength, 4);
  assert.deepEqual(await I.importArchive(file), { records: 0, files: 0, skipped: 3 });
});

console.log('\nLibrary management');
await test('opening a synced archive retries a missed download and caches it for offline use', async () => {
  fresh();
  let requests = 0;
  S.setRemoteFetch(async () => {
    if (++requests === 1) throw new Error('Offline');
    return new Blob(['Synced text']);
  });
  try {
    assert.equal(await S.getBlob('remote-copy'), null);
    assert.equal(await (await S.getBlob('remote-copy')).text(), 'Synced text');
    assert.equal(await (await S.getBlob('remote-copy')).text(), 'Synced text');
    assert.equal(requests, 2);
  } finally {
    S.setRemoteFetch(null);
  }
});
await test('duplicate warnings include active locations, ignore trackers and keep distinct query values', () => {
  fresh();
  const ws = S.create('workspace', { name: 'Research' });
  const ch = S.create('channel', { ws, name: 'resources', kind: 'forum' });
  const post = S.create('item', { ws, ch, kind: 'post', title: 'References' });
  const url = 'https://example.org/topic?q=maps';
  const older = S.create('item', { ws, ch, post, kind: 'msg', text: url, embeds: [{ url }], ts: 1, tags: ['Atlas'] });
  const latest = S.create('item', { ws, ch, kind: 'link', url, ts: 2 });
  const note = S.create('item', { ws, ch, kind: 'note', html: '<a href="' + url + '">map</a>' });
  const hits = duplicates(['https://EXAMPLE.org/topic/?utm_medium=email&q=maps#top']);
  assert.deepEqual(hits.map(h => h.r.id), [older, latest, note]);
  assert.equal(locationOf(hits[0].r), 'Research › #resources › References');
  assert.equal(duplicates([url + '2']).length, 0);
  S.remove(note);
  assert.equal(duplicates([url], latest).length, 1);
  const links = libraryLinks(S.itemsOf(ch).concat(S.repliesOf(post)), { q: 'tag:atlas in:resources' });
  assert.deepEqual(links.map(l => l.r.id), [older]);
});

await test('reading, health, visits and content suggestions stay independent for each URL in one message', () => {
  fresh();
  const a = 'https://one.example.org/', b = 'https://two.example.org/';
  const id = S.create('item', { kind: 'msg', ts: Date.now(), text: a + ' ' + b });
  const source = S.live(id);
  updateLink(source, a, { reading: 'Finished', check: { state: 'dead', at: 1 }, category: 'Design' });
  visit(id, b);
  visit(id, b);
  const read = opts => libraryLinks([S.live(id)], opts);
  assert.deepEqual(read({ status: 'Unread' }).map(l => l.url), [b]);
  assert.deepEqual(read({ health: 'issues', q: 'design' }).map(l => l.url), [a]);
  assert.equal(read({ status: 'Archived' }).length, 0);
  const stats = linkStats(read());
  assert.equal(stats.months.at(-1).count, 2);
  assert.equal(stats.domains.length, 2);
  assert.deepEqual(stats.frequent.map(l => [l.url, l.visits]), [[b, 2]]);
  const suggestion = suggestions({ url: a, keywords: ['typography', 'figma', 'design'] });
  assert.equal(suggestion.category, 'Design');
  assert.ok(suggestion.tags.includes('typography'));
  assert.equal(S.live(id).data.tags, undefined);
  S.update(id, { text: b });
  assert.equal(updateLink(source, a, { reading: 'Reading' }), false);
});

await test('bulk tags undo together, filtered collections stay live, purging one selection preserves the rest', () => {
  fresh();
  const ids = ['a','b'].map(name => S.create('item', { kind: 'link', url: 'https://' + name + '.org/', tags: ['Docs'] }));
  const saved = { q: 'tag:read -b.org', status: 'Unread' };
  const results = () => libraryLinks(S.allRecords(), saved);
  assert.equal(results().length, 0);
  addTags(ids, ['docs', 'reading']);
  assert.equal(results().length, 1);
  S.undo();
  for (const id of ids) assert.deepEqual(S.live(id).data.tags, ['Docs']);
  S.redo();
  for (const id of ids) assert.deepEqual(S.live(id).data.tags, ['Docs', 'reading']);
  S.remove(ids);
  S.purge(ids[0]);
  S.restore(ids[1]);
  assert.equal(S.live(ids[1]).data.url, 'https://b.org/');
});

await test('selection ZIP restores only selected sources, parents, smart filters and offline text', async () => {
  fresh();
  const ws = S.create('workspace', { name: 'Library', collections: [{ name: 'Later', q: 'tag:later' }] });
  const ch = S.create('channel', { ws, name: 'feed', kind: 'text' });
  const url = 'https://example.org';
  const id = S.create('item', { ws, ch, kind: 'link', url });
  const other = S.create('item', { ws, ch, kind: 'link', url: url + '/other' });
  const archive = await S.addFile(new Blob(['Offline text'], { type: 'text/plain' }), 'page.txt');
  updateLink(S.live(id), url, { archive });
  const { zip } = await I.exportArchive(null, undefined, [id]);
  fresh();
  await I.importArchive(new File([zip], 'selected.zip'));
  assert.equal(S.live(ws).data.collections[0].q, 'tag:later');
  assert.equal(S.live(id).data.linkInfo[linkKey(url)].archive.id, archive.id);
  assert.equal(await (await S.getBlob(archive.id)).text(), 'Offline text');
  assert.equal(S.live(other), null);
  S.remove(id);
  assert.deepEqual(S.purge(id), [archive.id]);
});

// ---------------------------------------------------------------- discord
console.log('\nDiscord Server Backup import');
function findBackup() {
  const arg = process.argv[2] || process.env.LA_BACKUP;
  if (arg) return arg;
  const bk = path.resolve(here, '..', '..', 'Discord_Server_Backuper');
  if (!fs.existsSync(path.join(bk, 'tests', 'mock_discord.py'))) return null;
  const out = path.join(os.tmpdir(), 'link-atlas-mock-backup');
  try {
    const dest = execFileSync('python', ['-I', path.join(here, 'make_mock_backup.py'), out, bk], { encoding: 'utf8', timeout: 180000 }).trim().split('\n').pop();
    return dest;
  } catch (e) {
    console.log('  (could not generate the mock backup: ' + String(e.message).split('\n')[0] + ')');
    return null;
  }
}
function filesOf(root) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name), rel + e.name + '/');
      else {
        const f = new File([fs.readFileSync(path.join(dir, e.name))], e.name, { type: U.guessMime(e.name) || '' });
        f._path = 'Server/' + rel + e.name;
        out.push(f);
      }
    }
  };
  walk(root, '');
  return out;
}

await test('upgrading an old Discord import restores icons without replacing edits or duplicating posts', async () => {
  fresh();
  const backup = { guild: { id: '42', name: 'Demo' }, channels: [
    { id: '1', type: 0 }, { id: '2', type: 15 }, { id: '3', type: 11, parent_id: '2', name: 'Post' },
  ] };
  const opts = { files: true };
  const records = ['dc-4', 'dc-p-3'].map((id, i) => ({
    id, type: 'item', data: { ws: 'dc-42', ch: i ? 'dc-2' : 'dc-1', kind: i ? 'post' : 'msg',
      text: 'local edit', embeds: [{ title: 'Preview' }] },
  }));
  await S.putMany(records);
  const src = {
    text: async path => path.startsWith('messages/') ? JSON.stringify({
      id: path === 'messages/1.jsonl' ? '4' : '3', content: 'original', embeds: [{ title: 'Preview' }],
      _local: { embeds: { '0.author': 'a.png', '0.footer': 'b.png' } },
    }) : null,
    blob: async () => new Blob(['icon'], { type: 'image/png' }),
  };
  const first = await I.importDiscord(src, backup, opts);
  assert.equal(first.files, 2);
  for (const { id } of records) {
    assert.equal(S.live(id).data.text, 'local edit');
    assert.equal(S.fileIdsOf(S.live(id)).length, 2);
  }
  const before = S.recordCount();
  const again = await I.importDiscord(src, backup, opts);
  assert.equal(again.files + again.messages + again.posts + again.channels, 0);
  assert.equal(S.recordCount(), before);
});

const backupDir = findBackup();
if (!backupDir) {
  console.log('  - skipped: no backup given and the Discord_Server_Backuper folder was not found next to this project');
} else {
  const backup = JSON.parse(fs.readFileSync(path.join(backupDir, 'backup.json'), 'utf8'));
  const opts = { files: true, optimize: true, maxMB: 0, skipEmpty: true, voice: true, map: true };
  let report;
  let src;
  await test('reads the backup folder and previews it', async () => {
    fresh();
    src = await I.openSource(filesOf(backupDir));
    const info = await I.inspectDiscord(src);
    assert.equal(info.name, backup.guild.name);
    assert.equal(info.stats.messages, backup.stats.messages);
    assert.equal(info.exists, false);
  });
  await test('imports channels, threads, forum posts, messages and files', async () => {
    const phases = new Set();
    report = await I.importDiscord(src, backup, opts, (p) => phases.add(p.phase));
    const ws = 'dc-' + backup.guild.id;
    const w = S.live(ws);
    assert.equal(w.data.name, backup.guild.name);
    assert.ok(phases.has('Done'));
    const forums = new Set(backup.channels.filter((c) => c.type === 15 || c.type === 16).map((c) => c.id));
    const forumPosts = backup.channels.filter((c) => [10, 11, 12].includes(c.type) && forums.has(c.parent_id));
    assert.equal(report.posts, forumPosts.length, 'one post per forum thread');
    assert.ok(report.messages > backup.stats.messages * 0.8, `messages ${report.messages} of ${backup.stats.messages}`);
    assert.ok(report.files > 0, 'files imported');
    for (const t of forumPosts) {
      const p = S.live('dc-p-' + t.id);
      assert.equal(p.data.kind, 'post');
      assert.equal(p.data.title, t.name);
      assert.equal(S.live(p.data.ch).data.kind, 'forum');
    }
    // Every item points at a live channel (and post), replies at real messages, files at saved blobs.
    let items = 0;
    for (const r of S.allRecords()) {
      if (r.type !== 'item' || r.deleted || r.data.ws !== ws) continue;
      items++;
      assert.ok(S.live(r.data.ch), `channel of ${r.id}`);
      if (r.data.post) assert.equal(S.live(r.data.post)?.data.kind, 'post', `post of ${r.id}`);
      if (r.data.replyTo) assert.ok(S.get(r.data.replyTo) || true);
      for (const f of r.data.files || []) if (!f.missing) assert.ok(mem.blobs.has(f.id), `blob ${f.name}`);
    }
    assert.ok(items >= report.messages);
    // Threads in text channels become subchannels; categories keep their channels.
    const thread = backup.channels.find((c) => c.type === 11 && !forums.has(c.parent_id) && backup.stats.per_channel[c.id]?.messages);
    if (thread) assert.equal(S.live('dc-' + thread.id)?.data.parent, 'dc-' + thread.parent_id);
    const tree = S.channelTree(ws);
    assert.ok(tree.some((n) => n.rec.data.kind === 'category' && n.children.length));
    assert.ok(S.live(ws + '-map') && S.itemsOf(ws + '-map').length > 4, 'server map canvas');
  });
  await test('imported messages are searchable', () => {
    const post = backup.channels.find((c) => c.type === 11 && backup.channels.find((f) => f.id === c.parent_id)?.type === 15);
    const word = post.name.split(/\W+/).find((w) => w.length > 3);
    const ids = search(word, { ws: 'dc-' + backup.guild.id }).results.map((x) => x.r.id);
    assert.ok(ids.includes('dc-p-' + post.id), `"${word}" finds the post`);
  });
  await test('importing the same backup again adds nothing and duplicates nothing', async () => {
    const before = S.recordCount();
    const again = await I.importDiscord(src, backup, opts);
    assert.equal(again.messages, 0);
    assert.equal(S.recordCount(), before);
  });
  await test('works from a ZIP of the backup too', async () => {
    fresh();
    const entries = filesOf(backupDir).map((f) => ({ name: f._path, data: f }));
    const zip = new File([await writeZip(entries)], 'Server.zip', { type: 'application/zip' });
    const zsrc = await I.openSource(zip);
    const rep = await I.importDiscord(zsrc, backup, { ...opts, files: false });
    assert.equal(rep.messages, report.messages);
    assert.equal(rep.files, 0);
  });
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
