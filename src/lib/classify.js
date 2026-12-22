// 分类结果解析：把模型输出收敛成候选列表，兼容单个对象和数组两种格式。
(function () {
  const FALLBACK_SYSTEM = [
    '你是 B 站视频收藏助手。根据视频信息和用户已有收藏夹，给出最多 3 个候选收藏夹。',
    '只返回一个 JSON 对象，不要解释，不要代码块。格式：',
    '{"suggestions":[{"folder":"收藏夹名称","confidence":0.0,"reason":"一句话理由"}],"newFolder":{"title":"新收藏夹名称","reason":"理由"}}',
    '都不合适时 suggestions 为空并给出 newFolder，否则 newFolder 为 null。',
    '如果参考了用户的历史偏好，在 reason 里说明。'
  ].join('\n');

  const prompts = () => globalThis.BAF?.prompts;

  function system() {
    return prompts()?.SYSTEM || FALLBACK_SYSTEM;
  }

  function buildPrompt(video, folders, preferences = [], searchLines = '') {
    if (prompts()) return prompts().buildClassifyPrompt(video, folders, preferences, searchLines);
    // 没有加载 prompts.js 时的最小回退，保证单独加载也能工作。
    return [
      `视频标题：${video.title || ''}`,
      `标签：${(video.tags || []).join('、')}`,
      `简介：${(video.desc || '').slice(0, 300)}`,
      '我的收藏夹：',
      folders.map(f => `- ${f.title}（${f.media_count || 0} 个视频）`).join('\n'),
      searchLines ? `联网搜索结果（仅供参考）：\n${searchLines}` : '',
      '请给出建议。'
    ]
      .filter(Boolean)
      .join('\n');
  }

  // 模型可能加代码块或前后缀，这里只取第一个 JSON 对象。
  function extractJson(text) {
    const cleaned = String(text).replace(/```json|```/g, '');
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }

  function normalize(list, folders) {
    const out = [];
    for (const item of list) {
      const name = String(item?.folder || '').trim();
      // 不能用部分名称猜测位置，自动收藏可能因此把视频放到另一个夹。
      const matched = folders.filter(f => name && f.title.trim() === name);
      const folder = matched.length === 1 ? matched[0] : null;
      const confidence = Number(item?.confidence);
      if (!folder || !Number.isFinite(confidence)) continue;
      if (out.some(o => o.folderId === folder.id)) continue; // 同一个夹子只保留最高的一条
      out.push({
        folderId: folder.id,
        folderTitle: folder.title,

        // 收藏夹里已有多少视频：候选列表上直接显示，接口本来就带，不用额外请求
        mediaCount: folder.media_count ?? null,
        confidence: Math.max(0, Math.min(1, confidence)),
        reason: String(item?.reason || '').slice(0, 200)
      });
    }
    return out.sort((a, b) => b.confidence - a.confidence).slice(0, 3);
  }

  function parseSuggestions(text, folders) {
    return parsePlan(text, folders).suggestions;
  }

  // 一次解析出候选和新建建议。已有收藏夹能用时就不采用新建，避免模型两头都给。
  function parsePlan(text, folders) {
    const obj = extractJson(text);
    if (!obj) return { suggestions: [], newFolder: null };

    const list = Array.isArray(obj.suggestions) ? obj.suggestions : obj.folder ? [obj] : [];
    const suggestions = normalize(list, folders);

    let newFolder = null;
    const raw = obj.newFolder;
    if (!suggestions.length && raw && typeof raw === 'object') {
      const title = String(raw.title || '').trim().slice(0, 30);
      // 和现有收藏夹重名时不建议新建，否则会建出两个同名夹
      const exists = folders.some(f => f.title.trim() === title);
      if (title && !exists) {
        newFolder = { title, reason: String(raw.reason || '').slice(0, 200) };
      }
    }
    return { suggestions, newFolder };
  }

  function parseSuggestion(text, folders) {
    return parseSuggestions(text, folders)[0] || null;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.classify = {
    system,
    SYSTEM: FALLBACK_SYSTEM,
    buildPrompt,
    extractJson,
    parseSuggestions,
    parseSuggestion,
    parsePlan
  };
})();
