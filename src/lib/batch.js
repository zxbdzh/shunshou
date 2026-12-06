// 批量整理：先把收藏列表逐条分类成报告，用户勾选后再限速移动。
(function () {
  const DEFAULT_INTERVAL = 800; // 两次外部请求之间的最小间隔

  // 收藏列表项只有标题、简介和 UP 主；标签、分区、评论不逐条抓，避免请求量翻倍。
  function toVideo(item) {
    return {
      title: item.title || '',
      desc: item.intro || '',
      tags: [],
      upName: (item.upper && item.upper.name) || '',
      zone: '',
      comments: ''
    };
  }

  function rowOf(item, folderId) {
    return {
      aid: item.id || null,
      bvid: item.bv_id || item.bvid || '',
      title: item.title || '',
      fromFolderId: folderId,
      suggestion: null,
      error: '',
      selected: false
    };
  }

  // items 是同一收藏夹的分页合集；classify(video) 返回候选数组（已按把握排序）。
  async function buildReport(items, classify, options = {}) {
    const { onProgress, intervalMs = DEFAULT_INTERVAL, shouldStop = () => false } = options;
    const limit = BAF.rateLimit.createLimiter(intervalMs);
    const rows = [];

    for (let i = 0; i < items.length; i++) {
      if (shouldStop()) break;
      const item = items[i];
      const row = rowOf(item, options.folderId ?? item.media_id ?? null);
      try {
        const suggestions = await limit(() => classify(toVideo(item)));
        const top = Array.isArray(suggestions) ? suggestions[0] : null;
        if (!top) {
          row.error = '模型没有给出建议';
        } else if (options.folderId != null && String(top.folderId) === String(options.folderId)) {
          // 建议留在原夹时不用移动，避免 add/del 同一个收藏夹
          row.error = '已经在这个收藏夹';
        } else {
          row.suggestion = top;
          row.selected = true; // 有建议默认勾选，用户可以取消
        }
      } catch (error) {
        row.error = error.message || '分类失败';
      }
      rows.push(row);
      if (onProgress) onProgress({ done: i + 1, total: items.length, row });
    }
    return rows;
  }

  // 只处理「已勾选 + 有建议 + 有 aid」的行；delMediaIds 用原收藏夹实现移动而非复制。
  async function runMoves(rows, move, options = {}) {
    const { onProgress, intervalMs = DEFAULT_INTERVAL, shouldStop = () => false } = options;
    const limit = BAF.rateLimit.createLimiter(intervalMs);
    const pending = rows.filter(row => row.selected && row.suggestion && row.aid);
    const results = [];

    for (let i = 0; i < pending.length; i++) {
      if (shouldStop()) break;
      const row = pending[i];
      try {
        await limit(() =>
          move({
            aid: row.aid,
            addMediaIds: [row.suggestion.folderId],
            delMediaIds: row.fromFolderId ? [row.fromFolderId] : []
          })
        );
        results.push({ ...row, ok: true, error: '' });
      } catch (error) {
        results.push({ ...row, ok: false, error: error.message || '移动失败' });
      }
      if (onProgress) onProgress({ done: i + 1, total: pending.length, row: results[results.length - 1] });
    }
    return results;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.batch = { toVideo, buildReport, runMoves };
})();
