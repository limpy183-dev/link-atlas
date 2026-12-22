// Dialogs: settings, account, Discord import, workspace/channel editing, link capture and small prompts.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as S from '../lib/store.js';
import * as A from '../lib/actions.js';
import { idb } from '../lib/db.js';
import {
  FREE_STORAGE, MAX_UPLOAD, adminStatus, changePassword, setSignupsOpen, signIn, signOut, signUp, storageUsage, sync, syncNow, unfurl,
} from '../lib/sync.js';
import { exportArchive, filesFromDrop, importArchive, importBookmarks, importDiscord, inspectDiscord, openSource } from '../lib/importers.js';
import { ACCENTS, domain, download, fmtBytes, fmtNum, isUrl, modKey, timeAgo } from '../lib/util.js';
import { ArchiveChoice, ArchiveChoices, DuplicateNotice, LinkDetails, Reader, TagSuggestions } from './LinkTools.jsx';
import { archiveLink } from '../lib/linkActions.js';
import { libraryLinks, linkKey } from '../lib/library.js';
import { PostEditor } from './Forum.jsx';
import { Avatar, EmojiGrid, Favicon, Icon, Modal, Seg, Swatches, TagInput, Toggle, WsIcon, confetti, pickFiles } from './ui.jsx';

// ---------------------------------------------------------------- account

export function AuthForm({ onDone }) {
  const [mode, setMode] = useState('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (mode === 'up' && password.length < 8) return setError('Use at least 8 characters.');
    setBusy(true);
    try {
      if (mode === 'in') await signIn(email, password);
      else await signUp(email.trim().toLowerCase(), password);
      S.toast(mode === 'in' ? 'Signed in. Syncing your atlas…' : 'Account created. Syncing your atlas…', { type: 'success' });
      onDone?.();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <div style={{ marginBottom: 14 }}>
        <Seg value={mode} onChange={(m) => { setMode(m); setError(''); }} options={[{ value: 'in', label: 'Sign in' }, { value: 'up', label: 'Create account' }]} />
      </div>
      <div className="field">
        <label className="label" htmlFor="la-email">Email</label>
        <input id="la-email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
      </div>
      <div className="field">
        <label className="label" htmlFor="la-pass">Password</label>
        <input id="la-pass" className="input" type="password" required minLength={mode === 'up' ? 8 : undefined}
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
        {mode === 'up' && <div className="hint">At least 8 characters. The first account becomes the owner; after that, new accounts need the owner to allow sign-ups.</div>}
      </div>
      {error && <p className="error-text">{error}</p>}
      <button className="btn primary block lg" type="submit" disabled={busy}>
        {busy ? <span className="spinner" /> : <Icon name={mode === 'in' ? 'logout' : 'sparkles'} size={17} />}
        {mode === 'in' ? 'Sign in' : 'Create account'}
      </button>
      <p className="hint" style={{ textAlign: 'center' }}>Anything you made before signing in is kept and added to the account.</p>
    </form>
  );
}

function AuthModal({ onClose }) {
  return (
    <Modal title="Cloud sync" sub="Keep your atlas safe in the cloud and on all your devices: links, notes, images and files." onClose={onClose}>
      <AuthForm onDone={onClose} />
    </Modal>
  );
}

function statusText(st) {
  if (!st.user) return 'Not signed in';
  if (st.status === 'syncing') return 'Syncing…';
  if (st.status === 'offline') return `Offline · ${st.pending} change${st.pending === 1 ? '' : 's'} waiting`;
  if (st.status === 'error') return 'Sync problem';
  return st.lastSync ? `Synced ${timeAgo(st.lastSync)}` : 'Up to date';
}

function OwnerCard() {
  const [st, setSt] = useState(null);
  useEffect(() => { adminStatus().then(setSt).catch(() => setSt(null)); }, []);
  if (!st?.is_owner) return null;
  return (
    <div className="settings-card">
      <h4>Owner</h4>
      <div className="set-row">
        <div className="grow"><b>Allow new accounts</b><span>Let other people create their own (separate, private) accounts on this site.</span></div>
        <Toggle on={st.signups_open} onChange={async (v) => {
          try { await setSignupsOpen(v); setSt({ ...st, signups_open: v }); S.toast(v ? 'Sign-ups are open' : 'Sign-ups are closed', { type: 'success' }); } catch (e) { S.toast(e.message, { type: 'error' }); }
        }} />
      </div>
    </div>
  );
}

function PasswordCard() {
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  return (
    <form className="settings-card" onSubmit={async (e) => {
      e.preventDefault();
      setMsg('');
      if (p1.length < 8) return setMsg('Use at least 8 characters.');
      if (p1 !== p2) return setMsg("The passwords don't match.");
      setBusy(true);
      try { await changePassword(p1); setP1(''); setP2(''); S.toast('Password changed', { type: 'success' }); } catch (err) { setMsg(err.message); } finally { setBusy(false); }
    }}>
      <h4>Change password</h4>
      <div className="row" style={{ marginTop: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <input className="input" style={{ flex: 1, minWidth: 160 }} type="password" autoComplete="new-password" placeholder="New password" value={p1} onChange={(e) => setP1(e.target.value)} />
        <input className="input" style={{ flex: 1, minWidth: 160 }} type="password" autoComplete="new-password" placeholder="Repeat it" value={p2} onChange={(e) => setP2(e.target.value)} />
        <button className="btn" disabled={busy || !p1}>{busy && <span className="spinner" />} Save</button>
      </div>
      {msg && <p className="error-text">{msg}</p>}
    </form>
  );
}

function AccountSection() {
  const st = S.useStore(sync, (s) => s);
  if (!st.user) {
    return (
      <>
        <p className="modal-sub">Right now everything is saved in this browser only. Sign in to back it up and sync it everywhere.</p>
        <div className="settings-card"><AuthForm /></div>
        <div className="settings-card">
          <h4>What cloud sync gives you</h4>
          <ul className="muted" style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.8 }}>
            <li>Your workspaces on every device, updated live</li>
            <li>Files and images archived in the cloud (up to 1 GB, 50 MB per file)</li>
            <li>Still works offline: changes sync when you're back online</li>
          </ul>
        </div>
      </>
    );
  }
  const doSignOut = () => {
    if (st.pending || st.uploads) {
      S.openModal('confirm', {
        title: 'Sign out with unsynced changes?', danger: true, confirm: 'Sign out anyway',
        text: `${st.pending} change${st.pending === 1 ? '' : 's'} and ${st.uploads} file upload${st.uploads === 1 ? '' : 's'} haven't reached the cloud yet. Signing out removes this device's copy, so they would be lost.`,
        onConfirm: signOut,
      });
    } else signOut();
  };
  return (
    <>
      <div className="settings-card">
        <div className="row" style={{ gap: 12 }}>
          <Avatar name={st.user.email}><span className={`status-dot ${st.status}`} /></Avatar>
          <div className="grow"><b>{st.user.email}</b><div className="muted small">{statusText(st)}</div></div>
          <button className="btn" onClick={() => syncNow()} disabled={st.status === 'syncing'}>
            {st.status === 'syncing' ? <span className="spinner" /> : <Icon name="refresh" size={15} />} Sync now
          </button>
        </div>
        {st.error && <p className="error-text" style={{ marginBottom: 0 }}>{st.error}</p>}
        <div className="stat-row" style={{ marginBottom: 0 }}>
          <div className="stat"><b>{st.pending}</b><span>Changes waiting</span></div>
          <div className="stat"><b>{st.uploads}</b><span>Files uploading</span></div>
          <div className="stat"><b>{fmtNum(S.recordCount())}</b><span>Records on this device</span></div>
        </div>
      </div>
      <OwnerCard />
      <PasswordCard />
      <div className="settings-card">
        <div className="set-row">
          <div className="grow"><b>Sign out</b><span>Your data stays in the cloud. This device's copy is removed.</span></div>
          <button className="btn danger" onClick={doSignOut}><Icon name="logout" size={15} /> Sign out</button>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- appearance

function AppearanceSection() {
  const st = S.useStore(S.ui, (s) => s);
  const themes = [
    { v: 'light', label: 'Light', a: '#ffffff', b: '#f0f0f4' },
    { v: 'dark', label: 'Dark', a: '#1d1d26', b: '#121218' },
    { v: 'system', label: 'System', a: '#ffffff', b: '#1d1d26' },
  ];
  return (
    <>
      <div className="settings-card">
        <h4>Theme</h4>
        <div className="theme-opts" style={{ marginTop: 10 }}>
          {themes.map((t) => (
            <button key={t.v} className={`theme-opt ${st.theme === t.v ? 'on' : ''}`} onClick={() => S.smooth(() => S.ui.set({ theme: t.v }))}>
              <div className="tp"><div style={{ flex: 1, background: t.a }} /><div style={{ width: '38%', background: t.b }} /></div>{t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-card">
        <h4>Accent colour</h4>
        <div className="accent-opts" style={{ marginTop: 10 }}>
          {Object.entries(ACCENTS).map(([k, [a, b]]) => (
            <button key={k} title={k} className={`accent-opt ${st.accent === k ? 'on' : ''}`} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} onClick={() => S.ui.set({ accent: k })} />
          ))}
        </div>
      </div>
      <div className="settings-card">
        <div className="set-row">
          <div className="grow"><b>Animations</b><span>Smooth transitions and little celebrations.</span></div>
          <Toggle on={st.motion} onChange={(motion) => S.ui.set({ motion })} />
        </div>
        <div className="set-row">
          <div className="grow"><b>Mouse wheel on the canvas</b><span>Hold {modKey} (or pinch) for the other one.</span></div>
          <Seg value={st.wheel} onChange={(wheel) => S.ui.set({ wheel })} options={[{ value: 'pan', label: 'Scroll' }, { value: 'zoom', label: 'Zoom' }]} />
        </div>
        <div className="set-row">
          <div className="grow"><b>Canvas background</b></div>
          <Seg value={st.grid} onChange={(grid) => S.ui.set({ grid })} options={[{ value: 'dots', label: 'Dots' }, { value: 'lines', label: 'Grid' }, { value: 'none', label: 'Plain' }]} />
        </div>
        <div className="set-row">
          <div className="grow"><b>Snap to grid</b><span>Cards line up neatly when moved or resized.</span></div>
          <Toggle on={st.snap} onChange={(snap) => S.ui.set({ snap })} />
        </div>
        {st.canvasControlsHidden && (
          <div className="set-row">
            <div className="grow"><b>Canvas controls hidden</b><span>Press H on the canvas to restore the controls enabled below.</span></div>
            <button className="btn" onClick={() => S.ui.set({ canvasControlsHidden: false })}>Restore controls</button>
          </div>
        )}
        <div className="set-row">
          <div className="grow"><b>Show canvas toolbar</b><span>Quick access to cards, grid, zoom and undo.</span></div>
          <Toggle label="Show canvas toolbar" on={st.showCanvasToolbar} onChange={(showCanvasToolbar) => S.ui.set({ showCanvasToolbar })} />
        </div>
        <div className="set-row">
          <div className="grow"><b>Show navigation hint</b><span>Tips for panning, zooming and selecting cards.</span></div>
          <Toggle label="Show navigation hint" on={st.showCanvasHint} onChange={(showCanvasHint) => S.ui.set({ showCanvasHint })} />
        </div>
        <div className="set-row">
          <div className="grow"><b>Show minimap</b><span>Click or drag on the map to move around the canvas.</span></div>
          <Toggle label="Show minimap" on={st.showMinimap} onChange={(showMinimap) => S.ui.set({ showMinimap })} />
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- import / export

function Bookmarklet() {
  const app = location.origin + location.pathname;
  const code = `javascript:(()=>{window.open('${app}#capture?u='+encodeURIComponent(location.href)+'&t='+encodeURIComponent(document.title)+'&s='+encodeURIComponent(String(getSelection()).slice(0,500)),'linkatlas','width=520,height=680')})()`;
  return (
    <a className="btn primary" ref={(el) => el?.setAttribute('href', code)} onClick={(e) => { e.preventDefault(); S.toast('Drag this button to your bookmarks bar.'); }} draggable>
      <Icon name="bookmark" size={15} /> Save to Link Atlas
    </a>
  );
}

function DataSection() {
  const ws = S.useStore(S.ui, (s) => s.ws);
  const [prog, setProg] = useState(null);
  const busy = !!prog;
  const run = async (label, fn) => {
    setProg({ phase: label, done: 0, total: 0 });
    try { await fn((p) => setProg(p)); } catch (e) { S.toast(e.message || String(e), { type: 'error', ms: 6000 }); } finally { setProg(null); }
  };
  const doExport = (ids) => run('Preparing', async (on) => {
    const res = await exportArchive(ids, on);
    const name = ids ? S.get(ids[0])?.data.name || 'workspace' : 'everything';
    download(res.zip, `link-atlas-${name.replace(/[^\w-]+/g, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.zip`);
    S.toast(`Exported ${fmtNum(res.records)} records and ${fmtNum(res.files)} files${res.missing ? ` (${res.missing} files weren't available offline)` : ''}`, { type: 'success', ms: 6000 });
  });
  return (
    <>
      <div className="settings-card">
        <h4>Import</h4>
        <div className="set-row">
          <div className="grow"><b>Discord server backup</b><span>A folder or ZIP made by Discord Server Backup becomes a full workspace: channels, threads, forum posts, messages and files.</span></div>
          <button className="btn primary" disabled={busy} onClick={() => S.openModal('discord')}><Icon name="server" size={15} /> Import</button>
        </div>
        <div className="set-row">
          <div className="grow"><b>Browser bookmarks</b><span>The HTML file from Chrome, Edge, Firefox or Safari's “Export bookmarks”. Folders become channels.</span></div>
          <button className="btn" disabled={busy} onClick={async () => {
            const [f] = await pickFiles({ accept: '.html,.htm', multiple: false });
            if (f) run('Importing bookmarks', async () => {
              const r = await importBookmarks(f);
              if (!r) return;
              S.toast(`Imported ${fmtNum(r.links)} bookmarks into ${r.folders} channels`, { type: 'success' });
              S.closeModal();
              S.openWorkspace(r.ws);
            });
          }}><Icon name="bookmark" size={15} /> Choose file</button>
        </div>
        <div className="set-row">
          <div className="grow"><b>Link Atlas archive</b><span>Restore a ZIP exported from Link Atlas. Things you already have are kept.</span></div>
          <button className="btn" disabled={busy} onClick={async () => {
            const [f] = await pickFiles({ accept: '.zip,.json', multiple: false });
            if (f) run('Restoring', async (on) => {
              const r = await importArchive(f, on);
              S.toast(`Restored ${fmtNum(r.records)} records and ${fmtNum(r.files)} files${r.skipped ? ` (${fmtNum(r.skipped)} already here)` : ''}`, { type: 'success', ms: 6000 });
            });
          }}><Icon name="upload" size={15} /> Choose file</button>
        </div>
      </div>
      <div className="settings-card">
        <h4>Export</h4>
        <p className="muted small" style={{ margin: '2px 0 6px' }}>A ZIP with every record and file. Keep it as an offline backup, or move to another account.</p>
        <div className="set-row">
          <div className="grow"><b>Current workspace</b><span>{S.get(ws)?.data.name || '—'}</span></div>
          <button className="btn" disabled={busy || !ws} onClick={() => doExport([ws])}><Icon name="download" size={15} /> Export</button>
        </div>
        <div className="set-row">
          <div className="grow"><b>Everything</b><span>All workspaces.</span></div>
          <button className="btn" disabled={busy} onClick={() => doExport(null)}><Icon name="archive" size={15} /> Export all</button>
        </div>
        {prog && (
          <div style={{ marginTop: 10 }}>
            <div className="row small" style={{ justifyContent: 'space-between', marginBottom: 6 }}><span>{prog.phase}…</span><span className="muted">{prog.total ? `${prog.done} / ${prog.total}` : ''}</span></div>
            <div className="progress busy"><div style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 30}%` }} /></div>
          </div>
        )}
      </div>
      <div className="settings-card">
        <h4>Save from anywhere</h4>
        <p className="muted small" style={{ margin: '2px 0 10px' }}>Drag this button to your bookmarks bar. Click it on any web page to save that page here, with a note and tags.</p>
        <Bookmarklet />
      </div>
    </>
  );
}

// ---------------------------------------------------------------- storage

function StorageSection() {
  const user = S.useStore(sync, (s) => s.user);
  const [cloud, setCloud] = useState(null);
  const [local, setLocal] = useState(null);
  const [freed, setFreed] = useState(null);
  useEffect(() => {
    if (user) storageUsage().then(setCloud).catch(() => setCloud(null));
    navigator.storage?.estimate?.().then(async (e) => setLocal({ ...e, persisted: await navigator.storage.persisted?.() }));
  }, [user, freed]);
  const pct = (a, b) => Math.min(100, (a / b) * 100);
  return (
    <>
      {user ? (
        <div className="settings-card">
          <h4>Cloud</h4>
          {cloud ? (
            <>
              <div className="row small" style={{ justifyContent: 'space-between', margin: '10px 0 6px' }}>
                <span><b>{fmtBytes(cloud.bytes)}</b> of {fmtBytes(FREE_STORAGE)} for files</span><span className="muted">{fmtNum(cloud.files)} files</span>
              </div>
              <div className="progress"><div style={{ width: `${pct(cloud.bytes, FREE_STORAGE)}%` }} /></div>
              {cloud.db_bytes != null && (
                <>
                  <div className="row small" style={{ justifyContent: 'space-between', margin: '14px 0 6px' }}>
                    <span><b>{fmtBytes(cloud.db_bytes)}</b> of 500 MB database</span><span className="muted">whole site</span>
                  </div>
                  <div className="progress"><div style={{ width: `${pct(cloud.db_bytes, 500 * 1048576)}%` }} /></div>
                </>
              )}
              <p className="hint">Free plan: 1 GB of files, 50 MB per file (bigger files stay on the device they were added on), 500 MB database.</p>
            </>
          ) : <div className="skeleton loading-line" style={{ width: '60%', marginTop: 10 }} />}
        </div>
      ) : (
        <div className="settings-card"><h4>Cloud</h4><p className="muted small">Sign in to archive your files in the cloud.</p></div>
      )}
      <div className="settings-card">
        <h4>This device</h4>
        {local ? (
          <>
            <div className="row small" style={{ justifyContent: 'space-between', margin: '10px 0 6px' }}>
              <span><b>{fmtBytes(local.usage)}</b> used</span><span className="muted">{fmtBytes(local.quota)} available to this site</span>
            </div>
            <div className="progress"><div style={{ width: `${pct(local.usage, local.quota || 1)}%` }} /></div>
            <p className="hint">{local.persisted ? 'Storage is persistent: the browser won\'t clear it on its own.' : 'The browser may clear this storage when space runs low. Sign in to keep a cloud copy.'}</p>
          </>
        ) : <p className="muted small">Not available in this browser.</p>}
        {user && (
          <div className="set-row">
            <div className="grow"><b>Free up space</b><span>Remove this device's copies of files that are safely in the cloud. They download again when you open them.</span></div>
            <button className="btn" onClick={async () => {
              let n = 0, bytes = 0;
              const drop = [];
              for (const id of await idb.keys('blobs')) {
                const row = await idb.get('blobs', id);
                if (row?.up === 1) { drop.push(id); n++; bytes += row.blob?.size || 0; }
              }
              await S.deleteLocalBlobs(drop);
              S.bumpFiles();
              setFreed(Date.now());
              S.toast(`Freed ${fmtBytes(bytes)} (${fmtNum(n)} files)`, { type: 'success' });
            }}><Icon name="trash" size={15} /> Free up</button>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- shortcuts & about

const SHORTCUTS = [
  ['General', [[`${modKey} K`, 'Search everything'], [`${modKey} Z`, 'Undo'], [`${modKey} Shift Z`, 'Redo'], ['Alt ↑ / ↓', 'Previous / next channel'], ['?', 'Show shortcuts']]],
  ['Canvas', [['Double-click', 'New note'], ['N / T', 'New note / text box'], ['H', 'Hide or restore enabled canvas controls'], ['Drag', 'Pan'], [`${modKey} scroll`, 'Zoom'], ['Shift drag', 'Select an area'], ['Space drag', 'Pan from anywhere'],
    ['Enter', 'Edit the selected note'], ['Del', 'Delete selection'], [`${modKey} D`, 'Duplicate'], [`${modKey} C / V`, 'Copy / paste cards'], ['Arrows', 'Nudge (Shift: 20px)'], ['1 / 0', 'Fit all / zoom 100%']]],
  ['Notes', [[`${modKey} B / I / U`, 'Bold / italic / underline'], ['Tab', 'Indent'], ['- or 1. or [] + space', 'Bullet, numbered or check list'], ['# + space', 'Heading'], ['Esc', 'Stop editing']]],
  ['Chat', [['Enter', 'Send'], ['Shift Enter', 'New line'], ['↑', 'Edit your last message'], ['Esc', 'Cancel reply']]],
];

function ShortcutsList() {
  return SHORTCUTS.map(([group, list]) => (
    <div key={group} className="settings-card">
      <h4>{group}</h4>
      {list.map(([k, v]) => (
        <div key={k} className="set-row" style={{ padding: '7px 0' }}>
          <span className="grow">{v}</span>
          <span className="row" style={{ gap: 4 }}>{k.split(' ').map((x, i) => <span key={i} className="kbd">{x}</span>)}</span>
        </div>
      ))}
    </div>
  ));
}

function AboutSection() {
  return (
    <>
      <div className="settings-card" style={{ textAlign: 'center', padding: 26 }}>
        <div className="welcome" style={{ position: 'static', background: 'none', animation: 'none' }}>
          <div className="logo" style={{ width: 60, height: 60, margin: '0 auto 12px' }}><Icon name="map" size={28} stroke={2.2} style={{ color: '#fff' }} /></div>
        </div>
        <h3 style={{ margin: 0 }}>Link Atlas</h3>
        <p className="muted" style={{ margin: '6px 0 0' }}>A visual workspace for links, notes, images and files.</p>
      </div>
      <div className="settings-card">
        <h4>How your data is kept</h4>
        <ul className="muted small" style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.8 }}>
          <li>Everything is saved in this browser first, so the app is fast and works offline.</li>
          <li>When you're signed in, changes sync to a private Postgres database and files go to private cloud storage. Only your account can read them.</li>
          <li>Deleting moves things to the Trash (in the Library) until you remove them for good.</li>
          <li>Export a full ZIP backup any time from Import &amp; export.</li>
        </ul>
      </div>
    </>
  );
}

function Settings({ tab: initial = 'account', onClose }) {
  const [tab, setTab] = useState(initial);
  const TABS = [
    ['account', 'user', 'Account & sync'], ['appearance', 'palette', 'Appearance'], ['data', 'database', 'Import & export'],
    ['storage', 'archive', 'Storage'], ['shortcuts', 'keyboard', 'Shortcuts'], ['about', 'info', 'About'],
  ];
  const label = TABS.find((t) => t[0] === tab)[2];
  return (
    <Modal size="xl" title={null} onClose={onClose}>
      <div className="settings">
        <nav className="settings-nav">
          <div style={{ padding: '2px 10px 12px', fontWeight: 750, fontSize: 15 }}>Settings</div>
          {TABS.map(([k, icon, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Icon name={icon} size={16} />{l}</button>
          ))}
        </nav>
        <div className="settings-main" key={tab}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
            <h3>{label}</h3>
            <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
          </div>
          {tab === 'account' && <AccountSection />}
          {tab === 'appearance' && <AppearanceSection />}
          {tab === 'data' && <DataSection />}
          {tab === 'storage' && <StorageSection />}
          {tab === 'shortcuts' && <ShortcutsList />}
          {tab === 'about' && <AboutSection />}
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Discord import

function pickFolder() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.multiple = true;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

function DiscordImport({ initial, onClose }) {
  const [step, setStep] = useState('pick');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState(null);
  const [over, setOver] = useState(false);
  const [prog, setProg] = useState(null);
  const [report, setReport] = useState(null);
  const [opts, setOpts] = useState({ files: true, optimize: true, maxMB: 0, skipEmpty: true, voice: true, map: true });
  const src = useRef(null);
  const user = S.useStore(sync, (s) => s.user);

  const load = async (input) => {
    setErr('');
    setStep('inspect');
    try {
      src.current = await openSource(input);
      setInfo(await inspectDiscord(src.current));
      setStep('options');
    } catch (e) {
      setErr(e.message || String(e));
      setStep('pick');
    }
  };
  useEffect(() => { if (initial) load(initial); }, []);
  useEffect(() => () => info?.icon && URL.revokeObjectURL(info.icon), [info]);

  const run = async () => {
    setStep('run');
    setProg({ phase: 'Starting', done: 0, total: info.stats.messages || 1, files: 0, bytes: 0 });
    try {
      const rep = await importDiscord(src.current, info.backup, opts, (p) => setProg(p));
      setReport(rep);
      setStep('done');
      confetti();
    } catch (e) {
      console.error(e);
      setErr(e.message || String(e));
      setStep('options');
    }
  };
  const openIt = () => {
    const ws = 'dc-' + info.backup.guild.id;
    onClose();
    S.openWorkspace(ws);
  };
  const opt = (k, title, sub, extra) => (
    <label className="check-row">
      <input type="checkbox" checked={!!opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />
      <div className="grow"><b>{title}</b><span>{sub}</span>{extra}</div>
    </label>
  );
  const st = info?.stats;
  return (
    <Modal title="Import a Discord server" size="wide" onClose={step === 'run' ? null : onClose}
      foot={step === 'options' ? (
        <>
          <button className="btn ghost" onClick={() => { setStep('pick'); setInfo(null); }}>Back</button>
          <button className="btn primary" onClick={run}><Icon name="download" size={16} /> {info?.exists ? 'Update workspace' : 'Import server'}</button>
        </>
      ) : step === 'done' ? (
        <>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn primary" onClick={openIt}><Icon name="arrowRight" size={16} /> Open {info.name}</button>
        </>
      ) : null}>
      {(step === 'pick' || step === 'inspect') && (
        <>
          <p className="modal-sub">Use a backup made by <b>Discord Server Backup</b>. Channels, categories, threads, forum posts, messages, embeds, reactions, avatars and files are rebuilt here and fully searchable. Importing a newer backup of the same server only adds what's new.</p>
          <div className={`drop-zone ${over ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={async (e) => {
              e.preventDefault();
              e.stopPropagation();
              setOver(false);
              S.ui.set({ dragOver: false });
              const files = await filesFromDrop(e.dataTransfer);
              const zip = files.length === 1 && /\.zip$/i.test(files[0].name) ? files[0] : null;
              load(zip || files);
            }}>
            {step === 'inspect' ? (
              <div className="col" style={{ alignItems: 'center', gap: 12, padding: 10 }}><span className="spinner" style={{ width: 28, height: 28 }} /><b>Reading the backup…</b></div>
            ) : (
              <>
                <div className="big">🗃️</div>
                <b style={{ fontSize: 15 }}>Drop the server's backup folder or ZIP here</b>
                <p className="muted small" style={{ margin: '6px 0 14px' }}>It's the folder named like “My Server (123456789)” with a backup.json inside.</p>
                <div className="row" style={{ justifyContent: 'center' }}>
                  <button className="btn primary" onClick={async () => { const f = await pickFolder(); if (f.length) load(f); }}><Icon name="folder" size={15} /> Choose folder</button>
                  <button className="btn" onClick={async () => { const [f] = await pickFiles({ accept: '.zip', multiple: false }); if (f) load(f); }}><Icon name="archive" size={15} /> Choose ZIP</button>
                </div>
              </>
            )}
          </div>
          {err && <p className="error-text" style={{ marginTop: 12 }}>{err}</p>}
        </>
      )}
      {step === 'options' && info && (
        <>
          <div className="import-preview">
            <div className="gicon">{info.icon ? <img src={info.icon} alt="" /> : info.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3)}</div>
            <div className="grow">
              <b style={{ fontSize: 16 }}>{info.name}</b>
              <div className="muted small">
                {fmtNum(st.messages)} messages · {fmtNum(st.channels)} channels · {st.threads > 0 ? `${fmtNum(st.threads)} threads · ` : ''}{st.posts > 0 ? `${fmtNum(st.posts)} forum posts · ` : ''}{fmtNum(st.files)} files ({fmtBytes(st.bytes)})
              </div>
              {info.updated && <div className="muted small">Backed up {timeAgo(Date.parse(info.updated))}</div>}
            </div>
            {info.exists && <span className="chip accent">Already imported: only new things are added</span>}
          </div>
          {opt('files', 'Import files and images', `${fmtNum(st.files)} files, ${fmtBytes(st.bytes)}. Turn off to import just the messages.`)}
          {opts.files && opt('optimize', 'Optimise images', 'Big photos and screenshots are converted to WebP: usually much smaller, same look.')}
          {opts.files && (
            <label className="check-row" style={{ cursor: 'default' }}>
              <input type="checkbox" checked={!!opts.maxMB} onChange={(e) => setOpts({ ...opts, maxMB: e.target.checked ? 50 : 0 })} />
              <div className="grow"><b>Skip big files</b><span>Leave out files larger than </span>
                <select className="input sm" style={{ width: 'auto', display: 'inline-block', height: 26, marginLeft: 4 }} value={opts.maxMB || 50} disabled={!opts.maxMB}
                  onChange={(e) => setOpts({ ...opts, maxMB: +e.target.value })}>
                  {[5, 10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} MB</option>)}
                </select>
              </div>
            </label>
          )}
          {opt('skipEmpty', 'Skip empty channels', 'Channels without any messages are left out.')}
          {opt('voice', 'Include voice channel chats', 'Text chat inside voice and stage channels.')}
          {opt('map', 'Create a server map', 'A canvas that lays out every channel by category, with links to open them.')}
          <div className="settings-card" style={{ margin: '10px 0 0', background: 'var(--surface-2)' }}>
            <div className="row small" style={{ alignItems: 'flex-start' }}>
              <Icon name={user ? 'cloud' : 'database'} size={17} />
              <span className="grow">
                {user
                  ? <>Everything syncs to your account. Files count towards the {fmtBytes(FREE_STORAGE)} of free cloud storage; files over {fmtBytes(MAX_UPLOAD)} stay on this device.</>
                  : <>It's saved in this browser. Sign in (bottom left) to back it up to the cloud and see it on other devices.</>}
              </span>
            </div>
          </div>
          {err && <p className="error-text">{err}</p>}
        </>
      )}
      {step === 'run' && prog && (
        <div style={{ padding: '24px 4px 10px' }}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <b>{prog.phase}…</b>
            <span className="muted small">{fmtNum(Math.min(prog.done, prog.total))} / {fmtNum(prog.total)} messages</span>
          </div>
          <div className="progress busy" style={{ height: 10 }}><div style={{ width: `${Math.max(3, (prog.done / (prog.total || 1)) * 100)}%` }} /></div>
          <div className="stat-row">
            <div className="stat"><b>{fmtNum(prog.files)}</b><span>Files saved</span></div>
            <div className="stat"><b>{fmtBytes(prog.bytes)}</b><span>Stored</span></div>
          </div>
          <p className="muted small" style={{ textAlign: 'center' }}>Keep this tab open. You can import the same backup again later to pick up anything new.</p>
        </div>
      )}
      {step === 'done' && report && (
        <div className="done-burst">
          <div className="big">🎉</div>
          <h3 style={{ margin: '6px 0 4px' }}>{info.name} is ready</h3>
          <p className="muted" style={{ margin: 0 }}>Everything is organised into channels and searchable with {modKey}+K.</p>
          <div className="stat-row" style={{ textAlign: 'left' }}>
            <div className="stat"><b>{fmtNum(report.messages)}</b><span>Messages</span></div>
            <div className="stat"><b>{fmtNum(report.posts)}</b><span>Forum posts</span></div>
            <div className="stat"><b>{fmtNum(report.channels)}</b><span>Channels</span></div>
            <div className="stat"><b>{fmtNum(report.files)}</b><span>Files ({fmtBytes(report.bytes)})</span></div>
          </div>
          {(report.skippedFiles > 0 || report.missing > 0) && (
            <p className="muted small">{report.skippedFiles > 0 && `${report.skippedFiles} big files skipped. `}{report.missing > 0 && `${report.missing} files weren't in the backup.`}</p>
          )}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- workspace & channel

const WS_COLORS = ['#5b5bf0', '#0b84d8', '#0f9f6e', '#f0533e', '#e1306c', '#f59e0b', '#5865f2', '#3f3f46'].map((v) => ({ id: v, label: v, v }));

function WorkspaceModal({ id, onClose }) {
  const r = id ? S.live(id) : null;
  const d = r?.data || {};
  const [name, setName] = useState(d.name || '');
  const [icon, setIcon] = useState(d.icon || '');
  const [color, setColor] = useState(d.color || '#5b5bf0');
  const [iconFile, setIconFile] = useState(d.iconFile || null);
  const [emoji, setEmoji] = useState(false);
  const save = () => {
    const data = { name: name.trim() || 'Untitled', icon, color, iconFile: iconFile || null };
    if (r) S.update(id, data);
    else S.openWorkspace(A.newWorkspace(data));
    onClose();
  };
  return (
    <Modal title={r ? 'Workspace settings' : 'New workspace'} onClose={onClose}
      foot={<>
        {r && <button className="btn ghost" style={{ marginRight: 'auto', color: 'var(--danger)' }} onClick={() => S.openModal('confirm', {
          title: `Delete “${d.name}”?`, danger: true, confirm: 'Delete workspace',
          text: 'The workspace, its channels and everything in them go to the Trash. You can restore them from the Library.',
          onConfirm: () => { S.remove(id); const next = S.workspaces()[0]; if (next) S.openWorkspace(next.id); else S.ui.set({ ws: null, ch: null }); },
        })}>Delete</button>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={save}>{r ? 'Save' : 'Create'}</button>
      </>}>
      <div className="row" style={{ gap: 16, marginBottom: 16 }}>
        <WsIcon ws={{ data: { name: name || '?', icon, color, iconFile } }} size={64} />
        <div className="col" style={{ gap: 6 }}>
          <div className="row">
            <button className="btn sm" onClick={() => setEmoji(!emoji)}><Icon name="smile" size={14} /> Emoji</button>
            <button className="btn sm" onClick={async () => {
              const [f] = await pickFiles({ accept: 'image/*', multiple: false });
              if (f) { setIconFile(await S.addFile(f, f.name)); setIcon(''); }
            }}><Icon name="image" size={14} /> Image</button>
            {(icon || iconFile) && <button className="btn sm ghost" onClick={() => { setIcon(''); setIconFile(null); }}>Clear</button>}
          </div>
          <Swatches colors={WS_COLORS} value={color} onChange={setColor} />
        </div>
      </div>
      {emoji && <div className="settings-card" style={{ margin: '0 0 14px', padding: 8 }}><EmojiGrid onPick={(e) => { setIcon(e); setIconFile(null); setEmoji(false); }} /></div>}
      <div className="field">
        <label className="label">Name</label>
        <input className="input" autoFocus value={name} maxLength={80} placeholder="e.g. Research, Design inspiration, Recipes" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      </div>
      {!r && <p className="hint">It starts with a canvas board, a links channel and a forum, ready to fill.</p>}
    </Modal>
  );
}

function ChannelModal({ id, ws, parent: parent0 = null, kind: kind0 = 'text', onClose }) {
  const r = id ? S.live(id) : null;
  const d = r?.data || {};
  const wsId = d.ws || ws;
  const [name, setName] = useState(d.name || '');
  const [kind, setKind] = useState(d.kind || kind0);
  const [emoji, setEmoji] = useState(d.emoji || '');
  const [topic, setTopic] = useState(d.topic || '');
  const [parent, setParent] = useState(r ? d.parent || '' : parent0 || '');
  const [tags, setTags] = useState(d.tags || []);
  const [pick, setPick] = useState(false);
  const [newTag, setNewTag] = useState('');
  const options = useMemo(() => {
    const out = [];
    const banned = new Set();
    if (id) {
      const mark = (x) => { banned.add(x); for (const c of S.channelsOf(wsId)) if (c.data.parent === x) mark(c.id); };
      mark(id);
    }
    const walk = (nodes, depth) => nodes.forEach((n) => {
      if (!banned.has(n.rec.id)) out.push({ id: n.rec.id, label: `${'  '.repeat(depth)}${n.rec.data.kind === 'category' ? '▾ ' : '# '}${n.rec.data.name}` });
      walk(n.children, depth + 1);
    });
    walk(S.channelTree(wsId), 0);
    return out;
  }, [wsId, id]);
  const save = () => {
    const nm = name.trim() || (kind === 'category' ? 'New category' : 'new-channel');
    const patch = { name: nm, emoji: emoji || undefined, topic: topic.trim() || undefined, parent: kind === 'category' ? null : parent || null, ...(kind === 'forum' ? { tags } : {}) };
    if (r) S.update(id, patch);
    else {
      const nid = A.newChannel(wsId, { name: nm, kind, parent: patch.parent, emoji: patch.emoji });
      S.update(nid, patch);
      if (kind !== 'category') S.openChannel(nid);
    }
    onClose();
  };
  const addTag = () => {
    const m = newTag.trim().match(/^(\p{Extended_Pictographic}\uFE0F?)?\s*(.+)$/u);
    if (!m || tags.some((t) => t.name === m[2])) return setNewTag('');
    setTags([...tags, { id: A.newId(), name: m[2].slice(0, 30), ...(m[1] ? { emoji: m[1] } : {}) }]);
    setNewTag('');
  };
  return (
    <Modal title={r ? `Edit ${d.kind === 'category' ? 'category' : 'channel'}` : 'Create'} onClose={onClose}
      foot={<>
        {r && <button className="btn ghost" style={{ marginRight: 'auto', color: 'var(--danger)' }} onClick={() => S.openModal('confirm', {
          title: `Delete “${d.name}”?`, danger: true, confirm: 'Delete',
          text: 'It goes to the Trash with everything inside, including subchannels. You can restore it from the Library.',
          onConfirm: () => { S.remove(id); if (S.ui.get().ch === id) S.openWorkspace(wsId); },
        })}>Delete</button>}
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={save}>{r ? 'Save' : 'Create'}</button>
      </>}>
      {!r && (
        <div className="opt-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginBottom: 16 }}>
          {[['text', 'hash', 'Channel', 'Canvas + chat'], ['forum', 'forum', 'Forum', 'Posts with titles'], ['category', 'folder', 'Category', 'Groups channels']].map(([k, icon, l, sub]) => (
            <button key={k} className={`opt ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)} style={{ padding: '12px 6px' }}>
              <Icon name={icon} size={20} /><span>{l}</span><span className="muted" style={{ fontWeight: 500, fontSize: 11 }}>{sub}</span>
            </button>
          ))}
        </div>
      )}
      <div className="field">
        <label className="label">Name</label>
        <div className="row">
          {kind !== 'category' && <button className="btn" style={{ width: 44, padding: 0, fontSize: 18 }} title="Emoji" onClick={() => setPick(!pick)}>{emoji || <Icon name="smile" size={17} />}</button>}
          <input className="input" autoFocus value={name} maxLength={100} placeholder={kind === 'category' ? 'Category name' : 'e.g. reading-list'} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </div>
      </div>
      {pick && <div className="settings-card" style={{ margin: '0 0 14px', padding: 8 }}><EmojiGrid onPick={(e) => { setEmoji(e); setPick(false); }} />{emoji && <button className="btn sm ghost" onClick={() => { setEmoji(''); setPick(false); }}>No emoji</button>}</div>}
      {kind !== 'category' && (
        <>
          <div className="field">
            <label className="label">Topic</label>
            <input className="input" value={topic} maxLength={300} placeholder="What goes here?" onChange={(e) => setTopic(e.target.value)} />
          </div>
          <div className="field">
            <label className="label">Inside</label>
            <select className="input" value={parent || ''} onChange={(e) => setParent(e.target.value)}>
              <option value="">Top level</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <div className="hint">Put it in a category, or inside another channel to make it a subchannel.</div>
          </div>
        </>
      )}
      {kind === 'forum' && (
        <div className="field">
          <label className="label">Post tags</label>
          <div className="chips" style={{ marginBottom: 8 }}>
            {tags.map((t) => <span key={t.id || t.name} className="chip accent">{t.emoji} {t.name}<button className="x" onClick={() => setTags(tags.filter((x) => x !== t))}><Icon name="x" size={11} stroke={3} /></button></span>)}
          </div>
          <div className="row">
            <input className="input" value={newTag} placeholder="e.g. 🛠️ Tools" onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }} />
            <button className="btn" onClick={addTag}>Add</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- small dialogs

function AddLinkModal({ onSubmit, onClose }) {
  const [url, setUrl] = useState('');
  const [ch, setCh] = useState(() => defaultCaptureChannel(true));
  const [archive, setArchive] = useState(false);
  const [tags, setTags] = useState([]);
  const [category, setCategory] = useState('');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const ok = isUrl(url.trim()) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(url.trim());
  const address = ok ? (/^https?:\/\//i.test(url.trim()) ? url.trim() : 'https://' + url.trim()) : '';
  const valid = !!linkKey(address);
  const canSave = valid && !!(onSubmit || S.live(ch));
  const go = () => {
    if (!canSave) return;
    const opts = { reviewed: true, tags, category: category.trim() };
    const id = onSubmit ? onSubmit(address, opts) : A.createLink({ ws: S.live(ch).data.ws, ch }, address, opts);
    if (id && archive) archiveLink(libraryLinks([S.live(id)])[0]);
    onClose();
  };
  return (
    <Modal title="Add a link" onClose={onClose} foot={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!canSave} onClick={go}>Add</button></>}>
      <input className="input" autoFocus placeholder="https://…" value={url} onChange={e => {
        setUrl(e.target.value);
        setPreview(null);
        setArchive(false);
      }} onKeyDown={e => e.key === 'Enter' && go()} />
      <DuplicateNotice url={address} />
      <ArchiveChoice value={archive} onChange={setArchive} />
      {!onSubmit && <div className="field"><label className="label">Save to</label>
        <select className="input" aria-label="Save to" value={ch || ''} onChange={e => setCh(e.target.value)}>
          {S.workspaces().map(w => <optgroup key={w.id} label={w.data.name}>
            {S.channelsOf(w.id).filter(c => c.data.kind !== 'category').sort(S.byPos).map(c =>
              <option key={c.id} value={c.id}># {c.data.name}{c.data.kind === 'forum' ? ' (canvas)' : ''}</option>)}
          </optgroup>)}
        </select>
      </div>}
      <div className="field"><label className="label">Tags</label>
        <TagInput value={tags} onChange={setTags} suggestions={S.allTags()} />
      </div>
      {preview?.address === address ? <TagSuggestions link={{ ...preview.data, url: address }} tags={tags} setTags={setTags} category={category} setCategory={setCategory} />
        : <button className="btn sm" disabled={!valid || loading} onClick={async () => {
          setLoading(true);
          const data = await unfurl(address);
          setLoading(false);
          if (!data) S.toast('Could not read the page. You can still save this link.');
          setPreview({ address, data });
        }}><Icon name="sparkles" size={14} /> {loading ? 'Analyzing page…' : 'Suggest tags and category'}</button>}
      <p className="hint">Title, description and image are fetched automatically when you save.</p>
    </Modal>
  );
}

function PickChannelModal({ title = 'Choose a channel', onPick, onClose, forums = true, onlyForums = false }) {
  const [q, setQ] = useState('');
  const ql = q.toLowerCase();
  const groups = S.workspaces().map((w) => ({
    w, list: S.channelsOf(w.id).filter((c) => c.data.kind !== 'category' && (!onlyForums || c.data.kind === 'forum') && (forums || c.data.kind !== 'forum') && (!ql || c.data.name.toLowerCase().includes(ql) || w.data.name.toLowerCase().includes(ql))).sort(S.byPos),
  })).filter((g) => g.list.length);
  return (
    <Modal title={title} onClose={onClose}>
      <input className="input" autoFocus placeholder="Find a channel…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
      <div style={{ maxHeight: 380, overflowY: 'auto' }}>
        {groups.map(({ w, list }) => (
          <div key={w.id}>
            <div className="sb-cat" style={{ cursor: 'default' }}>{w.data.name}</div>
            {list.map((c) => (
              <div key={c.id} className="ch-row" onClick={() => { onPick(c.id); onClose(); }}>
                <span className="ch-ico">{c.data.emoji || <Icon name={c.data.kind === 'forum' ? 'forum' : c.data.thread ? 'thread' : 'hash'} size={15} />}</span>
                <span className="ch-name">{c.data.name}</span>
              </div>
            ))}
          </div>
        ))}
        {!groups.length && <p className="muted">{onlyForums ? 'Posts need a forum destination. No matching forums found.' : 'No channels found.'}</p>}
      </div>
    </Modal>
  );
}

function ConfirmModal({ title, text, confirm = 'OK', danger, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose} foot={<>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <button className={`btn ${danger ? 'danger' : 'primary'}`} autoFocus onClick={() => { onClose(); onConfirm?.(); }}>{confirm}</button>
    </>}>
      <p style={{ margin: 0, color: 'var(--text-2)' }}>{text}</p>
    </Modal>
  );
}

function defaultCaptureChannel(includeForums = false) {
  const all = S.workspaces().flatMap((w) => S.channelsOf(w.id)).filter((c) => c.data.kind === 'text');
  const ws = S.ui.get().ws;
  return (all.find((c) => c.data.ws === ws && /save[ds]|links|inbox/i.test(c.data.name)) || all.find((c) => c.id === S.ui.get().ch) ||
    all.find(c => c.data.ws === ws) || (includeForums && S.channelsOf(ws).find(c => c.data.kind === 'forum')) ||
    all.find((c) => /save[ds]|links|inbox/i.test(c.data.name)) || all[0])?.id || null;
}

function CaptureModal({ url, title: t0, text, onClose }) {
  const [title, setTitle] = useState(t0 || '');
  const [note, setNote] = useState(text || '');
  const [tags, setTags] = useState([]);
  const [ch, setCh] = useState(defaultCaptureChannel);
  const [category, setCategory] = useState('');
  const [archive, setArchive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!ch) {
      A.newWorkspace({ name: 'My atlas', icon: '🧭' });
      setCh(defaultCaptureChannel());
    }
    unfurl(url).then((p) => { setPreview(p); if (!t0 && p?.title) setTitle(p.title); });
  }, []);
  const save = async () => {
    const c = S.live(ch);
    if (!c) return;
    const id = A.createLink({ ws: c.data.ws, ch }, url, { title: title.trim(), reviewed: true, tags, category: category.trim(), caption: note.trim() });
    if (!id) return;
    setSaving(true);
    const copied = !archive || await archiveLink(libraryLinks([S.live(id)])[0]);
    await S.flush();
    setSaving(false);
    setSaved(true);
    if (!copied) return;
    if (window.opener) setTimeout(() => window.close(), 900);
    else setTimeout(() => { onClose(); S.toast('Saved to ' + c.data.name, { type: 'success', action: { label: 'Show', onClick: () => S.jumpTo(id) } }); }, 500);
  };
  const channels = S.workspaces().map((w) => ({ w, list: S.channelsOf(w.id).filter((c) => c.data.kind === 'text').sort(S.byPos) })).filter((g) => g.list.length);
  return (
    <Modal title={saved ? 'Saved!' : 'Save link'} onClose={saving ? null : onClose}
      foot={saving ? <span>Saving…</span> : !saved && <><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!ch}><Icon name="bookmark" size={15} /> Save</button></>}>
      {saved ? (
        <div className="done-burst"><div className="big">✅</div><p className="muted">Saved to your atlas.</p></div>
      ) : (
        <>
          <div className="import-preview">
            {preview?.image ? <img src={preview.image} alt="" style={{ width: 72, height: 54, objectFit: 'cover', borderRadius: 8 }} /> : <Favicon url={url} size={28} />}
            <div className="grow" style={{ minWidth: 0 }}>
              <b className="ellipsis" style={{ display: 'block' }}>{title || domain(url)}</b>
              <span className="muted small ellipsis" style={{ display: 'block' }}>{url}</span>
            </div>
          </div>
          <DuplicateNotice url={url} />
          <ArchiveChoice value={archive} onChange={setArchive} />
          <div className="field"><label className="label">Title</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="field"><label className="label">Note</label><textarea className="textarea" rows={3} value={note} placeholder="Why is this worth keeping?" onChange={(e) => setNote(e.target.value)} /></div>
          <div className="field"><label className="label">Tags</label><TagInput value={tags} onChange={setTags} suggestions={S.allTags()} /></div>
          <TagSuggestions link={{ ...preview, title, url }} tags={tags} setTags={setTags} category={category} setCategory={setCategory} />
          <div className="field">
            <label className="label">Save to</label>
            <select className="input" value={ch || ''} onChange={(e) => setCh(e.target.value)}>
              {channels.map(({ w, list }) => (
                <optgroup key={w.id} label={w.data.name}>{list.map((c) => <option key={c.id} value={c.id}>{c.data.thread ? '↳ ' : '# '}{c.data.name}</option>)}</optgroup>
              ))}
            </select>
          </div>
        </>
      )}
    </Modal>
  );
}

function ShortcutsModal({ onClose }) {
  return <Modal title="Keyboard shortcuts" size="wide" onClose={onClose}><ShortcutsList /></Modal>;
}

export default function ModalHost() {
  const m = S.useStore(S.ui, (s) => s.modal);
  if (!m) return null;
  const close = () => S.closeModal();
  const { type, ...p } = m;
  switch (type) {
    case 'settings': return <Settings {...p} onClose={close} />;
    case 'auth': return <AuthModal onClose={close} />;
    case 'discord': return <DiscordImport {...p} onClose={close} />;
    case 'workspace': return <WorkspaceModal {...p} onClose={close} />;
    case 'channel': return <ChannelModal {...p} onClose={close} />;
    case 'addLink': return <AddLinkModal {...p} onClose={close} />;
    case 'pickChannel': return <PickChannelModal {...p} onClose={close} />;
    case 'confirm': return <ConfirmModal {...p} onClose={close} />;
    case 'post': return <PostEditor {...p} onClose={close} />;
    case 'reader': return <Reader {...p} onClose={close} />;
    case 'archiveChoices': return <ArchiveChoices {...p} onClose={close} />;
    case 'linkDetails': return <LinkDetails {...p} onClose={close} />;
    case 'capture': return <CaptureModal {...p} onClose={close} />;
    case 'shortcuts': return <ShortcutsModal onClose={close} />;
    default: return null;
  }
}
