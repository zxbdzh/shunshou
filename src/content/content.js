// 视频页入口：在 B 站收藏按钮后面插入「AI 收藏」。
// B 站是 SPA，按钮动态渲染，所以用 MutationObserver 等待并去重。
(function () {
  const BTN_ID = 'baf-ai-fav-btn';
  let scheduled = false;

  // 新版/旧版视频页的收藏按钮结构不同，这里按可见文字找，避免依赖易变的 class。
  function findFavButton() {
    const nodes = document.querySelectorAll(
      '.video-toolbar-left-item, .toolbar-left-item-wrap, .video-fav, button'
    );
    for (const el of nodes) {
      if (el.closest('#' + BTN_ID)) continue;
      const text = (el.textContent || '').replace(/\s+/g, '');
      if (/^收藏[\d.万]*$/.test(text) && el.offsetParent !== null) return el;
    }
    return null;
  }

  function onAiFavClick(event) {
    event.preventDefault();
    // 真实建议面板在后续包里接入，这里先给出可见反馈。
    window.dispatchEvent(new CustomEvent('baf:open-panel'));
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;
    const fav = findFavButton();
    if (!fav) return;
    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.className = 'baf-ai-fav-btn';
    btn.textContent = 'AI 收藏';
    btn.title = '让 AI 帮你选收藏夹';
    btn.addEventListener('click', onAiFavClick);
    fav.insertAdjacentElement('afterend', btn);
  }

  function scheduleEnsure() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      ensureButton();
    }, 300);
  }

  const observer = new MutationObserver(scheduleEnsure);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scheduleEnsure();
})();
