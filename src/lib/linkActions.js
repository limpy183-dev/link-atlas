import * as S from './store.js';
import { pageRequest } from './sync.js';
import { libraryLinks, updateLink } from './library.js';
import { domain } from './util.js';

export const checking = S.createStore({ job: null });
export const archiving = S.createStore({});

export async function checkLinks(links) {
  if (!links.length || checking.get().job) return;
  if (!navigator.onLine) return S.toast('Reconnect to check links.', { type: 'error' });
  const controller = new AbortController();
  const total = links.length;
  let index = 0, done = 0, issues = 0, error;
  const progress = () => checking.set({ job: { controller, total, done } });
  progress();
  async function worker() {
    while (!controller.signal.aborted && index < total) {
      const l = links[index++];
      try {
        const result = await pageRequest(l.url, 'check', controller.signal);
        if (controller.signal.aborted) break;
        const check = { ...result, at: Date.now() };
        for (const r of l.locations) updateLink(r, l.url, { check }, true);
        done++;
        if (check.state !== 'ok') issues++;
        progress();
      } catch (e) {
        if (!controller.signal.aborted) { error = e; controller.abort(); }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(total, 4) }, worker));
  checking.set({ job: null });
  if (error) S.toast('Check stopped. ' + error.message, { type: 'error' });
  else S.toast(`${controller.signal.aborted ? 'Stopped. ' : ''}Checked ${done} of ${total} · ${issues} to review`);
}

export async function archiveLink(l) {
  if (!l || archiving.get()[l.key]) return;
  if (!navigator.onLine) return S.toast('Reconnect to archive this page.', { type: 'error' });
  archiving.set({ [l.key]: true });
  try {
    const page = await pageRequest(l.url, 'archive');
    const blob = new Blob([page.text], { type: 'text/plain;charset=utf-8' });
    const ref = await S.addFile(blob, domain(l.url) + '.txt');
    const archive = { ...ref, at: Date.now(), finalUrl: page.finalUrl };
    let saved = false;
    S.transact(() => {
      for (const r of l.locations) if (updateLink(r, l.url, { archive, keywords: page.keywords })) saved = true;
    });
    if (!saved) {
      await S.deleteLocalBlobs([ref.id]);
      throw Error('The link was removed or changed.');
    }
    await S.flush();
    S.toast('Offline copy saved', { type: 'success', action: { label: 'Read', onClick: () => readArchive(l, archive) } });
    return true;
  } catch (e) {
    S.toast('Could not archive. ' + e.message, { type: 'error', ms: 7500 });
    return false;
  } finally {
    archiving.set({ [l.key]: false });
  }
}

export function askArchive(l) {
  S.openModal('confirm', {
    title: l.archive ? 'Replace this offline copy?' : 'Archive this page?',
    text: `Save a readable text copy of ${l.url} on this device? It will sync with your files when signed in. Images and interactive content are omitted.`,
    confirm: l.archive ? 'Replace copy' : 'Save offline',
    onConfirm: () => archiveLink(l),
  });
}

export function offerArchive(id, urls) {
  const r = S.live(id);
  if (!r) return;
  const links = libraryLinks([r]).filter(l => !urls || urls.includes(l.url));
  if (links.length === 1) S.toast('Save an offline copy of ' + domain(links[0].url) + '?', {
    ms: 7500, action: { label: 'Archive…', onClick: () => askArchive(links[0]) },
  });
  else if (links.length > 1) S.toast('Save offline copies of these links?', {
    ms: 7500, action: { label: 'Choose…', onClick: () => S.openModal('archiveChoices', { links }) },
  });
}

export function readArchive(l, archive = l.archive) {
  S.openModal('reader', { title: l.title || domain(l.url), url: l.url, archive, source: l.r.id });
}
