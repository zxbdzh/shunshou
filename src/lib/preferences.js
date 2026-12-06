// 偏好：用户把视频改投到哪个收藏夹，按收藏夹累计，供下一次分类参考。
(function () {
  // 把原始记录聚合成按收藏夹计数的列表，次数多的排前面。
  function aggregate(list) {
    const map = new Map();
    for (const item of list || []) {
      if (!item || !item.folderTitle) continue;
      const key = String(item.folderId || item.folderTitle);
      const entry = map.get(key) || {
        folderId: item.folderId,
        folderTitle: item.folderTitle,
        count: 0,
        samples: []
      };
      entry.count++;
      // 只留 3 个例子，够模型看出主题，又不把提示词撑大
      if (item.videoTitle && entry.samples.length < 3) entry.samples.push(item.videoTitle);
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }

  // 给提示词用：只保留最常用的几个收藏夹。
  function toPromptLines(list, limit = 5) {
    return aggregate(list)
      .slice(0, limit)
      .map(entry => {
        const samples = entry.samples.length ? `（${entry.samples.join('、')}）` : '';
        return `- 「${entry.folderTitle}」被手动改选 ${entry.count} 次${samples}`;
      });
  }

  // 用户没选 AI 的首选时记一笔；suggested 为空表示 AI 当时没有给出合适候选。
  function recordCorrection({ video, folder, suggested }) {
    return BAF.storage.savePreference({
      videoTitle: (video && video.title) || '',
      folderId: folder.folderId,
      folderTitle: folder.folderTitle,
      suggestedFolderTitle: suggested ? suggested.folderTitle : ''
    });
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.preferences = { aggregate, toPromptLines, recordCorrection };
})();
