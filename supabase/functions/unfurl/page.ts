import { Readable } from "node:stream";
import { lookup } from "node:dns/promises";
import { get as http } from "node:http";
import { get as https } from "node:https";
import { parse, type DefaultTreeAdapterMap } from "parse5";

// Resolve and connect to the checked address, including on each redirect.
// Preserve the original host for HTTP, SNI and certificate verification.
export function publicAddress(ip: string) {
  if (ip.includes(":")) return /^[23][\da-f]{3}:/i.test(ip) && !/^(2001:(0:|:|db8:)|2002:)/i.test(ip);
  const [a, b] = ip.split(".").map(Number);
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || b === 0)) && !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 198 && (b === 18 || b === 19));
}

export async function requestPage(url: URL, signal: AbortSignal): Promise<Response> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
      /(^|\.)(localhost|local|internal)$/i.test(hostname)) throw Error("blocked");
  const ips = await lookup(hostname, { all: true });
  if (!ips.length || !ips.every(({ address }) => publicAddress(address))) throw Error("blocked");
  const ip = ips.find(i => i.family === 4) || ips[0];
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const get = url.protocol === "https:" ? https : http;
    const req = get({
      hostname: ip.address, servername: hostname, path: url.pathname + url.search, agent: false, signal,
      headers: { Host: url.host, "User-Agent": "Mozilla/5.0 (compatible; LinkAtlasBot/1.0)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "Accept-Encoding": "identity" },
    }, res => {
      const headers = new Headers();
      for (const name of ["content-type", "location"]) if (res.headers[name]) headers.set(name, String(res.headers[name]));
      const status = res.statusCode || 502;
      const empty = [204, 205, 304].includes(status);
      if (empty) res.resume();
      const stream = empty ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>;
      resolve(new Response(stream, { status, headers }));
    });
    req.on("error", reject);
  });
}

export async function getPage(start: URL, request = requestPage) {
  const signal = AbortSignal.timeout(12000);
  let url = start;
  const redirects: { code: number; url: string }[] = [];
  for (let hop = 0; hop < 6; hop++) {
    const res = await request(url, signal);
    const loc = res.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(res.status) || !loc) return { res, url, redirects };
    await res.body?.cancel();
    url = new URL(loc, url);
    redirects.push({ code: res.status, url: url.href });
  }
  throw Error("Too many redirects");
}

type Node = DefaultTreeAdapterMap["node"];
const skip = new Set(["head", "script", "style", "noscript", "template", "svg", "iframe", "canvas", "form", "nav", "aside", "footer", "button"]);
const blocks = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "section", "div", "li", "tr", "pre", "blockquote", "br"]);

// Return plain text only. Never execute or archive scripts, forms, styles or remote resources.
export function pageText(html: string) {
  const root = parse(html);
  const pieces: string[] = [];
  const main: string[] = [];
  const stack: [Node, boolean][] = [[root, false]];
  while (stack.length) {
    const [node, inMain] = stack.pop()!;
    const name = node.nodeName;
    if (skip.has(name) || ("attrs" in node && node.attrs.some(a =>
      a.name === "hidden" || (a.name === "aria-hidden" && a.value === "true")))) continue;
    const focus = inMain || name === "main" || name === "article";
    const text = "value" in node ? node.value.replace(/\s+/g, " ") : blocks.has(name) ? "\n" : name === "td" ? " " : "";
    if (text) {
      pieces.push(text);
      if (focus) main.push(text);
    }
    if ("childNodes" in node) for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push([node.childNodes[i], focus]);
  }
  const clean = (arr: string[]) => arr.join("").split("\n").map(s => s.trim()).filter(Boolean).join("\n\n");
  return clean(main) || clean(pieces);
}

// A small list of content terms for suggestions. No page body is saved with previews.
export function keywords(text: string) {
  const counts = new Map<string, number>();
  for (const [word] of text.slice(0, 60000).toLowerCase().matchAll(/[\p{L}][\p{L}\p{N}-]{2,}/gu)) {
    if (word.length > 32 || /^(the|with|from|for|this|that|your|and|are|not|you|our|have|has|can|how|will|more|was|into|their|what|when|they|its|all|use|using|about|these|which|out|only|but|any|also|other|some|been|than|new|get|here|page|read|cookies|there|each|one|two|may|such|first|then|should|would|like|just|who|where|why|does|after|before|over|through|between|used)$/.test(word)) continue;
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  return [...counts].sort((a,b) => b[1] - a[1]).slice(0, 12).map(([word]) => word);
}
