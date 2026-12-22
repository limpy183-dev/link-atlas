import { findUrls } from './util.js';

// Keep the most recent location even when only an older occurrence has a preview.
export function libraryLinks(items) {
  const links = new Map();
  function add(r, url, preview = {}) {
    if (!/^https?:\/\//i.test(url)) return;
    const old = links.get(url);
    const ts = r.data.ts || 0;
    const latest = !old || ts > old.ts || (ts === old.ts && r.id > old.r.id);
    const entry = old || { url };
    if (latest) Object.assign(entry, { r, ts });
    for (const [key, value] of Object.entries(preview)) {
      if (value && (latest || !entry[key])) entry[key] = value;
    }
    links.set(url, entry);
  }
  for (const r of items) {
    const d = r.data;
    if (d.kind === 'link') add(r, d.url, { title: d.title, desc: d.desc, image: d.image, icon: d.icon, site: d.site });
    for (const e of d.embeds || []) {
      add(r, e.url, { title: e.title, desc: e.desc, image: e.thumb?.url || e.image?.url,
        imageRef: e.thumb?.id ? e.thumb : e.image?.id ? e.image : null, site: e.site });
    }
    if (d.kind === 'msg' || d.kind === 'post') {
      for (const url of findUrls(d.text)) add(r, url);
    }
  }
  return [...links.values()].sort((a, b) => b.ts - a.ts || a.url.localeCompare(b.url));
}
