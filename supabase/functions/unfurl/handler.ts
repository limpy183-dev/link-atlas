import { getPage, keywords, pageText } from "./page.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MAX_BYTES = 900_000;
async function readText(res: Response, full = false): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size <= MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  if (full && size > MAX_BYTES) throw Error("Page exceeds the 900 KB archive limit.");
  size = Math.min(size, MAX_BYTES);
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    buf.set(c.subarray(0, Math.min(c.length, size - off)), off);
    off += c.length;
    if (off >= size) break;
  }
  const decode = (label: string) => {
    try {
      return new TextDecoder(label).decode(buf);
    } catch {
      return null;
    }
  };
  const declared = /charset=([\w-]+)/i.exec(res.headers.get("content-type") || "")?.[1];
  let text = decode(declared || "utf-8") ?? decode("utf-8")!;
  if (!declared) {
    const inDoc = /<meta[^>]+charset=["']?([\w-]+)/i.exec(text.slice(0, 4096))?.[1];
    if (inDoc && inDoc.toLowerCase() !== "utf-8") text = decode(inDoc) ?? text;
  }
  return text;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeEntities(s?: string | null): string {
  if (!s) return "";
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  }).replace(/\s+/g, " ").trim();
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

function abs(u: string | undefined, base: URL): string {
  if (!u) return "";
  try {
    const r = new URL(decodeEntities(u), base);
    return /^https?:$/.test(r.protocol) ? r.href : "";
  } catch {
    return "";
  }
}

function youtubeId(u: URL): string | null {
  const h = u.hostname.replace(/^www\.|^m\./, "");
  if (h === "youtu.be") return u.pathname.slice(1).split("/")[0] || null;
  if (h === "youtube.com" || h === "music.youtube.com") {
    if (u.searchParams.get("v")) return u.searchParams.get("v");
    const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/);
    return m ? m[1] : null;
  }
  return null;
}

async function unfurl(raw: string) {
  const start = new URL(raw);
  const yt = youtubeId(start);
  if (yt) {
    const o = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(start.href)}`, {
      signal: AbortSignal.timeout(6000),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return {
      url: start.href,
      title: o?.title || "YouTube video",
      desc: o?.author_name ? `by ${o.author_name}` : "",
      site: "YouTube",
      image: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`,
      icon: "https://www.youtube.com/favicon.ico",
      color: "#ff0033",
      embed: `https://www.youtube-nocookie.com/embed/${yt}`,
      kind: "video",
    };
  }

  const { res, url } = await getPage(start);
  const type = (res.headers.get("content-type") || "").toLowerCase();
  const name = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || url.hostname);
  if (type.startsWith("image/")) {
    await res.body?.cancel();
    return { url: url.href, title: name, site: url.hostname, image: url.href, kind: "image" };
  }
  if (!type.includes("html") && !type.includes("xml") && type) {
    await res.body?.cancel();
    return { url: url.href, title: name, site: url.hostname, kind: "file", contentType: type.split(";")[0] };
  }

  const html = await readText(res);
  const meta: Record<string, string> = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property || a.name || a.itemprop || "").toLowerCase();
    if (key && a.content && !(key in meta)) meta[key] = a.content;
  }
  let icon = "";
  let iconScore = -1;
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const rel = (a.rel || "").toLowerCase();
    if (!rel.includes("icon") || !a.href) continue;
    const size = parseInt((a.sizes || "").split("x")[0]) || (rel.includes("apple") ? 180 : 32);
    const score = (a.href.endsWith(".svg") ? 64 : Math.min(size, 192));
    if (score > iconScore) {
      iconScore = score;
      icon = abs(a.href, url);
    }
  }
  const title = decodeEntities(meta["og:title"] || meta["twitter:title"] || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]);
  const videoType = (meta["og:video:type"] || "").toLowerCase();
  const video = meta["og:video:secure_url"] || meta["og:video:url"] || meta["og:video"];
  return {
    url: url.href,
    title: title || url.hostname,
    keywords: res.ok ? keywords(pageText(html)) : [],
    desc: decodeEntities(meta["og:description"] || meta["twitter:description"] || meta["description"]).slice(0, 600),
    site: decodeEntities(meta["og:site_name"] || meta["application-name"]) || url.hostname.replace(/^www\./, ""),
    image: abs(meta["og:image:secure_url"] || meta["og:image"] || meta["og:image:url"] || meta["twitter:image"] ||
      meta["twitter:image:src"], url),
    icon: icon || `${url.origin}/favicon.ico`,
    color: /^#[\da-f]{3,8}$/i.test(meta["theme-color"] || "") ? meta["theme-color"] : "",
    embed: video && videoType.includes("html") ? abs(video, url) : "",
    kind: (meta["og:type"] || "website").split(".")[0],
  };
}

export async function inspectPage(start: URL, action: "check" | "archive", load = getPage) {
  const { res, url, redirects } = await load(start);
  const code = res.status;
  if (action === "check") {
    await res.body?.cancel();
    const state = code === 404 || code === 410 ? "dead" :
      !res.ok ? "unavailable" : redirects.length ? "redirect" : "ok";
    return { state, code, finalUrl: url.href, redirects };
  }
  const type = res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!res.ok || !["text/html", "application/xhtml+xml", "text/plain"].includes(type || "")) {
    await res.body?.cancel();
    throw Error(res.ok ? "Only HTML and plain text pages can be archived." : `Page returned HTTP ${code}.`);
  }
  const body = await readText(res, true);
  const text = type === "text/plain" ? body.trim() : pageText(body);
  if (!text) throw Error("No readable text found. This page may require JavaScript.");
  return { text, finalUrl: url.href, keywords: keywords(text) };
}

export async function handle(req: Request) {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  let action = "";
  try {
    const input = await req.json();
    const url = String(input.url || "");
    action = input.action;
    if (url.length > 2048 || !/^https?:\/\//i.test(url)) return json({ error: "Not a web link." }, 400);
    if (action === "check" || action === "archive") return json(await inspectPage(new URL(url), action));
    return json(await unfurl(url));
  } catch (e) {
    const msg = (e as Error)?.message || "";
    const error = msg === "blocked" ? "Only public web addresses on standard ports are supported." :
      /^(DNS unavailable|Too many redirects|Only HTML|Page (exceeds|returned)|No readable text)/.test(msg) ? msg : "Could not reach this site.";
    if (action === "check") return json({ state: "unavailable", reason: error });
    return json({ error }, 422);
  }
}
