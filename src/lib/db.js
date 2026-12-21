// IndexedDB: the local copy of everything, so the app works offline and without an account.
//   records: every workspace / channel / item ({id, type, data, updated_at, deleted, dirty})
//   blobs:   file contents ({id, blob, up}) where up = 0 waiting for upload, 1 uploaded, 2 kept local (too big)
//   meta:    small key/value settings (sync cursor, account owner)

let dbp = null;

function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('link-atlas', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('records', { keyPath: 'id' });
        db.createObjectStore('blobs', { keyPath: 'id' }).createIndex('up', 'up');
        db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Close other Link Atlas tabs and reload.'));
    });
  }
  return dbp;
}

function run(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req && 'result' in req ? req.result : undefined);
    t.onerror = t.onabort = () => reject(t.error || new Error('Storage error'));
  }));
}

export const idb = {
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  put: (store, value, key) => run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key))),
  putMany: (store, values) => run(store, 'readwrite', (s) => { for (const v of values) s.put(v); }),
  del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
  clear: (store) => run(store, 'readwrite', (s) => s.clear()),
  keys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
  pendingBlobs: () => run('blobs', 'readonly', (s) => s.index('up').getAllKeys(0)),
  async setUp(id, up) {
    const row = await idb.get('blobs', id);
    if (row && row.up !== up) await idb.put('blobs', { ...row, up });
  },
  async clearAll() {
    await Promise.all(['records', 'blobs', 'meta'].map((s) => idb.clear(s)));
  },
};

/** Ask the browser not to evict our data under storage pressure. */
export function persistStorage() {
  navigator.storage?.persist?.().catch(() => {});
}
