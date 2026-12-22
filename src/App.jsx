import { useEffect, useState } from 'react';
import * as S from './lib/store.js';
import * as A from './lib/actions.js';
import { importArchive, filesFromDrop } from './lib/importers.js';
import { visit } from './lib/library.js';
import { readZip } from './lib/zip.js';
import { ACCENTS, findUrls, fmtNum, isUrl, modKey } from './lib/util.js';
import Sidebar from './components/Sidebar.jsx';
import Canvas from './components/Canvas.jsx';
import Chat from './components/Chat.jsx';
import Forum from './components/Forum.jsx';
import Inspector from './components/Inspector.jsx';
import Library from './components/Library.jsx';
import SearchPalette from './components/Search.jsx';
import ModalHost from './components/Modals.jsx';
import { Icon, Lightbox, MenuLayer, Seg, Toasts, WsIcon } from './components/ui.jsx';

const isTyping = (e) => e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));

function trackVisit(e) {
  if (e.button > 1) return;
  const anchor = e.target.closest('a[target="_blank"]');
  if (anchor) visit(anchor.closest('[data-id]')?.dataset.id, anchor.href);
}

function useAppearance() {
  const theme = S.useStore(S.ui, (s) => s.theme);
  const accent = S.useStore(S.ui, (s) => s.accent);
  const motion = S.useStore(S.ui, (s) => s.motion);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const t = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = t;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#121218' : '#f4f4f7');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    const [a, b] = ACCENTS[accent] || ACCENTS.indigo;
    document.documentElement.style.setProperty('--accent', a);
    document.documentElement.style.setProperty('--accent-2', b);
  }, [accent]);
  useEffect(() => { document.documentElement.classList.toggle('no-motion', !motion); }, [motion]);
}

// ---------------------------------------------------------------- workspace rail

function Rail() {
  S.useData();
  const ws = S.useStore(S.ui, (s) => s.ws);
  const theme = S.useStore(S.ui, (s) => s.theme);
  const [tip, setTip] = useState(null);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const list = S.workspaces();
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  const showTip = (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el) return setTip(null);
    const r = el.getBoundingClientRect();
    setTip({ text: el.dataset.tip, x: r.right + 14, y: r.top + r.height / 2 });
  };
  const reorder = (id, target) => {
    const ids = list.map((w) => w.id).filter((x) => x !== id);
    ids.splice(ids.indexOf(target), 0, id);
    S.transact(() => ids.forEach((x, i) => S.get(x).data.pos !== i && S.update(x, { pos: i })));
  };
  const wsMenu = (e, w) => S.openMenu(e, [
    { label: 'Open', icon: 'arrowRight', onClick: () => S.openWorkspace(w.id) },
    { label: 'Workspace settings', icon: 'settings', onClick: () => S.openModal('workspace', { id: w.id }) },
    { label: 'New channel', icon: 'hash', onClick: () => S.openModal('channel', { ws: w.id }) },
    'sep',
    { label: 'Delete workspace', icon: 'trash', danger: true, onClick: () => S.openModal('confirm', {
      title: `Delete “${w.data.name}”?`, danger: true, confirm: 'Delete workspace',
      text: 'The workspace and everything in it go to the Trash (Library → Trash). You can restore it from there.',
      onConfirm: () => S.remove(w.id),
    }) },
  ]);
  const addMenu = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    S.openMenu({ clientX: r.right + 10, clientY: r.top, preventDefault() {}, stopPropagation() {} }, [
      { label: 'New workspace', icon: 'plus', onClick: () => S.openModal('workspace') },
      { label: 'Import Discord backup', icon: 'server', onClick: () => S.openModal('discord') },
      { label: 'Import bookmarks or archive', icon: 'upload', onClick: () => S.openModal('settings', { tab: 'data' }) },
    ]);
  };
  return (
    <nav className="rail" onPointerOver={showTip} onPointerLeave={() => setTip(null)} onPointerDown={() => setTip(null)}>
      {list.map((w) => (
        <button key={w.id} className={`ws-btn ${w.id === ws ? 'on' : ''} ${over === w.id ? 'drop' : ''}`} data-tip={w.data.name}
          onClick={() => S.openWorkspace(w.id)} onContextMenu={(e) => wsMenu(e, w)}
          draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-la-ws', w.id); setDrag(w.id); setTip(null); }}
          onDragEnd={() => { setDrag(null); setOver(null); }}
          onDragOver={(e) => { if (drag && drag !== w.id) { e.preventDefault(); setOver(w.id); } }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => { e.preventDefault(); if (drag && drag !== w.id) reorder(drag, w.id); setDrag(null); setOver(null); }}>
          <span className="ws-pill" />
          <WsIcon ws={w} />
        </button>
      ))}
      {list.length > 0 && <div className="rail-sep" />}
      <button className="ws-btn add" data-tip="Add a workspace" onClick={addMenu}><div className="ws-icon"><Icon name="plus" size={22} /></div></button>
      <div style={{ flex: 1 }} />
      <button className="ws-btn" data-tip={dark ? 'Light mode' : 'Dark mode'} onClick={() => S.smooth(() => S.ui.set({ theme: dark ? 'light' : 'dark' }))}>
        <div className="ws-icon" style={{ background: 'transparent', boxShadow: 'none' }}><Icon name={dark ? 'sun' : 'moon'} /></div>
      </button>
      <button className="ws-btn" data-tip="Settings" onClick={() => S.openModal('settings', { tab: 'appearance' })}>
        <div className="ws-icon" style={{ background: 'transparent', boxShadow: 'none' }}><Icon name="settings" /></div>
      </button>
      {tip && <div className="rail-tip" style={{ left: tip.x, top: tip.y }} key={tip.text}>{tip.text}</div>}
    </nav>
  );
}

// ---------------------------------------------------------------- main header & body

function MainHead() {
  S.useData();
  const { ch, mode, view, inspector, post } = S.useStore(S.ui, (s) => s);
  const c = view === 'channel' ? S.live(ch) : null;
  const d = c?.data;
  const parent = d?.parent && S.live(d.parent);
  const sidebarBtn = <button className="icon-btn" title="Toggle sidebar" onClick={() => S.ui.set((s) => ({ sidebar: !s.sidebar }))}><Icon name="sidebar" /></button>;
  if (view === 'library') {
    return (
      <header className="main-head">
        {sidebarBtn}
        <div className="title"><span className="ico"><Icon name="book" /></span><h1>Library</h1></div>
        <span className="topic">Saved links, collections and files</span>
        <span className="spacer" />
        <button className="icon-btn" title={`Search (${modKey}+K)`} onClick={() => S.ui.set({ search: { q: '' } })}><Icon name="search" /></button>
      </header>
    );
  }
  if (!c) return <header className="main-head">{sidebarBtn}<div className="title"><h1>Link Atlas</h1></div></header>;
  const postRec = post && S.live(post);
  return (
    <header className="main-head">
      {sidebarBtn}
      <div className="title">
        <span className="ico">{d.emoji || <Icon name={d.kind === 'forum' ? 'forum' : d.thread ? 'thread' : 'hash'} />}</span>
        {parent && parent.data.kind !== 'category' && <><span className="muted ellipsis" style={{ maxWidth: 140, cursor: 'pointer' }} onClick={() => S.openChannel(parent.id)}>{parent.data.name}</span><Icon name="chevRight" size={14} className="muted" /></>}
        <h1 className="ellipsis" style={{ maxWidth: 280, cursor: postRec ? 'pointer' : undefined }} onClick={() => postRec && S.smooth(() => S.ui.set({ post: null }))}>{d.name}</h1>
        {postRec && mode !== 'canvas' && <><Icon name="chevRight" size={14} className="muted" /><span className="ellipsis" style={{ maxWidth: 260, fontWeight: 600 }}>{postRec.data.title}</span></>}
      </div>
      {d.topic && !postRec && <span className="topic" title={d.topic}>{d.topic}</span>}
      <span className="spacer" />
      <Seg value={mode} onChange={(m) => S.smooth(() => S.ui.set({ mode: m, sel: [], editing: null }))} options={[
        { value: 'canvas', label: 'Canvas', icon: 'canvas' },
        { value: 'chat', label: d.kind === 'forum' ? 'Forum' : 'Chat', icon: d.kind === 'forum' ? 'forum' : 'chat' },
      ]} />
      <button className="icon-btn hide-narrow" title="Pinned in this channel" onClick={() => S.ui.set({ search: { q: `in:${d.name} is:pinned` } })}><Icon name="pin" /></button>
      <button className="icon-btn" title={`Search this channel (${modKey}+K for everything)`} onClick={() => S.ui.set({ search: { q: `in:${d.name} ` } })}><Icon name="search" /></button>
      <button className={`icon-btn hide-narrow ${inspector ? 'on' : ''}`} title="Details panel" onClick={() => S.ui.set({ inspector: !inspector })}><Icon name="panelRight" /></button>
    </header>
  );
}

function MainBody() {
  S.useData();
  const view = S.useStore(S.ui, (s) => s.view);
  const ch = S.useStore(S.ui, (s) => s.ch);
  const ws = S.useStore(S.ui, (s) => s.ws);
  const mode = S.useStore(S.ui, (s) => s.mode);
  if (view === 'library') return <Library />;
  const c = S.live(ch);
  if (!S.workspaces().length) {
    return (
      <div className="empty-state">
        <div>
          <div className="big">🗺️</div>
          <h3>Make your first workspace</h3>
          <p>A workspace holds channels. Each channel is both a canvas and a chat, and forums hold posts.</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn primary" onClick={() => S.openModal('workspace')}><Icon name="plus" size={16} /> New workspace</button>
            <button className="btn" onClick={() => S.openModal('discord')}><Icon name="server" size={16} /> Import a Discord server</button>
          </div>
        </div>
      </div>
    );
  }
  if (!c) {
    return (
      <div className="empty-state">
        <div>
          <div className="big">#️⃣</div>
          <h3>No channels yet</h3>
          <p>Add a channel to start collecting links, notes and files.</p>
          <button className="btn primary" onClick={() => S.openModal('channel', { ws })}><Icon name="plus" size={16} /> Add channel</button>
        </div>
      </div>
    );
  }
  if (mode === 'canvas') return <Canvas ch={ch} />;
  return c.data.kind === 'forum' ? <Forum ch={ch} /> : <Chat ch={ch} key={ch} />;
}

// ---------------------------------------------------------------- overlays

function DropOverlay() {
  const on = S.useStore(S.ui, (s) => !!s.dragOver);
  if (!on) return null;
  const c = S.live(S.ui.get().ch);
  return (
    <div className="drop-overlay">
      <div className="box">
        <div className="big">📥</div>
        <h3 style={{ margin: '10px 0 4px' }}>Drop to add</h3>
        <p className="muted" style={{ margin: 0, maxWidth: 340 }}>Files go into {c ? `#${c.data.name}` : 'this channel'}. Drop a Discord backup (folder or ZIP) to import the server.</p>
      </div>
    </div>
  );
}

const FLOATIES = [
  { e: '🔗', t: 'realtimecolors.com', c: '#dbeafe', s: { left: '9%', top: '18%', '--r': '-6deg' } },
  { e: '🖼️', t: 'moodboard.png', c: '#fce7f3', s: { right: '10%', top: '14%', '--r': '5deg', animationDelay: '-2s' } },
  { e: '📝', t: 'Ideas for the trip', c: '#fef3c7', s: { left: '8%', bottom: '7%', '--r': '4deg', animationDelay: '-4s' } },
  { e: '💬', t: '#reading-list', c: '#dcfce7', s: { right: '9%', bottom: '9%', '--r': '-4deg', animationDelay: '-1s' } },
];

function Welcome() {
  const welcomed = S.useStore(S.ui, (s) => s.welcomed);
  if (welcomed) return null;
  const done = () => S.smooth(() => S.ui.set({ welcomed: true }));
  return (
    <div className="welcome">
      <div className="blob" style={{ width: 520, height: 520, left: '-8%', top: '-12%', background: '#a5b4fc' }} />
      <div className="blob" style={{ width: 460, height: 460, right: '-6%', top: '8%', background: '#f9a8d4', animationDelay: '-5s' }} />
      <div className="blob" style={{ width: 500, height: 500, left: '30%', bottom: '-25%', background: '#99f6e4', animationDelay: '-9s' }} />
      {FLOATIES.map((f) => (
        <div key={f.t} className="floaty" style={f.s}><span className="fi" style={{ background: f.c }}>{f.e}</span>{f.t}</div>
      ))}
      <div className="w-content">
        <div className="logo"><Icon name="map" size={36} stroke={2.2} style={{ color: '#fff' }} /></div>
        <h1>Everything you save, <em>beautifully</em> mapped.</h1>
        <p className="lead">Link Atlas is a zoomable canvas and a chat for your links, notes, images and files. Organise them in channels, connect ideas, search everything, and keep it all synced in the cloud.</p>
        <div className="w-actions">
          <button className="btn primary lg" onClick={done}><Icon name="sparkles" size={18} /> Start exploring</button>
          <button className="btn lg" onClick={() => { done(); S.openModal('discord'); }}><Icon name="server" size={18} /> Import a Discord server</button>
          <button className="btn lg ghost" onClick={() => { done(); S.openModal('auth'); }}>I have an account</button>
        </div>
        <div className="w-feats">
          {['🧭 Infinite canvas', '💬 Chat & forum views', '🔎 Search with filters', '🔗 Rich link previews', '☁️ Cloud sync', '🗃️ File archive', '🌗 Light & dark'].map((f) => <span key={f} className="chip">{f}</span>)}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- app

export default function App() {
  useAppearance();
  const version = S.useData();
  const sidebar = S.useStore(S.ui, (s) => s.sidebar);
  const inspector = S.useStore(S.ui, (s) => s.inspector);
  const view = S.useStore(S.ui, (s) => s.view);
  const ch = S.useStore(S.ui, (s) => s.ch);

  // Keep the selected workspace / channel valid as data changes (deletes, syncs, imports).
  useEffect(() => {
    const s = S.ui.get();
    const ws = S.live(s.ws)?.type === 'workspace' ? s.ws : S.workspaces()[0]?.id || null;
    const cur = s.ch && S.live(s.ch);
    const ch = cur && cur.type === 'channel' && cur.data.ws === ws && cur.data.kind !== 'category' ? s.ch : ws ? S.firstChannel(ws) : null;
    const patch = {};
    if (ws !== s.ws) patch.ws = ws;
    if (ch !== s.ch) { patch.ch = ch; patch.post = null; if (ch) patch.mode = S.modeFor(ch); }
    if (s.post && !S.live(s.post)) patch.post = null;
    if (s.sel.some((id) => !S.live(id))) patch.sel = s.sel.filter((id) => S.live(id));
    if (s.editing && !S.live(s.editing)) patch.editing = null;
    if (Object.keys(patch).length) S.ui.set(patch);
  }, [version]);
  useEffect(() => {
    const c = view === 'channel' && S.live(ch);
    document.title = c ? `${c.data.name} · Link Atlas` : view === 'library' ? 'Library · Link Atlas' : 'Link Atlas';
  }, [version, ch, view]);

  // Global shortcuts
  useEffect(() => {
    const key = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const st = S.ui.get();
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); S.ui.set({ search: st.search ? null : { q: '' }, menu: null }); return; }
      if (st.modal || st.search || st.lightbox || isTyping(e)) return;
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); S.undo(); }
      else if (mod && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); S.redo(); }
      else if (e.key === '?' && !mod) S.openModal('shortcuts');
      else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const flat = [];
        const walk = (nodes) => nodes.forEach((n) => { if (n.rec.data.kind !== 'category') flat.push(n.rec.id); walk(n.children); });
        walk(S.channelTree(st.ws));
        const i = flat.indexOf(st.ch);
        const next = flat[(i + (e.key === 'ArrowUp' ? -1 : 1) + flat.length) % flat.length];
        if (next) S.openChannel(next);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  // Files dragged in from outside: overlay + let the browser not open them itself.
  useEffect(() => {
    let n = 0;
    const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    const enter = (e) => { if (isFiles(e)) { n++; if (!S.ui.get().dragOver) S.ui.set({ dragOver: true }); } };
    const leave = (e) => { if (isFiles(e)) { n = Math.max(0, n - 1); if (!n) S.ui.set({ dragOver: false }); } };
    const reset = () => { n = 0; if (S.ui.get().dragOver) S.ui.set({ dragOver: false }); };
    const over = (e) => { if (isFiles(e)) e.preventDefault(); };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', reset, true);
    window.addEventListener('dragend', reset);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', reset, true);
      window.removeEventListener('dragend', reset);
    };
  }, []);

  // "Save to Link Atlas" bookmarklet (#capture?u=…) and the PWA share target (?url=…&text=…).
  useEffect(() => {
    const hash = location.hash.startsWith('#capture') ? new URLSearchParams(location.hash.split('?')[1] || '') : null;
    const q = new URLSearchParams(location.search);
    let url = hash?.get('u') || q.get('url') || '';
    const text = hash?.get('s') || q.get('text') || '';
    const title = hash?.get('t') || q.get('title') || '';
    if (!url && text) url = findUrls(text)[0] || '';
    if (hash || q.has('url') || q.has('text')) history.replaceState(null, '', location.pathname);
    if (url && isUrl(url)) {
      S.ui.set({ welcomed: true });
      S.openModal('capture', { url, title, text: text.replace(url, '').trim() });
    }
  }, []);

  const onDrop = async (e) => {
    e.preventDefault();
    S.ui.set({ dragOver: false });
    const dt = e.dataTransfer;
    const filesP = filesFromDrop(dt);
    const text = dt.getData('text/uri-list') || dt.getData('text/plain');
    const files = await filesP;
    const st = S.ui.get();
    const c = S.live(st.ch);
    if (files.some((f) => /(^|\/)backup\.json$/.test(f._path || f.webkitRelativePath || f.name))) return S.openModal('discord', { initial: files });
    if (files.length === 1 && /\.zip$/i.test(files[0].name)) {
      const entries = await readZip(files[0]).catch(() => null);
      const names = entries ? [...entries.keys()] : [];
      if (names.some((n) => n === 'backup.json' || n.endsWith('/backup.json'))) return S.openModal('discord', { initial: files[0] });
      if (entries?.has('link-atlas.json')) {
        return S.openModal('confirm', {
          title: 'Restore this Link Atlas archive?', confirm: 'Restore',
          text: `“${files[0].name}” will be added to your atlas. Things you already have are kept as they are.`,
          onConfirm: async () => {
            const t = S.toast('Restoring…', { ms: 60000 });
            try {
              const r = await importArchive(files[0]);
              S.ui.set((s) => ({ toasts: s.toasts.filter((x) => x.id !== t) }));
              S.toast(`Restored ${fmtNum(r.records)} records and ${fmtNum(r.files)} files`, { type: 'success' });
            } catch (err) { S.toast(err.message, { type: 'error' }); }
          },
        });
      }
    }
    if (!c || st.view !== 'channel') return S.toast('Open a channel first, then drop files into it.');
    const ctx = { ws: c.data.ws, ch: c.id, ...(st.post && st.mode !== 'canvas' ? { post: st.post } : {}) };
    if (files.length) {
      await A.createFileItems(ctx, files);
      S.toast(`Added ${files.length} file${files.length === 1 ? '' : 's'} to #${c.data.name}`, { type: 'success' });
    } else if (text && isUrl(text.split('\n')[0].trim())) {
      A.createLink(ctx, text.split('\n')[0].trim());
    }
  };

  return (
    <div className={`app ${sidebar ? '' : 'no-sidebar'}`} onClickCapture={trackVisit} onAuxClickCapture={trackVisit} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <Rail />
      <Sidebar />
      {sidebar && <div className="sb-backdrop" onClick={() => S.ui.set({ sidebar: false })} />}
      <main className="main">
        <MainHead />
        <div className="main-body">
          <MainBody />
        </div>
      </main>
      {inspector && view === 'channel' && <Inspector />}
      <SearchPalette />
      <ModalHost />
      <MenuLayer />
      <Lightbox />
      <Toasts />
      <DropOverlay />
      <Welcome />
    </div>
  );
}
