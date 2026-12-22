// Right-hand panel: properties of the selection, or details of the current channel.
import { useEffect, useState } from 'react';
import * as S from '../lib/store.js';
import * as A from '../lib/actions.js';
import { LinkControls } from './LinkTools.jsx';
import { confirmNewLinks, libraryLinks, linkKey, retainedInfo } from '../lib/library.js';
import { COLORS, findUrls, embedUrl, fmtBytes, fmtDate, fmtTime, youtubeId } from '../lib/util.js';
import { FONTS } from './RichText.jsx';
import { kindIcon, kindLabel } from './Cards.jsx';
import { FileIcon, Icon, Seg, Swatches, TagInput, Toggle, openLightbox, pickFiles, saveFile } from './ui.jsx';

const LINE_COLORS = [
  { id: 'default', label: 'Default', v: '' },
  { id: 'indigo', label: 'Indigo', v: '#6366f1' },
  { id: 'sky', label: 'Sky', v: '#0ea5e9' },
  { id: 'green', label: 'Green', v: '#22c55e' },
  { id: 'amber', label: 'Amber', v: '#f59e0b' },
  { id: 'red', label: 'Red', v: '#ef4444' },
  { id: 'pink', label: 'Pink', v: '#ec4899' },
  { id: 'slate', label: 'Slate', v: '#334155' },
];
const SIZES = [{ value: 13, label: 'S' }, { value: 15, label: 'M' }, { value: 19, label: 'L' }, { value: 26, label: 'XL' }];

/** A text field that saves when it loses focus (or on Enter for single lines). */
function Field({ label, value, onSave, multiline, placeholder, mono }) {
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  const commit = () => { if (v !== (value || '') && onSave(v) === false) setV(value || ''); };
  const P = {
    value: v, placeholder, onChange: (e) => setV(e.target.value), onBlur: commit,
    onKeyDown: (e) => { e.stopPropagation(); if (e.key === 'Enter' && !multiline) e.currentTarget.blur(); if (e.key === 'Escape') { setV(value || ''); e.currentTarget.blur(); } },
    style: mono ? { fontFamily: 'var(--mono)', fontSize: 12.5 } : undefined,
  };
  return (
    <div className="field">
      {label && <label className="label">{label}</label>}
      {multiline ? <textarea className="textarea" rows={4} {...P} /> : <input className="input" {...P} />}
    </div>
  );
}

function Sec({ title, children, right }) {
  return (
    <div className="insp-sec">
      {title && <h4 className="row" style={{ justifyContent: 'space-between' }}>{title}{right}</h4>}
      {children}
    </div>
  );
}

function Opts({ value, options, onChange }) {
  return (
    <div className="opt-grid">
      {options.map((o) => (
        <button key={o.value} type="button" className={`opt ${value === o.value ? 'on' : ''}`} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={18} />}
          <span style={o.font ? { fontFamily: o.font } : undefined}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

function CommonSections({ r, ws }) {
  const d = r.data;
  const ch = S.live(d.ch);
  return (
    <>
      <Sec title="Tags">
        <TagInput value={d.tags || []} suggestions={S.allTags(ws)} onChange={(tags) => S.update(r.id, { tags })} />
      </Sec>
      <Sec>
        <div className="insp-row"><span className="row"><Icon name="pin" size={15} /> Pinned</span><Toggle on={d.pinned} onChange={(v) => S.update(r.id, { pinned: v })} /></div>
        <div className="insp-row"><span className="row"><Icon name="star" size={15} /> Starred</span><Toggle on={d.starred} onChange={(v) => S.update(r.id, { starred: v })} /></div>
        {d.pos && <div className="insp-row"><span className="row"><Icon name="lock" size={15} /> Lock position</span><Toggle on={d.locked} onChange={(v) => S.update(r.id, { locked: v })} /></div>}
      </Sec>
      <Sec title="Details">
        <div className="insp-row"><span>Added</span><span className="muted small">{fmtTime(d.ts)}</span></div>
        {d.edited && <div className="insp-row"><span>Edited</span><span className="muted small">{fmtTime(d.edited)}</span></div>}
        {ch && <div className="insp-row"><span>Channel</span><span className="muted small ellipsis">{ch.data.name}</span></div>}
        <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <button className="btn sm" onClick={() => S.openModal('pickChannel', { title: 'Move to channel', onPick: (c) => { A.moveToChannel([r.id], c); S.toast('Moved', { type: 'success' }); } })}>
            <Icon name="arrowRight" size={14} /> Move
          </button>
          <button className="btn sm" onClick={() => S.ui.set({ sel: A.duplicate([r.id]) })}><Icon name="copy" size={14} /> Duplicate</button>
          <button className="btn sm danger" onClick={() => { S.remove(r.id); S.ui.set({ sel: [] }); S.toast('Moved to trash', { action: { label: 'Undo', onClick: S.undo } }); }}>
            <Icon name="trash" size={14} /> Delete
          </button>
        </div>
      </Sec>
    </>
  );
}

function NoteProps({ r }) {
  const st = r.data.style || {};
  const set = (patch) => S.update(r.id, { style: { ...st, ...patch } });
  return (
    <>
      <Sec title="Colour"><Swatches colors={COLORS} value={r.data.color || ''} onChange={(color) => S.update(r.id, { color })} /></Sec>
      <Sec title="Font">
        <Opts value={st.font || ''} onChange={(font) => set({ font })} options={FONTS.map((f) => ({ value: f.id, label: f.label, font: f.css }))} />
      </Sec>
      <Sec title="Text">
        <div className="insp-row"><span>Size</span><Seg value={st.size || 15} options={SIZES} onChange={(size) => set({ size })} /></div>
        <div className="insp-row"><span>Align</span>
          <Seg value={st.align || 'left'} onChange={(align) => set({ align })} options={[
            { value: 'left', icon: 'alignLeft', title: 'Left' }, { value: 'center', icon: 'alignCenter', title: 'Center' }, { value: 'right', icon: 'alignRight', title: 'Right' },
          ]} />
        </div>
        <div className="insp-row"><span>Text box (no background)</span><Toggle on={st.transparent} onChange={(transparent) => set({ transparent })} /></div>
        <button className="btn sm block" style={{ marginTop: 8 }} onClick={() => S.ui.set({ editing: r.id })}><Icon name="edit" size={14} /> Edit text</button>
      </Sec>
    </>
  );
}

function LinkProps({ r }) {
  const d = r.data;
  const busy = S.useStore(A.previewing, (s) => !!s[r.id]);
  const canEmbed = !!(d.embed || embedUrl(d.url));
  return (
    <>
      <Sec>
        <Field label="Address" value={d.url} mono onSave={(url) => {
          if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
          if (!linkKey(url) || !confirmNewLinks([url], [d.url], r.id)) return false;
          S.update(r.id, { url, linkInfo: retainedInfo(d, [url]), title: '', desc: '', image: '', site: '', icon: '', keywords: undefined, embed: undefined, layout: youtubeId(url) ? 'embed' : d.layout });
          A.fillPreview(r.id);
        }} />
        <Field label="Title" value={d.title} onSave={(title) => S.update(r.id, { title })} />
        <Field label="Description" value={d.desc} multiline onSave={(desc) => S.update(r.id, { desc })} />
        <div className="row">
          <a data-id={r.id} className="btn sm" href={d.url} target="_blank" rel="noreferrer"><Icon name="external" size={14} /> Open</a>
          <button className="btn sm" onClick={() => A.copyText(d.url)}><Icon name="copy" size={14} /> Copy</button>
          <button className="btn sm" disabled={busy} onClick={() => { S.update(r.id, { title: '', desc: '', image: '' }); A.fillPreview(r.id); }}>
            {busy ? <span className="spinner" /> : <Icon name="refresh" size={14} />} Refresh
          </button>
        </div>
      </Sec>
      {libraryLinks([r]).map(l => <Sec title="Read later" key={l.key}><LinkControls l={l} /></Sec>)}
      <Sec title="Layout">
        <Opts value={d.layout || 'card'} onChange={(layout) => S.update(r.id, { layout })} options={[
          { value: 'card', label: 'Card', icon: 'rows' },
          { value: 'compact', label: 'Compact', icon: 'minus' },
          { value: 'image', label: 'Image', icon: 'image' },
          ...(canEmbed ? [{ value: 'embed', label: 'Player', icon: 'play' }] : []),
        ]} />
      </Sec>
      <Sec title="Colour"><Swatches colors={COLORS} value={d.color && COLORS.some((c) => c.v === d.color) ? d.color : ''} onChange={(color) => S.update(r.id, { color })} /></Sec>
    </>
  );
}

function ImageProps({ r }) {
  const d = r.data;
  const files = d.files || [];
  return (
    <>
      <Sec title="Layout">
        <Opts value={d.layout || 'cover'} onChange={(layout) => S.update(r.id, { layout })} options={[
          { value: 'cover', label: 'Fill', icon: 'image' },
          { value: 'contain', label: 'Fit', icon: 'fit' },
          { value: 'polaroid', label: 'Polaroid', icon: 'note' },
          { value: 'circle', label: 'Circle', icon: 'smile' },
          { value: 'grid', label: 'Grid', icon: 'layoutGrid' },
          { value: 'carousel', label: 'Carousel', icon: 'chevRight' },
        ]} />
      </Sec>
      <Sec>
        <Field label="Caption" value={d.caption} onSave={(caption) => S.update(r.id, { caption })} />
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn sm" onClick={() => openLightbox(files.filter((f) => !f.missing))}><Icon name="eye" size={14} /> View</button>
          <button className="btn sm" onClick={async () => {
            const picked = await pickFiles({ accept: 'image/*' });
            const refs = [];
            for (const f of picked) refs.push(await S.addFile(f, f.name));
            if (refs.length) S.update(r.id, { files: [...files, ...refs], layout: d.layout === 'cover' || !d.layout ? 'grid' : d.layout });
          }}><Icon name="plus" size={14} /> Add images</button>
          <button className="btn sm" onClick={() => files.forEach(saveFile)}><Icon name="download" size={14} /> Download</button>
        </div>
        <div className="muted small" style={{ marginTop: 8 }}>{files.length} image{files.length === 1 ? '' : 's'} · {fmtBytes(files.reduce((n, f) => n + (f.size || 0), 0))}</div>
      </Sec>
    </>
  );
}

function FilesList({ r }) {
  const files = r.data.files || [];
  if (!files.length) return null;
  return (
    <Sec title={`Files (${files.length})`}>
      <div className="col" style={{ gap: 6 }}>
        {files.map((f) => (
          <div key={f.id} className="file-row">
            <FileIcon file={f} />
            <div className="file-meta"><b title={f.name}>{f.name}</b><span>{fmtBytes(f.size)}{f.missing ? ` · ${f.missing}` : ''}</span></div>
            {!f.missing && <button className="icon-btn sm" title="Download" onClick={() => saveFile(f)}><Icon name="download" size={15} /></button>}
          </div>
        ))}
      </div>
    </Sec>
  );
}

function EdgeProps({ r }) {
  const d = r.data;
  return (
    <>
      <Sec><Field label="Label" value={d.label} placeholder="e.g. leads to" onSave={(label) => S.update(r.id, { label })} /></Sec>
      <Sec title="Line">
        <Swatches colors={LINE_COLORS} value={d.color || ''} onChange={(color) => S.update(r.id, { color })} />
        <div className="insp-row" style={{ marginTop: 10 }}><span>Style</span>
          <Seg value={d.style || 'solid'} onChange={(style) => S.update(r.id, { style })} options={[{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }]} />
        </div>
        <div className="insp-row"><span>Shape</span>
          <Seg value={d.curve || 'curved'} onChange={(curve) => S.update(r.id, { curve })} options={[{ value: 'curved', label: 'Curve' }, { value: 'straight', label: 'Straight' }, { value: 'elbow', label: 'Elbow' }]} />
        </div>
        <div className="insp-row"><span>Arrows</span>
          <Seg value={d.arrow ?? 'end'} onChange={(arrow) => S.update(r.id, { arrow })} options={[{ value: 'none', label: 'None' }, { value: 'end', label: 'End' }, { value: 'both', label: 'Both' }]} />
        </div>
        <div className="insp-row"><span>Thickness</span>
          <Seg value={d.width || 2} onChange={(width) => S.update(r.id, { width })} options={[{ value: 1.5, label: 'Thin' }, { value: 2, label: 'Normal' }, { value: 3.5, label: 'Bold' }]} />
        </div>
      </Sec>
      <Sec>
        <div className="row">
          <button className="btn sm" onClick={() => S.update(r.id, { from: d.to, to: d.from })}><Icon name="refresh" size={14} /> Reverse</button>
          <button className="btn sm danger" onClick={() => { S.remove(r.id); S.ui.set({ sel: [] }); }}><Icon name="trash" size={14} /> Delete</button>
        </div>
      </Sec>
    </>
  );
}

function align(ids, how) {
  const recs = ids.map((id) => S.live(id)).filter((r) => r?.data.pos && !r.data.locked);
  if (recs.length < 2) return S.toast('Place the cards on the canvas first (drag them once).');
  const el = (id) => document.querySelector(`.card-shell[data-id="${CSS.escape(id)}"]`);
  const box = (r) => ({ ...r.data.pos, h: r.data.pos.h || el(r.id)?.offsetHeight || 150, w: r.data.pos.w || 280 });
  const bs = recs.map(box);
  const minX = Math.min(...bs.map((b) => b.x)), maxX = Math.max(...bs.map((b) => b.x + b.w));
  const minY = Math.min(...bs.map((b) => b.y)), maxY = Math.max(...bs.map((b) => b.y + b.h));
  S.transact(() => {
    if (how === 'distH' || how === 'distV') {
      const horiz = how === 'distH';
      const order = recs.map((r, i) => [r, bs[i]]).sort((a, b) => (horiz ? a[1].x - b[1].x : a[1].y - b[1].y));
      const total = order.reduce((n, [, b]) => n + (horiz ? b.w : b.h), 0);
      const gap = ((horiz ? maxX - minX : maxY - minY) - total) / (order.length - 1);
      let at = horiz ? minX : minY;
      for (const [r, b] of order) {
        S.update(r.id, { pos: { ...r.data.pos, [horiz ? 'x' : 'y']: Math.round(at) } });
        at += (horiz ? b.w : b.h) + gap;
      }
      return;
    }
    recs.forEach((r, i) => {
      const b = bs[i];
      const p = { ...r.data.pos };
      if (how === 'left') p.x = minX;
      if (how === 'right') p.x = maxX - b.w;
      if (how === 'centerH') p.x = Math.round((minX + maxX) / 2 - b.w / 2);
      if (how === 'top') p.y = minY;
      if (how === 'bottom') p.y = maxY - b.h;
      if (how === 'middle') p.y = Math.round((minY + maxY) / 2 - b.h / 2);
      S.update(r.id, { pos: p });
    });
  });
}

function MultiProps({ ids, ws }) {
  const recs = ids.map((id) => S.live(id)).filter(Boolean);
  const items = recs.filter((r) => r.data.kind !== 'edge');
  const allTags = [...new Set(items.flatMap((r) => r.data.tags || []))];
  const B = (icon, how, title) => <button key={how} className="icon-btn tip down" data-tip={title} onClick={() => align(ids, how)}><Icon name={icon} size={17} /></button>;
  return (
    <>
      <Sec>
        <div className="row"><b style={{ fontSize: 15 }}>{recs.length} selected</b></div>
        <div className="muted small" style={{ marginTop: 4 }}>
          {Object.entries(recs.reduce((m, r) => ({ ...m, [r.data.kind]: (m[r.data.kind] || 0) + 1 }), {})).map(([k, n]) => `${n} ${kindLabel(k).toLowerCase()}${n > 1 ? 's' : ''}`).join(' · ')}
        </div>
      </Sec>
      <Sec title="Arrange">
        <div className="row" style={{ gap: 2, flexWrap: 'wrap' }}>
          {B('alignLeft', 'left', 'Align left')}{B('alignCenter', 'centerH', 'Align centres')}{B('alignRight', 'right', 'Align right')}
          {B('alignTop', 'top', 'Align top')}{B('alignMiddle', 'middle', 'Align middles')}{B('alignBottom', 'bottom', 'Align bottom')}
          {B('distribute', 'distH', 'Distribute horizontally')}{B('rows', 'distV', 'Distribute vertically')}
        </div>
      </Sec>
      <Sec title="Colour"><Swatches colors={COLORS} value="" onChange={(color) => S.transact(() => items.forEach((r) => S.update(r.id, { color })))} /></Sec>
      <Sec title="Tags (all selected)">
        <TagInput value={allTags.filter((t) => items.every((r) => (r.data.tags || []).includes(t)))} suggestions={S.allTags(ws)}
          onChange={(next) => S.transact(() => items.forEach((r) => {
            const common = allTags.filter((t) => items.every((x) => (x.data.tags || []).includes(t)));
            const removed = common.filter((t) => !next.includes(t));
            const tags = [...new Set([...(r.data.tags || []).filter((t) => !removed.includes(t)), ...next])];
            S.update(r.id, { tags });
          }))} />
      </Sec>
      <Sec>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn sm" onClick={() => S.transact(() => items.forEach((r) => S.update(r.id, { locked: true })))}><Icon name="lock" size={14} /> Lock</button>
          <button className="btn sm" onClick={() => S.transact(() => items.forEach((r) => S.update(r.id, { locked: false })))}><Icon name="unlock" size={14} /> Unlock</button>
          <button className="btn sm" onClick={() => S.openModal('pickChannel', { title: `Move ${items.length} items`, onPick: (c) => { A.moveToChannel(items.map((r) => r.id), c); S.ui.set({ sel: [] }); } })}><Icon name="arrowRight" size={14} /> Move</button>
          <button className="btn sm danger" onClick={() => { S.remove(ids); S.ui.set({ sel: [] }); S.toast(`Deleted ${ids.length} items`, { action: { label: 'Undo', onClick: S.undo } }); }}><Icon name="trash" size={14} /> Delete</button>
        </div>
      </Sec>
    </>
  );
}

function ChannelInfo({ ch }) {
  const r = S.live(ch);
  if (!r) return <div className="empty-state"><p>Nothing selected.</p></div>;
  const d = r.data;
  const items = S.itemsOf(ch).filter((x) => x.data.kind !== 'edge');
  const count = (k) => items.filter((x) => x.data.kind === k).length;
  const files = items.reduce((n, x) => n + (x.data.files?.length || 0), 0);
  const tags = {};
  for (const x of items) for (const t of x.data.tags || []) tags[t] = (tags[t] || 0) + 1;
  const kids = S.channelsOf(d.ws).filter((c) => c.data.parent === ch);
  return (
    <>
      <Sec>
        <div className="row" style={{ gap: 10 }}>
          <div className="p-ico" style={{ width: 42, height: 42, borderRadius: 12, background: 'var(--surface-3)', display: 'grid', placeItems: 'center', fontSize: 20 }}>
            {d.emoji || <Icon name={d.kind === 'forum' ? 'forum' : 'hash'} />}
          </div>
          <div className="grow"><b style={{ fontSize: 15 }}>{d.name}</b><div className="muted small">{d.kind === 'forum' ? 'Forum' : d.thread ? 'Subchannel' : 'Channel'}</div></div>
          <button className="icon-btn" title="Edit channel" onClick={() => S.openModal('channel', { id: ch })}><Icon name="settings" /></button>
        </div>
        {d.topic && <p className="small" style={{ color: 'var(--text-2)', margin: '10px 0 0' }}>{d.topic}</p>}
      </Sec>
      <Sec title="Contents">
        <div className="stat-row" style={{ gridTemplateColumns: '1fr 1fr', margin: 0 }}>
          {[['Messages', count('msg')], ['Posts', count('post')], ['Notes', count('note')], ['Links', count('link')], ['Images', count('image')], ['Files', files]]
            .filter(([, n], i) => n || i < 2).map(([l, n]) => <div key={l} className="stat"><b>{n.toLocaleString()}</b><span>{l}</span></div>)}
        </div>
      </Sec>
      {kids.length > 0 && (
        <Sec title="Subchannels">
          {kids.sort(S.byPos).map((k) => (
            <div key={k.id} className="ch-row" onClick={() => S.openChannel(k.id)}><span className="ch-ico"><Icon name="thread" size={15} /></span><span className="ch-name">{k.data.name}</span></div>
          ))}
        </Sec>
      )}
      {Object.keys(tags).length > 0 && (
        <Sec title="Tags here">
          <div className="chips">
            {Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([t, n]) => (
              <button key={t} className="chip accent" onClick={() => S.ui.set({ search: { q: `in:${d.name} tag:${t}` } })}>#{t} <span style={{ opacity: 0.6 }}>{n}</span></button>
            ))}
          </div>
        </Sec>
      )}
      <Sec>
        <div className="muted small">Tip: select a card or message to see its properties here.</div>
        {d.discord && <div className="muted small" style={{ marginTop: 6 }}>Imported from Discord · {fmtDate(S.get(d.ws)?.data.source?.importedAt)}</div>}
      </Sec>
    </>
  );
}

export default function Inspector() {
  S.useData();
  const sel = S.useStore(S.ui, (s) => s.sel);
  const ch = S.useStore(S.ui, (s) => s.ch);
  const ws = S.useStore(S.ui, (s) => s.ws);
  const recs = sel.map((id) => S.live(id)).filter(Boolean);
  const r = recs.length === 1 ? recs[0] : null;
  const title = recs.length > 1 ? 'Selection' : r ? kindLabel(r.data.kind) : 'Channel';
  return (
    <aside className="inspector">
      <div className="insp-head">
        {r && <Icon name={kindIcon(r.data.kind)} size={17} />}
        <h3>{title}</h3>
        {recs.length > 0 && <button className="icon-btn sm" title="Clear selection" onClick={() => S.ui.set({ sel: [] })}><Icon name="x" size={15} /></button>}
        <button className="icon-btn sm" title="Hide panel" onClick={() => S.ui.set({ inspector: false })}><Icon name="panelRight" size={16} /></button>
      </div>
      <div className="insp-body" key={r?.id || recs.length}>
        {recs.length > 1 && <MultiProps ids={recs.map((x) => x.id)} ws={ws} />}
        {r && r.data.kind === 'note' && <NoteProps r={r} />}
        {r && r.data.kind === 'link' && <LinkProps r={r} />}
        {r && r.data.kind === 'image' && <ImageProps r={r} />}
        {r && r.data.kind === 'file' && <FilesList r={r} />}
        {r && (r.data.kind === 'msg' || r.data.kind === 'post') && (
          <>
            <Sec>
              {r.data.kind === 'post' && <Field label="Title" value={r.data.title} onSave={(title) => S.update(r.id, { title })} />}
              <Field label={r.data.kind === 'post' ? 'Post text (Markdown)' : 'Message (Markdown)'} value={r.data.text} multiline onSave={(text) => {
                const urls = findUrls(text);
                if (!confirmNewLinks(urls, findUrls(r.data.text), r.id)) return false;
                const changed = urls.join() !== findUrls(r.data.text).join();
                S.update(r.id, { text, edited: Date.now(), ...(changed ? { embeds: undefined, linkInfo: retainedInfo(r.data, urls) } : {}) });
                if (changed) A.fillEmbeds(r.id);
              }} />
              {r.data.author?.name && <div className="insp-row"><span>From</span><span className="muted small">{r.data.author.name}</span></div>}
              {r.data.kind === 'post' && <button className="btn sm" onClick={() => S.smooth(() => S.ui.set({ mode: 'chat', post: r.id, sel: [] }))}><Icon name="forum" size={14} /> Open post</button>}
            </Sec>
            <Sec title="Colour on canvas"><Swatches colors={COLORS} value={r.data.color || ''} onChange={(color) => S.update(r.id, { color })} /></Sec>
            <FilesList r={r} />
          </>
        )}
        {r && r.data.kind === 'edge' && <EdgeProps r={r} />}
        {r && r.data.kind !== 'edge' && <CommonSections r={r} ws={ws} />}
        {!recs.length && <ChannelInfo ch={ch} />}
      </div>
    </aside>
  );
}
