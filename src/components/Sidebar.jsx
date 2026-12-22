// Left panel: the workspace's channel tree (drag to reorder or nest), search, library and the account panel.
import { useRef, useState } from 'react';
import * as S from '../lib/store.js';
import { sync } from '../lib/sync.js';
import { modKey } from '../lib/util.js';
import { Avatar, Icon } from './ui.jsx';

const DND = 'application/x-la-channel';

function isInside(id, target) {
  for (let p = S.get(target), n = 0; p && n < 30; p = p.data.parent ? S.get(p.data.parent) : null, n++) if (p.id === id) return true;
  return false;
}

export function moveChannel(id, target, where) {
  const me = S.live(id);
  let t = S.live(target);
  if (!me || !t || id === target || isInside(id, target)) return;
  if (me.data.kind === 'category') {
    while (t.data.parent && S.live(t.data.parent)) t = S.live(t.data.parent);
    if (t.id === id) return;
    if (where === 'in') where = 'after';
  }
  if (where === 'in' && t.data.kind === 'forum') where = 'after';
  S.transact(() => {
    if (where === 'in') {
      const kids = S.channelsOf(me.data.ws).filter((c) => c.data.parent === t.id && c.id !== id);
      S.update(id, { parent: t.id, pos: kids.reduce((m, c) => Math.max(m, c.data.pos ?? 0), 0) + 1, ...(t.data.kind !== 'category' ? { thread: true } : { thread: undefined }) });
      return;
    }
    const parent = t.data.parent || null;
    const sibs = S.channelsOf(me.data.ws).filter((c) => (c.data.parent || null) === parent && c.id !== id).sort(S.byPos);
    const at = sibs.findIndex((c) => c.id === t.id) + (where === 'after' ? 1 : 0);
    sibs.splice(at, 0, me);
    const parentRec = parent && S.live(parent);
    sibs.forEach((c, i) => {
      if (c.id === id) S.update(id, { parent, pos: i, thread: parentRec && parentRec.data.kind !== 'category' ? true : undefined });
      else if (c.data.pos !== i) S.update(c.id, { pos: i });
    });
  });
}

function channelMenu(e, c) {
  const d = c.data;
  if (d.kind === 'category') {
    return S.openMenu(e, [
      { label: 'Add channel', icon: 'hash', onClick: () => S.openModal('channel', { ws: d.ws, parent: c.id }) },
      { label: 'Add forum', icon: 'forum', onClick: () => S.openModal('channel', { ws: d.ws, parent: c.id, kind: 'forum' }) },
      { label: 'Edit category', icon: 'edit', onClick: () => S.openModal('channel', { id: c.id }) },
      'sep',
      { label: 'Delete category', icon: 'trash', danger: true, onClick: () => S.openModal('confirm', {
        title: `Delete “${d.name}”?`, danger: true, confirm: 'Delete', text: 'The category and every channel in it go to the Trash.', onConfirm: () => S.remove(c.id),
      }) },
    ]);
  }
  S.openMenu(e, [
    { label: 'Open as canvas', icon: 'canvas', onClick: () => S.openChannel(c.id, { mode: 'canvas' }) },
    { label: d.kind === 'forum' ? 'Open as forum' : 'Open as chat', icon: d.kind === 'forum' ? 'forum' : 'chat', onClick: () => S.openChannel(c.id, { mode: 'chat' }) },
    'sep',
    { label: 'Add subchannel', icon: 'thread', onClick: () => S.openModal('channel', { ws: d.ws, parent: c.id }) },
    { label: 'Edit channel', icon: 'edit', onClick: () => S.openModal('channel', { id: c.id }) },
    { label: 'Search in channel', icon: 'search', onClick: () => S.ui.set({ search: { q: `in:${d.name} ` } }) },
    'sep',
    { label: 'Delete channel', icon: 'trash', danger: true, onClick: () => S.openModal('confirm', {
      title: `Delete #${d.name}?`, danger: true, confirm: 'Delete', text: 'It goes to the Trash with everything inside, including subchannels. You can restore it from the Library.',
      onConfirm: () => S.remove(c.id),
    }) },
  ]);
}

function Node({ n, current, collapsed, drop, setDrop, dragging, setDragging }) {
  const c = n.rec;
  const d = c.data;
  const closed = !!collapsed[c.id];
  const toggle = (e) => { e.stopPropagation(); S.ui.set((s) => ({ collapsed: { ...s.collapsed, [c.id]: !closed } })); };
  const dnd = {
    draggable: true,
    onDragStart: (e) => { e.stopPropagation(); e.dataTransfer.setData(DND, c.id); e.dataTransfer.effectAllowed = 'move'; setDragging(c.id); },
    onDragEnd: () => { setDragging(null); setDrop(null); },
    onDragOver: (e) => {
      if (!dragging || dragging === c.id || ![...e.dataTransfer.types].includes(DND)) return;
      e.preventDefault();
      e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      const where = d.kind === 'category' ? (y < 0.3 ? 'before' : 'in') : y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'in';
      if (drop?.id !== c.id || drop.where !== where) setDrop({ id: c.id, where });
    },
    onDrop: (e) => {
      const id = e.dataTransfer.getData(DND);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      moveChannel(id, c.id, drop?.where || 'after');
      setDrop(null);
      setDragging(null);
    },
  };
  const dropCls = drop?.id === c.id ? `drop-${drop.where}` : '';

  if (d.kind === 'category') {
    return (
      <div>
        <div className={`sb-cat ${closed ? 'closed' : ''} ${dropCls ? 'ch-row ' + dropCls : ''}`} style={dropCls ? { height: 'auto' } : undefined}
          onClick={toggle} onContextMenu={(e) => channelMenu(e, c)} {...dnd}>
          <Icon name="chevDown" size={12} className="chev" stroke={2.6} />
          <span className="ellipsis">{d.name}</span>
          <span className="acts">
            <button className="icon-btn sm" title="Add channel" onClick={(e) => { e.stopPropagation(); S.openModal('channel', { ws: d.ws, parent: c.id }); }}><Icon name="plus" size={14} /></button>
          </span>
        </div>
        {!closed && n.children.map((k) => <Node key={k.rec.id} n={k} current={current} collapsed={collapsed} drop={drop} setDrop={setDrop} dragging={dragging} setDragging={setDragging} />)}
      </div>
    );
  }
  const count = S.countKids('ch:' + c.id);
  const icon = d.emoji ? <span>{d.emoji}</span> : <Icon name={d.kind === 'forum' ? 'forum' : d.thread ? 'thread' : d.voice ? 'volume' : 'hash'} size={16} />;
  return (
    <div>
      <div className={`ch-row ${current === c.id ? 'on' : ''} ${dropCls}`} {...dnd}
        onClick={() => { S.openChannel(c.id); if (innerWidth < 720) S.ui.set({ sidebar: false }); }}
        onContextMenu={(e) => channelMenu(e, c)} title={d.topic || d.name}>
        {n.children.length > 0 && <span className={`tw ${closed ? 'closed' : ''}`} onClick={toggle}><Icon name="chevDown" size={12} stroke={2.6} /></span>}
        <span className="ch-ico">{icon}</span>
        <span className="ch-name">{d.name}</span>
        {count > 0 && <span className="ch-count">{count > 999 ? Math.round(count / 100) / 10 + 'k' : count}</span>}
        <span className="acts">
          <button className="icon-btn sm" title="Add subchannel" onClick={(e) => { e.stopPropagation(); S.openModal('channel', { ws: d.ws, parent: c.id }); }}><Icon name="plus" size={14} /></button>
          <button className="icon-btn sm" title="Edit channel" onClick={(e) => { e.stopPropagation(); S.openModal('channel', { id: c.id }); }}><Icon name="settings" size={14} /></button>
        </span>
      </div>
      {n.children.length > 0 && !closed && (
        <div className="ch-kids">
          {n.children.map((k) => <Node key={k.rec.id} n={k} current={current} collapsed={collapsed} drop={drop} setDrop={setDrop} dragging={dragging} setDragging={setDragging} />)}
        </div>
      )}
    </div>
  );
}

function UserPanel() {
  const st = S.useStore(sync, (s) => s);
  const u = st.user;
  const busy = st.status === 'syncing' || (u && st.uploads > 0);
  const sub = !u ? 'This device only'
    : st.status === 'syncing' ? 'Syncing…'
      : st.status === 'offline' ? 'Offline · syncs later'
        : st.status === 'error' ? 'Sync problem: open settings'
          : st.uploads ? `Uploading ${st.uploads} file${st.uploads === 1 ? '' : 's'}…` : 'All synced';
  const open = () => S.openModal(u ? 'settings' : 'auth');
  return (
    <div className="user-panel">
      <button onClick={open} title={u ? u.email : 'Sign in to sync'}>
        <Avatar name={u ? u.email : '?'}>
          <span className={`status-dot ${!u ? '' : busy ? 'syncing' : st.status}`} />
        </Avatar>
      </button>
      <div className="who" style={{ cursor: 'pointer' }} onClick={open}>
        <b>{u ? u.email.split('@')[0] : 'Guest'}</b>
        <span>{sub}</span>
      </div>
      {!u && <button className="btn sm primary" onClick={() => S.openModal('auth')}><Icon name="cloud" size={14} /> Sync</button>}
      <button className="icon-btn" title="Settings" onClick={() => S.openModal('settings', { tab: u ? 'account' : 'appearance' })}><Icon name="settings" /></button>
    </div>
  );
}

const MIN_WIDTH = 208;
const MAX_WIDTH = 520;

function SidebarDivider() {
  const drag = useRef(null);
  const width = S.useStore(S.ui, (s) => s.sidebar ? s.sidebarWidth : 0);
  function resize(value, restoreWidth) {
    const max = Math.min(MAX_WIDTH, innerWidth <= 720 ? innerWidth - 76 : innerWidth * 0.45);
    S.ui.set(value < 150
      ? { sidebar: false, sidebarWidth: restoreWidth }
      : { sidebar: true, sidebarWidth: Math.round(Math.min(max, Math.max(MIN_WIDTH, value))) });
  }
  return (
    <div className="sb-divider" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="Sidebar width" aria-valuemin={0} aria-valuemax={MAX_WIDTH} aria-valuenow={width}
      title="Drag to resize sidebar · Enter to toggle"
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const { sidebar, sidebarWidth } = S.ui.get();
        drag.current = { id: e.pointerId, x: e.clientX, width: e.currentTarget.parentElement.offsetWidth, sidebar, sidebarWidth };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.id === e.pointerId) resize(d.width + e.clientX - d.x, d.sidebarWidth);
      }}
      onPointerCancel={() => {
        if (drag.current) {
          const { sidebar, sidebarWidth } = drag.current;
          S.ui.set({ sidebar, sidebarWidth });
        }
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={(e) => {
        const current = e.currentTarget.parentElement.offsetWidth;
        if (e.key === 'Enter') S.ui.set({ sidebar: !width });
        else if (e.key === 'ArrowLeft') resize(current <= MIN_WIDTH ? 0 : current - 16, S.ui.get().sidebarWidth);
        else if (e.key === 'ArrowRight') resize(current ? current + 16 : MIN_WIDTH, S.ui.get().sidebarWidth);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}

export default function Sidebar() {
  S.useData();
  const width = S.useStore(S.ui, (s) => s.sidebarWidth);
  const ws = S.useStore(S.ui, (s) => s.ws);
  const ch = S.useStore(S.ui, (s) => s.ch);
  const view = S.useStore(S.ui, (s) => s.view);
  const collapsed = S.useStore(S.ui, (s) => s.collapsed);
  const [drop, setDrop] = useState(null);
  const [dragging, setDragging] = useState(null);
  const w = S.live(ws);
  const tree = w ? S.channelTree(ws) : [];
  const wsMenu = (e) => {
    if (!w) return;
    const r = e.currentTarget.getBoundingClientRect();
    S.openMenu({ clientX: r.left + 8, clientY: r.bottom + 4, preventDefault() {}, stopPropagation() {} }, [
      { label: 'Workspace settings', icon: 'settings', onClick: () => S.openModal('workspace', { id: ws }) },
      'sep',
      { label: 'New channel', icon: 'hash', onClick: () => S.openModal('channel', { ws }) },
      { label: 'New forum', icon: 'forum', onClick: () => S.openModal('channel', { ws, kind: 'forum' }) },
      { label: 'New category', icon: 'folder', onClick: () => S.openModal('channel', { ws, kind: 'category' }) },
      'sep',
      { label: 'Import Discord backup', icon: 'server', onClick: () => S.openModal('discord') },
      { label: 'Export this workspace', icon: 'download', onClick: () => S.openModal('settings', { tab: 'data' }) },
    ]);
  };
  return (
    <aside className="sidebar" style={{ '--sidebar-width': width + 'px' }}>
      <SidebarDivider />
      <div className="sb-head" style={{ cursor: w ? 'pointer' : 'default' }} onClick={wsMenu}>
        <h2 className="ellipsis">{w?.data.name || 'Link Atlas'}</h2>
        {w && <Icon name="chevDown" size={16} />}
      </div>
      <button className="sb-search" onClick={() => S.ui.set({ search: { q: '' } })}>
        <Icon name="search" size={15} /><span className="grow" style={{ textAlign: 'left' }}>Search everything</span><span className="kbd">{modKey} K</span>
      </button>
      <div className="sb-nav">
        <div className={`ch-row ${view === 'library' ? 'on' : ''}`} onClick={() => { S.smooth(() => S.ui.set({ view: 'library', sel: [], post: null })); if (innerWidth < 720) S.ui.set({ sidebar: false }); }}>
          <span className="ch-ico"><Icon name="book" size={16} /></span><span className="ch-name">Library</span>
        </div>
      </div>
      <div className="sb-tree" onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrop(null); }}>
        {tree.map((n) => <Node key={n.rec.id} n={n} current={view === 'channel' ? ch : null} collapsed={collapsed} drop={drop} setDrop={setDrop} dragging={dragging} setDragging={setDragging} />)}
        {w && (
          <div className="ch-row" style={{ color: 'var(--text-3)', marginTop: 6 }} onClick={() => S.openModal('channel', { ws })}>
            <span className="ch-ico"><Icon name="plus" size={15} /></span><span className="ch-name">Add channel</span>
          </div>
        )}
      </div>
      <UserPanel />
    </aside>
  );
}
