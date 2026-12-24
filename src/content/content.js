// 与原收藏入口并列。在播放器全屏时，同一个按钮随控制栏显示。
(function () {
  let current = null;
  let entry;
  let scheduled = false;
  let generation = 0;

  function videoKey() {
    return location.pathname + '?p=' + (new URLSearchParams(location.search).get('p') || '1');
  }

  function findFavButton() {
    const direct = document.querySelector('.video-fav');
    if (direct?.getClientRects().length) return direct;
    return [...document.querySelectorAll('.video-toolbar-left-item, .toolbar-left-item-wrap, .favorite-entry, button')]
      .find(el => !el.closest('.baf-panel, .baf-entry') && /^收藏[\d.万]*$/.test(el.textContent.replace(/\s+/g, '')) &&
        el.getClientRects().length);
  }

  function getVideoInfo() {
    const title =
      document.querySelector('h1.video-title')?.textContent.trim() ||
      document.title.replace(/_.*$/, '');
    const desc = document.querySelector('.desc-info-text')?.textContent.trim() || '';
    const tags = [...document.querySelectorAll('.tag-panel .tag, .video-tag')]
      .map(t => t.textContent.trim())
      .filter(Boolean)
      .slice(0, 10);
    const upName = document.querySelector('.up-name, .up-detail-name')?.textContent.trim() || '';
    const zone = document.querySelector('.video-info-detail .first-line a')?.textContent.trim() || '';
    return { title, desc, tags, upName, zone };
  }

  async function resolveAid() {
    const av = location.pathname.match(/\/video\/av(\d+)/i);
    if (av) return av[1];
    const bvid = location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1];
    if (!bvid) return null;
    // 切换视频时页面保留的初始 aid 可能属于上一条，必须以当前地址为准。
    const res = await fetch(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
      { credentials: 'include', signal: AbortSignal.timeout(15000) }
    );
    const json = await res.json();
    return json.code === 0 ? json.data?.aid : null;
  }

  // 评论只用来辅助判断，抓不到不影响分类。
  async function fetchComments(aid) {
    try {
      const res = await fetch(
        `https://api.bilibili.com/x/v2/reply?type=1&oid=${aid}&sort=2&ps=8&pn=1`,
        { credentials: 'include', signal: AbortSignal.timeout(8000) }
      );
      const json = await res.json();
      if (json.code !== 0) return '';
      return BAF.prompts.summarizeComments(json.data?.replies);
    } catch {
      return '';
    }
  }

  function start(triple = false) {
    if (!entry?.isConnected || (triple && current)) return;
    if (current) {
      const visible = current.visible();
      current.close();
      if (visible) return;
    }
    const key = videoKey();
    const run = ++generation;
    const initial = BAF.player.media(BAF.player.stage() || document.querySelector('#bilibili-player, .bpx-player-container'));
    const sameVideo = () => videoKey() === key && (!initial || initial.isConnected);
    let panel;
    let resume;
    let choosing = false;
    let paused = false;
    const active = () => generation === run && sameVideo();
    function finish() {
      choosing = false;
      paused = false;
      resume?.();
      resume = null;
    }
    function close() {
      if (generation !== run) return;
      generation++;
      current = null;
      entry.setAttribute('aria-expanded', 'false');
      finish();
      panel?.close();
    }
    function pause() {
      const stage = BAF.player.stage();
      if (!choosing || !stage || paused || !active()) return;
      paused = true;
      resume = BAF.player.pauseForChoice(BAF.player.media(stage), sameVideo);
    }
    function show() {
      if (!panel && active()) {
        panel = BAF.panel.open(entry, { onClose: close, focus: !triple });
        entry.setAttribute('aria-expanded', 'true');
      }
      return panel;
    }
    current = {
      visible: () => !!panel,
      close,
      refresh() {
        if (!active()) return close();
        panel?.place(entry);
        pause();
      }
    };
    if (!triple) show().progress('正在读取你的收藏夹…');
    BAF.videoFlow.run({
      triple, active, show, close, finish, resolveAid, fetchComments, video: getVideoInfo(),
      choose(enabled) { choosing = enabled; pause(); }
    }).catch(error => {
      if (!active()) return;
      if (triple && !panel) return close();
      const login = error.code === -101;
      const retry = { label: '重试', onClick: () => { close(); start(); } };
      show().error(login ? '请先登录 B 站，再回来重试。' : (error.message || '暂时无法读取收藏夹。'), login ? [
        { label: '去登录', primary: true, onClick: () => window.open('https://passport.bilibili.com/login', '_blank', 'noopener') }, retry
      ] : [retry]);
    });
  }

  const ICON =
    '<svg viewBox="3.5 3 18 18" width="16" height="16" fill="currentColor" stroke="none" aria-hidden="true">' +
    '<path d="M11 3.5l1.6 4.2 4.2 1.6-4.2 1.6L11 15l-1.6-4.1L5.2 9.3l4.2-1.6L11 3.5z"/>' +
    '<path d="M17.8 14.5l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9.9-2.2z"/>' +
    '</svg>';

  function createEntry() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'baf-entry';
    btn.innerHTML = ICON + '<span>AI 收藏</span>';
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    for (const name of ['mousedown', 'keydown', 'keyup', 'dblclick']) {
      btn.addEventListener(name, e => e.stopPropagation());
    }
    btn.addEventListener('click', event => {
      event.stopPropagation();
      event.preventDefault();
      start();
    });
    return btn;
  }

  // B 站的收藏数在定宽控件里。按文字末尾计算留白，不改原按钮的尺寸和点击事件。
  let favLabel;
  function alignEntry() {
    if (!favLabel) return;
    const anchor = entry.previousElementSibling;
    if (!anchor?.contains(favLabel)) return;
    // 有些布局已用 gap 排好整行，只补偿收藏项自己的留白。
    const gap = parseFloat(getComputedStyle(anchor.parentElement).columnGap) ? 0 : 26;
    const label = favLabel.getBoundingClientRect();
    const tail = label.width ? anchor.getBoundingClientRect().right - label.right : 0;
    const left = gap - tail - parseFloat(getComputedStyle(anchor).marginRight);
    entry.style.margin = `0 ${gap}px 0 ${left}px`;
    current?.refresh();
  }
  const spacing = new ResizeObserver(alignEntry);
  window.addEventListener('resize', alignEntry);

  function ensureEntry() {
    scheduled = false;
    // B 站接管服务端生成的工具栏前插入兄弟节点，会让原生收藏等控件初始化失败。
    if (document.querySelector('#app[data-server-rendered]')) return;
    const stage = BAF.player.stage();
    const controls = BAF.player.controls(stage);
    const fav = !stage && findFavButton();
    const anchor = fav && (fav.closest('.toolbar-left-item-wrap') || fav);
    const label = fav ? fav.querySelector('.video-fav-info') || fav : null;
    if (label !== favLabel) {
      spacing.disconnect();
      favLabel = label;
      entry?.style.removeProperty('margin');
      if (label) {
        spacing.observe(label);
        spacing.observe(anchor);
      }
    }
    if (!controls && !fav) {
      entry?.remove();
      current?.refresh();
      return;
    }
    if (!entry) entry = createEntry();
    entry.toggleAttribute('data-player', !!stage);
    if (controls) {
      if (entry.parentElement !== controls) controls.prepend(entry);
    } else {
      // 收藏星的外层也可能监听点击，插件按钮放在整个控件旁边。
      if (anchor.nextElementSibling !== entry) anchor.after(entry);
    }
    current?.refresh();
  }

  function scheduleEnsure() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(ensureEntry, 150);
  }

  // 短按不读账号。长按过程中记下原收藏位置，松开后由视频流程核对新增位置。
  let hold;
  document.addEventListener('mousedown', event => {
    hold = null;
    const like = event.target.closest?.('.video-like, .bpx-player-ctrl-like, .bpx-player-top-like');
    if (!like || event.button !== 0 || current) return;
    const press = { at: Date.now(), key: videoKey(), run: generation, like };
    hold = press;
    const active = () => hold === press && press.key === videoKey() && press.run === generation;
    setTimeout(async () => {
      if (!active()) return;
      try {
        const settings = await BAF.storage.getSettings();
        if (!active() || settings.nativeFavorite !== 'on' || !settings.baseUrl || !settings.model) return;
        press.before = await BAF.videoFlow.readLocations(resolveAid, active);
      } catch {
        // 无法确认三连之前的收藏状态时不打扰用户。
      }
    }, 400);
  }, true);
  document.addEventListener('mouseup', event => {
    const press = hold;
    hold = null;
    if (!press?.before || event.button !== 0 || !press.like.contains(event.target) || Date.now() - press.at < 1500) return;
    setTimeout(() => {
      if (press.key === videoKey() && press.run === generation) start(press.before);
    }, 1800);
  }, true);

  window.addEventListener('pagehide', () => { hold = null; current?.close(); });
  window.addEventListener('popstate', ensureEntry);
  document.addEventListener('fullscreenchange', ensureEntry);
  const observer = new MutationObserver(changes => {
    if (changes.some(c => c.type === 'childList' || c.attributeName === 'data-screen' ||
        c.attributeName === 'data-server-rendered' || c.target.id === 'bilibili-player')) {
      scheduleEnsure();
    }
  });
  observer.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['data-screen', 'class', 'data-server-rendered']
  });
  ensureEntry();
})();
