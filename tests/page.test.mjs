import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, inspectPage } from '../supabase/functions/unfurl/handler.ts';
import { getPage, publicAddress, pageText, keywords } from '../supabase/functions/unfurl/page.ts';

const start = new URL('https://example.org/first');
const load = (status, body = '', type = 'text/html') => async () => ({
  res: new Response(body, { status, headers: { 'Content-Type': type } }), url: start, redirects: [],
});

test('health classifications distinguish unavailable sites from dead URLs', async () => {
  for (const [code, state] of [[200, 'ok'], [404, 'dead'], [410, 'dead'], [403, 'unavailable'], [429, 'unavailable'], [503, 'unavailable']]) {
    const result = await inspectPage(start, 'check', load(code));
    assert.equal(result.code, code);
    assert.equal(result.state, state);
  }
});

test('relative redirects report the chain and final status, including a dead destination', async () => {
  const redirect = () => new Response(null, { status: 301, headers: { Location: '/next' } });
  for (const status of [200, 404]) {
    const result = await inspectPage(start, 'check', url => getPage(url, async u =>
      u.pathname === '/first' ? redirect() : new Response(null, { status })));
    assert.equal(result.state, status === 200 ? 'redirect' : 'dead');
    assert.equal(result.finalUrl, 'https://example.org/next');
    assert.deepEqual(result.redirects, [{ code: 301, url: result.finalUrl }]);
  }
  await assert.rejects(getPage(start, redirect), /Too many redirects/);
});

test('reader returns decoded article paragraphs and omits controls and active content', async () => {
  const page = '<nav>Ignore</nav><main><h1>Art &amp; design</h1><p>Read <b>this</b>.</p>' +
    '<form>Ignore</form><script>Ignore</script><aside>Ignore</aside><img src="x"><p hidden>Hidden</p></main><p>Ignore</p>';
  assert.equal(pageText(page), 'Art & design\n\nRead this.');
  assert.equal((await inspectPage(start, 'archive', load(200, page))).text, pageText(page));
  assert.equal(keywords('the design of the design studio')[0], 'design');
  await assert.rejects(inspectPage(start, 'archive', load(200, '<script>1</script>')), /No readable/);
  await assert.rejects(inspectPage(start, 'archive', load(403)), /HTTP 403/);
  await assert.rejects(inspectPage(start, 'archive', load(200, 'file', 'application/pdf')), /Only HTML/);
  await assert.rejects(inspectPage(start, 'archive', load(200, 'x'.repeat(900001))), /limit/);
});

test('page service rejects non-public addresses and invalid protocols', async () => {
  for (const ip of ['127.0.0.1', '10.10.1.1', '169.254.0.1', '192.168.1.1', '::1', '::ffff:7f00:1', 'fe80::1', 'fd00::1']) {
    assert.equal(publicAddress(ip), false);
  }
  for (const url of ['https://localhost/', 'file:///tmp/test', 'https://example.org:8080/', 'https://user:pass@example.org/']) {
    const result = await handle(new Request(start, { method: 'POST', body: JSON.stringify({ action: 'archive', url }) }));
    assert.equal(result.ok, false);
  }
});

test('hosted reader uses native fetch, checks redirect addresses and keeps paths out of DNS', async t => {
  const requests = [];
  const queries = [];
  const previous = globalThis.Deno;
  globalThis.Deno = {
    errors: { NotFound: class extends Error {} },
    async resolveDns() { throw Error('Native DNS unavailable'); },
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.Deno;
    else globalThis.Deno = previous;
  });
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'cloudflare-dns.com') {
      queries.push(url);
      const address = url.searchParams.get('name') === 'example.org' ? '93.184.216.34' : '127.0.0.1';
      const Answer = url.searchParams.get('type') === 'A' ? [{ type: 1, data: address }] : [];
      return Response.json({ Status: 0, Answer });
    }
    requests.push(url.href);
    assert.equal(options.redirect, 'manual');
    return Response.redirect('https://private.example.org/', 302);
  });
  await assert.rejects(getPage(start), /blocked/);
  assert.deepEqual(requests, [start.href]);
  assert.equal(queries.length, 4);
  assert.ok(queries.every(url => !url.href.includes('first')));
});
