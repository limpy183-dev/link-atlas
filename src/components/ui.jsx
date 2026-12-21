// Shared UI building blocks.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ui, useStore, useFileUrl, fileFailed, getBlob, toast } from '../lib/store.js';
import { domain, fmtBytes, fileKind, download } from '../lib/util.js';

// ---------------------------------------------------------------- icons

const P = {
  hash: 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18',
  forum: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM7 8h10M7 12h6',
  canvas: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  chat: 'M7.9 20A9 9 0 1 0 4 16.1L2 22z',
  search: 'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM21 21l-4.3-4.3',
  plus: 'M12 5v14M5 12h14',
  settings: 'M20 7h-9M14 17H5M20 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM10 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  x: 'M18 6 6 18M6 6l12 12',
  check: 'M20 6 9 17l-5-5',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM21 15l-5-5L5 21M10 8.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
  note: 'M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5zM15 3v6h6',
  text: 'M4 7V4h16v3M9 20h6M12 4v16',
  trash: 'M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  edit: 'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z',
  pin: 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
  star: 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z',
  reply: 'M9 17l-5-5 5-5M20 18v-2a4 4 0 0 0-4-4H4',
  more: 'M6 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM20 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0z',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  cloud: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z',
  cloudOff: 'M2 2l20 20M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.19M21.53 16.82A4.5 4.5 0 0 0 17.5 10h-1.79A7 7 0 0 0 9.1 5.07',
  refresh: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M16 16h5v5',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
  moon: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z',
  grid: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
  magnet: 'M4 4h5v8a3 3 0 0 0 6 0V4h5v8a8 8 0 0 1-16 0zM4 8h5M15 8h5',
  zoomIn: 'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM21 21l-4.3-4.3M11 8v6M8 11h6',
  zoomOut: 'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM21 21l-4.3-4.3M8 11h6',
  fit: 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3',
  hand: 'M18 11V6a2 2 0 0 0-4 0v1M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  pointer: 'M4 4l7.07 17 2.51-7.39L21 11.07z',
  arrowRight: 'M5 12h14M12 5l7 7-7 7',
  arrowLeft: 'M19 12H5M12 19l-7-7 7-7',
  arrowDown: 'M12 5v14M19 12l-7 7-7-7',
  undo: 'M3 7v6h6M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13',
  redo: 'M21 7v6h-6M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7',
  lock: 'M5 11h14v10H5zM7 11V7a5 5 0 0 1 10 0v4',
  unlock: 'M5 11h14v10H5zM7 11V7a5 5 0 0 1 9.9-1',
  tag: 'M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42zM8 7.5a.5.5 0 1 1-1 0 .5.5 0 0 1 1 0z',
  folder: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z',
  chevDown: 'M6 9l6 6 6-6',
  chevRight: 'M9 18l6-6-6-6',
  chevLeft: 'M15 18l-6-6 6-6',
  external: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  copy: 'M8 8h12v12H8zM16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2',
  front: 'M5 3h14M18 13l-6-6-6 6M12 7v14',
  back: 'M19 21H5M18 11l-6 6-6-6M12 17V3',
  bold: 'M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8',
  italic: 'M19 4h-9M14 20H5M15 4 9 20',
  underline: 'M6 4v6a6 6 0 0 0 12 0V4M4 20h16',
  strike: 'M16 4H9a3 3 0 0 0-2.83 4M14 12a4 4 0 0 1 0 8H6M4 12h16',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  listOrdered: 'M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1',
  checkSquare: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  indent: 'M3 8l4 4-4 4M21 12H11M21 6H11M21 18H11',
  outdent: 'M7 8l-4 4 4 4M21 12H11M21 6H11M21 18H11',
  alignLeft: 'M21 6H3M15 12H3M17 18H3',
  alignCenter: 'M21 6H3M17 12H7M19 18H5',
  alignRight: 'M21 6H3M21 12H9M21 18H7',
  alignJustify: 'M3 6h18M3 12h18M3 18h18',
  quote: 'M3 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2H4c-1.25 0-2 .75-2 2v6c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 0-1 1v3c0 1 0 1 1 1zM15 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2h-4c-1.25 0-2 .75-2 2v6c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z',
  code: 'M16 18l6-6-6-6M8 6l-6 6 6 6',
  minus: 'M5 12h14',
  book: 'M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20',
  bookmark: 'M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z',
  sparkles: 'M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.58 6.14a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0zM20 3v4M22 5h-4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  sidebar: 'M3 3h18v18H3zM9 3v18',
  panelRight: 'M3 3h18v18H3zM15 3v18',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  user: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  keyboard: 'M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 16v-4M12 8h.01',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  filter: 'M22 3H2l8 9.46V19l4 2v-8.54z',
  layoutGrid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  rows: 'M3 4h18v6H3zM3 14h18v6H3z',
  thread: 'M6 3v12M21 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM18 9a9 9 0 0 1-9 9',
  smile: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01',
  eye: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  server: 'M2 4h20v6H2zM2 14h20v6H2zM6 7h.01M6 17h.01',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
  palette: 'M12 22a10 10 0 1 1 10-10c0 2.5-2 3.5-4 3.5h-2a2 2 0 0 0-1 3.75A1.3 1.3 0 0 1 12 22zM13.5 6.5h.01M17.5 10.5h.01M8.5 7.5h.01M6.5 12.5h.01',
  highlighter: 'M9 11l-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4',
  heading: 'M6 12h12M6 20V4M18 20V4',
  zap: 'M13 2 3 14h9l-1 8 10-12h-9z',
  calendar: 'M3 4h18v18H3zM16 2v4M8 2v4M3 10h18',
  wand: 'M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M15 9h.01M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5',
  volume: 'M11 5 6 9H2v6h4l5 4zM15.54 8.46a5 5 0 0 1 0 7.07',
  archive: 'M2 3h20v5H2zM4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4',
  play: 'M6 3l14 9-14 9z',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  clip: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48',
  connect: 'M7 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM21 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM5 15c0-6 14 0 14-6',
  distribute: 'M4 3v18M20 3v18M9 8h6v8H9z',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 6v6l4 2',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  database: 'M21 5c0 1.66-4 3-9 3S3 6.66 3 5s4-3 9-3 9 1.34 9 3zM3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4 3 9 3s9-1.34 9-3',
  map: 'M9 3 3 6v15l6-3 6 3 6-3V3l-6 3zM9 3v15M15 6v15',
  alignTop: 'M4 3h16M9 7v10M15 7v6',
  alignMiddle: 'M4 12h16M9 6v12M15 8v8',
  alignBottom: 'M4 21h16M9 7v10M15 11v6',
  alignH: 'M12 3v18M6 7h12M8 17h8',
};

export function Icon({ name, size = 18, fill = false, stroke = 2, className, style }) {
  return (
    <svg className={className} style={style} width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] || P.info} />
    </svg>
  );
}

// ---------------------------------------------------------------- media helpers

/** <img> for a file ref ({id}) or an external url ({url} or string). */
export function FileImg({ src, className, alt = '', style, onClick, fallback = null, ...rest }) {
  const id = src && typeof src === 'object' ? src.id : null;
  const local = useFileUrl(id);
  const url = id ? local : typeof src === 'string' ? src : src?.url;
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    if (id && !local && !fileFailed(id) && !broken) return <div className={`skeleton ${className || ''}`} style={{ ...style, minHeight: 40 }} />;
    return fallback;
  }
  return <img src={url} className={className} alt={alt} style={style} onClick={onClick} loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} {...rest} />;
}

export function Favicon({ url, icon, size = 16 }) {
  const [step, setStep] = useState(0);
  const host = domain(url);
  const sources = [icon, host && `https://icons.duckduckgo.com/ip3/${host}.ico`].filter(Boolean);
  useEffect(() => setStep(0), [url, icon]);
  if (step >= sources.length) {
    return <span className="favicon" style={{ width: size, height: size, display: 'grid', placeItems: 'center', background: 'var(--surface-3)', fontSize: size * 0.6, fontWeight: 700, color: 'var(--text-3)' }}>{(host || '?')[0]?.toUpperCase()}</span>;
  }
  return <img className="favicon" src={sources[step]} width={size} height={size} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setStep((s) => s + 1)} />;
}

const hue = (s) => [...String(s || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export function Avatar({ name, file, size, className = '', children }) {
  const url = useFileUrl(file?.id);
  const style = size ? { width: size, height: size, fontSize: size * 0.42 } : {};
  if (!url) style.background = `linear-gradient(135deg, hsl(${hue(name)} 70% 58%), hsl(${(hue(name) + 40) % 360} 70% 52%))`;
  return (
    <div className={`avatar ${className}`} style={style}>
      {url ? <img src={url} alt="" draggable={false} /> : String(name || '?').trim().slice(0, 1).toUpperCase()}
      {children}
    </div>
  );
}

export function WsIcon({ ws, size = 48 }) {
  const url = useFileUrl(ws?.data.iconFile?.id);
  const d = ws?.data || {};
  if (url) return <div className="ws-icon" style={{ width: size, height: size }}><img src={url} alt="" draggable={false} /></div>;
  if (d.icon) return <div className="ws-icon emoji" style={{ width: size, height: size }}>{d.icon}</div>;
  const initials = String(d.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 3);
  return <div className="ws-icon" style={{ width: size, height: size, background: d.color || undefined, color: d.color ? '#fff' : undefined }}>{initials}</div>;
}

export function FileIcon({ file }) {
  const k = fileKind(file?.type, file?.name);
  const ext = String(file?.name || '').split('.').pop().slice(0, 4) || k;
  return <div className={`file-ico ${k}`}>{ext}</div>;
}

export async function saveFile(ref) {
  const blob = await getBlob(ref.id);
  if (blob) download(blob, ref.name || 'file');
  else toast(`“${ref.name || 'File'}” isn't available: it was never uploaded from the device it was added on.`, { type: 'error' });
}

export function FileRow({ file }) {
  return (
    <div className="file-row">
      <FileIcon file={file} />
      <div className="file-meta">
        <b title={file.name}>{file.name}</b>
        <span>{fmtBytes(file.size)}{file.missing ? ` · ${file.missing}` : ''}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- inputs

export function Toggle({ on, onChange, label }) {
  return <button type="button" role="switch" aria-checked={!!on} aria-label={label} className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />;
}

export function Seg({ value, options, onChange }) {
  const ref = useRef(null);
  const [pill, setPill] = useState(null);
  useLayoutEffect(() => {
    const root = ref.current;
    const measure = () => {
      const el = root?.querySelector('button.on');
      if (el) setPill((p) => (p?.left === el.offsetLeft && p?.width === el.offsetWidth ? p : { left: el.offsetLeft, width: el.offsetWidth }));
    };
    measure();
    const ro = new ResizeObserver(measure); // labels can hide on narrow screens
    ro.observe(root);
    return () => ro.disconnect();
  }, [value, options.length]);
  return (
    <div className="seg" ref={ref}>
      {pill && <div className="seg-pill" style={pill} />}
      {options.map((o) => (
        <button key={o.value} type="button" className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} title={o.title}>
          {o.icon && <Icon name={o.icon} size={15} />}{o.label && <span className={o.icon ? 'seg-label' : undefined}>{o.label}</span>}
        </button>
      ))}
    </div>
  );
}

export function TagInput({ value = [], onChange, suggestions = [], placeholder = 'Add tag…' }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const q = text.trim().toLowerCase();
  const list = suggestions.filter((s) => !value.includes(s) && (!q || s.toLowerCase().includes(q))).slice(0, 8);
  const add = (t) => {
    const v = String(t).trim().replace(/^#/, '').slice(0, 40);
    if (v && !value.includes(v)) onChange([...value, v]);
    setText('');
    setHi(0);
  };
  return (
    <div className="tag-input" onClick={(e) => e.currentTarget.querySelector('input')?.focus()}>
      {value.map((t) => (
        <span key={t} className="chip accent">#{t}<button className="x" type="button" onClick={() => onChange(value.filter((x) => x !== t))}><Icon name="x" size={11} stroke={3} /></button></span>
      ))}
      <input value={text} placeholder={value.length ? '' : placeholder}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',' || e.key === 'Tab') && (text.trim() || list[hi])) {
            e.preventDefault();
            add(open && list[hi] && !text.trim().includes(' ') && q && list[hi].toLowerCase().startsWith(q) ? list[hi] : text || list[hi]);
          } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          e.stopPropagation();
        }} />
      {open && list.length > 0 && (
        <div className="suggest">
          {list.map((s, i) => <button key={s} type="button" className={i === hi ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); add(s); }}>#{s}</button>)}
        </div>
      )}
    </div>
  );
}

export function Swatches({ colors, value, onChange }) {
  return (
    <div className="swatches">
      {colors.map((c) => (
        <button key={c.id} type="button" title={c.label} className={`swatch ${!c.v ? 'none' : ''} ${(value || '') === c.v ? 'on' : ''}`}
          style={c.v ? { background: c.v } : undefined} onClick={() => onChange(c.v)} />
      ))}
    </div>
  );
}

const EMOJI = '📁 📌 💡 🔗 📚 🛠️ 🎨 🎵 🎮 🎬 📷 📝 ✅ ⭐ 🔥 💬 🧠 🔬 🌍 🗺️ 🏠 💼 🎓 💻 📱 🧪 📈 💰 🛒 ✈️ 🍳 🏋️ ❤️ 😂 🤖 🐱 🌱 ☕ 🗂️ 🧵 🔒 🔑 🧩 🚀 📦 🗃️ 🎯 🏆 📅 ⚡'.split(' ');
export function EmojiGrid({ onPick }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 2 }}>
      {EMOJI.map((e) => <button key={e} type="button" className="icon-btn sm" style={{ fontSize: 17 }} onClick={() => onPick(e)}>{e}</button>)}
    </div>
  );
}

// ---------------------------------------------------------------- overlays

export function Modal({ title, sub, children, foot, onClose, size = '', className = '' }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose?.(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${size} ${className}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        {title != null && (
          <div className="modal-head">
            <h2>{title}</h2>
            {onClose && <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>}
          </div>
        )}
        {size === 'xl' ? children : <div className="modal-body">{sub && <p className="modal-sub">{sub}</p>}{children}</div>}
        {foot && <div className="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

/** Context menu: items = [{label, icon, onClick, danger, kbd} | 'sep' | {label: 'Heading', heading: true}] */
export function MenuLayer() {
  const menu = useStore(ui, (s) => s.menu);
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!menu || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.min(menu.x, innerWidth - r.width - 8), top: Math.min(menu.y, innerHeight - r.height - 8) });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) ui.set({ menu: null }); };
    const key = (e) => e.key === 'Escape' && ui.set({ menu: null });
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', () => ui.set({ menu: null }), { once: true });
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', key); };
  }, [menu]);
  if (!menu) return null;
  return (
    <div className="menu" ref={ref} style={pos || { left: menu.x, top: menu.y, visibility: 'hidden' }} onContextMenu={(e) => e.preventDefault()}>
      {menu.items.filter(Boolean).map((it, i) => it === 'sep' ? <div key={i} className="m-sep" /> : it.heading ? <div key={i} className="m-label">{it.label}</div> : (
        <button key={i} className={it.danger ? 'danger' : ''} onClick={() => { ui.set({ menu: null }); it.onClick?.(); }}>
          {it.icon && <Icon name={it.icon} size={16} />}<span className="grow ellipsis">{it.label}</span>{it.kbd && <kbd>{it.kbd}</kbd>}
        </button>
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = useStore(ui, (s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.type || ''}`}>
          {t.type === 'success' && <Icon name="check" className="t-ico" size={16} stroke={3} />}
          <span>{t.text}</span>
          {t.action && <button onClick={() => { t.action.onClick(); ui.set((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })); }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}

export function openLightbox(items, index = 0) {
  ui.set({ lightbox: { items, index } });
}

function LbMedia({ item, zoom }) {
  const url = useFileUrl(item?.id);
  const src = item?.id ? url : item?.url;
  if (!src) return <div className="spinner" style={{ color: '#fff', width: 30, height: 30 }} />;
  if (item.type?.startsWith('video/')) return <video key={src} src={src} controls autoPlay />;
  return <img key={src} src={src} alt={item.name || ''} style={{ transform: `scale(${zoom})` }} />;
}

export function Lightbox() {
  const lb = useStore(ui, (s) => s.lightbox);
  const [zoom, setZoom] = useState(1);
  useEffect(() => setZoom(1), [lb?.index]);
  useEffect(() => {
    if (!lb) return;
    const k = (e) => {
      if (e.key === 'Escape') ui.set({ lightbox: null });
      if (e.key === 'ArrowRight') ui.set({ lightbox: { ...lb, index: (lb.index + 1) % lb.items.length } });
      if (e.key === 'ArrowLeft') ui.set({ lightbox: { ...lb, index: (lb.index - 1 + lb.items.length) % lb.items.length } });
      e.stopPropagation();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [lb]);
  if (!lb) return null;
  const item = lb.items[lb.index];
  const go = (d) => ui.set({ lightbox: { ...lb, index: (lb.index + d + lb.items.length) % lb.items.length } });
  return (
    <div className="lightbox" onWheel={(e) => setZoom((z) => Math.min(5, Math.max(0.5, z * (e.deltaY < 0 ? 1.1 : 0.9))))}>
      <div className="lb-top">
        <span className="grow ellipsis" style={{ fontWeight: 600 }}>{item.name || item.url}</span>
        {lb.items.length > 1 && <span className="muted small">{lb.index + 1} / {lb.items.length}</span>}
        <button className="icon-btn" title="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}><Icon name="zoomOut" /></button>
        <button className="icon-btn" title="Zoom in" onClick={() => setZoom((z) => Math.min(5, z * 1.25))}><Icon name="zoomIn" /></button>
        {item.id && <button className="icon-btn" title="Download" onClick={() => saveFile(item)}><Icon name="download" /></button>}
        {item.url && <a className="icon-btn" title="Open original" href={item.url} target="_blank" rel="noreferrer"><Icon name="external" /></a>}
        <button className="icon-btn" title="Close" onClick={() => ui.set({ lightbox: null })}><Icon name="x" /></button>
      </div>
      <div className="lb-stage" onClick={(e) => { if (e.target === e.currentTarget) ui.set({ lightbox: null }); }}>
        <LbMedia item={item} zoom={zoom} />
        {lb.items.length > 1 && <>
          <button className="lb-nav prev" onClick={() => go(-1)}><Icon name="chevLeft" size={24} /></button>
          <button className="lb-nav next" onClick={() => go(1)}><Icon name="chevRight" size={24} /></button>
        </>}
      </div>
    </div>
  );
}

/** A short celebratory burst. */
export function confetti() {
  if (!ui.get().motion || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  c.width = innerWidth * devicePixelRatio;
  c.height = innerHeight * devicePixelRatio;
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  ctx.scale(devicePixelRatio, devicePixelRatio);
  const colors = ['#5b5bf0', '#8b5cf6', '#22c55e', '#f59e0b', '#ec4899', '#06b6d4'];
  const parts = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2, y: innerHeight / 2.4, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 14 - 4,
    r: Math.random() * 6 + 4, c: colors[(Math.random() * colors.length) | 0], a: Math.random() * Math.PI, va: (Math.random() - 0.5) * 0.3,
  }));
  let t = 0;
  const tick = () => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.38; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.globalAlpha = Math.max(0, 1 - t / 110);
      ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
    }
    if (++t < 120) requestAnimationFrame(tick); else c.remove();
  };
  tick();
}

export function useOutside(ref, fn) {
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) fn(); };
    window.addEventListener('pointerdown', h, true);
    return () => window.removeEventListener('pointerdown', h, true);
  }, [ref, fn]);
}

export function pickFiles({ accept = '', multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}
