// Uses the production service worker and a fresh, isolated browser context.
import { chromium } from 'playwright';
import { preview } from 'vite';
import assert from 'node:assert/strict';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  const button = (name, root = p) => root.getByRole('button', { name, exact: true });
  const library = () => p.locator('.sb-nav').getByText('Library').click();
  const text = 'An archived paragraph for offline reading.';
  const requests = [];
  await ctx.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(origin)) return route.abort();
    if (!req.url().endsWith('/api/unfurl')) return route.continue();
    const { action } = req.postDataJSON();
    requests.push(action);
    return route.fulfill({ json: action === 'archive' ? { text } : { title: 'An article', keywords: ['typography'] } });
  });
  await p.goto(origin);
  await button('Start exploring').click();
  await library();
  await button('Add link').click();
  await p.getByPlaceholder('https://…').fill('https://example.org/article');
  await button('Suggest tags and category').click();
  await button('+ typography').click();
  assert.deepEqual(requests, ['preview']);
  await p.locator('.archive-choice input').check();
  await button('Add').click();
  const card = p.locator('.lib-item[title="https://example.org/article"]');
  await button('Read offline', card).waitFor();
  await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await p.reload({ waitUntil: 'domcontentloaded' });
  await library();
  await button('Read offline', card).click();
  await p.locator('.offline-reader').getByText(text).waitFor();
  assert.deepEqual(requests, ['preview', 'archive']);
  console.log('Production offline reload passed');
} finally {
  await browser.close();
  await server.close();
}
