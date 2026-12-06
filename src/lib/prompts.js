// 提示词模板集中在这里，便于单独调整和测试。
(function () {
  const SYSTEM = [
    '你是 B 站视频收藏助手。根据视频信息和用户已有收藏夹，给出最多 3 个候选收藏夹。',
    '只返回一个 JSON 对象，不要解释，不要代码块。格式：',
    '{"suggestions":[{"folder":"收藏夹名称","confidence":0.0,"reason":"一句话理由"}],"newFolder":{"title":"新收藏夹名称","reason":"为什么现有收藏夹都不合适"}}',
    '按合适程度从高到低排列；folder 必须来自给出的收藏夹名称。',
    '如果参考了「历史偏好」，在 reason 里说明这一点。',
    '只有现有收藏夹明显都不合适时，才把 suggestions 留空并给出 newFolder；否则 newFolder 为 null。'
  ].join('\n');

  function buildClassifyPrompt(video, folders, preferences = [], searchLines = '') {
    const folderLines = folders
      .map(f => `- ${f.title}（${f.media_count || 0} 个视频）`)
      .join('\n');
    const prefLines = globalThis.BAF?.preferences
      ? BAF.preferences.toPromptLines(preferences, 8).join('\n')
      : preferences
          .slice(-20)
          .map(p => `- ${p.videoTitle || '视频'} 曾被改到「${p.folderTitle}」`)
          .join('\n');

    return [
      `视频标题：${video.title || ''}`,
      `UP 主：${video.upName || ''}`,
      `分区：${video.zone || ''}`,
      `标签：${(video.tags || []).join('、')}`,
      `简介：${(video.desc || '').slice(0, 300)}`,
      video.comments ? `评论摘要：${video.comments}` : '',
      '',
      '我的收藏夹：',
      folderLines || '（还没有收藏夹）',
      prefLines ? `\n我的历史偏好：\n${prefLines}` : '',
      // 联网结果只作参考：搜索摘要可能不准，不能压过标题和标签的直接证据
      searchLines ? `\n联网搜索结果（仅供参考，可能有噪声）：\n${searchLines}` : '',
      '',
      '请给出建议。'
    ]
      .filter(Boolean)
      .join('\n');
  }

  // 评论只取前几条短文本，避免把整页评论塞进提示词。
  function summarizeComments(replies, limit = 5, maxLen = 80) {
    return (replies || [])
      .map(r => (r.content && r.content.message || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, limit)
      .map(text => text.slice(0, maxLen))
      .join(' / ');
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.prompts = { SYSTEM, buildClassifyPrompt, summarizeComments };
})();
