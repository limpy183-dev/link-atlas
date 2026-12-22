// Rich text editing for notes: contentEditable + a floating formatting bar.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as S from '../lib/store.js';
import { cleanHtml } from '../lib/actions.js';
import { confirmNewLinks, retainedInfo, sources } from '../lib/library.js';
import { stripHtml } from '../lib/util.js';
import { Icon } from './ui.jsx';

export const FONTS = [
  { id: '', label: 'Sans', css: 'Inter, sans-serif' },
  { id: 'display', label: 'Display', css: "'Instrument Serif', serif" },
  { id: 'serif', label: 'Serif', css: 'Lora, serif' },
  { id: 'mono', label: 'Mono', css: "'JetBrains Mono', monospace" },
  { id: 'hand', label: 'Hand', css: 'Caveat, cursive' },
  { id: 'round', label: 'Rounded', css: 'Nunito, sans-serif' },
  { id: 'grotesk', label: 'Grotesk', css: "'Space Grotesk', sans-serif" },
];
const SIZES = [12, 14, 16, 18, 22, 28, 36, 48, 64];
const BLOCKS = [['p', 'Text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['blockquote', 'Quote'], ['pre', 'Code block']];

const exec = (cmd, val = null) => document.execCommand(cmd, false, val);

function closestIn(root, sel) {
  const s = getSelection();
  let n = s?.anchorNode;
  if (n?.nodeType === 3) n = n.parentElement;
  const hit = n?.closest?.(sel);
  return hit && root.contains(hit) ? hit : null;
}

function setChecklist(root) {
  let ul = closestIn(root, 'ul');
  if (ul?.classList.contains('checklist')) {
    ul.classList.remove('checklist');
    return;
  }
  if (!ul) {
    exec('insertUnorderedList');
    ul = closestIn(root, 'ul');
  }
  ul?.classList.add('checklist');
}

function applySize(root, px) {
  exec('fontSize', '7');
  for (const el of root.querySelectorAll('font[size="7"], span[style*="xxx-large"]')) {
    const span = document.createElement('span');
    span.style.fontSize = px + 'px';
    span.innerHTML = el.innerHTML;
    el.replaceWith(span);
  }
}

/** Saves the selection when focus moves to a toolbar control, so the command applies to the right text. */
function useSelectionKeeper(editor) {
  const range = useRef(null);
  const keep = () => {
    const s = getSelection();
    if (s.rangeCount && editor.current?.contains(s.anchorNode)) range.current = s.getRangeAt(0).cloneRange();
  };
  const restore = () => {
    editor.current?.focus({ preventScroll: true });
    if (range.current) {
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(range.current);
    }
  };
  return { keep, restore };
}

export function FormatBar({ editor, zoom = 1, onChange, docked = false }) {
  const { keep, restore } = useSelectionKeeper(editor);
  const [link, setLink] = useState(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const h = () => { keep(); tick((n) => n + 1); };
    document.addEventListener('selectionchange', h);
    return () => document.removeEventListener('selectionchange', h);
  }, []);
  const run = (fn) => (e) => {
    e.preventDefault();
    restore();
    fn();
    onChange?.();
  };
  const state = (cmd) => { try { return document.queryCommandState(cmd); } catch { return false; } };
  const B = ({ icon, title, cmd, val, on, fn }) => ( // called as a function (not <B/>) so buttons aren't remounted
    <button type="button" key={title} className={`icon-btn ${on ?? (cmd && state(cmd)) ? 'on' : ''}`} title={title}
      onMouseDown={run(fn || (() => exec(cmd, val)))}>
      <Icon name={icon} size={15} />
    </button>
  );
  const block = (() => {
    const el = editor.current && closestIn(editor.current, 'h1,h2,h3,blockquote,pre');
    return el ? el.tagName.toLowerCase() : 'p';
  })();
  return (
    <div className={`fmt-bar ${docked ? 'docked' : ''}`} style={docked ? undefined : { left: 0, bottom: 'calc(100% + 10px)', transform: `scale(${1 / zoom})`, transformOrigin: 'bottom left' }}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {link != null ? (
        <form className="row" style={{ gap: 4, padding: '0 2px' }} onSubmit={(e) => {
          e.preventDefault();
          restore();
          const url = /^(https?:|mailto:)/i.test(link) ? link : 'https://' + link;
          if (link.trim() && confirmNewLinks([url])) exec('createLink', url);
          setLink(null);
          onChange?.();
        }}>
          <input className="input sm" autoFocus placeholder="Paste a link…" value={link} onChange={(e) => setLink(e.target.value)} style={{ width: 240 }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setLink(null); restore(); } }} />
          <button className="btn sm primary" type="submit">Link</button>
          <button className="btn sm ghost" type="button" onMouseDown={(e) => { e.preventDefault(); restore(); exec('unlink'); setLink(null); onChange?.(); }}>Remove</button>
        </form>
      ) : (
        <>
          <select value={block} title="Text style" onMouseDown={keep} onChange={(e) => { restore(); exec('formatBlock', e.target.value); onChange?.(); }}>
            {BLOCKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select defaultValue="" title="Font" onMouseDown={keep} onChange={(e) => { restore(); exec('fontName', e.target.value); e.target.value = ''; onChange?.(); }}>
            <option value="" disabled>Font</option>
            {FONTS.map((f) => <option key={f.label} value={f.css}>{f.label}</option>)}
          </select>
          <select defaultValue="" title="Size" onMouseDown={keep} style={{ width: 62 }} onChange={(e) => { restore(); applySize(editor.current, e.target.value); e.target.value = ''; onChange?.(); }}>
            <option value="" disabled>Size</option>
            {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <div className="sep" />
          {B({ icon: "bold", title: "Bold (Ctrl+B)", cmd: "bold" })}
          {B({ icon: "italic", title: "Italic (Ctrl+I)", cmd: "italic" })}
          {B({ icon: "underline", title: "Underline (Ctrl+U)", cmd: "underline" })}
          {B({ icon: "strike", title: "Strikethrough", cmd: "strikeThrough" })}
          <label className="icon-btn" title="Text colour" style={{ position: 'relative' }} onMouseDown={keep}>
            <Icon name="palette" size={15} />
            <input type="color" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
              onChange={(e) => { restore(); exec('foreColor', e.target.value); onChange?.(); }} />
          </label>
          <label className="icon-btn" title="Highlight" style={{ position: 'relative' }} onMouseDown={keep}>
            <Icon name="highlighter" size={15} />
            <input type="color" defaultValue="#fde68a" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
              onChange={(e) => { restore(); exec('hiliteColor', e.target.value); onChange?.(); }} />
          </label>
          <div className="sep" />
          {B({ icon: "list", title: "Bullet list", cmd: "insertUnorderedList" })}
          {B({ icon: "listOrdered", title: "Numbered list", cmd: "insertOrderedList" })}
          {B({ icon: "checkSquare", title: "Checklist", on: !!(editor.current && closestIn(editor.current, 'ul.checklist')), fn: () => setChecklist(editor.current) })}
          {B({ icon: "outdent", title: "Outdent (Shift+Tab)", fn: () => exec('outdent'), on: false })}
          {B({ icon: "indent", title: "Indent (Tab)", fn: () => exec('indent'), on: false })}
          <div className="sep" />
          {B({ icon: "alignLeft", title: "Align left", cmd: "justifyLeft" })}
          {B({ icon: "alignCenter", title: "Center", cmd: "justifyCenter" })}
          {B({ icon: "alignRight", title: "Align right", cmd: "justifyRight" })}
          {B({ icon: "alignJustify", title: "Justify", cmd: "justifyFull" })}
          <div className="sep" />
          <button type="button" className="icon-btn" title="Link" onMouseDown={(e) => { e.preventDefault(); keep(); setLink(''); }}><Icon name="link" size={15} /></button>
          {B({ icon: "minus", title: "Divider", fn: () => exec('insertHorizontalRule'), on: false })}
          {B({ icon: "x", title: "Clear formatting", fn: () => { exec('removeFormat'); exec('formatBlock', 'p'); }, on: false })}
        </>
      )}
    </div>
  );
}

const MARKERS = { '-': 'ul', '*': 'ul', '1.': 'ol', '[]': 'check', '[ ]': 'check', '#': 'h1', '##': 'h2', '###': 'h3', '>': 'blockquote', '```': 'pre' };

/** The editable body of a note card. Saves while typing and when closed; an emptied new note is removed. */
export function NoteEditor({ rec, zoom, className = '', style, onDone, editorRef, withBar = true }) {
  const own = useRef(null);
  const ref = editorRef || own;
  const latest = useRef(rec);
  latest.current = rec;
  const saveT = useRef(null);

  const save = () => {
    clearTimeout(saveT.current);
    const el = ref.current;
    const cur = latest.current && S.live(latest.current.id);
    if (!el || !cur) return;
    const html = cleanHtml(el.innerHTML);
    if (html !== (cur.data.html || '')) {
      const urls = sources({ kind: 'note', html }).map(l => l.url);
      S.update(cur.id, { html, ...(cur.data.linkInfo ? { linkInfo: retainedInfo(cur.data, urls) } : {}) });
    }
  };
  const queueSave = () => {
    clearTimeout(saveT.current);
    saveT.current = setTimeout(save, 600);
  };

  useLayoutEffect(() => {
    const el = ref.current;
    el.innerHTML = cleanHtml(rec.data.html || '');
    el.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    try { exec('styleWithCSS', true); exec('defaultParagraphSeparator', 'p'); } catch { /* older browsers */ }
    return () => {
      save();
      const cur = S.live(latest.current.id);
      if (cur && cur.data.kind === 'note' && !stripHtml(cur.data.html || '').trim() && !/<(hr|img)/.test(cur.data.html || '') && !cur.data.tags?.length) {
        S.remove(cur.id);
        S.purge(cur.id); // nothing to keep: an empty note never lands in the trash
      }
    };
  }, []);

  const onKeyDown = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onDone?.();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      exec(e.shiftKey ? 'outdent' : 'indent');
    } else if (e.key === ' ') {
      const s = getSelection();
      const node = s.anchorNode;
      if (!s.isCollapsed || node?.nodeType !== 3) return;
      const before = node.textContent.slice(0, s.anchorOffset);
      const kind = MARKERS[before];
      const block = node.parentElement.closest('p,div,h1,h2,h3,li');
      if (!kind || !block || !ref.current.contains(block) || block.closest('li') || !block.textContent.startsWith(before)) return;
      e.preventDefault();
      const r = document.createRange();
      r.setStart(node, 0);
      r.setEnd(node, s.anchorOffset);
      s.removeAllRanges();
      s.addRange(r);
      exec('delete');
      if (kind === 'ul') exec('insertUnorderedList');
      else if (kind === 'ol') exec('insertOrderedList');
      else if (kind === 'check') setChecklist(ref.current);
      else exec('formatBlock', kind);
      queueSave();
    } else if (e.key === 'Enter' && !e.shiftKey) {
      // Enter on an empty checklist / list line leaves the list (browsers do this); keep new checklist items unticked.
      setTimeout(() => {
        const li = closestIn(ref.current, 'ul.checklist > li');
        if (li && !li.textContent.trim()) li.classList.remove('done');
      }, 0);
    }
  };

  const onPaste = (e) => {
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain');
    if (!html && !text) return;
    e.preventDefault();
    e.stopPropagation();
    const urls = sources({ kind: 'note', html: html ? cleanHtml(html) : text }).map(l => l.url);
    if (!confirmNewLinks(urls)) return;
    if (html) exec('insertHTML', cleanHtml(html).replace(/\s(class|style)="[^"]*"/g, (m, a) => (a === 'style' && /color|font-weight|font-style|text-decoration/.test(m) ? m : '')));
    else exec('insertText', text);
    queueSave();
  };

  return (
    <>
      {withBar && <FormatBar editor={ref} zoom={zoom} onChange={queueSave} />}
      <div ref={ref} className={`note-body rt ${className}`} style={style} contentEditable suppressContentEditableWarning spellCheck
        onKeyDown={onKeyDown} onInput={queueSave} onPaste={onPaste} onBlur={save}
        onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          const li = e.target.closest('ul.checklist > li');
          if (li && e.nativeEvent.offsetX < 22) { li.classList.toggle('done'); queueSave(); }
        }} />
    </>
  );
}
