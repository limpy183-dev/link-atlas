// Library: every link, image and file across channels, pinned & starred items, and the trash.
import { useMemo, useState } from 'react';
import * as S from '../lib/store.js';
import { removeCloudFiles } from '../lib/sync.js';
import { domain, fmtBytes, fmtShortDate, timeAgo } from '../lib/util.js';
import { BulkBar, CollectionEditor, Filters, Statistics } from './LibraryTools.jsx';
import { LinkControls, CheckLabel } from './LinkTools.jsx';
import { checking, checkLinks } from '../lib/linkActions.js';
import { libraryLinks, locationOf as where, healthLabels } from '../lib/library.js';
import { titleOf } from '../lib/search.js';
import { plainOf } from './Chat.jsx';
import { kindIcon, kindLabel } from './Cards.jsx';
import { Favicon, FileIcon, FileImg, Icon, Seg, openLightbox, saveFile } from './ui.jsx';

const PAGE = 60;
export function purgeForever(ids) {
  const orphans = S.purge(ids);
  S.deleteLocalBlobs(orphans);
  removeCloudFiles(orphans).catch(() => {});
}

function More({ shown, total, onMore }) {
  if (shown >= total) return null;
  return <div style={{ textAlign: 'center', marginTop: 16 }}><button className="btn" onClick={onMore}>Show more ({(total - shown).toLocaleString()} left)</button></div>;
}

export default function Library() {
  const version = S.useData();
  const ws = S.useStore(S.ui, (s) => s.ws);
  const [limit, setLimit] = useState(PAGE);
  const [tab, setTab] = useState('links');
  const blank = { scope: 'ws', q: '', status: '', health: '' };
  const [filterChoice, setFilterChoice] = useState(blank);
  const [editor, setEditor] = useState(null);
  const [selected, setSelected] = useState(null);
  const job = S.useStore(checking, s => s.job);
  const collections = S.live(ws)?.data.collections || [];
  // Follow edits and removals from other devices while a saved collection is open.
  const active = collections.find(c => c.id === filterChoice.id);
  const filters = filterChoice.id ? active || blank : filterChoice;
  const { scope, q, health, status } = filters;
  const reset = () => { setSelected(null); setLimit(PAGE); };
  const change = patch => { setFilterChoice({ ...filters, ...patch, id: null, name: '' }); reset(); };
  const apply = collection => { setFilterChoice(collection?.id ? { id: collection.id } : { ...blank, scope }); reset(); };
  const switchTab = value => { setTab(value); apply(null); };

  const items = useMemo(() => [...S.allRecords()].filter((r) => !r.deleted && r.type === 'item' && r.data.kind !== 'edge' && (scope === 'all' || r.data.ws === ws)),
    [version, ws, scope]);

  const data = useMemo(() => {
    const links = libraryLinks(items);
    const media = [];
    const files = [];
    for (const r of items) {
      const d = r.data;
      for (const f of d.files || []) {
        if (f.missing || f.sticker) continue;
        if (f.type?.startsWith('image/') || f.type?.startsWith('video/')) media.push({ f, r, ts: d.ts });
        else files.push({ f, r, ts: d.ts });
      }
      for (const e of d.embeds || []) if (e.image?.id && !e.image.missing) media.push({ f: { ...e.image, name: e.title || 'embed image', type: 'image/*' }, r, ts: d.ts });
    }
    const byTs = (a, b) => (b.ts || 0) - (a.ts || 0);
    const pinned = items.filter((r) => r.data.pinned || r.data.starred).sort((a, b) => (b.data.ts || 0) - (a.data.ts || 0));
    const trash = [...S.allRecords()].filter((r) => r.deleted && r.data.delRoot && !r.data.purged && (scope === 'all' || r.type === 'workspace' || r.data.ws === ws))
      .sort((a, b) => (b.data.delAt || 0) - (a.data.delAt || 0));
    return { links, media: media.sort(byTs), files: files.sort(byTs), pinned, trash };
  }, [items, version]);

  const ql = q.toLowerCase().trim();
  const match = (...parts) => !ql || parts.some((p) => String(p || '').toLowerCase().includes(ql));
  const selecting = selected !== null;
  const links = useMemo(() => q || health || status || selecting
    ? libraryLinks(items, { q, health, status, separate: selecting }) : data.links,
    [items, data, q, health, status, selecting]);
  const media = data.media.filter((m) => match(m.f.name, plainOf(m.r)));
  const files = data.files.filter((m) => match(m.f.name));
  const pinned = data.pinned.filter((r) => match(plainOf(r), titleOf(r)));
  const trash = data.trash.filter((r) => match(titleOf(r), r.data.name));
  const totalBytes = data.media.reduce((n, m) => n + (m.f.size || 0), 0) + data.files.reduce((n, m) => n + (m.f.size || 0), 0);

  const tabs = [
    { value: 'links', label: `Links ${data.links.length}`, icon: 'link' },
    { value: 'media', label: `Media ${data.media.length}`, icon: 'image' },
    { value: 'files', label: `Files ${data.files.length}`, icon: 'file' },
    { value: 'pinned', label: `Pinned ${data.pinned.length}`, icon: 'pin' },
    { value: 'stats', label: 'Statistics', icon: 'alignBottom' },
    { value: 'trash', label: `Trash ${data.trash.length}`, icon: 'trash' },
  ];

  const all = [...new Set(({ links, media, files, pinned }[tab] || []).map(x => (x.r || x).id))];
  const selectedSet = new Set(selected);
  const ids = all.filter(id => selectedSet.has(id));
  const toggle = id => setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const checkbox = r => selected && <input className="lib-checkbox" type="checkbox" aria-label={'Select ' + (titleOf(r) || r.data.kind)}
    checked={selectedSet.has(r.id)} onChange={() => toggle(r.id)} onClick={e => e.stopPropagation()} />;
  const scan = () => {
    if (!selecting) return checkLinks(links);
    const targets = ids.length ? items.filter(r => selectedSet.has(r.id)) : items;
    return checkLinks(libraryLinks(targets, filters));
  };
  const healthCounts = {};
  for (const l of data.links) {
    const key = l.check?.state || 'unchecked';
    healthCounts[key] = (healthCounts[key] || 0) + 1;
  }

  return (
    <div className="library">
      <div className="library-inner">
        <div className="forum-hero">
          <div className="grow">
            <h2>Library</h2>
            <div className="stat-row">{items.length.toLocaleString()} items · {fmtBytes(totalBytes)} of media and files</div>
          </div>
          <Seg value={scope} onChange={v => change({ scope: v })} options={[{ value: 'ws', label: 'This workspace' }, { value: 'all', label: 'All workspaces' }]} />
          <button className="btn primary" disabled={!ws} onClick={() => S.openModal('addLink')}><Icon name="plus" size={15} /> Add link</button>
        </div>
        <nav className="lib-nav" aria-label="Library sections">
          {tabs.map(t => <button key={t.value} aria-pressed={tab === t.value} onClick={() => switchTab(t.value)}>
            <Icon name={t.icon} size={15} /> {t.label}
          </button>)}
        </nav>
        {tab === 'links' && <div className="collections">
          <button className={!active && !q && !health && !status ? 'on' : ''} onClick={() => apply(null)}>All links</button>
          {collections.map(c => <button key={c.id} className={active?.id === c.id ? 'on' : ''} onClick={() => apply(c)}>
            <Icon name="folder" size={14} />{c.name}
          </button>)}
          {active && <button onClick={() => setEditor(active)}><Icon name="edit" size={13} /> Edit collection</button>}
          <button disabled={!ws} onClick={() => setEditor({ scope, q, status, health })}><Icon name="plus" size={14} /> Smart collection</button>
        </div>}
        {tab !== 'stats' && <div className="lib-tools">
          <div className="search-box">
            <Icon name="search" size={16} />
            <input className="input" type="search" aria-label="Filter library" placeholder={tab === 'links' ? 'Search links, tag:design, in:channel…' : 'Filter…'} value={q} onChange={e => change({ q: e.target.value })} />
          </div>
          {tab === 'links' && <>
            <Filters value={filters} onChange={change} />
            {job ? <button className="btn" onClick={() => job.controller.abort()}><span className="spinner" /> {job.done}/{job.total} · Stop</button>
              : <button className="btn" title="Check matching URLs for errors and redirects" disabled={!links.length} onClick={scan}>
                <Icon name="refresh" size={15} /> {ids.length ? 'Check selected' : 'Check links'}
              </button>}
          </>}
          {tab !== 'trash' && !selected && <button className="btn" disabled={!all.length} onClick={() => setSelected([])}><Icon name="checkSquare" size={15} /> Select</button>}
        </div>}
        {tab === 'links' && !selected && <div className="lib-summary">
          <span>{links.length} {links.length === 1 ? 'link' : 'links'}</span>
          {Object.entries(healthLabels).map(([k,v]) => k !== 'unchecked' && !!healthCounts[k] &&
            <button className={'check-label ' + k} key={k} onClick={() => change({ health: health === k ? '' : k })}>{healthCounts[k]} {v.toLowerCase()}</button>)}
          {(q || health || status) && <button onClick={() => apply(null)}>Clear filters ×</button>}
        </div>}
        {selected && <BulkBar ids={ids} all={all} select={setSelected} onClose={() => setSelected(null)} />}
        {editor && <CollectionEditor ws={ws} initial={editor} onClose={() => setEditor(null)} onApply={apply} />}
        {tab === 'stats' && <Statistics links={data.links} onDomain={name => { setTab('links'); change({ q: name }); }} />}
        {tab === 'links' && (
          <>
            <div className="lib-grid">
              {links.slice(0, limit).map((l, i) => (
                <div key={l.r.id + l.key} data-id={l.r.id} className={'lib-item' + (selectedSet.has(l.r.id) ? ' chosen' : '')} title={l.url}
                  style={{ animationDelay: `${Math.min(i, 12) * 15}ms` }} onClick={selected ? () => toggle(l.r.id) : undefined}>
                  {checkbox(l.r)}
                  <a className="link-card" href={selected ? undefined : l.url} target="_blank" rel="noreferrer">
                    {l.imageRef ? <FileImg src={l.imageRef} className="lc-img" style={{ objectFit: 'cover', width: '100%' }} alt="" /> : l.image && <div className="lc-img" style={{ backgroundImage: `url("${l.image}")` }} />}
                    <div className="lc-body">
                      <div className="lc-site"><Favicon url={l.url} icon={l.icon} /><span className="ellipsis grow">{l.site || domain(l.url)}</span><CheckLabel check={l.check} /></div>
                      <div className="lc-title">{l.title || l.url}</div>
                      {l.desc && <div className="lc-desc">{l.desc}</div>}
                      {(l.category || l.r.data.tags?.length > 0) && <div className="lib-tags ellipsis">{[l.category, ...(l.r.data.tags || []).map(t => '#' + t)].filter(Boolean).join(' · ')}</div>}
                    </div>
                  </a>
                  <div className="lib-source">
                    <span className="ellipsis grow" title={where(l.r)}>{scope === 'ws' ? '#' + S.live(l.r.data.ch)?.data.name : where(l.r)}</span>
                    {!selected && <button onClick={() => l.locations.length > 1 ? S.openModal('linkDetails', { link: l }) : S.jumpTo(l.r.id, { fromSearch: true })}>
                      {l.locations.length > 1 ? l.locations.length + ' saves' : 'Show'}
                    </button>}
                  </div>
                  {!selected && <LinkControls l={l} />}
                </div>
              ))}
            </div>
            {!links.length && <div className="empty-state"><p>{data.links.length ? 'No links match these filters.' : 'Save a link in a channel to see it here.'}</p></div>}
            <More shown={limit} total={links.length} onMore={() => setLimit(n => n + PAGE)} />
          </>
        )}

        {tab === 'media' && (
          <>
            <div className="lib-media">
              {media.slice(0, limit).map((m, i) => (
                <div key={m.f.id + m.r.id} className="lm" style={{ animationDelay: `${Math.min(i, 20) * 20}ms` }}
                  onClick={() => selected ? toggle(m.r.id) : openLightbox(media.slice(0, limit).map((x) => x.f), i)}>
                  {checkbox(m.r)}
                  {m.f.type?.startsWith('video/')
                    ? <div style={{ aspectRatio: '16/9', display: 'grid', placeItems: 'center', background: '#111', color: '#fff' }}><Icon name="play" size={30} fill /></div>
                    : <FileImg src={m.f} alt="" style={m.f.w ? { aspectRatio: `${m.f.w} / ${m.f.h}` } : { minHeight: 120 }} fallback={<div className="att-missing" style={{ margin: 8 }}>{m.f.name}</div>} />}
                  <div className="lm-cap">{m.f.name}<br /><span style={{ opacity: 0.8 }}>{where(m.r)}</span></div>
                </div>
              ))}
            </div>
            <More shown={limit} total={media.length} onMore={() => setLimit((n) => n + PAGE)} />
          </>
        )}

        {tab === 'files' && (
          <>
            <div className="lib-files">
              {files.slice(0, limit).map((m) => (
                <div key={m.f.id + m.r.id} className="lib-file">
                  {checkbox(m.r)}
                  <FileIcon file={m.f} />
                  <div className="file-meta"><b>{m.f.name}</b><span>{fmtBytes(m.f.size)} · {where(m.r)} · {fmtShortDate(m.ts)}</span></div>
                  <button className="btn sm ghost" onClick={() => S.jumpTo(m.r.id)}>Show</button>
                  <button className="icon-btn" title="Download" onClick={() => saveFile(m.f)}><Icon name="download" /></button>
                </div>
              ))}
              {!files.length && <div className="empty-state"><p>No files yet. Drop any file onto a canvas or into a chat to archive it.</p></div>}
            </div>
            <More shown={limit} total={files.length} onMore={() => setLimit((n) => n + PAGE)} />
          </>
        )}

        {tab === 'pinned' && (
          <div className="lib-files">
            {pinned.slice(0, limit).map((r) => (
              <div key={r.id} className="lib-file" style={{ cursor: 'pointer' }} onClick={() => selected ? toggle(r.id) : S.jumpTo(r.id)}>
                {checkbox(r)}
                <div className="p-ico" style={{ width: 34, height: 34, borderRadius: 9, background: 'var(--surface-3)', display: 'grid', placeItems: 'center' }}><Icon name={kindIcon(r.data.kind)} size={16} /></div>
                <div className="file-meta">
                  <b>{r.data.kind === 'msg' ? `${r.data.author?.name || 'You'}: ${plainOf(r).slice(0, 120)}` : titleOf(r) || kindLabel(r.data.kind)}</b>
                  <span>{where(r)} · {fmtShortDate(r.data.ts)}</span>
                </div>
                {r.data.pinned && <span className="pin-mark"><Icon name="pin" size={15} /></span>}
                {r.data.starred && <span className="pin-mark"><Icon name="star" size={15} fill /></span>}
              </div>
            ))}
            {!pinned.length && <div className="empty-state"><p>Pin or star messages, links and cards to keep them here.</p></div>}
            <More shown={limit} total={pinned.length} onMore={() => setLimit((n) => n + PAGE)} />
          </div>
        )}

        {tab === 'trash' && (
          <div className="lib-files">
            {trash.length > 0 && (
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <span className="muted small">Deleted things stay here until you remove them for good.</span>
                <button className="btn sm danger" onClick={() => S.openModal('confirm', {
                  title: 'Empty the trash?', danger: true, confirm: 'Delete forever',
                  text: `${trash.length} deleted item${trash.length === 1 ? '' : 's'} (and everything inside them) will be removed permanently, including their files in the cloud. This can't be undone.`,
                  onConfirm: () => { purgeForever(trash.map((r) => r.id)); S.toast('Trash emptied', { type: 'success' }); },
                })}><Icon name="trash" size={14} /> Empty trash</button>
              </div>
            )}
            {trash.slice(0, limit).map((r) => (
              <div key={r.id} className="lib-file">
                <div className="p-ico" style={{ width: 34, height: 34, borderRadius: 9, background: 'var(--surface-3)', display: 'grid', placeItems: 'center' }}>
                  <Icon name={r.type === 'workspace' ? 'server' : r.type === 'channel' ? 'hash' : kindIcon(r.data.kind)} size={16} />
                </div>
                <div className="file-meta">
                  <b>{r.type === 'item' ? titleOf(r) || kindLabel(r.data.kind) : r.data.name}</b>
                  <span>{r.type === 'workspace' ? 'Workspace' : r.type === 'channel' ? 'Channel' : kindLabel(r.data.kind)} · deleted {timeAgo(r.data.delAt)}</span>
                </div>
                <button className="btn sm" onClick={() => { S.restore(r.id); S.toast('Restored', { type: 'success' }); }}><Icon name="undo" size={14} /> Restore</button>
                <button className="btn sm ghost" onClick={() => S.openModal('confirm', {
                  title: 'Delete forever?', danger: true, confirm: 'Delete forever',
                  text: `“${(r.type === 'item' ? titleOf(r) : r.data.name) || 'This item'}” will be removed permanently. This can't be undone.`,
                  onConfirm: () => purgeForever([r.id]),
                })}>Delete forever</button>
              </div>
            ))}
            {!trash.length && <div className="empty-state"><div><div className="big">🗑️</div><p>The trash is empty.</p></div></div>}
            <More shown={limit} total={trash.length} onMore={() => setLimit((n) => n + PAGE)} />
          </div>
        )}
      </div>
    </div>
  );
}

