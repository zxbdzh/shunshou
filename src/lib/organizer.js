// 一轮只处理开始时的收藏，移动后列表会重新分页，不能拿页码当续扫位置。
(function () {
  const equal = (a, b) => String(a) === String(b);
  const key = (mid, folderId) => `baf_draft:${mid}:${folderId}`;

  async function snapshot(readPage, onPage, stopped) {
    const items = new Map();
    const seen = new Set(); // 同 id 不同类型是两条收藏，按原始类型和 id 核对
    const pages = [];
    const identity = item => `${item?.type}:${item?.id}`;
    let total;
    const unstable = () => new Error('读取时收藏列表发生变化，请重新开始。');
    for (let page = 1; ; page++) {
      if (stopped()) return null;
      const data = await readPage(page);
      if (stopped()) return null;
      total ??= data.total;
      for (const item of data.items) {
        const raw = identity(item);
        // 跨页重复会把别的视频挤出本轮，条数却不变，只能重来。
        if (seen.has(raw)) throw unstable();
        seen.add(raw);
        if (!Number.isSafeInteger(item?.id) || item.id <= 0 || (item.type != null && item.type !== 2)) continue;
        items.set(item.id, {
          id: item.id, title: item.title, cover: item.cover, intro: (item.intro || '').slice(0, 300),
          upper: { name: item.upper?.name }
        });
      }
      pages.push({ ids: data.items.map(identity), count: items.size });
      onPage(items.size, total);
      if (data.total !== total || seen.size > total || (!data.items.length && data.hasMore)) throw unstable();
      if (!data.hasMore) break;
    }
    // 末页读到的原始条数必须刚好等于列表总数，否则这轮清单有漏项。
    if (!Number.isSafeInteger(total) || seen.size !== total) throw unstable();
    // 多页之间重排或增删相抵时条数照样对得上；返回前用同样顺序再读一遍核对原始 type:id。
    if (pages.length > 1) {
      for (const [index, { ids, count }] of pages.entries()) {
        if (stopped()) return null;
        const data = await readPage(index + 1);
        if (stopped()) return null;
        if (data.total !== total || !!data.hasMore !== (index + 1 < pages.length) ||
            data.items.length !== ids.length || data.items.some((item, i) => identity(item) !== ids[i])) throw unstable();
        onPage(count, total, true);
      }
    }
    return [...items.values()];
  }

  function start(mid, folderId, items, threshold, size) {
    return { mid, folderId, items, threshold, size, cursor: 0, completed: {}, rows: [], deferred: [], groups: [], grouped: false };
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

  // 本轮可能超过历史记录的 200 条上限。只留操作 ID 和去向，null 表示仅移出原夹。
  function summary(completed) {
    const targets = Object.values(completed);
    const moved = targets.filter(id => id != null);
    return { moved: moved.length, folders: new Set(moved.map(String)).size, removed: targets.length - moved.length };
  }

  function reconcileUndo(draft, undone) {
    let changed = false;
    for (const row of draft.rows) {
      if (row.done && undone.has(row.historyId)) {
        Object.assign(row, { done: false, selected: false, manual: true, error: '已撤销' });
        changed = true;
      }
    }
    // 撤销的条目可能已不在当前批，旧版草稿没有本轮汇总。
    for (const id of undone) {
      if (draft.completed && Object.hasOwn(draft.completed, id)) {
        delete draft.completed[id];
        changed = true;
      }
    }
    return changed;
  }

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
  BAF.organizer = { snapshot, start, save, restore, discard, setThreshold, remaining, advance, pending, summary, reconcileUndo, groupPrompt, groupsFrom };
})();
