// 一轮只处理开始时的收藏，移动后列表会重新分页，不能拿页码当续扫位置。
(function () {
  const equal = (a, b) => String(a) === String(b);
  const key = (mid, folderId) => `baf_draft:${mid}:${folderId}`;

  async function snapshot(readPage, onPage, stopped) {
    const items = new Map();
    let total;
    for (let page = 1; ; page++) {
      if (stopped()) return null;
      const data = await readPage(page);
      if (stopped()) return null;
      const before = items.size;
      total ??= data.total;
      for (const item of data.items) {
        if (!Number.isSafeInteger(item.id) || item.id <= 0 || (item.type != null && item.type !== 2)) continue;
        items.set(item.id, {
          id: item.id, title: item.title, cover: item.cover, intro: (item.intro || '').slice(0, 300),
          upper: { name: item.upper?.name }
        });
      }
      onPage(items.size, total);
      if (data.total !== total || (data.hasMore && (!data.items.length || (items.size === before && data.items.some(i => items.has(i.id)))))) {
        throw new Error('读取时收藏列表发生变化，请重新开始。');
      }
      if (!data.hasMore) return [...items.values()];
    }
  }

  function start(mid, folderId, items, threshold, size) {
    return { mid, folderId, items, threshold, size, cursor: 0, rows: [], deferred: [], groups: [], grouped: false };
  }

  // 清单只写一次，之后每条只更新进度和审阅结果。写失败必须中止，不能带着未保存的操作继续移动。
  async function save(draft, first = false) {
    const { mid, folderId, items, ...progress } = draft;
    const name = key(mid, folderId);
    const patch = { [name]: { ...progress, mid, folderId } };
    if (first) patch[name + ':items'] = items;
    await chrome.storage.local.set(patch);
  }

  async function restore(mid, folderId) {
    const name = key(mid, folderId);
    const data = await chrome.storage.local.get([name, name + ':items']);
    const draft = data[name];
    if (!draft) return null;
    if (!equal(draft.mid, mid) || !equal(draft.folderId, folderId) || !Array.isArray(data[name + ':items'])) {
      throw new Error('无法核对草稿，请检查账号和原收藏夹。');
    }
    return { ...draft, items: data[name + ':items'] };
  }

  async function discard({ mid, folderId }) {
    const name = key(mid, folderId);
    await chrome.storage.local.remove([name, name + ':items']);
  }

  function setThreshold(draft, value) {
    draft.threshold = value;
    for (const row of draft.rows) {
      if (!row.manual && !row.done && !row.unknown && !row.kept && row.target && row.suggestion) {
        row.selected = row.suggestion.confidence >= value;
      }
    }
  }

  function remaining(draft) {
    if (draft.reviewing) return [];
    const from = draft.cursor + draft.rows.length;
    return draft.items.slice(from, draft.cursor + draft.size);
  }

  const pending = row => row.selected && row.target && !row.done && !row.kept && !row.unknown;

  function advance(draft, size) {
    if (draft.rows.some(row => pending(row) || row.unknown) || remaining(draft).length || draft.pending) {
      throw new Error('请先完成本批审阅和核对。');
    }
    if (!draft.reviewing) draft.cursor += draft.rows.length;
    const waiting = draft.rows.filter(row => !row.done && !row.kept);
    draft.deferred.push(...waiting);
    draft.rows = [];
    draft.groups = [];
    draft.grouped = false;
    draft.groupError = '';
    draft.size = size;
    if (draft.cursor < draft.items.length) return 'scan';
    if (!draft.deferred.length) return 'finished';
    draft.reviewing = true;
    draft.rows = draft.deferred.splice(0, size);
    return 'review';
  }

  // 模型只返回本批序号；不允许它替用户选择目标夹、重复入组或夹带未提交的视频。
  function groupPrompt(rows) {
    return {
      system: '将题材确实相同的至少 3 条视频分成一组，为每组建议简洁的收藏夹名。不要凑数，同一序号不能重复。只返回 JSON：{"groups":[{"title":"名称","indexes":[1,2,3]}]}。没有合适分组返回空数组。',
      user: JSON.stringify(rows.map((row, i) => ({ index: i + 1, title: row.title })))
    };
  }

  function groupsFrom(text, rows, folders) {
    const groups = BAF.classify.extractJson(text)?.groups;
    if (!Array.isArray(groups)) throw new Error('未能读懂新夹建议，请手动选夹。');
    const result = [];
    const names = new Set(folders.map(f => f.title.trim()));
    const used = new Set();
    for (const group of groups) {
      const title = typeof group?.title === 'string' ? group.title.trim().slice(0, 30) : '';
      if (!title || names.has(title) || !Array.isArray(group.indexes)) continue;
      const ids = new Set();
      for (const n of group.indexes) {
        const row = Number.isInteger(n) && rows[n - 1];
        if (row?.unmatched && !used.has(row.aid)) ids.add(row.aid);
      }
      if (ids.size < 3) continue;
      ids.forEach(id => used.add(id));
      names.add(title);
      result.push({ title, ids: [...ids] });
    }
    return result;
  }

  globalThis.BAF = globalThis.BAF || {};
  BAF.organizer = { snapshot, start, save, restore, discard, setThreshold, remaining, advance, pending, groupPrompt, groupsFrom };
})();
