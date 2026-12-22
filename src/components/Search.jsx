// Ctrl+K: search every message, post title, link, note, file name, tag and author, with filters.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as S from '../lib/store.js';
import { search, searchPlaces, highlight, snippet, titleOf } from '../lib/search.js';
import { fmtShortDate } from '../lib/util.js';
import { Avatar, Favicon, FileIcon, FileImg, Icon, WsIcon } from './ui.jsx';
import { kindIcon } from './Cards.jsx';

const FILTERS = [
  ['has:link', 'link'], ['has:image', 'image'], ['has:file', 'file'], ['has:video', 'play'],
  ['is:pinned', 'pin'], ['is:starred', 'star'], ['is:post', 'forum'], ['is:note', 'note'],
  ['in:', 'hash'], ['from:', 'user'], ['tag:', 'tag'], ['after:', 'calendar'], ['before:', 'calendar'],
];

const recent = {
  get: () => { try { return JSON.parse(localStorage.getItem('la-recent') || '[]'); } catch { return []; } },
  add(q) {
    q = q.trim();
    if (!q) return;
    localStorage.setItem('la-recent', JSON.stringify([q, ...recent.get().filter((x) => x !== q)].slice(0, 6)));
  },
};

function ResultIcon({ r }) {
  const d = r.data;
  const img = (d.files || []).find((f) => f.type?.startsWith('image/') && !f.missing) || (d.kind === 'post' && (d.thumb || d.cover));
  if (img) return <div className="p-ico"><FileImg src={img} alt="" fallback={<Icon name="image" size={16} />} /></div>;
  if (d.kind === 'link') return <div className="p-ico"><Favicon url={d.url} icon={d.icon} size={18} /></div>;
  if (d.kind === 'file' && d.files?.[0]) return <div className="p-ico" style={{ background: 'none' }}><FileIcon file={d.files[0]} /></div>;
  if (d.kind === 'msg') return <div className="p-ico" style={{ background: 'none' }}><Avatar name={d.author?.name || 'You'} file={d.author?.avatar} size={34} /></div>;
  return <div className="p-ico"><Icon name={kindIcon(d.kind)} size={16} /></div>;
}

function Palette({ initial }) {
  const ws = S.useStore(S.ui, (s) => s.ws);
  const version = S.useData();
  const [q, setQ] = useState(initial || '');
  const [dq, setDq] = useState(initial || '');
  const [scope, setScope] = useState('all');
  const [hi, setHi] = useState(0);
  const input = useRef(null);
  const list = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => setDq(q), 110);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setHi(0), [dq, scope]);
  useEffect(() => { input.current?.focus(); }, []);

  const opts = { ws: scope === 'ws' ? ws : null };
  const res = useMemo(() => search(dq, { ...opts, limit: 80 }), [dq, scope, ws, version]);
  const places = useMemo(() => searchPlaces(dq, opts), [dq, scope, ws, version]);
  const flat = [...places.map((r) => ({ type: 'place', r })), ...res.results.map((x) => ({ type: 'item', r: x.r }))];

  const close = () => S.ui.set({ search: null });
  const choose = (x) => {
    if (!x) return;
    recent.add(q);
    close();
    if (x.type === 'place') {
      if (x.r.type === 'workspace') S.openWorkspace(x.r.id);
      else S.openChannel(x.r.id);
    } else S.jumpTo(x.r.id, { fromSearch: true });
  };
  const addFilter = (f) => {
    const next = (q && !q.endsWith(' ') ? q + ' ' : q) + f;
    setQ(next);
    setDq(next);
    input.current?.focus();
  };
  useEffect(() => {
    list.current?.querySelector('.p-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [hi]);

  const empty = !dq.trim();
  const tags = useMemo(() => (empty ? S.allTags(opts.ws).slice(0, 12) : []), [empty, version, scope, ws]);
  let n = -1;
  const row = (x) => {
    n++;
    const i = n;
    const r = x.r;
    if (x.type === 'place') {
      const ch = r.type === 'channel';
      return (
        <div key={r.id} className={`p-item ${hi === i ? 'on' : ''}`} onMouseMove={() => setHi(i)} onClick={() => choose(x)}>
          {ch ? <div className="p-ico">{r.data.emoji || <Icon name={r.data.kind === 'forum' ? 'forum' : r.data.thread ? 'thread' : 'hash'} size={16} />}</div> : <WsIcon ws={r} size={34} />}
          <div className="p-main">
            <div className="p-title" dangerouslySetInnerHTML={{ __html: highlight(r.data.name, [dq.toLowerCase().replace(/^#/, '')]) }} />
            <div className="p-where">{ch ? `${S.get(r.data.ws)?.data.name || ''} · ${r.data.kind === 'forum' ? 'Forum' : 'Channel'}` : 'Workspace'}</div>
          </div>
        </div>
      );
    }
    const d = r.data;
    const path = S.pathOf(r);
    const post = d.post ? S.get(d.post)?.data.title : null;
    return (
      <div key={r.id} className={`p-item ${hi === i ? 'on' : ''}`} onMouseMove={() => setHi(i)} onClick={() => choose(x)}>
        <ResultIcon r={r} />
        <div className="p-main">
          <div className="p-title" dangerouslySetInnerHTML={{ __html: highlight(d.kind === 'msg' ? (d.author?.name || 'You') : titleOf(r) || 'Untitled', res.words) }} />
          <div className="p-snip" dangerouslySetInnerHTML={{ __html: snippet(r, res.words) }} />
          <div className="p-where">
            {scope === 'all' && path.ws && <span>{path.ws}</span>}
            <span>#{path.channels.join(' › ')}</span>
            {post && <span>› {post}</span>}
            <span>· {fmtShortDate(d.ts)}</span>
            {d.pinned && <Icon name="pin" size={12} />}
            {(d.tags || []).slice(0, 3).map((t) => <span key={t} className="chip accent" style={{ height: 18 }}>#{t}</span>)}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Search">
        <div className="palette-input">
          <Icon name="search" size={20} />
          <input ref={input} value={q} placeholder="Search messages, links, notes, posts, files, tags…" spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); close(); }
              else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, flat.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              else if (e.key === 'Enter') { e.preventDefault(); if (dq !== q) setDq(q); else choose(flat[hi]); }
            }} />
          <div className="seg" style={{ flexShrink: 0 }}>
            <button className={scope === 'all' ? 'on' : ''} style={scope === 'all' ? { background: 'var(--surface)', boxShadow: 'var(--shadow-sm)' } : undefined} onClick={() => setScope('all')}>Everywhere</button>
            <button className={scope === 'ws' ? 'on' : ''} style={scope === 'ws' ? { background: 'var(--surface)', boxShadow: 'var(--shadow-sm)' } : undefined} onClick={() => setScope('ws')}>This workspace</button>
          </div>
        </div>
        <div className="palette-filters">
          {FILTERS.map(([f, icon]) => <button key={f} className="chip" onClick={() => addFilter(f)}><Icon name={icon} size={12} />{f}</button>)}
        </div>
        <div className="palette-results" ref={list}>
          {empty ? (
            <div className="p-help">
              {recent.get().length > 0 && (
                <>
                  <div className="p-group" style={{ padding: '0 0 6px' }}>Recent</div>
                  <div className="chips" style={{ marginBottom: 14 }}>
                    {recent.get().map((r) => <button key={r} className="chip" onClick={() => { setQ(r); setDq(r); }}><Icon name="clock" size={12} />{r}</button>)}
                  </div>
                </>
              )}
              <div>Search looks inside message text, post titles, link titles and addresses, notes, file names, embeds, tags and authors.</div>
              <div className="chips">
                <span className="chip">"exact phrase"</span><span className="chip">-exclude</span><span className="chip">in:resources</span>
                <span className="chip">from:alex</span><span className="chip">has:image</span><span className="chip">is:pinned</span><span className="chip">before:2025-01-01</span>
              </div>
              {tags.length > 0 && (
                <>
                  <div className="p-group" style={{ padding: '16px 0 6px' }}>Tags</div>
                  <div className="chips">{tags.map((t) => <button key={t} className="chip accent" onClick={() => addFilter('tag:' + t)}>#{t}</button>)}</div>
                </>
              )}
            </div>
          ) : !flat.length ? (
            <div className="empty-state" style={{ padding: 40 }}>
              <div><div className="big">🔭</div><h3>Nothing found</h3><p>Try fewer words, or remove a filter.</p></div>
            </div>
          ) : (
            <>
              {places.length > 0 && <div className="p-group"><span>Go to</span></div>}
              {places.map((r) => row({ type: 'place', r }))}
              {res.results.length > 0 && <div className="p-group"><span>Results</span><span>{res.total > res.results.length ? `${res.results.length} of ${res.total.toLocaleString()}` : res.total.toLocaleString()}</span></div>}
              {res.results.map((x) => row({ type: 'item', r: x.r }))}
            </>
          )}
        </div>
        <div className="palette-foot">
          <span><span className="kbd">↑</span> <span className="kbd">↓</span> move</span>
          <span><span className="kbd">Enter</span> open</span>
          <span><span className="kbd">Esc</span> close</span>
        </div>
      </div>
    </div>
  );
}

export default function SearchPalette() {
  const s = S.useStore(S.ui, (st) => st.search);
  if (!s) return null;
  return <Palette initial={s.q} key={s.q || ''} />;
}
