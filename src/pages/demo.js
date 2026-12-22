// 首装示例：只用写死的示例视频和示例收藏夹，演示一次「AI 收藏」怎么用。
// 不调用 AI、不读写收藏夹，也不改任何设置；所有状态都在页面里。
(function () {
  const VIDEO = {
    title: '只用一口平底锅，十分钟做出松软的香蕉松饼',
    up: '示例 UP 主',
    tags: '早餐 · 香蕉松饼 · 美食教程'
  };

  // 三选一：第一项是演示里最合适的那条
  const FOLDERS = [
    { title: '早餐', reason: '明早照着做，十分钟就能上桌', confidence: 0.94 },
    { title: '烘焙甜点', reason: '有松饼面糊的配比和煎制手法', confidence: 0.78 },
    { title: '快手菜', reason: '只用一口平底锅，不用开烤箱', confidence: 0.63 }
  ];

  const NOTICE = '这是本地演示，没有调用 AI，也没有改动你的收藏。';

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
    return `
      <button type="button" class="demo-cand${index === 0 ? ' best' : ''}" data-act="pick" data-i="${index}">
        <span class="demo-cand-top">
          <span class="demo-cand-title">${esc(folder.title)}</span>
        </span>
        <span class="demo-cand-reason">${esc(folder.reason)}</span>
      </button>`;
  }

  // state：intro 还没开始；pick 正在三选一；done 已模拟收藏
  function render(state, picked = -1) {
    if (state === 'pick') {
      return `
        ${videoHtml()}
        <p class="demo-step">演示中的 AI 推荐了这三个收藏夹。点一个试试。</p>
        <div class="demo-cands">${FOLDERS.map(candidateHtml).join('')}</div>
        <details class="demo-note">
          <summary>推荐详情</summary>
          ${FOLDERS.map(f => `<div>${esc(f.title)} · 把握 ${Math.round(f.confidence * 100)}%</div>`).join('')}
        </details>
        <div class="demo-actions">
          <button type="button" class="btn" data-act="skip">跳过示例</button>
        </div>`;
    }
    if (state === 'done') {
      const folder = FOLDERS[picked] || FOLDERS[0];
      return `
        ${videoHtml()}
        <p class="demo-done">✓ 已模拟收藏到「${esc(folder.title)}」</p>
        <p class="demo-note">${esc(NOTICE)}</p>
        <div class="demo-actions">
          <button type="button" class="btn primary" data-act="skip">去设置 AI 服务</button>
          <button type="button" class="btn" data-act="replay">再试一次</button>
        </div>`;
    }
    return `
      ${videoHtml()}
      <div class="demo-actions">
        <button type="button" class="btn primary" data-act="start">AI 收藏（示例）</button>
        <button type="button" class="btn" data-act="skip">跳过示例</button>
      </div>`;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.demo = { VIDEO, FOLDERS, NOTICE, render };
})();
