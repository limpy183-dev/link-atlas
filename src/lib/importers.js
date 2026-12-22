// Imports and exports:
//  - Discord Server Backup (folder or ZIP made by the Discord_Server_Backuper app) -> a full workspace
//  - Browser bookmarks (Chrome / Edge / Firefox "Export bookmarks" HTML) -> a workspace of link boards
//  - Link Atlas archives (ZIP with every record and file) for backups and moving between devices
import { readZip, readEntry, writeZip } from './zip.js';
import * as S from './store.js';
import { confirmNewLinks, duplicateKey } from './library.js';
import { idb } from './db.js';
import { embedUrl, guessMime, hashStr, optimizeImage, renameExt, snowflakeTs, uid } from './util.js';

// ---------------------------------------------------------------- sources

const findRoot = (paths) => {
  const hit = paths.filter((p) => p === 'backup.json' || p.endsWith('/backup.json')).sort((a, b) => a.length - b.length)[0];
  return hit == null ? null : hit.slice(0, -'backup.json'.length);
};

/** A readable view over a backup: a ZIP File, or the files of a picked/dropped folder. */
export async function openSource(input) {
  if (input instanceof Blob && !Array.isArray(input) && /\.zip$/i.test(input.name || '')) {
    const entries = await readZip(input);
    const root = findRoot([...entries.keys()]);
    if (root == null) throw new Error("This ZIP doesn't contain a Discord backup (no backup.json inside).");
    const blob = async (p, type) => {
      const e = entries.get(root + p);
      return e ? readEntry(input, e, type || guessMime(p)) : null;
    };
    return { name: input.name, blob, text: async (p) => (await blob(p))?.text() ?? null };
  }
  const map = new Map();
  for (const f of input) map.set(String(f._path || f.webkitRelativePath || f.name).replace(/\\/g, '/'), f);
  const root = findRoot([...map.keys()]);
  if (root == null) throw new Error("That folder isn't a Discord backup. Pick the server's folder (the one with backup.json in it).");
  const blob = async (p, type) => {
    const f = map.get(root + p);
    if (!f) return null;
    return type && f.type !== type ? new Blob([f], { type }) : f;
  };
  return { name: root.replace(/\/$/, '') || 'backup', blob, text: async (p) => (await blob(p))?.text() ?? null };
}

/** Files (with their paths) from a drag-and-drop, including whole folders. */
export async function filesFromDrop(dt) {
  const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!items.length || items.every((e) => e.isFile)) return [...(dt.files || [])];
  const out = [];
  const readDir = (dir) => new Promise((resolve) => {
    const reader = dir.createReader();
    const all = [];
    const next = () => reader.readEntries((batch) => {
      if (!batch.length) return resolve(all);
      all.push(...batch);
      next();
    }, () => resolve(all));
    next();
  });
  const walk = async (entry, path) => {
    if (entry.isFile) {
      const f = await new Promise((res) => entry.file(res, () => res(null)));
      if (f) { f._path = path + entry.name; out.push(f); }
    } else if (entry.isDirectory) {
      for (const e of await readDir(entry)) await walk(e, path + entry.name + '/');
    }
  };
  for (const e of items) await walk(e, '');
  return out;
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      await fn(items[k], k);
    }
  }));
}

const clean = (o) => JSON.parse(JSON.stringify(o));
const nextPos = () => S.workspaces().reduce((m, w) => Math.max(m, w.data.pos ?? 0), 0) + 1;

// ---------------------------------------------------------------- Discord

export async function inspectDiscord(src) {
  let backup;
  try {
    backup = JSON.parse(await src.text('backup.json'));
  } catch {
    throw new Error('backup.json could not be read.');
  }
  if (backup?.format !== 'discord-server-backup' || !backup.guild?.id) {
    throw new Error('This is not a backup made by Discord Server Backup.');
  }
  const icon = backup.assets?.icon ? await src.blob(backup.assets.icon) : null;
  const st = backup.stats || {};
  const forums = (backup.channels || []).filter((c) => c.type === 15 || c.type === 16).map((c) => c.id);
  const posts = (backup.channels || []).filter((c) => [10, 11, 12].includes(c.type) && forums.includes(c.parent_id)).length;
  return {
    backup,
    name: backup.guild.name,
    icon: icon ? URL.createObjectURL(icon) : null,
    stats: { messages: st.messages || 0, channels: st.channels || 0, threads: (st.threads || 0) - posts, posts, files: st.files || 0, bytes: st.bytes || 0 },
    exists: !!S.live('dc-' + backup.guild.id),
    updated: backup.updated_at,
  };
}

const SYSTEM_TEXT = {
  1: 'added someone to the group.', 2: 'removed someone from the group.', 3: 'started a call.', 4: 'changed the channel name.',
  5: 'changed the channel icon.', 6: 'pinned a message to this channel.', 7: 'joined the server.', 8: 'boosted the server!',
  9: 'boosted the server! It reached level 1.', 10: 'boosted the server! It reached level 2.', 11: 'boosted the server! It reached level 3.',
  12: 'added a channel follower.', 18: 'started a thread.', 24: 'AutoMod action.', 46: 'poll results.',
};

/**
 * Import a Discord Server Backup into a workspace (ids are derived from Discord ids, so importing a newer
 * backup of the same server only adds what's new).
 * @param {{files:boolean, optimize:boolean, maxMB:number, skipEmpty:boolean, voice:boolean, map:boolean}} opts
 */
export async function importDiscord(src, backup, opts, onProgress = () => {}) {
  const g = backup.guild;
  const ws = 'dc-' + g.id;
  const report = { messages: 0, posts: 0, channels: 0, files: 0, bytes: 0, skippedFiles: 0, missing: 0 };
  const total = backup.stats?.messages || 1;
  let done = 0;
  const progress = (phase) => onProgress({ phase, done, total, files: report.files, bytes: report.bytes });

  progress('Reading the backup');
  const readJson = async (p, fallback) => {
    try { return JSON.parse((await src.text(p)) || 'null') ?? fallback; } catch { return fallback; }
  };
  const users = await readJson('users.json', {});
  const members = await readJson('members.json', []);
  const nicks = {};
  for (const m of Array.isArray(members) ? members : []) if (m?.user?.id && m.nick) nicks[m.user.id] = m.nick;
  const existingBlobs = new Set(await idb.keys('blobs'));

  // ---- files (deduplicated by path, id derived from the path)
  const refs = new Map();
  const fileFor = (path, name, meta = {}) => {
    if (!path) return Promise.resolve(null);
    if (refs.has(path)) return refs.get(path);
    const p = (async () => {
      const id = 'f' + hashStr(g.id + '/' + path);
      let fileName = name || path.split('/').pop();
      let type = meta.type || guessMime(fileName) || guessMime(path) || 'application/octet-stream';
      const base = { id, name: fileName, size: meta.size, type };
      if (meta.w && meta.h) Object.assign(base, { w: meta.w, h: meta.h });
      if (existingBlobs.has(id)) {
        const row = await idb.get('blobs', id);
        if (row?.blob) {
          if (row.blob.type === 'image/webp' && type !== 'image/webp') { base.name = renameExt(fileName, 'webp'); base.type = 'image/webp'; }
          return { ...base, size: row.blob.size };
        }
      }
      if (!opts.files) return { ...base, missing: 'not imported' };
      if (opts.maxMB && meta.size > opts.maxMB * 1048576) { report.skippedFiles++; return { ...base, missing: 'too large' }; }
      let blob = await src.blob(path, type).catch(() => null);
      if (!blob) { report.missing++; return { ...base, missing: 'not in backup' }; }
      if (opts.optimize && type.startsWith('image/')) {
        const o = await optimizeImage(blob);
        if (o !== blob) {
          blob = o;
          fileName = renameExt(fileName, 'webp');
          type = 'image/webp';
          Object.assign(base, { name: fileName, type, w: o.w, h: o.h });
        }
      }
      if (opts.maxMB && blob.size > opts.maxMB * 1048576) { report.skippedFiles++; return { ...base, size: blob.size, missing: 'too large' }; }
      const ref = await S.addFile(blob, fileName, { id, w: base.w, h: base.h });
      report.files++;
      report.bytes += blob.size;
      if (report.files % 10 === 0) progress('Saving files');
      return ref;
    })();
    refs.set(path, p);
    return p;
  };
  const okRef = (r) => (r && !r.missing ? r : null);
  const ext = (o) => (o?.url && /^https?:/.test(o.url) && !/discordapp\.(com|net)|discord\.com/.test(o.url) ? { url: o.url, w: o.width, h: o.height } : undefined);

  // ---- workspace
  const iconRef = okRef(await fileFor(backup.assets?.icon, 'server-icon.png'));
  const emojis = {};
  for (const [id, path] of Object.entries(backup.assets?.emojis || {})) {
    const r = okRef(await fileFor(path, `emoji-${id}.png`));
    if (r) emojis[id] = r.id;
  }
  const people = {};
  for (const [id, u] of Object.entries(users || {})) people[id] = nicks[id] || u.global_name || u.username || 'Unknown';
  const roles = Object.fromEntries((backup.roles || []).map((r) => [r.id, r.name]));
  const old = S.get(ws);
  await S.putMany([{
    id: ws, type: 'workspace',
    data: clean({
      ...(old && !old.deleted ? old.data : { pos: nextPos(), color: '#5865f2' }),
      name: g.name,
      iconFile: iconRef || old?.data.iconFile || null,
      people: { ...(old?.data.people || {}), ...people },
      roles: { ...(old?.data.roles || {}), ...roles },
      emojis: { ...(old?.data.emojis || {}), ...emojis },
      source: { type: 'discord', guild: g.id, importedAt: Date.now(), backupUpdated: backup.updated_at },
    }),
  }], { overwrite: true });

  // ---- channels
  progress('Building channels');
  const chans = backup.channels || [];
  const byId = new Map(chans.map((c) => [c.id, c]));
  const isThread = (c) => [10, 11, 12].includes(c.type);
  const isForum = (c) => c && (c.type === 15 || c.type === 16);
  const counts = backup.stats?.per_channel || {};
  const threadParents = new Set(chans.filter(isThread).map((t) => t.parent_id));
  const channelRecs = [];
  const targets = [];
  const voiceType = (c) => c.type === 2 || c.type === 13;
  const chRec = (c, kind, parent, extra = {}) => ({
    id: 'dc-' + c.id, type: 'channel',
    data: clean({ ws, parent, name: c.name || 'channel', kind, pos: (parent || c.type === 4 ? 0 : -10000) + (c.position ?? 0) + (voiceType(c) ? 500 : 0), discord: c.id, ...extra }),
  });
  for (const c of chans) {
    if (isThread(c)) continue;
    const parent = c.parent_id && byId.has(c.parent_id) ? 'dc-' + c.parent_id : null;
    if (c.type === 4) { channelRecs.push(chRec(c, 'category', null)); continue; }
    if (isForum(c)) {
      channelRecs.push(chRec(c, 'forum', parent, { topic: c.topic || undefined, tags: (c.available_tags || []).map((t) => clean({ id: t.id, name: t.name, emoji: t.emoji_name || undefined })) }));
      continue;
    }
    const n = counts[c.id]?.messages;
    if (voiceType(c) && !opts.voice) continue;
    if (opts.skipEmpty && n === 0 && !threadParents.has(c.id)) continue;
    channelRecs.push(chRec(c, 'text', parent, { topic: c.topic || undefined, voice: voiceType(c) || undefined, nsfw: c.nsfw || undefined }));
    targets.push({ file: c.id, ch: 'dc-' + c.id });
  }
  const kept = new Set(channelRecs.map((r) => r.id));
  for (const t of chans.filter(isThread)) {
    const parent = byId.get(t.parent_id);
    if (!parent) continue;
    if (isForum(parent)) {
      targets.push({ file: t.id, ch: 'dc-' + parent.id, post: 'dc-p-' + t.id, thread: t, forum: parent });
    } else if (kept.has('dc-' + parent.id)) {
      channelRecs.push({
        id: 'dc-' + t.id, type: 'channel',
        data: clean({ ws, parent: 'dc-' + parent.id, name: t.name || 'thread', kind: 'text', thread: true, pos: snowflakeTs(t.id) / 1e13, archived: t.thread_metadata?.archived || undefined, discord: t.id }),
      });
      targets.push({ file: t.id, ch: 'dc-' + t.id });
    }
  }
  // Drop categories that ended up empty.
  const usedParents = new Set(channelRecs.map((r) => r.data.parent).filter(Boolean));
  const finalChannels = channelRecs.filter((r) => r.data.kind !== 'category' || usedParents.has(r.id));
  report.channels = finalChannels.filter((r) => r.data.kind !== 'category' && !S.get(r.id)).length;
  await S.putMany(finalChannels);

  // ---- messages
  const convert = async (m, where) => {
    const L = m._local || {};
    const a = m.author || {};
    const files = [];
    for (const att of m.attachments || []) {
      const path = L.attachments?.[att.id];
      const ref = path
        ? await fileFor(path, att.filename, { size: att.size, type: att.content_type, w: att.width, h: att.height })
        : { id: 'f' + hashStr(g.id + '/missing/' + att.id), name: att.filename, size: att.size, type: att.content_type || guessMime(att.filename), missing: 'not in backup' };
      if (ref) files.push(ref);
    }
    for (const [sid, path] of Object.entries(L.stickers || {})) {
      const st = (m.sticker_items || []).find((s) => s.id === sid);
      const ref = okRef(await fileFor(path, `${st?.name || 'sticker'}.png`));
      if (ref) files.push({ ...ref, sticker: 1 });
    }
    let text = m.content || '';
    const snaps = m.message_snapshots || [];
    for (let i = 0; i < snaps.length; i++) {
      const sm = snaps[i]?.message || {};
      if (sm.content) text += (text ? '\n' : '') + '> ↪ *Forwarded*\n> ' + sm.content.split('\n').join('\n> ');
      for (const att of sm.attachments || []) {
        const path = L.snapshots?.[i]?.[att.id];
        const ref = path && (await fileFor(path, att.filename, { size: att.size, type: att.content_type, w: att.width, h: att.height }));
        if (ref) files.push(ref);
      }
    }
    const embeds = [];
    for (let i = 0; i < (m.embeds || []).length; i++) {
      const e = m.embeds[i];
      const media = async (key, obj) => okRef(await fileFor(L.embeds?.[`${i}.${key}`], null, { type: obj?.content_type, w: obj?.width, h: obj?.height }));
      const authorIcon = await media('author', e.author);
      const footerIcon = await media('footer', e.footer);
      const thumb = (await media('thumbnail', e.thumbnail)) || ext(e.thumbnail);
      const image = (await media('image', e.image)) || ext(e.image);
      const video = e.type === 'gifv' ? await media('video', e.video) : null;
      embeds.push(clean({
        type: e.type, url: e.url, title: e.title, desc: e.description, site: e.provider?.name, author: e.author?.name,
        color: typeof e.color === 'number' ? '#' + e.color.toString(16).padStart(6, '0') : undefined,
        thumb, image, video: video || undefined,
        embed: (e.video?.url && embedUrl(e.video.url)) || (e.type === 'video' && e.url && embedUrl(e.url)) || undefined,
        fields: e.fields?.length ? e.fields.map((f) => ({ name: f.name, value: f.value })) : undefined,
        footer: e.footer?.text, authorIcon: authorIcon || undefined, footerIcon: footerIcon || undefined,
      }));
    }
    const avatar = okRef(await fileFor(L.avatar, `avatar-${a.id}.png`));
    const sys = m.type in SYSTEM_TEXT ? SYSTEM_TEXT[m.type] : null;
    const iuser = m.interaction?.user || m.interaction_metadata?.user;
    return clean({
      ws, ch: where.ch, post: where.post, kind: 'msg',
      ts: Date.parse(m.timestamp) || snowflakeTs(m.id),
      text, files: files.length ? files : undefined, embeds: embeds.length ? embeds : undefined,
      author: { id: a.id, name: nicks[a.id] || a.global_name || a.username || 'Unknown', avatar: avatar ? { id: avatar.id } : undefined, bot: a.bot || undefined },
      replyTo: m.message_reference?.message_id && m.type === 19 ? 'dc-' + m.message_reference.message_id : undefined,
      edited: m.edited_timestamp ? Date.parse(m.edited_timestamp) : undefined,
      pinned: m.pinned || undefined,
      reactions: m.reactions?.length ? m.reactions.map((r) => ({ e: r.emoji?.id ? { id: emojis[r.emoji.id] || null, name: r.emoji.name } : r.emoji?.name, n: r.count })) : undefined,
      system: sys ? (m.type === 18 && m.content ? `started a thread: ${m.content}` : sys) : undefined,
      cmd: m.interaction?.name ? { name: m.interaction.name, user: iuser?.global_name || iuser?.username } : undefined,
    });
  };

  // Older imports omitted embed icons. Fill only those gaps, preserving local edits and deletions.
  const restoreIcons = async (id, m) => {
    const rec = S.live(id);
    const paths = m?._local?.embeds;
    if (!opts.files || !paths || rec?.data.ws !== ws || !rec.data.embeds?.length) return;
    const embeds = rec.data.embeds.slice();
    let changed = false;
    for (const [i, e] of embeds.entries()) {
      const source = m.embeds?.[i];
      if (!source || source.url !== e.url || source.title !== e.title) continue;
      for (const key of ['author', 'footer']) {
        const path = paths[`${i}.${key}`];
        const field = key + 'Icon';
        if (!path || e[field]) continue;
        const icon = okRef(await fileFor(path));
        if (icon) {
          embeds[i] = { ...embeds[i], [field]: icon };
          changed = true;
        }
      }
    }
    if (changed && S.live(id) === rec) {
      await S.putMany([{ id, type: rec.type, data: { ...rec.data, embeds } }], { overwrite: true });
    }
  };
  const tagName = (forum, id) => (forum.available_tags || []).find((t) => t.id === id)?.name;
  let batch = [];
  const flushBatch = async () => {
    if (batch.length) await S.putMany(batch);
    batch = [];
  };
  for (const t of targets) {
    progress('Importing messages');
    const raw = await src.text(`messages/${t.file}.jsonl`).catch(() => null);
    const msgs = [];
    for (const line of (raw || '').split('\n')) {
      if (!line.trim()) continue;
      try { msgs.push(JSON.parse(line)); } catch { /* a half-written line from an interrupted backup */ }
    }
    msgs.sort((x, y) => (Date.parse(x.timestamp) || 0) - (Date.parse(y.timestamp) || 0));
    let starter = null;
    if (t.post) {
      starter = msgs.find((m) => m.id === t.thread.id) || msgs.find((m) => m.type !== 21 && m.type !== 18) || null;
    }
    const out = new Array(msgs.length);
    await pool(msgs, 4, async (m, i) => {
      if (m === starter || m.type === 21) { done++; return; }
      if (S.get('dc-' + m.id)) {
        await restoreIcons('dc-' + m.id, m);
        done++;
        return;
      }
      out[i] = { id: 'dc-' + m.id, type: 'item', data: await convert(m, t) };
      done++;
      if (done % 50 === 0) progress('Importing messages');
    });
    for (const r of out) if (r) batch.push(r);
    report.messages += out.filter(Boolean).length;
    if (t.post && S.get(t.post)) {
      await restoreIcons(t.post, starter);
    } else if (t.post) {
      const th = t.thread;
      const body = starter ? await convert(starter, { ch: t.ch }) : { ws, ch: t.ch, kind: 'msg' };
      const firstImage = (body.files || []).find((f) => f.type?.startsWith('image/') && !f.missing) ||
        (body.embeds || []).map((e) => e.image || e.thumb).find(Boolean);
      const last = msgs[msgs.length - 1];
      batch.push({
        id: t.post, type: 'item',
        data: clean({
          ...body, kind: 'post', post: undefined, title: th.name || 'Untitled post',
          ts: Date.parse(th.thread_metadata?.create_timestamp) || snowflakeTs(th.id),
          lastTs: last ? Date.parse(last.timestamp) : undefined,
          tags: (th.applied_tags || []).map((id) => tagName(t.forum, id)).filter(Boolean),
          thumb: firstImage || undefined,
          pinned: th.flags & 2 ? true : undefined,
          archived: th.thread_metadata?.archived || undefined,
          replies: Math.max(0, msgs.length - (starter ? 1 : 0)),
        }),
      });
      report.posts++;
    }
    if (batch.length >= 400) await flushBatch();
  }
  await flushBatch();

  if (opts.map) await buildServerMap(ws, finalChannels, counts);
  progress('Done');
  return report;
}

/** A canvas that maps the server: one card per channel, grouped under its category, joined by arrows. */
async function buildServerMap(ws, channels, counts) {
  const id = ws + '-map';
  if (S.get(id)) return;
  const recs = [{ id, type: 'channel', data: { ws, parent: null, name: 'server-map', emoji: '🗺️', kind: 'text', pos: -20000, topic: 'A visual overview of this server. Generated on import.' } }];
  const cats = channels.filter((c) => c.data.kind === 'category').sort((a, b) => a.data.pos - b.data.pos);
  const top = channels.filter((c) => c.data.kind !== 'category' && !c.data.parent).sort((a, b) => a.data.pos - b.data.pos);
  const groups = [...(top.length ? [{ cat: null, list: top }] : []), ...cats.map((cat) => ({
    cat, list: channels.filter((c) => c.data.parent === cat.id && c.data.kind !== 'category').sort((a, b) => a.data.pos - b.data.pos),
  }))];
  const colW = 300, rowH = 96;
  const palette = ['#bfdbfe', '#ddd6fe', '#bbf7d0', '#fde68a', '#fbcfe8', '#99f6e4', '#fed7aa'];
  groups.forEach((g, gi) => {
    const x = gi * (colW + 90);
    const head = `${id}-h${gi}`;
    recs.push({ id: head, type: 'item', data: { ws, ch: id, kind: 'note', ts: Date.now(), color: palette[gi % palette.length], pos: { x, y: 0, w: colW, h: 76 },
      html: `<h2>${escapeText(g.cat ? g.cat.data.name : 'Channels')}</h2><p>${g.list.length} channel${g.list.length === 1 ? '' : 's'}</p>` } });
    g.list.forEach((c, i) => {
      const n = counts[c.data.discord]?.messages;
      const icon = c.data.kind === 'forum' ? '🗂️' : c.data.thread ? '🧵' : c.data.voice ? '🔊' : '#';
      const card = `${id}-c${c.id}`;
      recs.push({ id: card, type: 'item', data: { ws, ch: id, kind: 'note', ts: Date.now(), pos: { x: x + 24, y: 130 + i * rowH, w: colW - 24, h: 70 },
        html: `<p><strong>${icon} ${escapeText(c.data.name)}</strong></p><p style="color:#6b7280">${c.data.kind === 'forum' ? 'Forum' : n != null ? `${n.toLocaleString()} messages` : 'Thread'}</p>`, link: c.id } });
      recs.push({ id: `${card}-e`, type: 'item', data: { ws, ch: id, kind: 'edge', from: head, to: card, color: '#a1a1aa', arrow: 'end', curve: 'elbow' } });
    });
  });
  await S.putMany(recs);
}

const escapeText = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------------------------------------------------------------- bookmarks

export async function importBookmarks(file) {
  const doc = new DOMParser().parseFromString(await file.text(), 'text/html');
  const root = doc.querySelector('dl');
  if (!root) throw new Error("That file doesn't look like an exported bookmarks file.");
  const ws = uid();
  const recs = [{ id: ws, type: 'workspace', data: { name: 'Bookmarks', icon: '🔖', color: '#f59e0b', pos: nextPos(), source: { type: 'bookmarks', importedAt: Date.now() } } }];
  let links = 0;
  let pos = 0;
  let unsorted = null;
  const walk = (dl, parent) => {
    for (const dt of dl.children) {
      if (dt.tagName !== 'DT') continue;
      const h3 = dt.querySelector(':scope > h3');
      const a = dt.querySelector(':scope > a');
      if (h3) {
        const ch = uid();
        recs.push({ id: ch, type: 'channel', data: { ws, parent, name: h3.textContent.trim().slice(0, 100) || 'Folder', kind: 'text', emoji: '📁', pos: pos++ } });
        const sub = dt.querySelector(':scope > dl');
        if (sub) walk(sub, ch);
      } else if (a && /^https?:/i.test(a.getAttribute('href') || '')) {
        let ch = parent;
        if (!ch) {
          if (!unsorted) {
            unsorted = uid();
            recs.push({ id: unsorted, type: 'channel', data: { ws, parent: null, name: 'Unsorted', kind: 'text', emoji: '🔗', pos: -1 } });
          }
          ch = unsorted;
        }
        const added = parseInt(a.getAttribute('add_date') || '0', 10);
        const icon = a.getAttribute('icon');
        recs.push({ id: uid(), type: 'item', data: clean({
          ws, ch, kind: 'link', url: a.getAttribute('href'), title: a.textContent.trim() || a.getAttribute('href'),
          icon: icon && icon.length < 8000 ? icon : undefined, ts: added ? added * 1000 : Date.now(), tags: [],
        }) });
        links++;
      }
    }
  };
  walk(root, null);
  if (!links) throw new Error('No bookmarks were found in that file.');
  const urls = recs.filter(r => r.type === 'item').map(r => r.data.url);
  if (!confirmNewLinks(urls)) return null;
  const repeats = urls.length - new Set(urls.map(duplicateKey)).size;
  if (repeats && !window.confirm(`This file contains ${repeats} repeated bookmarks. Import all folders and copies?`)) return null;
  await S.putMany(recs);
  return { ws, links, folders: recs.filter((r) => r.type === 'channel').length };
}

// ---------------------------------------------------------------- Link Atlas archives

// A selection archive needs its channel hierarchy and any enclosing thread to restore cleanly.
export function selectionIds(ids) {
  const keep = new Set(ids);
  for (const id of ids) {
    const r = S.live(id);
    if (r?.data.kind === 'post') for (const reply of S.repliesOf(id)) keep.add(reply.id);
  }
  for (const id of keep) {
    const r = S.live(id);
    if (!r) continue;
    for (const parent of [r.data.ws, r.data.ch, r.data.parent, r.data.post]) if (parent) keep.add(parent);
  }
  for (const edge of S.allRecords()) {
    if (!edge.deleted && edge.data.kind === 'edge' && keep.has(edge.data.from) && keep.has(edge.data.to)) keep.add(edge.id);
  }
  return keep;
}

export async function exportArchive(wsIds, onProgress = () => {}, selected = null) {
  const selection = selected && selectionIds(selected);
  const keep = (r) => !wsIds || (r.type === 'workspace' ? wsIds.includes(r.id) : wsIds.includes(r.data.ws));
  const records = [...S.allRecords()].filter((r) => !r.deleted && keep(r) && (!selection || selection.has(r.id))).map((r) => ({ id: r.id, type: r.type, data: r.data, updated_at: r.updated_at }));
  const fileIds = [...new Set(records.flatMap((r) => S.fileIdsOf(r)))];
  const entries = [{ name: 'link-atlas.json', data: JSON.stringify({ format: 'link-atlas', version: 1, exported: Date.now(), records }) }];
  let missing = 0;
  for (let i = 0; i < fileIds.length; i++) {
    const blob = await S.getBlob(fileIds[i]);
    if (blob) entries.push({ name: 'files/' + fileIds[i], data: blob });
    else missing++;
    onProgress({ phase: 'Collecting files', done: i + 1, total: fileIds.length });
  }
  onProgress({ phase: 'Packing', done: 0, total: entries.length });
  const zip = await writeZip(entries, (done, total) => onProgress({ phase: 'Packing', done, total }));
  return { zip, records: records.length, files: fileIds.length - missing, missing };
}

export async function importArchive(file, onProgress = () => {}) {
  let json;
  let entries = null;
  if (/\.zip$/i.test(file.name) || /zip/.test(file.type)) {
    entries = await readZip(file);
    const e = entries.get('link-atlas.json');
    if (!e) throw new Error('This ZIP is not a Link Atlas export (no link-atlas.json inside).');
    json = JSON.parse(await (await readEntry(file, e)).text());
  } else {
    json = JSON.parse(await file.text());
  }
  if (json?.format !== 'link-atlas' || !Array.isArray(json.records)) throw new Error('This file is not a Link Atlas export.');
  const meta = new Map();
  for (const r of json.records) {
    for (const f of r.data?.files || []) if (f?.id) meta.set(f.id, f);
    for (const info of Object.values(r.data?.linkInfo || {})) if (info.archive?.id) meta.set(info.archive.id, info.archive);
  }
  let files = 0;
  if (entries) {
    const list = [...entries.values()].filter((e) => e.name.startsWith('files/'));
    for (let i = 0; i < list.length; i++) {
      const id = list[i].name.slice(6);
      if (!(await S.hasLocalFile(id))) {
        const m = meta.get(id);
        const blob = await readEntry(file, list[i], m?.type || '');
        await S.addFile(blob, m?.name || id, { id, w: m?.w, h: m?.h });
        files++;
      }
      onProgress({ phase: 'Restoring files', done: i + 1, total: list.length });
    }
  }
  const valid = json.records.filter((r) => r && typeof r.id === 'string' && ['workspace', 'channel', 'item'].includes(r.type) && r.data);
  const added = await S.putMany(valid.map((r) => ({ id: r.id, type: r.type, data: r.data })));
  return { records: added, files, skipped: valid.length - added };
}
