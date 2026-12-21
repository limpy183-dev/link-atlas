// The "Welcome" workspace a new visitor starts with. Fixed ids, so it never duplicates across devices.
import * as S from './store.js';

export async function seedWelcome() {
  const now = Date.now();
  const ws = 'welcome';
  const t = (min) => now - min * 60000;
  const note = (id, ch, x, y, w, html, extra = {}) => ({ id, type: 'item', data: { ws, ch, kind: 'note', ts: t(60), html, pos: { x, y, w }, tags: [], ...extra } });
  const link = (id, ch, x, y, url, title, desc, site, extra = {}) => ({
    id, type: 'item', data: { ws, ch, kind: 'link', ts: t(50), url, title, desc, site, layout: 'card', pos: { x, y, w: 300 }, tags: [], ...extra },
  });
  const edge = (id, ch, from, to, extra = {}) => ({ id, type: 'item', data: { ws, ch, kind: 'edge', from, to, arrow: 'end', curve: 'curved', ...extra } });
  const msg = (id, ch, min, text, extra = {}) => ({ id, type: 'item', data: { ws, ch, kind: 'msg', ts: t(min), text, tags: [], ...extra } });

  const start = 'welcome-start', saves = 'welcome-saves', res = 'welcome-resources', ideas = 'welcome-ideas';
  await S.putMany([
    { id: ws, type: 'workspace', data: { name: 'Welcome to Link Atlas', icon: '✨', color: '#5b5bf0', pos: 0 } },
    { id: 'welcome-cat', type: 'channel', data: { ws, parent: null, name: 'Getting started', kind: 'category', pos: 0 } },
    { id: start, type: 'channel', data: { ws, parent: 'welcome-cat', name: 'start-here', emoji: '👋', kind: 'text', pos: 0, topic: 'A tour of Link Atlas. Drag things around!' } },
    { id: saves, type: 'channel', data: { ws, parent: 'welcome-cat', name: 'quick-saves', emoji: '💬', kind: 'text', pos: 1, view: 'chat', topic: 'Drop links, images and notes here like a chat.' } },
    { id: ideas, type: 'channel', data: { ws, parent: saves, name: 'ideas', kind: 'text', pos: 0, thread: true, view: 'chat' } },
    {
      id: res, type: 'channel',
      data: {
        ws, parent: 'welcome-cat', name: 'resources', emoji: '📚', kind: 'forum', pos: 2, topic: 'One post per resource, with a thumbnail and tags.',
        tags: [{ id: 't1', name: 'Tools', emoji: '🛠️' }, { id: 't2', name: 'Reading', emoji: '📖' }, { id: 't3', name: 'Design', emoji: '🎨' }],
      },
    },

    note('welcome-n1', start, 0, 0, 420,
      '<h1>Welcome to Link Atlas ✨</h1><p>Your links, notes, images and files on one <b>zoomable canvas</b>, or as a <b>chat</b>, or as a <b>forum</b>. Same data, two ways to see it.</p>',
      { color: '#ddd6fe', style: { font: 'display' } }),
    note('welcome-n2', start, 0, 250, 300,
      '<h3>🖐 Canvas mode</h3><ul><li>Drag cards, resize from the corner</li><li><b>Double-click</b> empty space for a note</li><li>Drag from a card\'s ● handle to connect it</li><li>Shift-drag to select many</li><li>Scroll to pan, <b>Ctrl + scroll</b> to zoom</li></ul>',
      { color: '#fde68a' }),
    note('welcome-n3', start, 340, 250, 300,
      '<h3>💬 Chat mode</h3><p>Switch with the toggle at the top. Paste a link and it becomes a preview. Paste or drop images and files. Everything you send also appears here on the canvas.</p>',
      { color: '#bfdbfe' }),
    note('welcome-n4', start, 680, 250, 300,
      '<h3>🔎 Search everything</h3><p>Press <b>Ctrl K</b>. Try <code>has:link</code>, <code>in:resources</code>, <code>tag:design</code> or <code>before:2025-01-01</code>.</p>',
      { color: '#bbf7d0' }),
    note('welcome-n5', start, 340, 520, 300,
      '<h3>☁️ Cloud sync &amp; archive</h3><p>Sign in (bottom-left) to keep everything in the cloud and on all your devices: files too. It all works offline as well.</p>',
      { color: '#fbcfe8' }),
    note('welcome-n6', start, 680, 520, 300,
      '<h3>🗃️ Import a Discord server</h3><p>Use <b>+ → Import Discord backup</b> and pick a folder or ZIP made by Discord Server Backup. Channels, threads, forum posts, messages and files are rebuilt here.</p>',
      { color: '#99f6e4' }),
    link('welcome-l1', start, 1040, 0, 'https://developer.mozilla.org/', 'MDN Web Docs', 'Resources for developers, by developers.', 'MDN', { tags: ['reference'] }),
    link('welcome-l2', start, 1040, 260, 'https://en.wikipedia.org/wiki/Atlas_(cartography)', 'Atlas (cartography)', 'An atlas is a collection of maps; it is typically a bundle of maps of Earth or of a continent or region of Earth.', 'Wikipedia', { tags: ['reading'] }),
    note('welcome-n7', start, 0, 520, 300,
      '<p style="font-size:22px">✍️ <span style="font-family:Caveat, cursive">Notes can use fonts, colours, headings, lists, checklists and alignment.</span></p><ul class="checklist"><li class="done">Open the canvas</li><li>Make your first note</li><li>Connect two cards</li></ul>'),
    edge('welcome-e1', start, 'welcome-n1', 'welcome-n2'),
    edge('welcome-e2', start, 'welcome-n1', 'welcome-n3'),
    edge('welcome-e3', start, 'welcome-n1', 'welcome-n4'),
    edge('welcome-e4', start, 'welcome-n3', 'welcome-n5', { label: 'syncs', style: 'dashed' }),
    edge('welcome-e5', start, 'welcome-n4', 'welcome-l1', { color: '#22c55e' }),

    msg('welcome-m1', saves, 240, 'Hey! This channel works like a chat. **Bold**, *italic*, __underline__, ~~strike~~, `code` and ||spoilers|| all work.'),
    msg('welcome-m2', saves, 230, 'Links turn into previews:\nhttps://github.com', {
      embeds: [{ url: 'https://github.com', title: 'GitHub', desc: 'GitHub is where people build software.', site: 'GitHub', color: '#24292f' }],
    }),
    msg('welcome-m3', saves, 220, '> Quotes, lists and headings too\n- Paste an image to save it\n- Drop a whole file to archive it\n- Hover a message to pin, reply, tag or edit it', { pinned: true }),
    msg('welcome-m4', ideas, 200, 'This is a **subchannel**. Any channel can have them: right-click a channel → *Add subchannel*.'),

    {
      id: 'welcome-p1', type: 'item',
      data: {
        ws, ch: res, kind: 'post', ts: t(400), lastTs: t(100), title: 'Realtime Colors: try palettes on a real site', tags: ['Design', 'Tools'],
        text: 'Pick colours and see them applied to a real website instantly.\n\nhttps://realtimecolors.com/',
        embeds: [{ url: 'https://realtimecolors.com/', title: 'Realtime Colors', desc: 'Visualize your color palettes on a real website.', site: 'Realtime Colors', thumb: { url: 'https://www.realtimecolors.com/preview.png' } }],
        thumb: { url: 'https://www.realtimecolors.com/preview.png' },
      },
    },
    {
      id: 'welcome-p2', type: 'item',
      data: {
        ws, ch: res, kind: 'post', ts: t(300), title: 'How forum posts work', tags: ['Reading'],
        text: 'Each post has a **title**, a body, **tags**, an optional **thumbnail** (shown on the right in the list) and an optional **cover image** (shown big in gallery view and at the top of the post).\n\nReplies go underneath, like a thread.',
      },
    },
    msg('welcome-r1', res, 120, 'Replies live inside the post, like a Discord thread. 🧵', { post: 'welcome-p2' }),
  // Oldest possible timestamp: if this account already has (or deleted) the welcome workspace, the cloud copy wins.
  ].map((r) => ({ ...r, updated_at: 1 })));
}
