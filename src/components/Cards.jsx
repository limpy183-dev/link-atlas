// How each kind of item looks: as a canvas card, and as message content in chat / forum posts.
import { memo, useEffect, useMemo, useState } from 'react';
import * as S from '../lib/store.js';
import { md, mdPlain } from '../lib/markdown.js';
import { cleanHtml, previewing } from '../lib/actions.js';
import { domain, fmtBytes, fmtTime, fileKind, embedUrl, stripHtml, timeAgo } from '../lib/util.js';
import { Avatar, Favicon, FileImg, FileIcon, Icon, openLightbox, saveFile } from './ui.jsx';

// ---------------------------------------------------------------- markdown context (mentions, custom emoji)

export function useMdCtx(wsId) {
  const ws = S.get(wsId);
  const [, setN] = useState(0);
  const emojis = ws?.data.emojis;
  useEffect(() => {
    if (!emojis) return;
    let alive = true;
    Promise.all(Object.values(emojis).map((id) => S.loadFile(id))).then(() => alive && setN((n) => n + 1));
    return () => { alive = false; };
  }, [emojis]);
  return useMemo(() => ({
    user: (id) => ws?.data.people?.[id],
    role: (id) => ws?.data.roles?.[id],
    channel: (id) => S.get('dc-' + id)?.data.name,
    emoji: (id) => (emojis?.[id] ? S.fileUrlNow(emojis[id]) : null),
  }), [ws, emojis]);
}

export function Markdown({ text, ctx, className = '' }) {
  const html = useMemo(() => md(text, ctx), [text, ctx]);
  if (!text) return null;
  return (
    <div className={`md ${className}`} dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const sp = e.target.closest('.spoiler');
        if (sp) sp.classList.toggle('open');
        const ch = e.target.closest('.mention.ch');
        if (ch) S.openChannel('dc-' + ch.dataset.ch);
      }} />
  );
}

export function RichHtml({ html, className = '', onToggleCheck }) {
  const clean = useMemo(() => cleanHtml(html), [html]);
  return (
    <div className={`rt ${className}`} dangerouslySetInnerHTML={{ __html: clean }}
      onPointerDown={(e) => {
        const li = e.target.closest('ul.checklist > li');
        if (li && onToggleCheck && e.nativeEvent.offsetX < 22) {
          e.stopPropagation();
          e.preventDefault();
          onToggleCheck(li);
        }
      }} />
  );
}

// ---------------------------------------------------------------- attachments & embeds

const isImg = (f) => f?.type?.startsWith('image/') && !f.missing;

export function Attachments({ files, compact }) {
  if (!files?.length) return null;
  const imgs = files.filter(isImg);
  const others = files.filter((f) => !isImg(f));
  const cols = imgs.length === 1 ? 1 : imgs.length === 2 || imgs.length === 4 ? 2 : 3;
  return (
    <>
      {imgs.length > 0 && (
        <div className={`atts ${imgs.length > 1 ? 'grid' : ''}`} style={{ '--cols': cols }}>
          {imgs.map((f, i) => (
            <div key={f.id + i} className="att-img" style={imgs.length > 1 ? { aspectRatio: '1' } : { maxWidth: Math.min(compact ? 280 : 420, f.w || 420) }}
              onClick={(e) => { e.stopPropagation(); openLightbox(imgs, i); }}>
              <FileImg src={f} alt={f.name} style={imgs.length === 1 && f.w ? { aspectRatio: `${f.w} / ${f.h}` } : undefined} fallback={<Missing f={f} />} />
            </div>
          ))}
        </div>
      )}
      {others.map((f, i) => <Attachment key={f.id + i} f={f} />)}
    </>
  );
}

function Missing({ f }) {
  return <div className="att-missing"><Icon name="file" size={15} />{f.name} · {f.missing || 'not available on this device'}</div>;
}

function Attachment({ f }) {
  const kind = fileKind(f.type, f.name);
  const url = S.useFileUrl(f.missing ? null : f.id);
  if (f.missing) return <div className="atts"><Missing f={f} /></div>;
  if (kind === 'video' && url) return <div className="atts"><div className="att-video"><video src={url} controls preload="metadata" /></div></div>;
  return (
    <div className="atts">
      <div className="att-file">
        <FileIcon file={f} />
        <div className="file-meta">
          <b title={f.name}>{f.name}</b>
          <span>{fmtBytes(f.size)}</span>
          {kind === 'audio' && url && <audio src={url} controls preload="none" style={{ display: 'block', marginTop: 6, height: 32, width: 260 }} />}
        </div>
        <button className="icon-btn" title="Download" onClick={(e) => { e.stopPropagation(); saveFile(f); }}><Icon name="download" /></button>
      </div>
    </div>
  );
}

export function Embed({ e, ctx }) {
  const [play, setPlay] = useState(false);
  const player = e.embed || (e.type === 'video' && embedUrl(e.url));
  const big = e.image || (player && e.thumb);
  return (
    <div className="embed" style={{ '--e-color': e.color || undefined }}>
      <div className="e-main">
        {(e.site || e.icon) && <div className="e-site">{e.icon && <Favicon url={e.url} icon={e.icon} size={14} />}{e.site}</div>}
        {e.author && <div className="e-author">{e.authorIcon && <FileImg src={e.authorIcon} className="embed-icon" />}{e.author}</div>}
        {e.title && (e.url ? <a className="e-title" href={e.url} target="_blank" rel="noreferrer" onClick={(ev) => ev.stopPropagation()}>{e.title}</a> : <div className="e-title">{e.title}</div>)}
        {e.desc && <Markdown className="e-desc" text={e.desc} ctx={ctx} />}
        {e.fields?.length > 0 && (
          <div className="e-fields">{e.fields.map((f, i) => <div key={i}><b>{f.name}</b><Markdown text={f.value} ctx={ctx} /></div>)}</div>
        )}
        {player && (play
          ? <iframe className="e-player" src={`${player}${player.includes('?') ? '&' : '?'}autoplay=1`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen title={e.title || 'video'} />
          : <div className="e-play" onClick={(ev) => { ev.stopPropagation(); setPlay(true); }}><FileImg src={e.thumb || e.image} alt="" fallback={<div style={{ aspectRatio: '16/9', background: '#111' }} />} /></div>)}
        {!player && e.video && <video className="e-image" src={S.fileUrlNow(e.video.id) || undefined} autoPlay loop muted playsInline />}
        {!player && big && <FileImg className="e-image" src={big} alt="" onClick={(ev) => { ev.stopPropagation(); openLightbox([big.id ? big : { url: big.url, name: e.title }], 0); }} />}
        {e.footer && <div className="e-footer">{e.footerIcon && <FileImg src={e.footerIcon} className="embed-icon" />}{e.footer}</div>}
      </div>
      {!big && !player && e.thumb && <FileImg className="e-thumb" src={e.thumb} alt="" />}
    </div>
  );
}

export function Reactions({ list, wsEmoji }) {
  if (!list?.length) return null;
  return (
    <div className="reactions">
      {list.map((r, i) => (
        <span key={i} className="reaction" title={typeof r.e === 'object' ? `:${r.e.name}:` : r.e}>
          {typeof r.e === 'object' ? (r.e.id ? <FileImg src={{ id: r.e.id }} alt={r.e.name} fallback={`:${r.e.name}:`} /> : `:${r.e.name}:`) : r.e}
          {r.n}
        </span>
      ))}
    </div>
  );
}

/** The body of any item when shown as a message (chat, post body, replies). */
export function ItemContent({ item, ctx }) {
  const d = item.data;
  const loading = S.useStore(previewing, (s) => !!s[item.id]);
  if (d.kind === 'note') return <RichHtml html={d.html} className={`m-text ${d.style?.font ? 'font-' + d.style.font : ''}`} />;
  if (d.kind === 'link') {
    return (
      <>
        {d.caption && <div className="m-text">{d.caption}</div>}
        <div className="m-text md"><a href={d.url} target="_blank" rel="noreferrer">{d.url}</a></div>
        {loading && !d.title ? <div className="embed loading"><div className="e-main"><div className="skeleton loading-line" style={{ width: '40%' }} /><div className="skeleton loading-line" style={{ width: '80%' }} /></div></div>
          : (d.title || d.desc) && <Embed e={{ url: d.url, title: d.title, desc: d.desc, site: d.site, icon: d.icon, color: d.color, thumb: d.image ? { url: d.image } : null, embed: d.embed }} ctx={ctx} />}
      </>
    );
  }
  if (d.kind === 'image' || d.kind === 'file') {
    return <>{d.caption && <div className="m-text">{d.caption}</div>}<Attachments files={d.files} /></>;
  }
  return (
    <>
      {d.text && <Markdown className="m-text" text={d.text} ctx={ctx} />}
      <Attachments files={d.files} />
      {d.embeds?.map((e, i) => <Embed key={i} e={e} ctx={ctx} />)}
      {loading && !d.embeds?.length && <div className="embed loading"><div className="e-main"><div className="skeleton loading-line" style={{ width: '35%' }} /><div className="skeleton loading-line" style={{ width: '75%' }} /></div></div>}
    </>
  );
}

// ---------------------------------------------------------------- canvas cards

function Tags({ tags }) {
  if (!tags?.length) return null;
  return <div className="card-tags">{tags.slice(0, 6).map((t) => <span key={t} className="chip accent">#{t}</span>)}</div>;
}

function LinkCardBody({ item }) {
  const d = item.data;
  const loading = S.useStore(previewing, (s) => !!s[item.id]);
  const layout = d.layout || 'card';
  const open = (e) => { e.stopPropagation(); };
  const player = d.embed || embedUrl(d.url);
  const title = d.title || domain(d.url);
  if (layout === 'embed' && player) {
    return (
      <div className="link-card" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <iframe className="lc-embed" src={player} title={title} allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen style={{ pointerEvents: 'auto' }} />
        <div className="lc-body">
          <div className="lc-site"><Favicon url={d.url} icon={d.icon} />{d.site || domain(d.url)}</div>
          <a className="lc-title" href={d.url} target="_blank" rel="noreferrer" onPointerDown={open}>{title}</a>
        </div>
      </div>
    );
  }
  if (layout === 'image' && d.image) {
    return (
      <div className="link-card image-only" style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
        <div className="lc-img" style={{ backgroundImage: `url("${d.image}")` }} />
        <a className="lc-overlay" href={d.url} target="_blank" rel="noreferrer" onPointerDown={open}>{title}</a>
      </div>
    );
  }
  if (layout === 'compact') {
    return (
      <div className="link-card compact">
        <div className="lc-body">
          <Favicon url={d.url} icon={d.icon} size={20} />
          <div className="grow">
            <a className="lc-title" href={d.url} target="_blank" rel="noreferrer" onPointerDown={open}>{title}</a>
            <div className="lc-site">{domain(d.url)}</div>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="link-card" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {loading && !d.image ? <div className="lc-img skeleton" style={{ borderRadius: 0 }} /> : d.image && <div className="lc-img" style={{ backgroundImage: `url("${d.image}")` }} />}
      <div className="lc-body">
        <div className="lc-site"><Favicon url={d.url} icon={d.icon} />{d.site || domain(d.url)}</div>
        {loading && !d.title ? <><div className="skeleton loading-line" style={{ width: '85%' }} /><div className="skeleton loading-line" style={{ width: '60%' }} /></> : (
          <>
            <a className="lc-title" href={d.url} target="_blank" rel="noreferrer" onPointerDown={open}>{title}</a>
            {d.desc && <div className="lc-desc">{d.desc}</div>}
            {d.caption && <div className="lc-desc" style={{ color: 'var(--text)', fontStyle: 'italic', marginTop: 4 }}>“{d.caption}”</div>}
          </>
        )}
      </div>
    </div>
  );
}

function ImageCardBody({ item }) {
  const d = item.data;
  const files = (d.files || []).filter(isImg);
  const [idx, setIdx] = useState(0);
  const layout = d.layout || 'cover';
  if (!files.length) return <div className="card-pad muted"><Icon name="image" /> No image</div>;
  const show = layout === 'carousel' ? [files[idx % files.length]] : layout === 'grid' ? files : [files[0]];
  const cols = show.length === 1 ? 1 : show.length <= 4 ? 2 : 3;
  return (
    <div className={`img-card ${layout === 'contain' ? 'fit-contain' : ''} ${layout === 'polaroid' ? 'polaroid' : ''}`} style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}
      onDoubleClick={(e) => { e.stopPropagation(); openLightbox(files, layout === 'carousel' ? idx % files.length : 0); }}>
      <div className="ic-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, flex: 1, minHeight: 0, borderRadius: layout === 'circle' ? '50%' : undefined, overflow: 'hidden' }}>
        {show.map((f, i) => <FileImg key={f.id + i} src={f} alt={f.name} fallback={<div className="att-missing" style={{ height: '100%' }}>{f.name}</div>} />)}
      </div>
      {layout === 'carousel' && files.length > 1 && (
        <div className="carousel-nav">{files.map((f, i) => <button key={i} className={i === idx % files.length ? 'on' : ''} onPointerDown={(e) => { e.stopPropagation(); setIdx(i); }} />)}</div>
      )}
      {d.caption && <div className="caption">{d.caption}</div>}
    </div>
  );
}

function FileCardBody({ item }) {
  const d = item.data;
  const f = d.files?.[0];
  const url = S.useFileUrl(f && !f.missing ? f.id : null);
  if (!f) return null;
  const kind = fileKind(f.type, f.name);
  return (
    <div className="file-card" style={{ height: '100%' }}>
      <div className="file-row">
        <FileIcon file={f} />
        <div className="file-meta"><b title={f.name}>{f.name}</b><span>{fmtBytes(f.size)}{f.missing ? ` · ${f.missing}` : ''}</span></div>
        {!f.missing && <button className="icon-btn" title="Download" onPointerDown={(e) => e.stopPropagation()} onClick={() => saveFile(f)}><Icon name="download" /></button>}
      </div>
      {url && kind === 'audio' && <audio src={url} controls preload="none" onPointerDown={(e) => e.stopPropagation()} />}
      {url && kind === 'video' && <video src={url} controls preload="metadata" onPointerDown={(e) => e.stopPropagation()} />}
      {url && kind === 'pdf' && <iframe src={url} title={f.name} />}
      {d.files.length > 1 && <div className="muted small">+ {d.files.length - 1} more file{d.files.length > 2 ? 's' : ''}</div>}
    </div>
  );
}

function MsgCardBody({ item, ctx }) {
  const d = item.data;
  const imgs = (d.files || []).filter(isImg);
  const others = (d.files || []).filter((f) => !isImg(f));
  const e = d.embeds?.[0];
  return (
    <div className="msg-card">
      <div className="mc-head">
        <Avatar name={d.author?.name || 'You'} file={d.author?.avatar} size={22} />
        <b className="ellipsis">{d.author?.name || 'You'}</b>
        <span className="muted small" style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>{timeAgo(d.ts)}</span>
      </div>
      {d.system ? <div className="muted mc-text">{d.system}</div> : d.text && <Markdown className="mc-text" text={d.text} ctx={ctx} />}
      {imgs.length > 0 && <div className="mc-thumbs">{imgs.slice(0, 6).map((f) => <FileImg key={f.id} src={f} alt="" />)}</div>}
      {others.map((f) => <div key={f.id} className="file-row" style={{ marginTop: 8 }}><FileIcon file={f} /><div className="file-meta"><b>{f.name}</b><span>{fmtBytes(f.size)}</span></div></div>)}
      {e && (
        <div className="embed" style={{ '--e-color': e.color || undefined, marginTop: 8 }}>
          <div className="e-main">
            {e.site && <div className="e-site">{e.site}</div>}
            {e.title && <div className="e-title">{e.title}</div>}
            {e.desc && <div className="e-desc" style={{ WebkitLineClamp: 2 }}>{mdPlain(e.desc)}</div>}
          </div>
          {(e.thumb || e.image) && <FileImg className="e-thumb" style={{ width: 56, height: 56 }} src={e.thumb || e.image} alt="" />}
        </div>
      )}
    </div>
  );
}

function PostCardBody({ item }) {
  const d = item.data;
  const cover = d.cover || d.thumb;
  const replies = S.repliesOf(item.id).length;
  return (
    <div className="post-card" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {cover && <FileImg src={cover} className="pc-cover" style={{ height: 120, objectFit: 'cover', width: '100%' }} alt="" />}
      <div className="pc-body">
        <div className="pc-title">{d.title || 'Untitled post'}</div>
        {(d.text || d.html) && <div className="muted small" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{mdPlain(d.text || stripHtml(d.html))}</div>}
        <div className="row small muted" style={{ gap: 10 }}><span><Icon name="chat" size={13} /> {replies}</span><span>{timeAgo(d.lastTs || d.ts)}</span></div>
      </div>
    </div>
  );
}

/** Content of a canvas card (the note editor is handled by the canvas itself). */
export const CardBody = memo(function CardBody({ item, ctx, onToggleCheck }) {
  const d = item.data;
  switch (d.kind) {
    case 'note':
      return (
        <div className={`note-body rt ${d.style?.font ? 'font-' + d.style.font : ''}`} style={{ textAlign: d.style?.align, fontSize: d.style?.size }}>
          <RichHtml html={d.html} onToggleCheck={onToggleCheck} />
          {d.link && S.live(d.link) && (
            <button className="btn sm" style={{ marginTop: 8 }} onPointerDown={(e) => e.stopPropagation()} onClick={() => S.openChannel(d.link)}>Open channel <Icon name="arrowRight" size={14} /></button>
          )}
        </div>
      );
    case 'link': return <LinkCardBody item={item} />;
    case 'image': return <ImageCardBody item={item} />;
    case 'file': return <FileCardBody item={item} />;
    case 'post': return <PostCardBody item={item} />;
    default: return <MsgCardBody item={item} ctx={ctx} />;
  }
});

export { Tags as CardTags };

export function kindLabel(kind) {
  return { note: 'Note', link: 'Link', image: 'Image', file: 'File', msg: 'Message', post: 'Post', edge: 'Connection' }[kind] || 'Item';
}
export function kindIcon(kind) {
  return { note: 'note', link: 'link', image: 'image', file: 'file', msg: 'chat', post: 'forum', edge: 'connect' }[kind] || 'note';
}
export const itemTime = (d) => fmtTime(d.ts);
