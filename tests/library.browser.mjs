// Run after npx playwright install chromium. Use an isolated browser and deterministic site responses.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import assert from 'node:assert/strict';
import { readZip, readEntry } from '../src/lib/zip.js';
import fs from 'node:fs/promises';

const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const origin = server.resolvedUrls.local[0];
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1370, height: 860 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  const errors = [], requests = [];
  p.on('pageerror', e => { errors.push(e); console.error(e); });
  await ctx.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(origin)) return route.abort();
    if (!req.url().endsWith('/api/unfurl')) return route.continue();
    const { action, url } = req.postDataJSON();
    requests.push(action);
    const check = url.includes('wikipedia') ? { state: 'dead', code: 404 } :
      { state: 'redirect', code: 200, redirects: [{ code: 301, url: url + 'new' }] };
    const json = action === 'check' ? check : action === 'archive' ?
      { text: 'Offline article\n\n<script>alert(1)</script>', keywords: ['javascript'] } :
      { title: 'A guide', keywords: ['typescript', 'javascript'] };
    return route.fulfill({ json });
  });
  const button = (name, root = p) => root.getByRole('button', { name, exact: typeof name === 'string' });
  const library = () => p.locator('.sb-nav').getByText('Library').click();
  const shot = async name => {
    if (process.env.LA_SHOTS) {
      await p.waitForTimeout(500);
      await p.screenshot({ path: process.env.LA_SHOTS + '/' + name + '.png' });
    }
  };
  await p.goto(origin);
  await button('Start exploring').click();
  await p.locator('[data-tip="Link"]').click();
  await p.getByPlaceholder('https://…').fill('https://DEVELOPER.mozilla.org/?utm_medium=news');
  await p.locator('.duplicate-notice').getByText(/start-here/).waitFor();
  await button('Cancel').click();
  await p.locator('.sb-tree').getByText('quick-saves', { exact: true }).click();
  const draft = p.locator('.composer textarea').last();
  await draft.fill('Read https://developer.mozilla.org/');
  let warning;
  p.once('dialog', async dialog => { warning = dialog.message(); await dialog.dismiss(); });
  await draft.press('Enter');
  assert.match(warning, /start-here/);
  assert.equal(await draft.inputValue(), 'Read https://developer.mozilla.org/');
  await library();
  await shot('desktop');
  const mdn = p.locator('.lib-item[data-id="welcome-l1"]');
  await mdn.getByRole('combobox').selectOption('Reading');
  await button('Archive…', mdn).click();
  await button('Cancel').click();
  assert.equal(requests.includes('archive'), false);
  await button('Archive…', mdn).click();
  await button('Save offline').click();
  await button('Read offline', mdn).waitFor();
  await button('Link details', mdn).click();
  await button('Development').click();
  await button('+ javascript').click();
  await button('Save changes').click();
  await p.getByLabel('Filter reading status').selectOption('Reading');
  await p.getByLabel('Filter library').fill('tag:javascript');
  await button('Smart collection').click();
  await p.getByPlaceholder('Weekend reading').fill('Language guides');
  await button('Save collection').click();
  assert.equal(await p.locator('.lib-item').count(), 1);
  await p.waitForTimeout(400);
  await p.reload();
  await library();
  await button('Language guides').click();
  // A synced filter change must refresh the open collection without another click.
  const remoteFilter = status => p.evaluate(async status => {
    const S = await import('/src/lib/store.js');
    const ws = S.live('welcome');
    const collections = ws.data.collections.map(c => ({ ...c, status }));
    S.applyRemote([{ ...ws, data: { ...ws.data, collections }, updated_at: ws.updated_at + 1 }]);
  }, status);
  await remoteFilter('Finished');
  await mdn.waitFor({ state: 'detached' });
  assert.equal(await p.getByLabel('Filter reading status').inputValue(), 'Finished');
  await remoteFilter('Reading');
  await mdn.waitFor();
  await ctx.setOffline(true);
  await button('Read offline', mdn).click();
  await p.getByText(/Offline article/).waitFor();
  assert.equal(await p.locator('.offline-reader script').count(), 0);
  await button('Done').click();
  await ctx.setOffline(false);
  await mdn.getByRole('combobox').selectOption('Finished');
  assert.equal(await p.locator('.lib-item').count(), 0);
  await button('All links').click();
  await button('Check links').click();
  await mdn.getByText('Redirect 301').waitFor();
  await p.getByLabel('Filter link health').selectOption('dead');
  assert.equal(await mdn.count(), 0);
  await p.locator('.lib-item').getByText('Dead 404').first().waitFor();
  await button('All links').click();
  await mdn.locator('a').click();
  await button('Statistics').click();
  await p.locator('.rank').getByText('MDN Web Docs').waitFor();
  await shot('statistics');
  await button(/^Links /).click();
  await button('Select').click();
  const picks = p.locator('.lib-item input[type=checkbox]');
  await picks.first().check();
  await picks.nth(1).check();
  await button('Tag').click();
  await p.getByPlaceholder('design, tools, reference').fill('batch, testing');
  await button('Add tags').click();
  await p.getByLabel('Filter library').fill('tag:batch');
  await button('Select').click();
  await button(/Select all/).click();
  await p.getByText('2 selected').waitFor();
  const [download] = await Promise.all([p.waitForEvent('download'), button('Export').click()]);
  const zip = new Blob([await fs.readFile(await download.path())]);
  const entries = await readZip(zip);
  const content = JSON.parse(await (await readEntry(zip, entries.get('link-atlas.json'))).text());
  assert.equal(content.records.filter(r => r.type === 'item').length, 2);
  await button('Move').click();
  await p.locator('.modal').getByText('quick-saves').click();
  await p.getByLabel('Filter library').fill('tag:batch in:quick-saves');
  await button('Select').click();
  await button(/Select all/).click();
  await p.getByText('2 selected').waitFor();
  await button('Delete').click();
  await button('Move to Trash').click();
  await button('Trash 2').click();
  await button('Restore').first().click();
  await button('Restore').click();
  await button(/^Links /).click();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.evaluate(async () => (await import('/src/lib/store.js')).ui.set({ sidebar: false, theme: 'dark' }));
  await shot('mobile');
  assert.ok(await p.locator('.library').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.deepEqual(errors, []);
  console.log('Library workflows passed');
} finally {
  await browser.close();
  await server.close();
}
