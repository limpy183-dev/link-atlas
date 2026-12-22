import { useEffect, useMemo, useState } from 'react';
import * as S from '../lib/store.js';
import { addTags, duplicates, healthLabels, libraryLinks, locationOf, readingStates, suggestions, updateLink } from '../lib/library.js';
import { archiving, askArchive, checking, checkLinks, readArchive } from '../lib/linkActions.js';
import { pageRequest } from '../lib/sync.js';
import { domain, fmtBytes, timeAgo } from '../lib/util.js';
import { Icon, Modal, TagInput, saveFile } from './ui.jsx';

export function DuplicateNotice({ url }) {
  const version = S.useData();
  const hits = useMemo(() => duplicates([url]), [url, version]);
  if (!hits.length) return null;
  return <div className="duplicate-notice" role="alert">
    <b>Already saved · {hits.length}</b>
    {hits.map(({ r, url }) => <button key={r.id + url} title={url} onClick={() => {
      S.closeModal();
      S.jumpTo(r.id, { fromSearch: true });
    }}>{locationOf(r)} <Icon name="arrowRight" size={13} /></button>)}
    <div className="small">Continue to save another copy.</div>
  </div>;
}

export function ArchiveChoice({ value, onChange }) {
  return <label className="archive-choice"><input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} />
    Archive a readable offline copy? <span className="small">Syncs with your files</span>
  </label>;
}

export function ArchiveChoices({ links, onClose }) {
  return <Modal title="Choose a page to archive" onClose={onClose}>
    {links.map(l => <button className="btn block ellipsis" key={l.key} onClick={() => askArchive(l)}>{l.url}</button>)}
  </Modal>;
}

export function Reader({ title, url, archive, source, onClose }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    S.getBlob(archive.id).then(blob => blob.text()).then(t => { if (active) setText(t); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [archive.id]);
  return <Modal title="Offline copy" size="wide" onClose={onClose} foot={<>
    <button className="btn" disabled={!text} onClick={() => saveFile(archive)}><Icon name="download" size={15} /> Text file</button>
    <button className="btn primary" onClick={onClose}>Done</button>
  </>}>
    <article className="offline-reader">
      <div className="small muted">Saved {new Date(archive.at).toLocaleString()} · {fmtBytes(archive.size)}</div>
      <h1>{title}</h1>
      <a href={url} data-id={source} target="_blank" rel="noreferrer">{url}</a>
      <div>{error ? 'Copy unavailable on this device. Reconnect to download it or archive the page again.' : text || 'Loading…'}</div>
    </article>
  </Modal>;
}

export function LinkControls({ l }) {
  const busy = S.useStore(archiving, s => s[l.key]);
  return <div className="link-controls">
    <select aria-label="Reading status" className={'read-state ' + l.reading} value={l.reading} onChange={e => {
      const patch = { reading: e.target.value, readAt: Date.now() };
      S.transact(() => l.locations.forEach(r => updateLink(r, l.url, patch)));
    }}>
      {readingStates.map(s => <option key={s}>{s}</option>)}
    </select>
    <button className="btn sm ghost" disabled={busy} onClick={() => l.archive ? readArchive(l) : askArchive(l)}>
      {busy ? <span className="spinner" /> : <Icon name={l.archive ? 'book' : 'archive'} size={14} />}{l.archive ? 'Read offline' : 'Archive…'}
    </button>
    <button className="icon-btn sm" title="Link details, tags and checks" aria-label="Link details" onClick={() => S.openModal('linkDetails', { link: l })}><Icon name="more" /></button>
  </div>;
}

export function CheckLabel({ check }) {
  if (!check) return null;
  return <span className={'check-label ' + check.state} title={[check.reason, check.finalUrl, timeAgo(check.at)].filter(Boolean).join(' · ')}>
    {healthLabels[check.state]} {check.state === 'redirect' ? check.redirects?.[0]?.code : check.code || ''}
  </span>;
}

export function TagSuggestions({ link, tags, setTags, category, setCategory }) {
  const suggested = suggestions(link, S.allTags());
  const choices = suggested.tags.filter(t => !tags.some(x => x.toLowerCase() === t.toLowerCase()));
  return <>
    <div className="field">
      <label className="label">Category</label>
      <div className="row">
        <input className="input grow" aria-label="Category" value={category} maxLength={50} placeholder="Uncategorized" onChange={e => setCategory(e.target.value)} />
        {category !== suggested.category && <button className="chip accent" onClick={() => setCategory(suggested.category)}><Icon name="sparkles" size={13} /> {suggested.category}</button>}
      </div>
    </div>
    {choices.length > 0 && <div className="suggested-tags">
      <span className="small">Suggested tags</span>
      {choices.map(t => <button key={t} className="chip" onClick={() => setTags([...tags, t])}>+ {t}</button>)}
    </div>}
  </>;
}

export function LinkDetails({ link, onClose }) {
  S.useData();
  const job = S.useStore(checking, s => s.job);
  const [tags, setTags] = useState(link.r.data.tags || []);
  const [category, setCategory] = useState(link.category || '');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const l = libraryLinks(link.locations.map(r => S.live(r.id)).filter(Boolean)).find(x => x.key === link.key);
  if (!l) return <Modal title="Link no longer available" onClose={onClose} />;
  async function analyze() {
    setLoading(true);
    try {
      const result = await pageRequest(l.url, 'preview');
      setPreview(result);
      if (!result.keywords?.length) S.toast('No body text found. Using the title and description.');
      else updateLink(l.r, l.url, { keywords: result.keywords }, true);
    } catch (e) { S.toast(e.message, { type: 'error' }); }
    finally { setLoading(false); }
  }
  function save() {
    S.transact(() => {
      for (const r of l.locations) updateLink(r, l.url, { category: category.trim() });
      S.update(l.r.id, { tags });
      addTags(l.locations.slice().filter(r => r.id !== l.r.id).map(r => r.id), tags.filter(t => !link.r.data.tags?.includes(t)));
    });
    onClose();
  }
  return <Modal title="Link details" onClose={onClose} foot={<>
    <button className="btn ghost" onClick={onClose}>Cancel</button>
    <button className="btn primary" onClick={save}>Save changes</button>
  </>}>
    <div className="link-facts">
      <a data-id={l.r.id} target="_blank" rel="noreferrer" href={l.url}>{l.url}</a>
      <div className="row"><span>{l.visits} visits</span><CheckLabel check={l.check} />
        <span className="small muted">{l.check && timeAgo(l.check.at)}</span>
        <button className="btn sm" disabled={!!job} onClick={() => checkLinks([l])}><Icon name="refresh" size={14} /> Check link</button>
      </div>
      {l.check?.reason && <div>{l.check.reason}</div>}
      {l.check?.redirects?.map((step,i) => <div className="small" key={i}>{step.code} → {step.url}</div>)}
      {l.archive && <div className="row">
        <button className="btn sm" onClick={() => readArchive(l)}>Read offline</button>
        <button className="btn sm" onClick={() => askArchive(l)}>Replace copy…</button>
        <span className="small muted">{timeAgo(l.archive.at)}</span>
      </div>}
      <details open={l.locations.length === 1}><summary>Saved in {l.locations.length} {l.locations.length === 1 ? 'place' : 'places'}</summary>
        {l.locations.map(r => <button key={r.id} className="source-location" onClick={() => { onClose(); S.jumpTo(r.id, { fromSearch: true }); }}>{locationOf(r)} ↗</button>)}
      </details>
    </div>
    <div className="field">
      <label className="label">Tags on {locationOf(l.r)}</label>
      <TagInput value={tags} onChange={setTags} suggestions={S.allTags(l.r.data.ws)} />
      {l.locations.length > 1 && <p className="hint">New tags and the category apply to all listed saves.</p>}
    </div>
    <TagSuggestions link={{ ...l, ...preview, url: l.url }} tags={tags} setTags={setTags} category={category} setCategory={setCategory} />
    <button className="btn sm ghost" disabled={loading} onClick={analyze}><Icon name="sparkles" size={15} /> {loading ? 'Analyzing…' : 'Refresh suggestions from page'}</button>
  </Modal>;
}
