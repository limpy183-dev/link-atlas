// Discord-style chat: a channel's items as messages, or the replies of a forum post.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as S from '../lib/store.js';
import * as A from '../lib/actions.js';
import { offerArchive } from '../lib/linkActions.js';
import { confirmNewLinks, retainedInfo } from '../lib/library.js';
import { sync } from '../lib/sync.js';
import { findUrls, fmtClock, fmtDate, fmtTime, isUrl, stripHtml } from '../lib/util.js';
import { mdPlain } from '../lib/markdown.js';
import { ItemContent, Reactions, useMdCtx } from './Cards.jsx';
import { Avatar, FileIcon, Icon, pickFiles } from './ui.jsx';

const PAGE = 80;
const authorKey = (r) => r.data.author?.id || r.data.author?.name || 'me';
const dayOf = (ts) => new Date(ts || 0).toDateString();

export function useMe() {
  return S.useStore(sync, (s) => s.user?.email?.split('@')[0]) || 'You';
}

export function plainOf(r) {
  const d = r?.data || {};
  return (d.title ? d.title + ' — ' : '') + (mdPlain(d.text || '') || stripHtml(d.html || '') || d.url || d.caption || (d.files || []).map((f) => f.name).join(', ') || '');
}

function InlineEdit({ item, onDone }) {
  const [text, setText] = useState(item.data.text || '');
  const ref = useRef(null);
  useLayoutEffect(() => {
    const t = ref.current;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, []);
  useLayoutEffect(() => {
    const t = ref.current;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 320) + 'px';
  }, [text]);
  const save = () => {
    if (text.trim() && text !== item.data.text) {
      const urlsChanged = findUrls(text).join() !== findUrls(item.data.text).join();
      if (urlsChanged && !confirmNewLinks(findUrls(text), findUrls(item.data.text), item.id)) return;
      S.update(item.id, { text, edited: Date.now(), ...(urlsChanged ? { embeds: undefined, linkInfo: retainedInfo(item.data, findUrls(text)) } : {}) });
      if (urlsChanged) A.fillEmbeds(item.id);
    }
    onDone();
  };
  return (
    <div style={{ margin: '4px 0' }}>
      <div className="composer" style={{ background: 'var(--surface)' }}>
        <div className="composer-row">
          <textarea ref={ref} value={text} rows={1} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); }
              if (e.key === 'Escape') onDone();
            }} />
        </div>
      </div>
      <div className="composer-hint">escape to <a href="#" onClick={(e) => { e.preventDefault(); onDone(); }}>cancel</a> · enter to <a href="#" onClick={(e) => { e.preventDefault(); save(); }}>save</a></div>
    </div>
  );
}

export const MessageRow = memo(function MessageRow({ item, grouped, ctx, flash, selected, me, editing, onReply, onEdit, isNew }) {
  const d = item.data;
  const name = d.author?.name || me;
  const reply = d.replyTo ? S.get(d.replyTo) : null;
  const menu = (e) => S.openMenu(e, [
    { label: 'Reply', icon: 'reply', onClick: () => onReply(item.id) },
    d.kind === 'msg' && { label: 'Edit', icon: 'edit', onClick: () => onEdit(item.id) },
    { label: d.pinned ? 'Unpin' : 'Pin', icon: 'pin', onClick: () => A.toggleFlag(item.id, 'pinned') },
    { label: d.starred ? 'Unstar' : 'Star', icon: 'star', onClick: () => A.toggleFlag(item.id, 'starred') },
    { label: 'Tags & details', icon: 'tag', onClick: () => S.ui.set({ sel: [item.id], inspector: true }) },
    'sep',
    { label: 'Copy text', icon: 'copy', onClick: () => A.copyText(d.url || d.text || stripHtml(d.html || '')) },
    { label: 'Show on canvas', icon: 'canvas', onClick: () => { S.ui.set({ mode: 'canvas' }); S.jumpTo(item.id); } },
    { label: 'Move to…', icon: 'arrowRight', onClick: () => S.openModal('pickChannel', { title: 'Move to channel', onPick: (c) => { A.moveToChannel([item.id], c); S.toast('Moved', { type: 'success' }); } }) },
    'sep',
    { label: 'Delete', icon: 'trash', danger: true, onClick: () => { S.remove(item.id); S.toast('Message deleted', { action: { label: 'Undo', onClick: S.undo } }); } },
  ]);
  if (d.system) {
    return (
      <div className={`msg first ${flash ? 'flash' : ''} ${selected ? 'sel' : ''}`} data-id={item.id}>
        <div className="m-av" style={{ display: 'grid', placeItems: 'center', color: 'var(--success)' }}><Icon name="arrowRight" size={16} /></div>
        <div className="m-sys"><b style={{ color: 'var(--text)', fontWeight: 600 }}>{name}</b> {d.system} <span className="m-time">{fmtTime(d.ts)}</span></div>
      </div>
    );
  }
  return (
    <div className={`msg ${grouped ? '' : 'first'} ${flash ? 'flash' : ''} ${selected ? 'sel' : ''} ${isNew ? 'new' : ''}`} data-id={item.id}
      onContextMenu={(e) => { if (!getSelection()?.toString()) menu(e); }}
      onClick={(e) => {
        if (getSelection()?.toString() || e.target.closest('a, button, video, audio, iframe, textarea, .att-img, .e-play, .spoiler')) return;
        S.ui.set({ sel: selected ? [] : [item.id] });
      }}>
      {grouped ? <div className="m-time-side">{fmtClock(d.ts)}</div> : <div className="m-av"><Avatar name={name} file={d.author?.avatar} /></div>}
      <div className="m-content">
        {reply && (
          <div className="m-reply" onClick={(e) => { e.stopPropagation(); S.jumpTo(reply.id); }}>
            <Avatar name={reply.data.author?.name || me} file={reply.data.author?.avatar} size={16} />
            <b>{reply.data.author?.name || me}</b><span className="ellipsis">{plainOf(reply).slice(0, 160) || 'Attachment'}</span>
          </div>
        )}
        {d.cmd && !grouped && <div className="m-cmd"><b>{d.cmd.user}</b> used <span className="md-code">/{d.cmd.name}</span></div>}
        {!grouped && (
          <div className="m-head">
            <span className="m-name">{name}</span>
            {d.author?.bot && <span className="m-bot">BOT</span>}
            <span className="m-time" title={new Date(d.ts || 0).toLocaleString()}>{fmtTime(d.ts)}</span>
            {d.pinned && <span className="pin-mark" title="Pinned"><Icon name="pin" size={13} /></span>}
            {d.starred && <span className="pin-mark" title="Starred"><Icon name="star" size={13} fill /></span>}
          </div>
        )}
        {d.kind === 'post' && <div className="m-text" style={{ fontWeight: 700 }}>{d.title}</div>}
        {editing ? <InlineEdit item={item} onDone={() => onEdit(null)} /> : <ItemContent item={item} ctx={ctx} />}
        {d.edited && !editing && <span className="m-edited">(edited)</span>}
        <Reactions list={d.reactions} />
        {d.tags?.length > 0 && <div className="chips msg-tags">{d.tags.map((t) => <span key={t} className="chip accent">#{t}</span>)}</div>}
      </div>
      <div className="m-actions" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" title="Reply" onClick={() => onReply(item.id)}><Icon name="reply" size={16} /></button>
        <button className={`icon-btn ${d.pinned ? 'on' : ''}`} title={d.pinned ? 'Unpin' : 'Pin'} onClick={() => A.toggleFlag(item.id, 'pinned')}><Icon name="pin" size={16} /></button>
        <button className={`icon-btn ${d.starred ? 'on' : ''}`} title={d.starred ? 'Unstar' : 'Star'} onClick={() => A.toggleFlag(item.id, 'starred')}><Icon name="star" size={16} fill={!!d.starred} /></button>
        <button className="icon-btn" title="Tags & details" onClick={() => S.ui.set({ sel: [item.id], inspector: true })}><Icon name="tag" size={16} /></button>
        {d.kind === 'msg' && <button className="icon-btn" title="Edit" onClick={() => onEdit(item.id)}><Icon name="edit" size={16} /></button>}
        <button className="icon-btn" title="More" onClick={menu}><Icon name="more" size={16} /></button>
      </div>
    </div>
  );
});

/** The message box. ctx = {ws, ch, post?}. */
export function Composer({ ctx, placeholder, replyTo, setReplyTo, onSent, onEditLast }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const ta = useRef(null);
  const me = useMe();
  const drafts = useRef({});
  const key = ctx.post || ctx.ch;

  useEffect(() => {
    setText(drafts.current[key] || '');
    setFiles([]);
    setTimeout(() => ta.current?.focus({ preventScroll: true }), 50);
  }, [key]);
  useEffect(() => { if (replyTo) ta.current?.focus(); }, [replyTo]);
  useLayoutEffect(() => {
    const t = ta.current;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 260) + 'px';
  }, [text]);
  useEffect(() => () => files.forEach((f) => f.url && URL.revokeObjectURL(f.url)), []);

  const add = (list) => setFiles((f) => [...f, ...list.map((file) => ({ file, key: Math.random(), url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null }))]);
  const send = async () => {
    const t = text.trim();
    if ((!t && !files.length) || busy) return;
    if (!confirmNewLinks(findUrls(t))) return;
    const pending = files;
    setBusy(true);
    setText('');
    drafts.current[key] = '';
    setFiles([]);
    try {
      const refs = [];
      for (const p of pending) refs.push(await S.addFile(p.file, p.file.name || `pasted-${Date.now()}.png`));
      pending.forEach((p) => p.url && URL.revokeObjectURL(p.url));
      let id;
      const where = { ws: ctx.ws, ch: ctx.ch, ...(ctx.post ? { post: ctx.post } : {}) };
      if (!t && refs.length) {
        const imgs = refs.every((r) => r.type.startsWith('image/'));
        id = S.create('item', { ...where, kind: imgs ? 'image' : 'file', files: refs, ts: Date.now(), tags: [], ...(imgs && refs.length > 1 ? { layout: 'grid' } : {}), ...(replyTo ? { replyTo } : {}) });
      } else if (isUrl(t) && !refs.length && !replyTo) {
        id = A.createLink(ctx, t, { reviewed: true });
        if (id) offerArchive(id);
      } else {
        id = A.createMessage(ctx, { text: t, files: refs, replyTo });
      }
      setReplyTo?.(null);
      onSent?.(id);
    } finally {
      setBusy(false);
    }
  };
  const replyRec = replyTo && S.get(replyTo);

  return (
    <div className="composer-wrap">
      <div className={`composer ${drag ? 'drag' : ''}`}
        onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.stopPropagation(); setDrag(true); } }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          e.stopPropagation();
          setDrag(false);
          S.ui.set({ dragOver: false });
          add([...e.dataTransfer.files]);
        }}>
        {replyRec && (
          <div className="composer-bar">
            <Icon name="reply" size={14} /> Replying to <b>{replyRec.data.author?.name || me}</b>
            <span className="ellipsis muted" style={{ maxWidth: 360 }}>{plainOf(replyRec).slice(0, 80)}</span>
            <button className="icon-btn sm" style={{ marginLeft: 'auto' }} onClick={() => setReplyTo(null)}><Icon name="x" size={14} /></button>
          </div>
        )}
        {files.length > 0 && (
          <div className="pending-files">
            {files.map((p) => (
              <div key={p.key} className="pending-file">
                {p.url ? <img src={p.url} alt="" /> : <div style={{ height: 80, display: 'grid', placeItems: 'center' }}><FileIcon file={{ name: p.file.name, type: p.file.type }} /></div>}
                <div className="pf-name" title={p.file.name}>{p.file.name}</div>
                <button className="icon-btn" title="Remove" onClick={() => setFiles((f) => f.filter((x) => x !== p))}><Icon name="x" size={12} stroke={3} /></button>
              </div>
            ))}
          </div>
        )}
        <div className="composer-row">
          <button className="icon-btn" title="Attach files" onClick={async () => add(await pickFiles())}><Icon name="plus" /></button>
          <textarea ref={ta} rows={1} value={text} placeholder={placeholder}
            onChange={(e) => { setText(e.target.value); drafts.current[key] = e.target.value; }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
              else if (e.key === 'Escape' && replyTo) setReplyTo(null);
              else if (e.key === 'ArrowUp' && !text && onEditLast) { e.preventDefault(); onEditLast(); }
            }}
            onPaste={(e) => {
              const fs = [...(e.clipboardData.files || [])];
              if (fs.length) { e.preventDefault(); add(fs); }
            }} />
          <button className={`icon-btn ${text.trim() || files.length ? 'on' : ''}`} title="Send (Enter)" disabled={(!text.trim() && !files.length) || busy} onClick={send}>
            {busy ? <span className="spinner" /> : <Icon name="send" />}
          </button>
        </div>
      </div>
      <div className="composer-hint"><span><b>Enter</b> send · <b>Shift+Enter</b> new line · <b>↑</b> edit last</span><span>Markdown works: **bold**, *italic*, `code`, &gt; quote</span></div>
    </div>
  );
}

export default function Chat({ ch, post = null, header = null }) {
  const version = S.useData();
  const chRec = S.live(ch);
  const ws = chRec?.data.ws;
  const ctx = useMdCtx(ws);
  const me = useMe();
  const sel = S.useStore(S.ui, (s) => s.sel);
  const highlight = S.useStore(S.ui, (s) => s.highlight);
  const [count, setCount] = useState(PAGE);
  const [until, setUntil] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [flash, setFlash] = useState(null);
  const [away, setAway] = useState(false);
  const scroller = useRef(null);
  const inner = useRef(null);
  const atBottom = useRef(true);
  const older = useRef(null);
  const anchor = useRef(null);
  const where = useMemo(() => ({ ws, ch, ...(post ? { post } : {}) }), [ws, ch, post]);

  const list = useMemo(() => (post ? S.repliesOf(post) : S.itemsOf(ch))
    .filter((r) => r.data.kind !== 'edge' && (post || r.data.kind !== 'post' || chRec?.data.kind !== 'forum'))
    .sort(S.byTs), [ch, post, version]);

  // Chat is keyed by channel or forum post. For distant jumps, mount one page
  // around the match and allow paging in either direction.
  const end = Math.min(until ?? list.length, list.length);
  const start = Math.max(0, end - count);
  const shown = list.slice(start, end);

  function centerMatch(el, row) {
    const box = row.getBoundingClientRect();
    el.scrollTop += box.top - el.getBoundingClientRect().top - Math.max(0, (el.clientHeight - box.height) / 2);
    anchor.current = { row, top: el.scrollTop };
  }

  useLayoutEffect(() => {
    if (!highlight) return;
    const i = list.findIndex((r) => r.id === highlight.id);
    if (i < 0) return;
    atBottom.current = false;
    older.current = anchor.current = null;
    if ((start > 0 && i < start + PAGE / 4) || (end < list.length && i >= end - PAGE / 4)) {
      const next = Math.max(PAGE, i + PAGE / 2);
      setUntil(next < list.length ? next : null);
      setCount(PAGE);
      return;
    }
    const el = scroller.current;
    const row = el.querySelector(`[data-id="${CSS.escape(highlight.id)}"]`);
    if (!row) return;
    centerMatch(el, row);
    setAway(end < list.length || el.scrollHeight - el.scrollTop - el.clientHeight > 900);
    setFlash(highlight);
    S.ui.set({ highlight: null });
  }, [highlight, start, end, list]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => {
      const el = scroller.current;
      if (anchor.current && el && until == null && el.scrollHeight - el.clientHeight - el.scrollTop <= 1) {
        anchor.current = null;
        atBottom.current = true;
      }
      setFlash(null);
    }, 2600);
    return () => clearTimeout(timer);
  }, [flash, until]);

  // Keep the view pinned to the newest message, and keep position when older messages load above.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (older.current != null) {
      el.scrollTop = el.scrollHeight - older.current;
      older.current = null;
      if (anchor.current) centerMatch(el, anchor.current.row);
    } else if (atBottom.current) el.scrollTop = el.scrollHeight;
  });
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      const el = scroller.current;
      if (!el) return;
      if (anchor.current && el.contains(anchor.current.row)) centerMatch(el, anchor.current.row);
      else if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    if (inner.current) ro.observe(inner.current);
    if (scroller.current) ro.observe(scroller.current);
    return () => ro.disconnect();
  }, []);

  const onScroll = () => {
    const el = scroller.current;
    if (anchor.current && Math.abs(el.scrollTop - anchor.current.top) > 1) anchor.current = null;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom.current = !anchor.current && end === list.length && gap < 120;
    setAway(end < list.length || gap > 900);
    if (el.scrollTop < 400 && start > 0 && older.current == null) {
      older.current = el.scrollHeight - el.scrollTop;
      setCount((c) => c + PAGE);
    } else if (gap < 400 && end < list.length) {
      const next = Math.min(list.length, end + PAGE);
      setUntil(next === list.length ? null : next);
      setCount(next - start);
    }
  };

  const editLast = () => {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].data.kind === 'msg' && !list[i].data.author) { setEditing(list[i].id); return; }
    }
  };
  const jumpToPresent = () => {
    anchor.current = older.current = null;
    atBottom.current = true;
    setUntil(null);
    setCount(PAGE);
    setAway(false);
    scroller.current.scrollTop = scroller.current.scrollHeight;
  };

  if (!chRec) return null;
  const d = chRec.data;
  const now = Date.now();
  const selSet = new Set(sel);
  const rows = [];
  let prev = start > 0 ? list[start - 1] : null;
  for (const r of shown) {
    const newDay = !prev || dayOf(prev.data.ts) !== dayOf(r.data.ts);
    if (newDay) rows.push(<div key={'d' + r.id} className="day-div">{fmtDate(r.data.ts)}</div>);
    const grouped = !newDay && prev && !prev.data.system && !r.data.system && !r.data.replyTo && prev.data.kind !== 'post' && r.data.kind !== 'post' &&
      authorKey(prev) === authorKey(r) && (r.data.ts || 0) - (prev.data.ts || 0) < 7 * 60000;
    rows.push(
      <MessageRow key={r.id} item={r} grouped={grouped} ctx={ctx} me={me} flash={flash?.id === r.id} selected={selSet.has(r.id)}
        editing={editing === r.id} onReply={setReplyTo} onEdit={setEditing} isNew={now - (r.data.ts || 0) < 4000} />,
    );
    prev = r;
  }

  return (
    <div className="chat">
      <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
        <div ref={inner}>
          {start === 0 && (header || (
            <div className="chat-intro">
              <div className="badge">{d.emoji || <Icon name={d.thread ? 'thread' : 'hash'} size={30} />}</div>
              <h2>Welcome to {d.thread ? '' : '#'}{d.name}!</h2>
              <p>{d.topic || `This is the start of ${d.thread ? 'this subchannel' : `#${d.name}`}. Send links, notes, images and files. Everything here is also on the canvas.`}</p>
            </div>
          ))}
          {start > 0 && <div className="day-div"><span className="spinner" /></div>}
          {post && start === 0 && !list.length && <div className="muted" style={{ padding: '8px 24px 24px' }}>No replies yet. Start the conversation below.</div>}
          {rows}
          <div style={{ height: 8 }} />
        </div>
      </div>
      {away && (
        <button className="btn sm primary jump-present" onClick={jumpToPresent}><Icon name="arrowDown" size={14} /> Jump to present</button>
      )}
      <Composer ctx={where} replyTo={replyTo} setReplyTo={setReplyTo} onEditLast={editLast}
        placeholder={post ? `Reply to “${S.get(post)?.data.title || 'post'}”` : `Message ${d.thread ? '' : '#'}${d.name}`}
        onSent={() => {
          jumpToPresent();
          if (post) S.put(post, 'item', { ...S.get(post).data, lastTs: Date.now() }, false, { noUndo: true });
        }} />
    </div>
  );
}
