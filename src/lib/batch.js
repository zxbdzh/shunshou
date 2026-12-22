// 每条分类结果单独交给管理页存档，关闭后从上次完成的位置继续。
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
      cover: item.cover || '',
      title: item.title || '',
      fromFolderId: folderId,
      candidates: [],
      suggestion: null,
      target: null,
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
        row.candidates = suggestions;
        const top = suggestions[0];
        if (!top) {
          row.unmatched = true;
          row.error = '没有合适的收藏夹';
        } else if (options.folderId != null && String(top.folderId) === String(options.folderId)) {
          // 建议留在原夹时不用移动，避免 add/del 同一个收藏夹
          row.kept = true;
          row.error = '已经在这个收藏夹';
        } else {
          row.suggestion = top;
          row.target = { folderId: top.folderId, folderTitle: top.folderTitle };
          row.selected = Boolean(row.aid) && top.confidence >= (options.threshold ?? 0.8);
        }
      } catch (error) {
        row.error = error.message || '分类失败';
      }
      rows.push(row);
      if (onProgress) await onProgress({ done: i + 1, total: items.length, row });
    }
    return rows;
  }


  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.batch = { toVideo, buildReport };
})();
