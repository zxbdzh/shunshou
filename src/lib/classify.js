// 分类提示词与结果解析（内容脚本内运行，纯函数便于测试）。
(function () {
  const SYSTEM = [
    '你是 B 站视频收藏助手。根据视频信息和用户已有收藏夹，选出最合适的收藏夹。',
    '只返回一个 JSON 对象，不要解释，不要代码块。格式：',
    '{"folder":"收藏夹名称","confidence":0.0,"reason":"一句话理由"}',
    'folder 必须来自给出的收藏夹名称；都不合适时 folder 返回空字符串，reason 说明原因。'
  ].join('\n');

  function buildPrompt(video, folders, preferences = []) {
    const folderLines = folders
      .map(f => `- ${f.title}（${f.media_count || 0} 个视频）`)
      .join('\n');
    const prefLines = preferences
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
      '',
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

  function parseSuggestion(text, folders) {
    const obj = extractJson(text);
    if (!obj) return null;

    const name = String(obj.folder || '').trim();
    // 模型偶尔会带书名号或多余空白，按标题匹配回真实收藏夹。
    const folder = folders.find(f => f.title.trim() === name) || folders.find(f => name && f.title.includes(name));
    const confidence = Number(obj.confidence);
    if (!folder || !Number.isFinite(confidence)) return null;

    return {
      folderId: folder.id,
      folderTitle: folder.title,
      confidence: Math.max(0, Math.min(1, confidence)),
      reason: String(obj.reason || '').slice(0, 200)
    };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.classify = { SYSTEM, buildPrompt, extractJson, parseSuggestion };
})();
