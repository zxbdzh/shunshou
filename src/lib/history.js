// 操作历史：每次收藏/移动/新建都记一条，供管理页展示和撤销。
(function () {
  const KEY = 'baf_history';
  const LIMIT = 200; // 普通历史只保留最近 200 条，待核对的撤销不能被挤掉。

  function read() {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(KEY, data => {
        if (chrome.runtime?.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(data[KEY] || []);
      });
    });
  }

  function write(list) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set({ [KEY]: list }, () => {
        if (chrome.runtime?.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(list);
      });
    });
  }

  function add(entry) {
    return read().then(list => {
      // 写成功后页面可能在草稿落盘前关闭，恢复时不能重复记账。
      const existing = entry.id && list.find(item => item.id === entry.id);
      if (existing) return existing;
      const item = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        at: Date.now(),
        undone: false,
        ...entry
      };
      const next = list.concat(item).filter((record, i, all) => record.undoPending || i >= all.length - LIMIT);
      return write(next).then(() => item);
    });
  }

  function list() {
    return read();
  }

  function setUndoState(id, state) {
    return read().then(items => {
      const record = items.find(item => item.id === id);
      // 旧页面上的历史可能已被其他标签页挤出，不能在没有记录的情况下发起撤销。
      if (!record || (state === 'pending' && (!canUndo(record) || record.undoPending))) {
        throw new Error('操作历史已变化，请刷新后核对。');
      }
      record.undone = state === 'done';
      record.undoPending = state === 'pending';
      record.undoClosed = state === 'closed';
      return write(items);
    });
  }

  function markUndone(id) {
    return setUndoState(id, 'done');
  }

  // 收藏记录只要有 aid 和目标夹就能移出；移动记录还需要原夹才能移回去。
  function canUndo(item) {
    if (!item || item.undone || item.undoClosed || !item.aid || !item.folderId) return false;
    if (item.type === 'favorite') return true;
    if (item.type === 'move') return Boolean(item.fromFolderId);
    return false;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.history = { KEY, add, list, markUndone, setUndoState, canUndo };
})();
