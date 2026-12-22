// 首装示例：只用写死的示例视频和示例收藏夹，演示一次「AI 收藏」怎么用。
// 不调用 AI、不读写收藏夹，也不改任何设置；所有状态都在页面里。
(function () {
  const VIDEO = {
    title: '3 分钟学会松饼：早餐摊同款配方',
    up: '示例 UP 主',
    tags: '早餐 · 烘焙 · 松饼'
  };

  // 三选一：第一项是演示里最合适的那条
  const FOLDERS = [
    { title: '早餐', reason: '标题和标签都在讲早餐做法', confidence: 0.92 },
    { title: '烘焙甜点', reason: '也做甜点，但这条视频是早餐向', confidence: 0.55 },
    { title: '厨房好物', reason: '讲的是做法，不是器具', confidence: 0.21 }
  ];

  const NOTICE = '这是演示：没有调用 AI，也没有改动你的真实收藏夹。';

  const esc = s =>
    String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function videoHtml() {
    return `
      <div class="demo-video">
        <span class="demo-video-title">${esc(VIDEO.title)}</span>
        <span class="demo-video-meta">${esc(VIDEO.up)} · ${esc(VIDEO.tags)}</span>
      </div>`;
  }

  function candidateHtml(folder, index) {
    const pct = Math.round(folder.confidence * 100);
    return `
      <button type="button" class="demo-cand${index === 0 ? ' best' : ''}" data-act="pick" data-i="${index}">
        <span class="demo-cand-top">
          <span class="demo-cand-title">${esc(folder.title)}</span>
          ${index === 0 ? '<span class="demo-badge">最合适</span>' : ''}
          <span class="demo-cand-pct">${pct}%</span>
        </span>
        <span class="demo-cand-reason">${esc(folder.reason)}</span>
      </button>`;
  }

  // state：intro 还没开始；pick 正在三选一；done 已模拟收藏
  function render(state, picked = -1) {
    if (state === 'pick') {
      return `
        ${videoHtml()}
        <p class="demo-step">AI 从示例收藏夹里挑出了三个，请选一个：</p>
        <div class="demo-cands">${FOLDERS.map(candidateHtml).join('')}</div>
        <p class="demo-note">${esc(NOTICE)}</p>
        <div class="demo-actions">
          <button type="button" class="btn" data-act="skip">跳过示例</button>
        </div>`;
    }
    if (state === 'done') {
      const folder = FOLDERS[picked] || FOLDERS[0];
      return `
        ${videoHtml()}
        <p class="demo-done">✓ 已模拟收藏到「${esc(folder.title)}」</p>
        <p class="demo-note">${esc(NOTICE)}真实使用时，这一步会真的把视频放进你选的收藏夹。</p>
        <div class="demo-actions">
          <button type="button" class="btn" data-act="replay">重放示例</button>
          <button type="button" class="btn" data-act="skip">跳过示例</button>
        </div>`;
    }
    return `
      ${videoHtml()}
      <p class="demo-step">点下面的按钮，看一次「AI 收藏」是怎么选收藏夹的。</p>
      <div class="demo-actions">
        <button type="button" class="btn primary" data-act="start">AI 收藏（示例）</button>
        <button type="button" class="btn" data-act="skip">跳过示例</button>
      </div>`;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.demo = { VIDEO, FOLDERS, NOTICE, render };
})();
