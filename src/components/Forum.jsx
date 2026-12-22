// Forum channels: posts with a title, body, tags, an optional thumbnail (right of the post) and cover image.
import { useEffect, useMemo, useState } from 'react';
import { confirmNewLinks, retainedInfo } from '../lib/library.js';
import { offerArchive } from '../lib/linkActions.js';
import * as S from '../lib/store.js';
import * as A from '../lib/actions.js';
import { findUrls, fmtTime, stripHtml, timeAgo } from '../lib/util.js';
import { mdPlain } from '../lib/markdown.js';
import Chat, { useMe } from './Chat.jsx';
import { ItemContent, useMdCtx } from './Cards.jsx';
import { Avatar, FileImg, Icon, Modal, Seg, TagInput, openLightbox, pickFiles } from './ui.jsx';

const firstImage = (d) => (d.files || []).find((f) => f.type?.startsWith('image/') && !f.missing) ||
  (d.embeds || []).map((e) => e.image || e.thumb).find(Boolean) || null;
const coverOf = (d) => d.cover || d.thumb || firstImage(d);
const lastOf = (r) => Math.max(r.data.lastTs || 0, r.data.ts || 0);

const SORTS = {
  activity: { label: 'Latest activity', fn: (a, b) => lastOf(b) - lastOf(a) },
  newest: { label: 'Newest', fn: (a, b) => (b.data.ts || 0) - (a.data.ts || 0) },
  oldest: { label: 'Oldest', fn: (a, b) => (a.data.ts || 0) - (b.data.ts || 0) },
  title: { label: 'Title A–Z', fn: (a, b) => String(a.data.title || '').localeCompare(String(b.data.title || '')) },
  replies: { label: 'Most replies', fn: (a, b) => S.countKids('post:' + b.id) - S.countKids('post:' + a.id) },
};

function TagChips({ tags, forum }) {
  if (!tags?.length) return null;
  const emoji = (t) => forum?.data.tags?.find((x) => x.name === t)?.emoji;
  return <div className="chips">{tags.map((t) => <span key={t} className="chip accent">{emoji(t) ? emoji(t) + ' ' : '#'}{t}</span>)}</div>;
}

function postMenu(e, r) {
  const d = r.data;
  S.openMenu(e, [
    { label: 'Open post', icon: 'forum', onClick: () => S.smooth(() => S.ui.set({ post: r.id, sel: [] })) },
    { label: 'Edit post', icon: 'edit', onClick: () => S.openModal('post', { ch: d.ch, id: r.id }) },
    { label: d.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', onClick: () => A.toggleFlag(r.id, 'pinned') },
    { label: d.starred ? 'Unstar' : 'Star', icon: 'star', onClick: () => A.toggleFlag(r.id, 'starred') },
    { label: 'Show on canvas', icon: 'canvas', onClick: () => { S.ui.set({ mode: 'canvas', post: null }); S.jumpTo(r.id); } },
    { label: 'Move to…', icon: 'arrowRight', onClick: () => S.openModal('pickChannel', { title: 'Move post', onPick: (c) => A.moveToChannel([r.id], c) }) },
    'sep',
    { label: 'Delete post', icon: 'trash', danger: true, onClick: () => { S.remove(r.id); S.toast('Post deleted', { action: { label: 'Undo', onClick: S.undo } }); } },
  ]);
}

function ForumList({ ch }) {
  const version = S.useData();
  const chRec = S.live(ch);
  const d = chRec.data;
  const me = useMe();
  const [q, setQ] = useState('');
  const [tag, setTag] = useState(null);
  const [sort, setSort] = useState(() => localStorage.getItem('la-forum-sort') || 'activity');
  const [view, setView] = useState(() => localStorage.getItem('la-forum-view') || 'list');
  useEffect(() => { setQ(''); setTag(null); }, [ch]);
  useEffect(() => { localStorage.setItem('la-forum-sort', sort); localStorage.setItem('la-forum-view', view); }, [sort, view]);

  const all = useMemo(() => S.itemsOf(ch).filter((r) => r.data.kind === 'post'), [ch, version]);
  const others = useMemo(() => S.itemsOf(ch).filter((r) => r.data.kind !== 'post' && r.data.kind !== 'edge').length, [ch, version]);
  const tags = useMemo(() => {
    const names = (d.tags || []).map((t) => t.name);
    for (const p of all) for (const t of p.data.tags || []) if (!names.includes(t)) names.push(t);
    return names;
  }, [d.tags, all]);
  const posts = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((p) => {
      if (tag && !(p.data.tags || []).includes(tag)) return false;
      if (!words.length) return true;
      const hay = `${p.data.title} ${p.data.text || ''} ${stripHtml(p.data.html || '')} ${(p.data.tags || []).join(' ')} ${p.data.author?.name || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }).sort((a, b) => (b.data.pinned ? 1 : 0) - (a.data.pinned ? 1 : 0) || SORTS[sort].fn(a, b));
  }, [all, q, tag, sort]);

  const open = (id) => S.smooth(() => S.ui.set({ post: id, sel: [] }));
  return (
    <div className="forum">
      <div className="forum-inner">
        <div className="forum-hero">
          <div className="chat-intro" style={{ padding: 0, margin: 0, animation: 'none' }}>
            <div className="badge" style={{ width: 52, height: 52, fontSize: 24, margin: 0 }}>{d.emoji || <Icon name="forum" size={24} />}</div>
          </div>
          <div className="grow">
            <h2>{d.name}</h2>
            <div className="muted">{d.topic || `${all.length} post${all.length === 1 ? '' : 's'}`}</div>
          </div>
          <button className="btn primary" onClick={() => S.openModal('post', { ch })}><Icon name="plus" size={16} /> New post</button>
        </div>
        <div className="forum-tools">
          <div className="search-box">
            <Icon name="search" size={16} />
            <input className="input" placeholder="Search posts…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQ('')} />
          </div>
          <select className="input" style={{ width: 'auto' }} value={sort} onChange={(e) => setSort(e.target.value)}>
            {Object.entries(SORTS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
          </select>
          <Seg value={view} onChange={setView} options={[{ value: 'list', icon: 'rows', title: 'List' }, { value: 'gallery', icon: 'layoutGrid', title: 'Gallery' }]} />
        </div>
        {tags.length > 0 && (
          <div className="chips" style={{ marginBottom: 14 }}>
            <button className={`chip ${!tag ? 'accent' : ''}`} onClick={() => setTag(null)}>All</button>
            {tags.map((t) => {
              const em = d.tags?.find((x) => x.name === t)?.emoji;
              return <button key={t} className={`chip ${tag === t ? 'accent' : ''}`} onClick={() => setTag(tag === t ? null : t)}>{em ? em + ' ' : '#'}{t}</button>;
            })}
          </div>
        )}
        {!posts.length && (
          <div className="empty-state" style={{ padding: '50px 20px' }}>
            <div>
              <div className="big">{all.length ? '🔎' : '🗂️'}</div>
              <h3>{all.length ? 'No posts match' : 'No posts yet'}</h3>
              <p>{all.length ? 'Try another search or tag.' : 'Posts have a title, text, links, images, tags, a thumbnail and an optional cover image.'}</p>
              {!all.length && <button className="btn primary" onClick={() => S.openModal('post', { ch })}><Icon name="plus" size={16} /> Create the first post</button>}
            </div>
          </div>
        )}
        {view === 'list' ? (
          <div className="post-list">
            {posts.map((p, i) => {
              const pd = p.data;
              const thumb = pd.thumb || firstImage(pd);
              const replies = S.countKids('post:' + p.id);
              return (
                <div key={p.id} className="post-row" style={{ animationDelay: `${Math.min(i, 14) * 25}ms` }} onClick={() => open(p.id)} onContextMenu={(e) => postMenu(e, p)}>
                  <div className="pr-main">
                    <div className="row" style={{ gap: 6 }}>
                      {pd.pinned && <span className="pin-mark"><Icon name="pin" size={14} /></span>}
                      <span className="pr-title">{pd.title || 'Untitled post'}</span>
                    </div>
                    <TagChips tags={pd.tags} forum={chRec} />
                    <div className="pr-snip"><b style={{ color: 'var(--text)' }}>{pd.author?.name || me}:</b> {mdPlain(pd.text || '') || stripHtml(pd.html || '') || (pd.files?.length ? `${pd.files.length} attachment${pd.files.length > 1 ? 's' : ''}` : '')}</div>
                    <div className="pr-meta">
                      <span><Icon name="chat" size={13} /> {replies}</span>
                      <span><Icon name="clock" size={13} /> {timeAgo(lastOf(p))}</span>
                      {pd.files?.length > 0 && <span><Icon name="clip" size={13} /> {pd.files.length}</span>}
                      {pd.starred && <span className="pin-mark"><Icon name="star" size={13} fill /></span>}
                    </div>
                  </div>
                  {thumb && <FileImg src={thumb} className="pr-thumb" alt="" />}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="post-grid">
            {posts.map((p, i) => {
              const pd = p.data;
              const cover = coverOf(pd);
              return (
                <div key={p.id} className="post-tile" style={{ animationDelay: `${Math.min(i, 16) * 30}ms` }} onClick={() => open(p.id)} onContextMenu={(e) => postMenu(e, p)}>
                  <div className="pt-cover">
                    {cover ? <FileImg src={cover} alt="" fallback={<div className="pt-ph">{d.emoji || '🗂️'}</div>} /> : <div className="pt-ph">{(pd.title || '?').trim()[0]?.toUpperCase()}</div>}
                  </div>
                  <div className="pt-body">
                    <div className="pt-title">{pd.pinned && '📌 '}{pd.title || 'Untitled post'}</div>
                    <TagChips tags={pd.tags} forum={chRec} />
                    <div className="pr-meta row small muted" style={{ marginTop: 'auto', gap: 10 }}>
                      <span className="row" style={{ gap: 4 }}><Icon name="chat" size={13} /> {S.countKids('post:' + p.id)}</span>
                      <span>{timeAgo(lastOf(p))}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {others > 0 && (
          <p className="muted small" style={{ marginTop: 18, textAlign: 'center' }}>
            {others} other card{others === 1 ? '' : 's'} live on this forum's canvas. <a href="#" onClick={(e) => { e.preventDefault(); S.ui.set({ mode: 'canvas' }); }}>Open canvas</a>
          </p>
        )}
      </div>
    </div>
  );
}

function PostHeader({ r }) {
  const d = r.data;
  const me = useMe();
  const ctx = useMdCtx(d.ws);
  const forum = S.live(d.ch);
  const showThumb = d.thumb && (!d.cover || d.cover.id !== d.thumb.id || d.cover.url !== d.thumb.url);
  return (
    <div style={{ paddingBottom: 6 }}>
      {d.cover && (
        <div className="post-cover" onClick={() => d.cover.id && openLightbox([d.cover])}>
          <FileImg src={d.cover} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        </div>
      )}
      <div className="post-head">
        <button className="btn sm ghost" style={{ marginLeft: -8 }} onClick={() => S.smooth(() => S.ui.set({ post: null }))}><Icon name="arrowLeft" size={14} /> All posts</button>
        <h1>{d.title || 'Untitled post'}</h1>
        <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <Avatar name={d.author?.name || me} file={d.author?.avatar} size={26} />
          <b style={{ fontSize: 13.5 }}>{d.author?.name || me}</b>
          <span className="muted small">{fmtTime(d.ts)}</span>
          <TagChips tags={d.tags} forum={forum} />
          <span className="grow" />
          <button className={`icon-btn ${d.pinned ? 'on' : ''}`} title={d.pinned ? 'Unpin' : 'Pin'} onClick={() => A.toggleFlag(r.id, 'pinned')}><Icon name="pin" size={16} /></button>
          <button className={`icon-btn ${d.starred ? 'on' : ''}`} title={d.starred ? 'Unstar' : 'Star'} onClick={() => A.toggleFlag(r.id, 'starred')}><Icon name="star" size={16} fill={!!d.starred} /></button>
          <button className="btn sm" onClick={() => S.openModal('post', { ch: d.ch, id: r.id })}><Icon name="edit" size={14} /> Edit</button>
          <button className="icon-btn" title="More" onClick={(e) => postMenu(e, r)}><Icon name="more" size={16} /></button>
        </div>
      </div>
      <div className="post-body-wrap" data-id={r.id}>
        <div className="msg first" style={{ gridTemplateColumns: '1fr', padding: '6px 24px', display: 'block' }}>
          {showThumb && <FileImg src={d.thumb} className="post-thumb-inline" alt="" onClick={() => openLightbox([d.thumb.id ? d.thumb : { url: d.thumb.url, name: d.title }])} />}
          <div className="m-content"><ItemContent item={r} ctx={ctx} /></div>
          <div style={{ clear: 'both' }} />
        </div>
      </div>
      <div className="post-replies-title"><Icon name="chat" size={14} /> {S.countKids('post:' + r.id)} {S.countKids('post:' + r.id) === 1 ? 'reply' : 'replies'}</div>
    </div>
  );
}

export default function Forum({ ch }) {
  S.useData();
  const post = S.useStore(S.ui, (s) => s.post);
  const r = post && S.live(post);
  if (r && r.data.ch === ch) {
    return (
      <div className="post-view" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }} key={post}>
        <Chat ch={ch} post={post} header={<PostHeader r={r} />} />
      </div>
    );
  }
  return <ForumList ch={ch} />;
}

// ---------------------------------------------------------------- post editor

function ImagePick({ label, hint, value, onChange, wide }) {
  const local = value?.file ? value.url : null;
  return (
    <div className="field">
      <label className="label">{label}</label>
      <div className={`img-pick ${wide ? 'wide' : ''}`}>
        <div className="preview">
          {local ? <img src={local} alt="" /> : value ? <FileImg src={value} alt="" /> : <Icon name="image" size={20} />}
        </div>
        <div className="col" style={{ gap: 6, alignItems: 'flex-start' }}>
          <div className="row">
            <button type="button" className="btn sm" onClick={async () => {
              const [f] = await pickFiles({ accept: 'image/*', multiple: false });
              if (f) onChange({ file: f, url: URL.createObjectURL(f) });
            }}><Icon name="upload" size={14} /> {value ? 'Change' : 'Upload'}</button>
            {value && <button type="button" className="btn sm ghost" onClick={() => onChange(null)}>Remove</button>}
          </div>
          {hint && <span className="hint" style={{ margin: 0 }}>{hint}</span>}
        </div>
      </div>
    </div>
  );
}

export function PostEditor({ ch, id, onClose }) {
  const existing = id ? S.live(id) : null;
  const forum = S.live(ch);
  const d = existing?.data || {};
  const [title, setTitle] = useState(d.title || '');
  const [text, setText] = useState(d.text || '');
  const [tags, setTags] = useState(d.tags || []);
  const [thumb, setThumb] = useState(d.thumb || null);
  const [cover, setCover] = useState(d.cover || null);
  const [files, setFiles] = useState(d.files || []);
  const [busy, setBusy] = useState(false);
  const forumTags = (forum?.data.tags || []).map((t) => t.name);

  const save = async () => {
    if (!title.trim() || !confirmNewLinks(findUrls(text), findUrls(d.text), id)) return;
    setBusy(true);
    const store = async (v) => (v?.file ? S.addFile(v.file, v.file.name) : v);
    const finalFiles = [];
    for (const f of files) finalFiles.push(f instanceof File ? await S.addFile(f, f.name) : f);
    const data = {
      title: title.trim(), text, tags, files: finalFiles.length ? finalFiles : undefined,
      thumb: (await store(thumb)) || undefined, cover: (await store(cover)) || undefined,
    };
    const urlsChanged = findUrls(text).join() !== findUrls(d.text).join();
    let pid = id;
    if (existing) {
      S.update(id, { ...data, edited: Date.now(), ...(urlsChanged ? { embeds: undefined, linkInfo: retainedInfo(d, findUrls(text)) } : {}) });
    } else {
      pid = S.create('item', { ws: forum.data.ws, ch, kind: 'post', ts: Date.now(), lastTs: Date.now(), ...data });
    }
    if (urlsChanged || !existing) A.fillEmbeds(pid);
    setBusy(false);
    onClose();
    if (urlsChanged) offerArchive(pid, findUrls(text).filter(url => !findUrls(d.text).includes(url)));
    if (!existing) S.smooth(() => S.ui.set({ post: pid, sel: [] }));
  };

  return (
    <Modal title={existing ? 'Edit post' : 'New post'} size="wide" onClose={onClose}
      foot={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!title.trim() || busy} onClick={save}>{busy ? <span className="spinner" /> : <Icon name="check" size={16} />} {existing ? 'Save' : 'Post'}</button>
      </>}>
      <div className="field">
        <label className="label">Title</label>
        <input className="input" autoFocus value={title} maxLength={200} placeholder="What is this post about?" onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label className="label">Text</label>
        <textarea className="textarea" rows={7} value={text} placeholder="Write anything. Links get previews. Markdown works: **bold**, *italic*, `code`, > quotes, - lists" onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="field">
        <label className="label">Tags</label>
        {forumTags.length > 0 && (
          <div className="chips" style={{ marginBottom: 8 }}>
            {forum.data.tags.map((t) => (
              <button key={t.name} type="button" className={`chip ${tags.includes(t.name) ? 'accent' : ''}`}
                onClick={() => setTags(tags.includes(t.name) ? tags.filter((x) => x !== t.name) : [...tags, t.name])}>
                {t.emoji ? t.emoji + ' ' : ''}{t.name}
              </button>
            ))}
          </div>
        )}
        <TagInput value={tags} onChange={setTags} suggestions={[...new Set([...forumTags, ...S.allTags(forum?.data.ws)])]} />
      </div>
      <div className="row" style={{ gap: 18, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <ImagePick label="Thumbnail" hint="Shown on the right in the post list." value={thumb} onChange={setThumb} />
        <ImagePick label="Cover image" hint="Shown big in gallery view and atop the post." value={cover} onChange={setCover} wide />
      </div>
      <div className="field">
        <label className="label">Attachments</label>
        <div className="chips">
          {files.map((f, i) => (
            <span key={(f.id || f.name) + i} className="chip">{f.name}<button className="x" type="button" onClick={() => setFiles(files.filter((x) => x !== f))}><Icon name="x" size={11} stroke={3} /></button></span>
          ))}
          <button type="button" className="chip" onClick={async () => setFiles([...files, ...(await pickFiles())])}><Icon name="plus" size={12} /> Add files</button>
        </div>
        {!thumb && files.some((f) => (f.type || '').startsWith('image/')) && <div className="hint">The first image is used as the thumbnail when none is set.</div>}
      </div>
    </Modal>
  );
}
