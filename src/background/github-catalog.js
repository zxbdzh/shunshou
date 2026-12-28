// 目录只作预览，不是仓库快照。所有读改写在后台串行，清理时让进行中的旧请求失效。
(() => {
  const KEY = 'baf_github_catalogs';
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  let queue = Promise.resolve();
  let generation = 0;

  function access(change) {
    const task = queue.then(async () => {
      const stored = (await chrome.storage.local.get(KEY))[KEY];
      const catalogs = { ...stored };
      let dirty = false;
      for (const [id, entry] of Object.entries(catalogs)) {
        const age = Date.now() - entry?.at;
        if (!Number.isFinite(entry?.at) || age < 0 || age >= WEEK || !Array.isArray(entry.collections)) {
          delete catalogs[id];
          dirty = true;
        }
      }
      if (change?.(catalogs) || dirty) {
        if (Object.keys(catalogs).length) await chrome.storage.local.set({ [KEY]: catalogs });
        else await chrome.storage.local.remove(KEY);
      }
      return catalogs;
    });
    queue = task.catch(() => {});
    return task;
  }

  async function get(id) {
    if (!/^[1-9]\d*$/.test(id)) return null;
    const entry = (await access())[id];
    if (!entry || !entry.collections.every(c => typeof c?.id === 'string' && c.id && typeof c.title === 'string')) return null;
    return { at: entry.at, collections: entry.collections.map(({ id, title }) => ({ id, title })) };
  }

  function clear(id) {
    generation++;
    return access(catalogs => {
      if (id) {
        if (!Object.hasOwn(catalogs, id)) return false;
        delete catalogs[id];
      } else {
        if (!Object.keys(catalogs).length) return false;
        for (const key of Object.keys(catalogs)) delete catalogs[key];
      }
      return true;
    });
  }

  function remember(snapshot, token) {
    return access(catalogs => {
      const id = snapshot.account.id;
      if (generation !== token || !/^[1-9]\d*$/.test(id) || snapshot.complete !== true) return false;
      catalogs[id] = { at: Date.now(), collections: snapshot.collections.map(({ id, title }) => ({ id, title })) };
      return true;
    });
  }

  chrome.runtime.onStartup.addListener(() => access().catch(() => {}));
  BAF.githubCatalog = { get, remember, clear, get generation() { return generation; } };
})();
