// Discord-flavoured markdown -> safe HTML. Everything is escaped first; only tags made here come out.
import { escapeHtml, trimUrl } from './util.js';

const PH = '\u0000';

function fmtDiscordTs(sec, f) {
  const d = new Date(sec * 1000);
  if (isNaN(d)) return '';
  switch (f) {
    case 't': return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    case 'T': return d.toLocaleTimeString();
    case 'd': return d.toLocaleDateString();
    case 'D': return d.toLocaleDateString([], { dateStyle: 'long' });
    case 'R': {
      const s = (d - Date.now()) / 1000;
      const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
      const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
      for (const [u, n] of units) if (Math.abs(s) >= n || u === 'second') return rtf.format(Math.round(s / n), u);
      return '';
    }
    case 'F': return d.toLocaleString([], { dateStyle: 'full', timeStyle: 'short' });
    default: return d.toLocaleString([], { dateStyle: 'long', timeStyle: 'short' });
  }
}

const link = (u, text) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${text ?? u}</a>`;

/**
 * @param {string} src
 * @param {{user?:(id:string)=>string, channel?:(id:string)=>string, role?:(id:string)=>string, emoji?:(id:string)=>string|null}} ctx
 */
export function md(src, ctx = {}) {
  if (!src) return '';
  const slots = [];
  const hold = (html) => `${PH}${slots.push(html) - 1}${PH}`;
  let s = String(src).replace(/\r\n?/g, '\n');

  const onlyEmoji = s.length <= 40 && /^(?:\p{Extended_Pictographic}|[\u200d\ufe0f\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}]|\s|<a?:\w+:\d+>)+$/u.test(s) &&
    /\p{Extended_Pictographic}|<a?:\w+:\d+>/u.test(s);

  s = s.replace(/```(?:([\w+#.-]{1,20})\n)?([\s\S]*?)```/g, (_, lang, code) =>
    hold(`<pre class="md-pre"><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}>${escapeHtml(code.replace(/^\n+|\n+$/g, ''))}</code></pre>`));
  s = s.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code class="md-code">${escapeHtml(c)}</code>`));
  s = escapeHtml(s);

  s = s.replace(/\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => hold(link(u, t)));
  s = s.replace(/&lt;(https?:\/\/[^\s]+?)&gt;/g, (_, u) => hold(link(u)));
  s = s.replace(/https?:\/\/[^\s<]+/g, (raw) => {
    const u = trimUrl(raw);
    return hold(link(u)) + raw.slice(u.length);
  });

  s = s.replace(/&lt;@!?(\d+)&gt;/g, (_, id) => hold(`<span class="mention">@${escapeHtml(ctx.user?.(id) || 'unknown')}</span>`));
  s = s.replace(/&lt;@&amp;(\d+)&gt;/g, (_, id) => hold(`<span class="mention">@${escapeHtml(ctx.role?.(id) || 'role')}</span>`));
  s = s.replace(/&lt;#(\d+)&gt;/g, (_, id) => hold(`<span class="mention ch" data-ch="${id}">#${escapeHtml(ctx.channel?.(id) || 'channel')}</span>`));
  s = s.replace(/&lt;(a?):(\w+):(\d+)&gt;/g, (_, _a, name, id) => {
    const url = ctx.emoji?.(id);
    return hold(url ? `<img class="emoji${onlyEmoji ? ' jumbo' : ''}" src="${escapeHtml(url)}" alt=":${name}:" title=":${name}:">` : `:${name}:`);
  });
  s = s.replace(/&lt;t:(-?\d+)(?::([tTdDfFR]))?&gt;/g, (_, t, f) => hold(`<span class="md-ts">${escapeHtml(fmtDiscordTs(+t, f))}</span>`));

  s = s.replace(/\|\|([^\n]+?)\|\|/g, '<span class="spoiler" tabindex="0">$1</span>');
  s = s.replace(/\*\*\*([^\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^\n]+?)__/g, '<u>$1</u>');
  s = s.replace(/(^|[^\w*])\*(?![\s*])([^*\n]+?)\*(?![\w*])/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^\w])_(?![\s_])([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^\n]+?)~~/g, '<s>$1</s>');

  const lines = s.split('\n');
  const out = [];
  let text = [];
  const flushText = () => {
    if (text.length) out.push(text.join('<br>'));
    text = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = line.match(/^(#{1,3}) (.+)$/))) {
      flushText();
      out.push(`<h${m[1].length + 2} class="md-h">${m[2]}</h${m[1].length + 2}>`);
    } else if ((m = line.match(/^-# (.+)$/))) {
      flushText();
      out.push(`<div class="md-sub">${m[1]}</div>`);
    } else if (/^&gt;&gt;&gt; /.test(line)) {
      flushText();
      out.push(`<blockquote>${[line.slice(13), ...lines.slice(i + 1)].join('<br>')}</blockquote>`);
      break;
    } else if (/^&gt; ?/.test(line)) {
      flushText();
      const q = [];
      while (i < lines.length && /^&gt; ?/.test(lines[i])) q.push(lines[i++].replace(/^&gt; ?/, ''));
      i--;
      out.push(`<blockquote>${q.join('<br>')}</blockquote>`);
    } else if (/^\s*[-*] /.test(line)) {
      flushText();
      const li = [];
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) li.push(`<li>${lines[i++].replace(/^\s*[-*] /, '')}</li>`);
      i--;
      out.push(`<ul>${li.join('')}</ul>`);
    } else if (/^\s*\d+\. /.test(line)) {
      flushText();
      const li = [];
      const start = parseInt(line, 10) || 1;
      while (i < lines.length && /^\s*\d+\. /.test(lines[i])) li.push(`<li>${lines[i++].replace(/^\s*\d+\. /, '')}</li>`);
      i--;
      out.push(`<ol${start !== 1 ? ` start="${start}"` : ''}>${li.join('')}</ol>`);
    } else {
      text.push(line);
    }
  }
  flushText();
  let html = out.join('');
  for (let n = 0; n < 3 && html.includes(PH); n++) html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[+i]);
  return onlyEmoji ? `<span class="jumbo">${html}</span>` : html;
}

/** Plain-text preview of markdown (for cards, snippets and titles). */
export function mdPlain(src) {
  return String(src || '')
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/<@!?\d+>/g, '@user')
    .replace(/<#\d+>/g, '#channel')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~|`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
