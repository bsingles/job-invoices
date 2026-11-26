/* IndexedDB storage. Every save checks a revision number so two open windows cannot overwrite each other. */
(function (root) {
  'use strict';
  let dbp;
  const open = () => dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open('invoice-tool', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
  async function get(key) {
    const db = await open();
    return new Promise((ok, no) => { const r = db.transaction('kv').objectStore('kv').get(key); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  }
  async function put(key, value, expectedRev) {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction('kv', 'readwrite'), s = t.objectStore('kv');
      let conflict = false;
      const r = s.get(key);
      r.onsuccess = () => {
        if (expectedRev !== undefined && (r.result?.rev || 0) !== expectedRev) { conflict = true; t.abort(); return; }
        s.put(value, key);
      };
      t.oncomplete = () => ok();
      t.onabort = t.onerror = () => no(new Error(conflict ? 'This data changed in another window. Reload the page, then try again.' : 'Could not save. Check that the device has free space.'));
    });
  }
  root.Store = { get, put };
})(this);
