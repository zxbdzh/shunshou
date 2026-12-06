// 操作历史：每次收藏/移动/新建都记一条，供管理页展示和撤销。
(function () {
  const KEY = 'baf_history';
  const LIMIT = 200; // 只保留最近 200 条，够撤销用，也避免存储无限增长

  function read() {
    return new Promise(resolve => {
      chrome.storage.local.get(KEY, data => resolve(data[KEY] || []));
    });
  }

  function write(list) {
    return new Promise(resolve => {
      chrome.storage.local.set({ [KEY]: list }, () => resolve(list));
    });
  }

  function add(entry) {
    return read().then(list => {
      const item = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        at: Date.now(),
        undone: false,
        ...entry
      };
      const next = list.concat([item]).slice(-LIMIT);
      return write(next).then(() => item);
    });
  }

  function list() {
    return read();
  }

  function markUndone(id) {
    return read().then(items => write(items.map(item => (item.id === id ? { ...item, undone: true } : item))));
  }

  // 只有拿到 aid 和目标收藏夹的收藏记录才能精确回退；其它类型暂时不支持撤销。
  function canUndo(item) {
    return Boolean(item && !item.undone && item.type === 'favorite' && item.aid && item.folderId);
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.history = { KEY, add, list, markUndone, canUndo };
})();
