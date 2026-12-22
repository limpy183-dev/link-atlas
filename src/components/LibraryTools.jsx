import { createPortal } from 'react-dom';
import { useState } from 'react';
import * as S from '../lib/store.js';
import { moveToChannel } from '../lib/actions.js';
import { exportArchive } from '../lib/importers.js';
import { addTags, healthLabels, linkStats, readingStates } from '../lib/library.js';
import { download, uid } from '../lib/util.js';
import { Icon, Modal } from './ui.jsx';

export function Filters({ value, onChange }) {
  return <>
    <select className="input" aria-label="Filter reading status" value={value.status} onChange={e => onChange({ status: e.target.value })}>
      <option value="">All reading states</option>
      {readingStates.map(s => <option key={s}>{s}</option>)}
      <option value="offline">Offline copies</option>
    </select>
    <select className="input" aria-label="Filter link health" value={value.health} onChange={e => onChange({ health: e.target.value })}>
      <option value="">Link health</option>
      <option value="issues">Needs review</option>
      {Object.entries(healthLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  </>;
}

export function CollectionEditor({ ws, initial, onClose, onApply }) {
  const [name, setName] = useState(initial.name || '');
  const [filter, setFilter] = useState(initial);
  const change = patch => setFilter({ ...filter, ...patch });
  const save = () => {
    if (!name.trim() || !S.live(ws)) return;
    const value = { ...filter, q: filter.q.trim(), name: name.trim(), id: initial.id || uid() };
    S.update(ws, d => ({ collections: [...(d.collections || []).filter(c => c.id !== value.id), value] }));
    onApply(value);
    onClose();
  };
  return createPortal(<Modal title={initial.id ? 'Edit smart collection' : 'New smart collection'} onClose={onClose} foot={<>
    {initial.id && <button className="btn ghost" style={{ marginRight: 'auto', color: 'var(--danger)' }} onClick={() => {
      S.update(ws, d => ({ collections: d.collections.filter(c => c.id !== initial.id) }));
      onClose();
      onApply(null);
      S.toast('Collection removed. Links kept.', { action: { label: 'Undo', onClick: S.undo } });
    }}>Remove</button>}
    <button className="btn ghost" onClick={onClose}>Cancel</button>
    <button className="btn primary" disabled={!name.trim()} onClick={save}>Save collection</button>
  </>}>
    <p className="modal-sub">Matching links appear automatically as you save or edit them.</p>
    <label className="field"><span className="label">Name</span>
      <input autoFocus className="input" placeholder="Weekend reading" maxLength={65} value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="field"><span className="label">Search</span>
      <input className="input" placeholder="tag:design -video" value={filter.q} onChange={e => change({ q: e.target.value })} /></label>
    <p className="hint">Use words, domains, categories, quoted phrases, -exclusions, tag:design, in:channel, from:name, is:pinned or after:2026-01-01.</p>
    <div className="col">
      <Filters value={filter} onChange={change} />
      <select className="input" aria-label="Collection scope" value={filter.scope} onChange={e => change({ scope: e.target.value })}>
        <option value="ws">This workspace</option><option value="all">All workspaces</option>
      </select>
    </div>
  </Modal>, document.body);
}

export function BulkBar({ ids, all, select, onClose }) {
  const [tagging, setTagging] = useState(false);
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const done = (message, previous) => {
    onClose();
    const current = S.history.get();
    if (current === previous) return S.toast('No changes needed');
    S.toast(message, { action: { label: 'Undo', onClick: () => {
      if (S.history.get() === current) S.undo();
      else S.toast('More changes were made. Use Undo in order.');
    } } });
  };
  async function pack() {
    setBusy(true);
    try {
      const result = await exportArchive(null, undefined, ids);
      download(result.zip, 'link-atlas-selection.zip');
      S.toast(result.missing ? `Exported with ${result.missing} unavailable files` : 'Selection exported');
    } catch (e) { S.toast(e.message, { type: 'error' }); }
    finally { setBusy(false); }
  }
  const labels = tags.split(',').map(t => t.trim().replace(/^#/, '').slice(0,40)).filter(Boolean);
  return <div className="bulk-bar">
    <div className="row">
      <button className="btn sm" onClick={() => select(ids.length === all.length ? [] : all)}>{ids.length === all.length ? 'Clear' : 'Select all (' + all.length + ')'}</button>
      <b>{ids.length} selected</b>
      <span className="grow" />
      <button disabled={!ids.length} className="btn sm" onClick={() => setTagging(true)}><Icon name="tag" size={14} /> Tag</button>
      <button disabled={!ids.length} className="btn sm" onClick={() => S.openModal('pickChannel', {
        title: `Move ${ids.length} source items`, onlyForums: ids.some(id => S.live(id)?.data.kind === 'post'), onPick: ch => {
          const before = S.history.get();
          moveToChannel(ids, ch);
          done('Moved to #' + S.live(ch).data.name, before);
        },
      })}><Icon name="arrowRight" size={14} /> Move</button>
      <button disabled={!ids.length || busy} className="btn sm" onClick={pack}><Icon name="download" size={14} /> {busy ? 'Packing…' : 'Export'}</button>
      <button disabled={!ids.length} className="btn sm danger" onClick={() => S.openModal('confirm', {
        title: `Move ${ids.length} source items to Trash?`, danger: true, confirm: 'Move to Trash',
        text: 'This includes all links, attachments and replies in the selected items. You can restore them from Trash.',
        onConfirm: () => {
          const selection = new Set(ids);
          const roots = ids.filter(id => !selection.has(S.live(id)?.data.post));
          const before = S.history.get();
          S.remove(roots);
          done('Moved to Trash', before);
        },
      })}><Icon name="trash" size={14} /> Delete</button>
      <button className="btn sm ghost" onClick={onClose}>Done</button>
    </div>
    <div className="small">Selection includes whole source items, with their links, attachments and post replies. Repeated saves appear separately.</div>
    {tagging && createPortal(<Modal title={`Tag ${ids.length} items`} onClose={() => setTagging(false)} foot={<>
      <button className="btn ghost" onClick={() => setTagging(false)}>Cancel</button>
      <button className="btn primary" disabled={!labels.length || !ids.length} onClick={() => {
        const before = S.history.get();
        addTags(ids, labels);
        done('Tags added', before);
      }}>Add tags</button>
    </>}>
      <input className="input" autoFocus placeholder="design, tools, reference" value={tags} onChange={e => setTags(e.target.value)} />
      <p className="hint">Separate tags with commas. Existing tags are kept.</p>
    </Modal>, document.body)}
  </div>;
}

export function Statistics({ links, onDomain }) {
  const { months, domains, frequent } = linkStats(links);
  const max = Math.max(...months.map(m => m.count), 1);
  return <div className="lib-stats">
    <section>
      <h3>Collection growth</h3>
      <p>Distinct links by first save in the last six months</p>
      <div className="growth">
        {months.map(({ start, count }) => <div key={+start}>
          <b>{count}</b><span style={{ height: 3 + 92 * count / max }} />
          {start.toLocaleString(undefined, { month: 'short' })}
        </div>)}
      </div>
    </section>
    <section>
      <h3>Top domains</h3>
      {domains.map(([name, n]) => <button className="rank" key={name} onClick={() => onDomain(name)}>
        <span className="ellipsis">{name}</span><b>{n}</b>
        <i style={{ width: 100 * n / domains[0][1] + '%' }} />
      </button>)}
      {!domains.length && <p>Save a link to see its domain here.</p>}
    </section>
    <section>
      <h3>Frequently visited</h3>
      <p>Opens from Link Atlas</p>
      {frequent.map(l => <a key={l.key} href={l.url} data-id={l.r.id} className="rank" target="_blank" rel="noreferrer">
        <span className="ellipsis">{l.title || l.url}</span><b>{l.visits}</b>
      </a>)}
      {!frequent.length && <p>Open a saved link to start counting visits.</p>}
    </section>
  </div>;
}
