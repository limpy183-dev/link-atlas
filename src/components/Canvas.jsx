// The infinite canvas: pan / zoom, movable & resizable cards, connections, selection, minimap.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as S from '../lib/store.js';
import * as A from '../lib/actions.js';
import { confirmNewLinks, sources } from '../lib/library.js';
import { clamp, modKey, findUrls } from '../lib/util.js';
import { CardBody, CardTags, useMdCtx } from './Cards.jsx';
import { FormatBar, NoteEditor } from './RichText.jsx';
import { Icon, openLightbox, pickFiles, saveFile } from './ui.jsx';

const GRID = 20;
const AUTO_H = 240;
const DEFAULT_W = { note: 280, link: 300, image: 320, file: 300, msg: 320, post: 300 };
const MIN_Z = 0.08;
const MAX_Z = 3;

// Per-channel camera, remembered across visits.
const cams = (() => { try { return JSON.parse(localStorage.getItem('la-cams') || '{}'); } catch { return {}; } })();
let camT;
function saveCam(ch, c) {
  cams[ch] = { x: Math.round(c.x), y: Math.round(c.y), z: +c.z.toFixed(4) };
  clearTimeout(camT);
  camT = setTimeout(() => { try { localStorage.setItem('la-cams', JSON.stringify(cams)); } catch { /* full */ } }, 500);
}

const isTyping = (e) => {
  const t = e.target;
  return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
};
const snapTo = (v) => Math.round(v / GRID) * GRID;
const autoCols = (n) => (n <= 24 ? 4 : n <= 150 ? 8 : 14);

// ---------------------------------------------------------------- edge geometry

function sidePoint(r, side) {
  switch (side) {
    case 'r': return { x: r.x + r.w, y: r.y + r.h / 2, nx: 1, ny: 0 };
    case 'l': return { x: r.x, y: r.y + r.h / 2, nx: -1, ny: 0 };
    case 'b': return { x: r.x + r.w / 2, y: r.y + r.h, nx: 0, ny: 1 };
    default: return { x: r.x + r.w / 2, y: r.y, nx: 0, ny: -1 };
  }
}

function clipToRect(from, to, r) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const dx = to.x - cx, dy = to.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = 1 / Math.max(Math.abs(dx) / (r.w / 2 || 1), Math.abs(dy) / (r.h / 2 || 1));
  return { x: cx + dx * s, y: cy + dy * s };
}

/** Path between two rectangles: straight, curved (bezier between facing sides) or elbow. */
export function edgeGeom(a, b, curve = 'curved') {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  if (curve === 'straight') {
    const p1 = clipToRect(bc, bc, a), p2 = clipToRect(ac, ac, b);
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
    const dir = { x: (p2.x - p1.x) / len, y: (p2.y - p1.y) / len };
    return { d: `M${p1.x},${p1.y}L${p2.x},${p2.y}`, p1, p2, end: dir, start: { x: -dir.x, y: -dir.y }, mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 } };
  }
  let horiz;
  if (b.x > a.x + a.w || b.x + b.w < a.x) horiz = !(b.y > a.y + a.h + 40 || b.y + b.h < a.y - 40) || Math.abs(bc.x - ac.x) > Math.abs(bc.y - ac.y);
  else horiz = false;
  if (!(b.y > a.y + a.h || b.y + b.h < a.y) && !(b.x > a.x + a.w || b.x + b.w < a.x)) horiz = Math.abs(bc.x - ac.x) > Math.abs(bc.y - ac.y);
  const s1 = sidePoint(a, horiz ? (bc.x > ac.x ? 'r' : 'l') : (bc.y > ac.y ? 'b' : 't'));
  const s2 = sidePoint(b, horiz ? (bc.x > ac.x ? 'l' : 'r') : (bc.y > ac.y ? 't' : 'b'));
  if (curve === 'elbow') {
    let d, mid;
    if (horiz) {
      const mx = (s1.x + s2.x) / 2;
      d = `M${s1.x},${s1.y}L${mx},${s1.y}L${mx},${s2.y}L${s2.x},${s2.y}`;
      mid = { x: mx, y: (s1.y + s2.y) / 2 };
    } else {
      const my = (s1.y + s2.y) / 2;
      d = `M${s1.x},${s1.y}L${s1.x},${my}L${s2.x},${my}L${s2.x},${s2.y}`;
      mid = { x: (s1.x + s2.x) / 2, y: my };
    }
    return { d, p1: s1, p2: s2, end: { x: -s2.nx, y: -s2.ny }, start: { x: -s1.nx, y: -s1.ny }, mid };
  }
  const dist = Math.hypot(s2.x - s1.x, s2.y - s1.y);
  const c = Math.max(36, Math.min(dist * 0.45, 260));
  const c1 = { x: s1.x + s1.nx * c, y: s1.y + s1.ny * c };
  const c2 = { x: s2.x + s2.nx * c, y: s2.y + s2.ny * c };
  return {
    d: `M${s1.x},${s1.y}C${c1.x},${c1.y} ${c2.x},${c2.y} ${s2.x},${s2.y}`, p1: s1, p2: s2,
    end: { x: -s2.nx, y: -s2.ny }, start: { x: -s1.nx, y: -s1.ny },
    mid: { x: (s1.x + 3 * c1.x + 3 * c2.x + s2.x) / 8, y: (s1.y + 3 * c1.y + 3 * c2.y + s2.y) / 8 },
  };
}

const arrowHead = (p, dir, size = 11) => {
  const px = -dir.y, py = dir.x;
  const bx = p.x - dir.x * size, by = p.y - dir.y * size;
  return `${p.x},${p.y} ${bx + px * size * 0.5},${by + py * size * 0.5} ${bx - px * size * 0.5},${by - py * size * 0.5}`;
};

const DASH = { dashed: '8 7', dotted: '1.5 6' };

const Edges = memo(function Edges({ edges, rectOf, selSet, editing, live }) {
  const parts = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of edges) {
    const a = rectOf(e.data.from), b = rectOf(e.data.to);
    if (!a || !b) continue;
    const g = edgeGeom(a, b, e.data.curve);
    parts.push({ e, g });
    for (const r of [a, b]) {
      minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h);
    }
  }
  let temp = null;
  if (live?.kind === 'link') {
    const a = rectOf(live.from);
    const b = live.target ? rectOf(live.target) : { x: live.x, y: live.y, w: 0, h: 0 };
    if (a && b) {
      temp = edgeGeom(a, b, 'curved');
      minX = Math.min(minX, a.x, b.x); minY = Math.min(minY, a.y, b.y);
      maxX = Math.max(maxX, a.x + a.w, b.x + b.w); maxY = Math.max(maxY, a.y + a.h, b.y + b.h);
    }
  }
  if (!parts.length && !temp) return null;
  const pad = 400;
  const box = { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
  const now = Date.now();
  return (
    <>
      <svg className="edges" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}>
        {parts.map(({ e, g }) => {
          const d = e.data;
          const sel = selSet.has(e.id);
          const color = sel ? 'var(--accent)' : d.color || 'var(--text-3)';
          const w = d.width || 2;
          const fresh = d.ts && now - d.ts < 1500 && !DASH[d.style];
          return (
            <g key={e.id} data-edge={e.id}>
              <path className="hit" d={g.d} fill="none" stroke="transparent" strokeWidth={16} data-edge={e.id} />
              <path className={`line ${fresh ? 'new' : ''}`} d={g.d} fill="none" stroke={color} strokeWidth={sel ? w + 1 : w}
                strokeDasharray={fresh ? undefined : DASH[d.style]} strokeLinecap="round" strokeLinejoin="round" pathLength={fresh ? 1 : undefined} />
              {(d.arrow === 'end' || d.arrow === 'both' || d.arrow == null) && <polygon points={arrowHead(g.p2, g.end, 9 + w)} fill={color} />}
              {d.arrow === 'both' && <polygon points={arrowHead(g.p1, g.start, 9 + w)} fill={color} />}
            </g>
          );
        })}
        {temp && <path d={temp.d} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeDasharray="6 6" strokeLinecap="round" />}
      </svg>
      {parts.map(({ e, g }) => (editing === e.id ? (
        <input key={e.id} className="edge-label sel" data-edge={e.id} autoFocus defaultValue={e.data.label || ''}
          style={{ left: g.mid.x, top: g.mid.y, width: 160, cursor: 'text', outline: 'none' }}
          onPointerDown={(ev) => ev.stopPropagation()}
          onKeyDown={(ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter' || ev.key === 'Escape') ev.currentTarget.blur();
          }}
          onBlur={(ev) => {
            const label = ev.currentTarget.value.trim();
            if (label !== (e.data.label || '')) S.update(e.id, { label });
            S.ui.set({ editing: null });
          }} />
      ) : e.data.label ? (
        <div key={e.id} className={`edge-label ${selSet.has(e.id) ? 'sel' : ''}`} data-edge={e.id} style={{ left: g.mid.x, top: g.mid.y }}>{e.data.label}</div>
      ) : null))}
    </>
  );
});

// ---------------------------------------------------------------- one card

const CardView = memo(function CardView({ rec, x, y, w, h, auto, clip, sel, editing, dragging, flash, linkTarget, edRef, ctx }) {
  const d = rec.data;
  const st = d.style || {};
  const fontCls = st.font ? 'font-' + st.font : '';
  return (
    <div className={`card-shell ${sel ? 'sel' : ''} ${linkTarget ? 'link-target' : ''}`} data-id={rec.id}
      style={{ left: x, top: y, width: w, height: h || undefined, zIndex: (d.z || 0) + (dragging ? 100000 : sel ? 50000 : 0) }}>
      <div className={`card k-${d.kind} ${sel ? 'sel' : ''} ${dragging ? 'dragging' : ''} ${flash ? 'flash' : ''} ${d.color ? 'tinted' : ''} ${st.transparent ? 'transparent' : ''} ${clip ? 'clip' : ''} ${d.locked ? 'locked' : ''}`}
        style={{ ...(d.color ? { '--tint': d.color } : null), maxHeight: auto && !h ? AUTO_H : undefined }}>
        <div className="card-body">
          {editing
            ? <NoteEditor rec={rec} editorRef={edRef} withBar={false} className={fontCls} style={{ textAlign: st.align, fontSize: st.size }} onDone={() => S.ui.set({ editing: null })} />
            : <CardBody item={rec} ctx={ctx} onToggleCheck={(li) => A.toggleChecklist(rec.id, li)} />}
        </div>
        <CardTags tags={d.tags} />
        {!d.locked && <div className="resize" />}
        {d.locked && <span className="card-lock"><Icon name="lock" size={13} /></span>}
      </div>
      {!editing && ['r', 'l', 't', 'b'].map((s) => <div key={s} className={`handle ${s}`} title="Drag to connect" />)}
    </div>
  );
});

// ---------------------------------------------------------------- minimap

function Minimap({ cards, geo, hOf, cam, view, onJump }) {
  const ref = useRef(null);
  const W = 180, H = 120;
  const info = useMemo(() => {
    if (!cards.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cards) {
      const g = geo.get(c.id);
      x0 = Math.min(x0, g.x); y0 = Math.min(y0, g.y);
      x1 = Math.max(x1, g.x + g.w); y1 = Math.max(y1, g.y + hOf(c.id, g));
    }
    const vx = -cam.x / cam.z, vy = -cam.y / cam.z, vw = view.w / cam.z, vh = view.h / cam.z;
    x0 = Math.min(x0, vx); y0 = Math.min(y0, vy); x1 = Math.max(x1, vx + vw); y1 = Math.max(y1, vy + vh);
    const pad = 40;
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    const s = Math.min(W / (x1 - x0), H / (y1 - y0));
    return { x0, y0, s, ox: (W - (x1 - x0) * s) / 2, oy: (H - (y1 - y0) * s) / 2, vx, vy, vw, vh };
  }, [cards, geo, cam, view, hOf]);
  useEffect(() => {
    const c = ref.current;
    if (!c || !info) return;
    const dpr = devicePixelRatio || 1;
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(c);
    const X = (v) => info.ox + (v - info.x0) * info.s;
    const Y = (v) => info.oy + (v - info.y0) * info.s;
    for (const card of cards) {
      const g = geo.get(card.id);
      ctx.fillStyle = card.data.color || css.getPropertyValue('--text-3').trim() || '#999';
      ctx.globalAlpha = card.data.color ? 0.95 : 0.45;
      ctx.fillRect(X(g.x), Y(g.y), Math.max(2, g.w * info.s), Math.max(2, hOf(card.id, g) * info.s));
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = css.getPropertyValue('--accent').trim() || '#5b5bf0';
    ctx.lineWidth = 1.5;
    ctx.fillStyle = 'rgba(91,91,240,0.08)';
    ctx.fillRect(X(info.vx), Y(info.vy), info.vw * info.s, info.vh * info.s);
    ctx.strokeRect(X(info.vx), Y(info.vy), info.vw * info.s, info.vh * info.s);
  }, [info, cards, geo, hOf]);
  if (!info) return null;
  const jump = (e) => {
    const r = ref.current.getBoundingClientRect();
    onJump(info.x0 + (e.clientX - r.left - info.ox) / info.s, info.y0 + (e.clientY - r.top - info.oy) / info.s);
  };
  return (
    <div className="minimap" title="Minimap: click or drag to move around"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        jump(e);
      }}
      onPointerMove={(e) => e.buttons && jump(e)}>
      <canvas ref={ref} style={{ width: W, height: H }} />
    </div>
  );
}

// ---------------------------------------------------------------- canvas

export default function Canvas({ ch }) {
  const chRec = S.live(ch);
  const ws = chRec?.data.ws;
  const version = S.useData();
  const sel = S.useStore(S.ui, (s) => s.sel);
  const editing = S.useStore(S.ui, (s) => s.editing);
  const edRef = useRef(null); // the note being edited; its format bar is docked at the top of the canvas
  const highlight = S.useStore(S.ui, (s) => s.highlight);
  const grid = S.useStore(S.ui, (s) => s.grid);
  const showCanvasToolbar = S.useStore(S.ui, (s) => !s.canvasControlsHidden && s.showCanvasToolbar);
  const showMinimap = S.useStore(S.ui, (s) => !s.canvasControlsHidden && s.showMinimap);
  const showCanvasHint = S.useStore(S.ui, (s) => !s.canvasControlsHidden && s.showCanvasHint);
  const snap = S.useStore(S.ui, (s) => s.snap);
  const hist = S.useStore(S.history, (s) => s);
  const mdCtx = useMdCtx(ws);

  const wrapRef = useRef(null);
  const worldRef = useRef(null);
  const cam = useRef({ x: 0, y: 0, z: 1 });
  const [camState, setCamState] = useState(cam.current);
  const [view, setView] = useState({ w: 1000, h: 700 });
  const [live, setLive] = useState(null);
  const [flashId, setFlashId] = useState(null);
  const [tick, setTick] = useState(0);
  const sizes = useRef(new Map());
  const drag = useRef(null);
  const pointers = useRef(new Map());
  const lastPointer = useRef(null);
  const raf = useRef(0);
  const anim = useRef(0);
  const space = useRef(false);
  const autoOrigin = useRef(null);
  const ctx = useMemo(() => ({ ws, ch }), [ws, ch]);

  // ---- records -> cards / edges / geometry
  const { cards, edges } = useMemo(() => {
    const cards = [], edges = [];
    for (const r of S.itemsOf(ch)) (r.data.kind === 'edge' ? edges : cards).push(r);
    cards.sort((a, b) => (a.data.z || 0) - (b.data.z || 0) || S.byTs(a, b));
    return { cards, edges };
  }, [ch, version]);

  const geo = useMemo(() => {
    const m = new Map();
    const placed = cards.filter((c) => c.data.pos);
    if (!autoOrigin.current || autoOrigin.current.ch !== ch) {
      let x0 = 0, y1 = -120;
      if (placed.length) {
        x0 = Math.min(...placed.map((c) => c.data.pos.x));
        y1 = Math.max(...placed.map((c) => c.data.pos.y + (c.data.pos.h || 200)));
      }
      autoOrigin.current = { ch, x: x0, y: y1 + 120 };
    }
    const all = [...cards].sort(S.byTs);
    const cols = autoCols(all.length);
    all.forEach((c, i) => {
      const p = c.data.pos;
      if (p) m.set(c.id, { x: p.x, y: p.y, w: p.w || DEFAULT_W[c.data.kind] || 300, h: p.h || null });
      else m.set(c.id, { x: autoOrigin.current.x + (i % cols) * 340, y: autoOrigin.current.y + Math.floor(i / cols) * (AUTO_H + 40), w: 300, h: null, auto: true });
    });
    return m;
  }, [cards, ch]);

  const hOf = useMemo(() => (id, g) => g.h || sizes.current.get(id)?.h || (g.auto ? AUTO_H : 150), [tick]);
  const geoRef = useRef(geo);
  geoRef.current = geo;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const selRef = useRef(sel);
  selRef.current = sel;

  // ---- camera
  const apply = () => {
    const { x, y, z } = cam.current;
    if (worldRef.current) worldRef.current.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    const wrap = wrapRef.current;
    if (wrap) {
      const g = GRID * z * (z < 0.45 ? 5 : 1);
      wrap.style.backgroundSize = `${g}px ${g}px`;
      wrap.style.backgroundPosition = `${x}px ${y}px`;
    }
    if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; setCamState({ ...cam.current }); });
    saveCam(ch, cam.current);
  };
  const rect = () => wrapRef.current.getBoundingClientRect();
  const toWorld = (cx, cy) => {
    const r = rect();
    const { x, y, z } = cam.current;
    return { x: (cx - r.left - x) / z, y: (cy - r.top - y) / z };
  };
  const zoomAt = (cx, cy, nz) => {
    const r = rect();
    const { x, y, z } = cam.current;
    nz = clamp(nz, MIN_Z, MAX_Z);
    const px = cx - r.left, py = cy - r.top;
    cam.current = { x: px - ((px - x) * nz) / z, y: py - ((py - y) * nz) / z, z: nz };
    apply();
  };
  const animateTo = (t) => {
    cancelAnimationFrame(anim.current);
    if (!S.ui.get().motion) { cam.current = t; apply(); return; }
    const from = { ...cam.current };
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 420);
      const e = 1 - Math.pow(1 - k, 3);
      cam.current = { x: from.x + (t.x - from.x) * e, y: from.y + (t.y - from.y) * e, z: from.z + (t.z - from.z) * e };
      apply();
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };
  const viewSize = () => {
    const r = wrapRef.current?.getBoundingClientRect();
    return r && r.width ? { w: r.width, h: r.height } : view;
  };
  const fitCam = (ids) => {
    const v = viewSize();
    const list = ids ? cardsRef.current.filter((c) => ids.includes(c.id)) : cardsRef.current;
    if (!list.length) return { x: v.w / 2 - 140, y: v.h / 3, z: 1 };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of list) {
      const g = geoRef.current.get(c.id);
      x0 = Math.min(x0, g.x); y0 = Math.min(y0, g.y);
      x1 = Math.max(x1, g.x + g.w); y1 = Math.max(y1, g.y + hOf(c.id, g));
    }
    const pad = 90;
    const z = clamp(Math.min((v.w - pad * 2) / (x1 - x0 || 1), (v.h - pad * 2 - 60) / (y1 - y0 || 1)), 0.1, 1);
    return { x: v.w / 2 - ((x0 + x1) / 2) * z, y: (v.h - 60) / 2 - ((y0 + y1) / 2) * z, z };
  };
  const centerOn = (id, minZ = 0.7) => {
    const g = geoRef.current.get(id);
    if (!g) return;
    const v = viewSize();
    const z = Math.max(cam.current.z, minZ);
    animateTo({ x: v.w / 2 - (g.x + g.w / 2) * z, y: v.h / 2 - (g.y + hOf(id, g) / 2) * z, z });
  };
  const viewCenter = () => {
    const v = viewSize();
    const { x, y, z } = cam.current;
    return { x: (v.w / 2 - x) / z, y: (v.h / 2 - y) / z };
  };
  const pointerOrCenter = () => {
    const p = lastPointer.current;
    const r = wrapRef.current?.getBoundingClientRect();
    if (p && r && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom) return toWorld(p.x, p.y);
    return viewCenter();
  };

  // Restore or fit the camera when the channel changes.
  useLayoutEffect(() => {
    cancelAnimationFrame(anim.current);
    cam.current = cams[ch] || fitCam();
    apply();
    setLive(null);
    drag.current = null;
  }, [ch]);

  // Container size
  useLayoutEffect(() => {
    const el = wrapRef.current;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); setView({ w: r.width, h: r.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Measure cards (auto heights) for edges, culling and the minimap.
  const ro = useMemo(() => new ResizeObserver((entries) => {
    let changed = false;
    for (const en of entries) {
      const el = en.target;
      if (!el.isConnected) { ro.unobserve(el); continue; }
      const id = el.dataset.id;
      const s = { w: el.offsetWidth, h: el.offsetHeight };
      const prev = sizes.current.get(id);
      if (!prev || Math.abs(prev.w - s.w) > 0.5 || Math.abs(prev.h - s.h) > 0.5) { sizes.current.set(id, s); changed = true; }
    }
    if (changed) setTick((t) => t + 1);
  }), []);
  useEffect(() => () => ro.disconnect(), [ro]);
  useLayoutEffect(() => {
    for (const el of worldRef.current?.querySelectorAll('.card-shell') || []) ro.observe(el);
  });

  // Jump-to / search highlight
  useEffect(() => {
    if (!highlight) return;
    const r = S.live(highlight.id);
    const target = r && (r.data.ch === ch && !r.data.post ? r.id : r.data.post && S.live(r.data.post)?.data.ch === ch ? r.data.post : null);
    if (!target) return;
    setTimeout(() => centerOn(target), 60);
    setFlashId(target);
    const t = setTimeout(() => setFlashId(null), 2400);
    return () => clearTimeout(t);
  }, [highlight, ch]);

  // ---- culling
  const selSet = useMemo(() => new Set(sel), [sel]);
  const editingNote = editing && cards.some((c) => c.id === editing && c.data.kind === 'note');
  const visible = useMemo(() => {
    const { x, y, z } = camState;
    const pad = 500 / z;
    const L = -x / z - pad, T = -y / z - pad, R = (view.w - x) / z + pad, B = (view.h - y) / z + pad;
    return cards.filter((c) => {
      if (selSet.has(c.id) || c.id === editing) return true;
      const g = geo.get(c.id);
      return g.x < R && g.x + g.w > L && g.y < B && g.y + hOf(c.id, g) > T;
    });
  }, [cards, geo, camState, view, selSet, editing, hOf]);

  const rectOf = useMemo(() => (id) => {
    const g = geo.get(id);
    if (!g) return null;
    let { x, y, w } = g;
    let h = hOf(id, g);
    if (live?.kind === 'move' && live.ids.has(id)) { x += live.dx; y += live.dy; }
    if (live?.kind === 'resize' && live.id === id) { w = live.w; h = live.h; }
    return { x, y, w, h };
  }, [geo, hOf, live]);

  // ---- creating things
  const addNote = (p, opts = {}) => {
    const w = opts.w || 280;
    let x = p.x - w / 2, y = p.y - 30;
    if (S.ui.get().snap) { x = snapTo(x); y = snapTo(y); }
    const id = A.createNote(ctx, { pos: { x, y, w }, ...opts });
    S.ui.set({ sel: [id], editing: id });
    return id;
  };
  const addText = (p) => addNote(p, { style: { transparent: true, size: 24, font: 'display' }, w: 340 });
  const addLink = (p) => S.openModal('addLink', { onSubmit: (url, opts) => {
    const id = A.createLink(ctx, url, { ...opts, pos: { x: p.x - 150, y: p.y - 60, w: 300 } });
    if (id) S.ui.set({ sel: [id] });
    return id;
  } });
  const addFiles = async (p) => {
    const files = await pickFiles();
    if (files.length) {
      const ids = await A.createFileItems(ctx, files, { x: p.x - 150, y: p.y - 100 });
      S.ui.set({ sel: ids });
    }
  };

  const removeSel = () => {
    const ids = selRef.current.filter((id) => S.live(id));
    if (!ids.length) return;
    S.remove(ids);
    S.ui.set({ sel: [], editing: null });
    S.toast(`Deleted ${ids.length === 1 ? 'item' : ids.length + ' items'}`, { action: { label: 'Undo', onClick: S.undo } });
  };
  const zOrder = (ids, front) => {
    const zs = cardsRef.current.map((c) => c.data.z || 0);
    let z = front ? Math.max(0, ...zs) + 1 : Math.min(0, ...zs) - 1;
    S.transact(() => ids.forEach((id) => S.update(id, { z: front ? z++ : z-- })));
  };

  const pasteRecords = (items, at) => {
    const ok = items.filter((x) => x && x.data && ['note', 'link', 'image', 'file', 'msg', 'post', 'edge'].includes(x.data.kind));
    if (!confirmNewLinks(ok.flatMap(x => sources(x.data).map(l => l.url)))) return;
    const boxes = ok.filter((x) => x.data.kind !== 'edge' && x.data.pos);
    const x0 = boxes.length ? Math.min(...boxes.map((b) => b.data.pos.x)) : 0;
    const y0 = boxes.length ? Math.min(...boxes.map((b) => b.data.pos.y)) : 0;
    const map = new Map();
    const out = [];
    S.transact(() => {
      ok.filter((x) => x.data.kind !== 'edge').forEach((x, i) => {
        const { post, ws: _w, ch: _c, ...rest } = structuredClone(x.data);
        for (const info of Object.values(rest.linkInfo || {})) { delete info.visits; delete info.lastVisit; }
        const pos = x.data.pos ? { ...x.data.pos, x: at.x + x.data.pos.x - x0, y: at.y + x.data.pos.y - y0 } : { x: at.x + i * 24, y: at.y + i * 24, w: 300 };
        const id = S.create('item', { ...rest, ws, ch, pos, ts: Date.now(), kind: x.data.kind === 'post' ? 'note' : x.data.kind, ...(x.data.kind === 'post' ? { html: `<h3>${x.data.title || ''}</h3>` } : {}) });
        map.set(x.id, id);
        out.push(id);
      });
      for (const e of ok.filter((x) => x.data.kind === 'edge')) {
        if (map.has(e.data.from) && map.has(e.data.to)) A.createEdge(ctx, map.get(e.data.from), map.get(e.data.to), { ...e.data, from: map.get(e.data.from), to: map.get(e.data.to), ws, ch, ts: Date.now() });
      }
    });
    S.ui.set({ sel: out });
  };

  // ---- pointer gestures (window listeners while dragging, so clicks keep their real targets)
  const handlers = useRef({});
  const onMove = (e) => handlers.current.move?.(e);
  const onUp = (e) => handlers.current.up?.(e);
  const startListening = () => {
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  const stopListening = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
  useEffect(() => stopListening, []);

  const onPointerDown = (e) => {
    if (e.button === 2) return;
    const t = e.target;
    if (t.closest('.toolbar, .minimap, .fmt-bar, .canvas-hint, .empty-overlay button, input.edge-label')) return;
    wrapRef.current.focus({ preventScroll: true });
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, cam0: { ...cam.current } };
      setLive(null);
      return;
    }
    const shell = t.closest('.card-shell');
    const id = shell?.dataset.id;
    const edgeId = t.closest('[data-edge]')?.dataset.edge;
    if (e.button === 1 || space.current) {
      e.preventDefault();
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam0: { ...cam.current }, moved: true };
    } else if (edgeId) {
      const cur = selRef.current;
      S.ui.set({ sel: e.shiftKey ? (cur.includes(edgeId) ? cur.filter((x) => x !== edgeId) : [...cur, edgeId]) : [edgeId], editing: null });
      return;
    } else if (id && t.closest('.handle')) {
      drag.current = { kind: 'link', from: id, sx: e.clientX, sy: e.clientY };
    } else if (id && t.closest('.resize')) {
      const g = geoRef.current.get(id);
      const r = S.live(id);
      const h0 = g.h || sizes.current.get(id)?.h || 150;
      drag.current = { kind: 'resize', id, sx: e.clientX, sy: e.clientY, w0: g.w, h0, ratio: r?.data.kind === 'image' ? g.w / h0 : 0 };
      S.ui.set({ sel: [id] });
    } else if (id) {
      if (S.ui.get().editing === id) return;
      if (t.closest('a, button, input, textarea, select, iframe, video, audio, [contenteditable="true"], .carousel-nav')) return;
      const cur = selRef.current;
      let next = cur;
      if (e.shiftKey || e.ctrlKey || e.metaKey) next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      else if (!cur.includes(id)) next = [id];
      if (next !== cur || S.ui.get().editing) S.ui.set({ sel: next, editing: null });
      if (!next.includes(id)) return;
      const ids = next.filter((x) => { const r = S.live(x); return r && r.type === 'item' && r.data.kind !== 'edge' && !r.data.locked && geoRef.current.has(x); });
      drag.current = { kind: 'move', ids, anchor: id, sx: e.clientX, sy: e.clientY, moved: false, dx: 0, dy: 0 };
    } else {
      if (S.ui.get().editing) S.ui.set({ editing: null });
      if (e.shiftKey) {
        const p = toWorld(e.clientX, e.clientY);
        drag.current = { kind: 'marquee', x0: p.x, y0: p.y, base: selRef.current };
      } else {
        drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam0: { ...cam.current }, moved: false };
      }
    }
    startListening();
  };

  handlers.current.move = (e) => {
    const d = drag.current;
    if (!d) return;
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    switch (d.kind) {
      case 'pinch': {
        const [a, b] = [...pointers.current.values()];
        if (!a || !b) return;
        const r = rect();
        const nz = clamp((d.cam0.z * Math.hypot(a.x - b.x, a.y - b.y)) / d.d0, MIN_Z, MAX_Z);
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const px = d.mid.x - r.left, py = d.mid.y - r.top;
        cam.current = { z: nz, x: px - ((px - d.cam0.x) * nz) / d.cam0.z + (m.x - d.mid.x), y: py - ((py - d.cam0.y) * nz) / d.cam0.z + (m.y - d.mid.y) };
        apply();
        break;
      }
      case 'pan': {
        const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
        if (!d.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        d.moved = true;
        wrapRef.current?.classList.add('panning');
        cam.current = { ...cam.current, x: d.cam0.x + dx, y: d.cam0.y + dy };
        apply();
        break;
      }
      case 'move': {
        const z = cam.current.z;
        let dx = (e.clientX - d.sx) / z, dy = (e.clientY - d.sy) / z;
        if (!d.moved && Math.hypot(dx * z, dy * z) < 4) return;
        if (!d.ids.length) return;
        d.moved = true;
        if (S.ui.get().snap) {
          const g = geoRef.current.get(d.anchor) || geoRef.current.get(d.ids[0]);
          dx = snapTo(g.x + dx) - g.x;
          dy = snapTo(g.y + dy) - g.y;
        }
        d.dx = dx; d.dy = dy;
        setLive({ kind: 'move', ids: new Set(d.ids), dx, dy });
        break;
      }
      case 'resize': {
        const z = cam.current.z;
        let w = Math.max(120, d.w0 + (e.clientX - d.sx) / z);
        let h = Math.max(48, d.h0 + (e.clientY - d.sy) / z);
        if (d.ratio && !e.shiftKey) h = w / d.ratio;
        if (S.ui.get().snap) { w = Math.max(120, snapTo(w)); if (!d.ratio || e.shiftKey) h = Math.max(40, snapTo(h)); }
        d.w = w; d.h = h;
        setLive({ kind: 'resize', id: d.id, w, h });
        break;
      }
      case 'link': {
        const p = toWorld(e.clientX, e.clientY);
        const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card-shell');
        const target = el && el.dataset.id !== d.from ? el.dataset.id : null;
        d.p = p; d.target = target;
        d.far = d.far || Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 30;
        setLive({ kind: 'link', from: d.from, x: p.x, y: p.y, target });
        break;
      }
      case 'marquee': {
        const p = toWorld(e.clientX, e.clientY);
        const box = { x: Math.min(d.x0, p.x), y: Math.min(d.y0, p.y), w: Math.abs(p.x - d.x0), h: Math.abs(p.y - d.y0) };
        setLive({ kind: 'marquee', ...box });
        const hit = cardsRef.current.filter((c) => {
          const g = geoRef.current.get(c.id);
          return g.x < box.x + box.w && g.x + g.w > box.x && g.y < box.y + box.h && g.y + hOf(c.id, g) > box.y;
        }).map((c) => c.id);
        S.ui.set({ sel: [...new Set([...d.base, ...hit])] });
        break;
      }
      default:
    }
  };

  handlers.current.up = (e) => {
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    if (d?.kind === 'pinch' && pointers.current.size) return;
    drag.current = null;
    stopListening();
    wrapRef.current?.classList.remove('panning');
    if (!d) return;
    if (d.kind === 'pan' && !d.moved && !e.shiftKey && e.button !== 1) S.ui.set({ sel: [], editing: null });
    if (d.kind === 'move' && d.moved) {
      S.transact(() => {
        for (const id of d.ids) {
          const r = S.live(id);
          const g = geoRef.current.get(id);
          if (!r || !g) continue;
          const pos = { ...(r.data.pos || {}), x: Math.round(g.x + d.dx), y: Math.round(g.y + d.dy), w: Math.round(g.w) };
          if (g.auto && (sizes.current.get(id)?.h || 0) >= AUTO_H - 1) pos.h = AUTO_H;
          S.update(id, { pos });
        }
      });
    }
    if (d.kind === 'resize' && d.w) {
      const r = S.live(d.id);
      const g = geoRef.current.get(d.id);
      if (r && g) S.update(d.id, { pos: { ...(r.data.pos || {}), x: Math.round(g.x), y: Math.round(g.y), w: Math.round(d.w), h: Math.round(d.h) } });
    }
    if (d.kind === 'link') {
      if (d.target) {
        const exists = edges.some((x) => (x.data.from === d.from && x.data.to === d.target));
        if (!exists) {
          const id = A.createEdge(ctx, d.from, d.target);
          S.ui.set({ sel: [id] });
        }
      } else if (d.far && d.p) {
        const id = A.createNote(ctx, { pos: { x: Math.round(d.p.x - 20), y: Math.round(d.p.y - 30), w: 260 } });
        A.createEdge(ctx, d.from, id);
        S.ui.set({ sel: [id], editing: id });
      }
    }
    setLive(null);
  };

  // ---- wheel: pan, or zoom with Ctrl / pinch (or always zoom, per settings)
  useEffect(() => {
    const el = wrapRef.current;
    const onWheel = (e) => {
      if (e.target.closest('.fmt-bar, .minimap')) return;
      if (e.target.closest('[contenteditable="true"]') && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const zoom = e.ctrlKey || e.metaKey || (S.ui.get().wheel === 'zoom' && !e.shiftKey);
      if (zoom) {
        const k = e.ctrlKey && Math.abs(e.deltaY) < 40 ? 0.012 : 0.0018;
        zoomAt(e.clientX, e.clientY, cam.current.z * Math.exp(-e.deltaY * k));
      } else {
        const f = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 400 : 1;
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        cam.current = { ...cam.current, x: cam.current.x - dx * f, y: cam.current.y - dy * f };
        apply();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ch]);

  // ---- keyboard, copy & paste
  const keyRef = useRef(null);
  keyRef.current = (e) => {
    const st = S.ui.get();
    if (st.modal || st.search || st.lightbox || isTyping(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    const ids = st.sel;
    if (e.key === ' ' && !e.repeat) { space.current = true; wrapRef.current?.classList.add('hand'); e.preventDefault(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && ids.length) { e.preventDefault(); removeSel(); }
    else if (e.key === 'Escape') S.ui.set({ sel: [], editing: null });
    else if (e.key === 'Enter' && ids.length === 1 && S.live(ids[0])?.data.kind === 'note' && !S.live(ids[0]).data.locked) { e.preventDefault(); S.ui.set({ editing: ids[0] }); }
    else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); S.ui.set({ sel: cardsRef.current.map((c) => c.id) }); }
    else if (mod && e.key.toLowerCase() === 'd' && ids.length) { e.preventDefault(); S.ui.set({ sel: A.duplicate(ids) }); }
    else if (e.key.startsWith('Arrow') && ids.length && !mod) {
      e.preventDefault();
      const step = e.shiftKey ? GRID : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      S.transact(() => ids.forEach((id) => {
        const r = S.live(id);
        const g = geoRef.current.get(id);
        if (r && g && r.data.kind !== 'edge' && !r.data.locked) S.update(id, { pos: { ...(r.data.pos || {}), x: g.x + dx, y: g.y + dy, w: g.w } });
      }));
    } else if (!mod && (e.key === '=' || e.key === '+')) { const r = rect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, cam.current.z * 1.2); }
    else if (!mod && e.key === '-') { const r = rect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, cam.current.z / 1.2); }
    else if (!mod && e.key === '0') { const r = rect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1); }
    else if (!mod && e.key === '1') animateTo(fitCam());
    else if (!mod && !e.altKey && !e.shiftKey && !e.repeat && !e.isComposing && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      if (st.canvasControlsHidden || st.showCanvasToolbar || st.showCanvasHint || st.showMinimap) {
        S.ui.set({ canvasControlsHidden: !st.canvasControlsHidden });
      }
    }
    else if (!mod && e.key.toLowerCase() === 'n') { e.preventDefault(); addNote(pointerOrCenter()); }
    else if (!mod && e.key.toLowerCase() === 't') { e.preventDefault(); addText(pointerOrCenter()); }
  };
  useEffect(() => {
    const down = (e) => keyRef.current(e);
    const upKey = (e) => { if (e.key === ' ') { space.current = false; wrapRef.current?.classList.remove('hand'); } };
    const copy = (e) => {
      if (isTyping(e) || S.ui.get().modal || S.ui.get().search) return;
      const ids = new Set(S.ui.get().sel);
      if (!ids.size || getSelection()?.toString()) return;
      const recs = [...ids].map((id) => S.live(id)).filter(Boolean);
      for (const x of edges) if (ids.has(x.data.from) && ids.has(x.data.to) && !ids.has(x.id)) recs.push(x);
      e.clipboardData.setData('text/plain', JSON.stringify({ linkAtlas: 1, items: recs.map((r) => ({ id: r.id, data: r.data })) }));
      e.preventDefault();
      if (e.type === 'cut') removeSel();
    };
    const paste = async (e) => {
      if (isTyping(e) || S.ui.get().modal || S.ui.get().search) return;
      const text = e.clipboardData.getData('text/plain');
      if (text.startsWith('{"linkAtlas"')) {
        try {
          const j = JSON.parse(text);
          e.preventDefault();
          pasteRecords(j.items || [], pointerOrCenter());
          return;
        } catch { /* not ours */ }
      }
      const p = pointerOrCenter();
      e.preventDefault();
      const done = await A.pasteInto(ctx, e.clipboardData, { x: p.x - 140, y: p.y - 40 });
      if (!done) S.toast('Nothing to paste');
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', upKey);
    window.addEventListener('copy', copy);
    window.addEventListener('cut', copy);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', upKey);
      window.removeEventListener('copy', copy);
      window.removeEventListener('cut', copy);
      window.removeEventListener('paste', paste);
    };
  }, [ctx, edges]);

  // ---- double click & context menus
  const onDoubleClick = (e) => {
    const t = e.target;
    if (t.closest('.toolbar, .minimap, .fmt-bar, input, textarea, a, button, [contenteditable="true"]')) return;
    const edgeId = t.closest('[data-edge]')?.dataset.edge;
    if (edgeId) { S.ui.set({ sel: [edgeId], editing: edgeId }); return; }
    const id = t.closest('.card-shell')?.dataset.id;
    if (!id) { addNote(toWorld(e.clientX, e.clientY)); return; }
    const r = S.live(id);
    if (!r) return;
    const d = r.data;
    if (d.kind === 'note' && !d.locked) S.ui.set({ sel: [id], editing: id });
    else if (d.kind === 'image') openLightbox((d.files || []).filter((f) => !f.missing));
    else if (d.kind === 'link') A.openLink(id, d.url);
    else if (d.kind === 'file' && d.files?.[0]) saveFile(d.files[0]);
    else if (d.kind === 'post') S.smooth(() => S.ui.set({ mode: 'chat', post: id, sel: [] }));
    else if (d.kind === 'msg') { S.ui.set({ mode: 'chat' }); S.jumpTo(id); }
  };

  const cardMenu = (id) => {
    const r = S.live(id);
    const d = r.data;
    const ids = selRef.current.includes(id) ? selRef.current : [id];
    const many = ids.length > 1;
    return [
      many && { label: `${ids.length} items`, heading: true },
      !many && d.kind === 'note' && { label: 'Edit text', icon: 'edit', kbd: 'Enter', onClick: () => S.ui.set({ sel: [id], editing: id }) },
      !many && d.kind === 'link' && { label: 'Open link', icon: 'external', onClick: () => A.openLink(id, d.url) },
      !many && d.kind === 'link' && { label: 'Copy link', icon: 'copy', onClick: () => A.copyText(d.url) },
      !many && d.kind === 'link' && { label: 'Refresh preview', icon: 'refresh', onClick: () => { S.update(id, { title: '', desc: '', image: '' }); A.fillPreview(id); } },
      !many && d.kind === 'image' && { label: 'View full size', icon: 'eye', onClick: () => openLightbox(d.files.filter((f) => !f.missing)) },
      !many && (d.kind === 'image' || d.kind === 'file') && d.files?.[0] && { label: 'Download', icon: 'download', onClick: () => d.files.forEach(saveFile) },
      !many && d.kind === 'post' && { label: 'Open post', icon: 'forum', onClick: () => S.ui.set({ mode: 'chat', post: id }) },
      !many && d.kind === 'msg' && { label: 'Show in chat', icon: 'chat', onClick: () => { S.ui.set({ mode: 'chat' }); S.jumpTo(id); } },
      'sep',
      { label: 'Duplicate', icon: 'copy', kbd: `${modKey}+D`, onClick: () => S.ui.set({ sel: A.duplicate(ids) }) },
      { label: 'Bring to front', icon: 'front', onClick: () => zOrder(ids, true) },
      { label: 'Send to back', icon: 'back', onClick: () => zOrder(ids, false) },
      { label: d.locked ? 'Unlock' : 'Lock position', icon: d.locked ? 'unlock' : 'lock', onClick: () => S.transact(() => ids.forEach((x) => S.update(x, { locked: !d.locked }))) },
      { label: d.pinned ? 'Unpin' : 'Pin', icon: 'pin', onClick: () => S.transact(() => ids.forEach((x) => S.update(x, { pinned: !d.pinned }))) },
      { label: d.starred ? 'Unstar' : 'Star', icon: 'star', onClick: () => S.transact(() => ids.forEach((x) => S.update(x, { starred: !d.starred }))) },
      { label: 'Move to…', icon: 'arrowRight', onClick: () => S.openModal('pickChannel', { title: 'Move to channel', onPick: (c) => { A.moveToChannel(ids, c); S.toast('Moved', { type: 'success' }); } }) },
      'sep',
      { label: 'Delete', icon: 'trash', danger: true, kbd: 'Del', onClick: () => { S.ui.set({ sel: ids }); removeSel(); } },
    ];
  };
  const edgeMenu = (id) => {
    const r = S.live(id);
    return [
      { label: 'Edit label', icon: 'text', onClick: () => S.ui.set({ sel: [id], editing: id }) },
      { label: 'Reverse direction', icon: 'refresh', onClick: () => S.update(id, { from: r.data.to, to: r.data.from }) },
      { label: 'Curved', icon: 'connect', onClick: () => S.update(id, { curve: 'curved' }) },
      { label: 'Straight', icon: 'minus', onClick: () => S.update(id, { curve: 'straight' }) },
      { label: 'Elbow', icon: 'distribute', onClick: () => S.update(id, { curve: 'elbow' }) },
      'sep',
      { label: 'Delete connection', icon: 'trash', danger: true, onClick: () => S.remove(id) },
    ];
  };
  const onContextMenu = (e) => {
    if (e.target.closest('input, textarea, [contenteditable="true"], .toolbar')) return;
    e.preventDefault();
    const edgeId = e.target.closest('[data-edge]')?.dataset.edge;
    if (edgeId && S.live(edgeId)) { S.ui.set({ sel: [edgeId] }); S.openMenu(e, edgeMenu(edgeId)); return; }
    const id = e.target.closest('.card-shell')?.dataset.id;
    if (id && S.live(id)) {
      if (!selRef.current.includes(id)) S.ui.set({ sel: [id], editing: null });
      S.openMenu(e, cardMenu(id));
      return;
    }
    const p = toWorld(e.clientX, e.clientY);
    S.openMenu(e, [
      { label: 'Add note here', icon: 'note', kbd: 'N', onClick: () => addNote(p) },
      { label: 'Add text here', icon: 'text', kbd: 'T', onClick: () => addText(p) },
      { label: 'Add link…', icon: 'link', onClick: () => addLink(p) },
      { label: 'Upload files…', icon: 'upload', onClick: () => addFiles(p) },
      'sep',
      { label: 'Select all', icon: 'pointer', kbd: `${modKey}+A`, onClick: () => S.ui.set({ sel: cardsRef.current.map((c) => c.id) }) },
      { label: 'Fit to screen', icon: 'fit', kbd: '1', onClick: () => animateTo(fitCam()) },
      { label: 'Zoom to 100%', icon: 'zoomIn', kbd: '0', onClick: () => { const r = rect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1); } },
    ]);
  };

  // ---- drag & drop from outside
  const onDragOver = (e) => {
    const types = [...(e.dataTransfer?.types || [])];
    if (types.includes('Files') || types.includes('text/uri-list') || types.includes('text/plain')) e.preventDefault();
  };
  const onDrop = async (e) => {
    const dt = e.dataTransfer;
    const files = [...(dt.files || [])];
    const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some((x) => x.isDirectory) || files.some((f) => /\.zip$/i.test(f.name))) return; // App decides (backups, archives)
    e.preventDefault();
    e.stopPropagation();
    S.ui.set({ dragOver: false });
    const p = toWorld(e.clientX, e.clientY);
    if (files.length) {
      const ids = await A.createFileItems(ctx, files, { x: p.x - 150, y: p.y - 100 });
      S.ui.set({ sel: ids });
      return;
    }
    const url = (dt.getData('text/uri-list') || '').split('\n').find((l) => l && !l.startsWith('#'));
    const text = dt.getData('text/plain');
    if (url || /^https?:\/\/\S+$/.test(text.trim())) {
      const id = A.createLink(ctx, (url || text).trim(), { pos: { x: p.x - 150, y: p.y - 60, w: 300 } });
      if (id) S.ui.set({ sel: [id] });
    } else if (text.trim() && confirmNewLinks(findUrls(text))) {
      const id = A.createNote(ctx, { html: A.textToHtml(text), pos: { x: p.x - 140, y: p.y - 30, w: 280 } });
      S.ui.set({ sel: [id] });
    }
  };

  if (!chRec) return null;
  const z = camState.z;
  return (
    <div ref={wrapRef} tabIndex={0} className={`canvas-wrap ${grid === 'dots' ? 'grid-dots' : grid === 'lines' ? 'grid-lines' : ''} ${live?.kind === 'link' ? 'linking' : ''}`}
      onPointerDown={onPointerDown} onPointerMove={(e) => { lastPointer.current = { x: e.clientX, y: e.clientY }; }}
      onDoubleClick={onDoubleClick} onContextMenu={onContextMenu} onDragOver={onDragOver} onDrop={onDrop}
      onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}>
      <div ref={worldRef} className="world">
        <Edges edges={edges} rectOf={rectOf} selSet={selSet} editing={editing} live={live} />
        {visible.map((c) => {
          const g = geo.get(c.id);
          const moving = live?.kind === 'move' && live.ids.has(c.id);
          const rs = live?.kind === 'resize' && live.id === c.id ? live : null;
          return (
            <CardView key={c.id} rec={c} ctx={mdCtx}
              x={g.x + (moving ? live.dx : 0)} y={g.y + (moving ? live.dy : 0)} w={rs ? rs.w : g.w} h={rs ? rs.h : g.h}
              auto={g.auto} clip={g.auto && !g.h && (sizes.current.get(c.id)?.h || 0) >= AUTO_H - 1}
              sel={selSet.has(c.id)} editing={editing === c.id} dragging={moving} flash={flashId === c.id}
              linkTarget={live?.kind === 'link' && live.target === c.id} edRef={editing === c.id ? edRef : undefined} />
          );
        })}
        {live?.kind === 'marquee' && <div className="marquee" style={{ left: live.x, top: live.y, width: live.w, height: live.h }} />}
      </div>
      {editingNote && <FormatBar docked editor={edRef} onChange={() => edRef.current?.dispatchEvent(new Event('input', { bubbles: true }))} />}

      {!cards.length && (
        <div className="empty-state empty-overlay" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          <div>
            <div className="big">🧭</div>
            <h3>An empty canvas</h3>
            <p>Double-click anywhere to write a note, paste a link or an image, or drop files here.</p>
            <div className="row" style={{ justifyContent: 'center', pointerEvents: 'auto' }}>
              <button className="btn primary" onClick={() => addNote(viewCenter())}><Icon name="note" size={16} /> New note</button>
              <button className="btn" onClick={() => addLink(viewCenter())}><Icon name="link" size={16} /> Add link</button>
              <button className="btn" onClick={() => addFiles(viewCenter())}><Icon name="upload" size={16} /> Upload</button>
            </div>
          </div>
        </div>
      )}

      {showCanvasToolbar && (
        <div className="toolbar" onDoubleClick={(e) => e.stopPropagation()}>
          <button className="icon-btn tip up" data-tip="Note (N)" onClick={() => addNote(viewCenter())}><Icon name="note" /></button>
          <button className="icon-btn tip up" data-tip="Text (T)" onClick={() => addText(viewCenter())}><Icon name="text" /></button>
          <button className="icon-btn tip up" data-tip="Link" onClick={() => addLink(viewCenter())}><Icon name="link" /></button>
          <button className="icon-btn tip up" data-tip="Image or file" onClick={() => addFiles(viewCenter())}><Icon name="image" /></button>
          <div className="sep" />
          <button className={`icon-btn tip up tb-opt ${grid !== 'none' ? 'on' : ''}`} data-tip={`Grid: ${grid}`} onClick={() => S.ui.set({ grid: grid === 'dots' ? 'lines' : grid === 'lines' ? 'none' : 'dots' })}><Icon name="grid" /></button>
          <button className={`icon-btn tip up ${snap ? 'on' : ''}`} data-tip={snap ? 'Snap to grid: on' : 'Snap to grid: off'} onClick={() => S.ui.set({ snap: !snap })}><Icon name="magnet" /></button>
          <div className="sep" />
          <button className="icon-btn tip up tb-opt" data-tip="Zoom out (-)" onClick={() => { const r = rect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, z / 1.25); }}><Icon name="zoomOut" /></button>
          <button className="zoom tip up" data-tip="Reset to 100% (0)" onClick={() => { const r = rect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1); }}>{Math.round(z * 100)}%</button>
          <button className="icon-btn tip up tb-opt" data-tip="Zoom in (+)" onClick={() => { const r = rect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, z * 1.25); }}><Icon name="zoomIn" /></button>
          <button className="icon-btn tip up" data-tip="Fit everything (1)" onClick={() => animateTo(fitCam())}><Icon name="fit" /></button>
          <div className="sep" />
          <button className="icon-btn tip up" data-tip={`Undo (${modKey}+Z)`} disabled={!hist.undo} onClick={() => S.undo()}><Icon name="undo" /></button>
          <button className="icon-btn tip up tb-opt" data-tip={`Redo (${modKey}+Shift+Z)`} disabled={!hist.redo} onClick={() => S.redo()}><Icon name="redo" /></button>
        </div>
      )}

      {showMinimap && cards.length > 0 && view.w > 700 && (
        <Minimap cards={cards} geo={geo} hOf={hOf} cam={camState} view={view}
          onJump={(x, y) => { cam.current = { ...cam.current, x: view.w / 2 - x * cam.current.z, y: view.h / 2 - y * cam.current.z }; apply(); }} />
      )}
      {showCanvasHint && cards.length > 0 && sel.length === 0 && (
        <div className="canvas-hint">Drag to pan · {modKey}+scroll to zoom · Shift+drag to select · double-click for a note</div>
      )}
    </div>
  );
}
