// 只在仓库身份和公开性已核实后提取简介；详情页与原生菜单兼容路径共用。
(() => {
  const BAF = globalThis.BAF = globalThis.BAF || {};
  if (BAF.githubDetails) return;
  // README 只保留文字介绍：代码、图片和徽章不是用途数据。
  const SKIP_TEXT = new Set(['PRE', 'CODE', 'IMG', 'SVG', 'PICTURE', 'VIDEO', 'SCRIPT', 'STYLE']);

  // README 只取可见文字：跳过代码块、图片和徽章，限制在 800 字以内。
  function textOf(node) {
    if (!node || SKIP_TEXT.has(node.tagName)) return '';
    if (node.hidden || node.getAttribute?.('aria-hidden') === 'true') return '';
    // 混有行内链接的段落仍保留文字节点，不能只遍历元素子节点。
    const children = Array.from(node.childNodes || node.children || []);
    const raw = children.length ? children.map(textOf).join(' ') : node.textContent || '';
    return raw.replace(/\s+/g, ' ').trim();
  }

  function repositoryDetails(starred) {
    return {
      starred,
      about: textOf(document.querySelector('[data-testid="repo-description"]')),
      topics: [...new Set([...document.querySelectorAll('a.topic-tag')].map(textOf).filter(Boolean))],
      language: textOf(document.querySelector('[itemprop="programmingLanguage"]')),
      readme: textOf(document.querySelector('#readme article, article.markdown-body')).slice(0, 800)
    };
  }

  BAF.githubDetails = repositoryDetails;
})();
