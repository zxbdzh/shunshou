// 视频页入口：在 B 站收藏按钮后面插入「AI 收藏」，点击后给出建议并确认收藏。
(function () {
  const BTN_ID = 'baf-ai-fav-btn'; // 兼容旧版本残留节点
  const MENU_ID = 'baf-ai-menu';
  let scheduled = false;
  let busy = false;

  // B 站原版收藏按钮在底部操作栏，类名稳定（.video-fav，title「收藏（E）」）。
  // BewlyBewly 等改版会把顶部 .favorite-entry 藏起来，所以优先用 .video-fav。
  function findFavButton() {
    const direct = document.querySelector('.video-fav');
    if (direct && direct.offsetParent !== null) return direct;

    const nodes = document.querySelectorAll(
      '.video-toolbar-left-item, .toolbar-left-item-wrap, .favorite-entry, button'
    );
    for (const el of nodes) {
      if (el.closest('#' + BTN_ID)) continue;
      const text = (el.textContent || '').replace(/\s+/g, '');
      if (/^收藏[\d.万]*$/.test(text) && el.offsetParent !== null) return el;
    }
    return null;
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

    // 页面初始状态里通常有 aid；收藏接口需要数字稿件号。
    const aid = globalThis.__INITIAL_STATE__?.aid || null;
    return { title, desc, tags, upName, zone, aid };
  }

  async function resolveAid(video) {
    if (video.aid) return video.aid;
    const bvid = location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1];
    if (!bvid) return null;
    const res = await fetch(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
      { credentials: 'include' }
    );
    const json = await res.json();
    return json.code === 0 ? json.data.aid : null;
  }

  // 评论只用来辅助判断，抓不到不影响分类。
  async function fetchComments(aid) {
    try {
      const res = await fetch(
        `https://api.bilibili.com/x/v2/reply?type=1&oid=${aid}&sort=2&ps=8&pn=1`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (json.code !== 0) return '';
      return BAF.prompts.summarizeComments(json.data?.replies);
    } catch {
      return '';
    }
  }

  async function classifyAndShow(panel) {
    panel.loading('读取你的收藏夹…');
    const settings = await BAF.storage.getSettings();
    if (!settings.baseUrl || !settings.model) {
      panel.error('先在扩展设置里填写模型接口和模型名。');
      return;
    }

    let nav;
    try {
      nav = await BAF.api.getNav();
    } catch (error) {
      // -101 是 B 站未登录的固定错误码。
      panel.error(error.code === -101 ? '请先登录 B 站账号。' : `读取账号失败：${error.message}`);
      return;
    }

    const folders = await BAF.api.listFolders(nav.mid);
    if (!folders.length) {
      panel.error('账号下还没有收藏夹，先在 B 站建一个。');
      return;
    }

    const video = getVideoInfo();
    const aid = await resolveAid(video);
    if (!aid) {
      panel.error('识别不到当前视频的编号，刷新页面再试。');
      return;
    }

    if (settings.captureComments) {
      panel.loading('读取评论…');
      video.comments = await fetchComments(aid);
    }

    const preferences = await BAF.storage.getPreferences();
    panel.loading('AI 正在判断…');
    const user = BAF.classify.buildPrompt(video, folders, preferences);
    const response = await chrome.runtime.sendMessage({
      type: 'baf:classify',
      config: settings,
      system: BAF.classify.system(),
      user
    });

    if (!response || !response.ok) {
      panel.error(`模型请求失败：${response?.error || '没有响应'}`);
      return;
    }

    const plan = BAF.classify.parsePlan(response.text, folders);
    const suggestions = plan.suggestions;

    if (!suggestions.length) {
      if (plan.newFolder) {
        // 现有收藏夹都不合适：先让用户确认名称，确认后才真正创建。
        let createdFolderId = null;
        panel.newFolderPlan(
          {
            title: plan.newFolder.title,
            reason: plan.newFolder.reason,
            note: `当前已有 ${folders.length} 个收藏夹，B 站对数量有上限`
          },
          async () => {
            // 记住已创建的 id：收藏失败重试时不能重复建同名收藏夹
            if (!createdFolderId) {
              const created = await BAF.api.createFolder({ title: plan.newFolder.title });
              // 接口可能直接返回 id，也可能包在 info 里
              createdFolderId = created && (created.id || (created.info && created.info.id));
              if (!createdFolderId) throw new Error('收藏夹创建成功但没拿到编号，请到 B 站确认');
            }
            await BAF.api.moveResource({ aid, addMediaIds: [createdFolderId] });
            await BAF.history.add({
              type: 'favorite',
              aid,
              videoTitle: video.title,
              folderId: createdFolderId,
              folderTitle: plan.newFolder.title,
              createdFolder: true
            });
            // AI 说都不合适、用户自己建了新夹，这也是明确偏好
            await BAF.preferences.recordCorrection({
              video,
              folder: { folderId: createdFolderId, folderTitle: plan.newFolder.title },
              suggested: null
            });
          }
        );
        return;
      }
      panel.error('模型没有给出可用的收藏夹建议，换个模型或稍后再试。');
      return;
    }

    const record = item =>
      BAF.history.add({
        type: 'favorite',
        aid,
        videoTitle: video.title,
        folderId: item.folderId,
        folderTitle: item.folderTitle,
        confidence: item.confidence
      });

    const top = suggestions[0];
    if (!BAF.decision.needsConfirm(top, settings)) {
      // 达到门槛且用户开了开关：跳过确认直接收藏，但一定写历史，方便撤销。
      panel.loading(`把握 ${Math.round(top.confidence * 100)}%，直接收藏到「${top.folderTitle}」…`);
      try {
        await BAF.api.moveResource({ aid, addMediaIds: [top.folderId] });
        await record(top);
        panel.loading(`已直接收藏到「${top.folderTitle}」`);
        setTimeout(() => panel.close(), 1200);
      } catch (error) {
        panel.error(`自动收藏失败：${error.message}`);
      }
      return;
    }

    panel.candidates(suggestions, async item => {
      await BAF.api.moveResource({ aid, addMediaIds: [item.folderId] });
      await record(item);
      // 用户没选 AI 的首位候选：记一笔，下次分类会更偏向这个收藏夹
      if (item.folderId !== suggestions[0].folderId) {
        await BAF.preferences.recordCorrection({ video, folder: item, suggested: suggestions[0] });
      }
    });
  }

  async function onAiFavClick(event) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    busy = true;
    // 面板贴着收藏按钮展开，二级菜单只作为入口
    const anchor = findFavButton() || event.currentTarget;
    const menu = event.currentTarget.closest('.baf-ai-menu');
    if (menu) delete menu.dataset.open;
    const panel = BAF.panel.open(anchor);
    try {
      await classifyAndShow(panel);
    } catch (error) {
      panel.error(error.message || '出错了');
    } finally {
      busy = false;
    }
  }

  // 和 B 站工具栏图标同款的实心星芒，菜单里用小尺寸
  const MENU_ICON =
    '<svg viewBox="3.5 3 18 18" width="16" height="16" fill="currentColor" stroke="none" aria-hidden="true">' +
    '<path d="M11 3.5l1.6 4.2 4.2 1.6-4.2 1.6L11 15l-1.6-4.1L5.2 9.3l4.2-1.6L11 3.5z"/>' +
    '<path d="M17.8 14.5l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9.9-2.2z"/>' +
    '</svg>';

  // hover 收藏按钮时弹出二级菜单，点击「AI 收藏」才走 AI 流程；
  // 收藏按钮本身的点击行为完全不动，保持 B 站原样。
  function ensureMenu() {
    const fav = findFavButton();
    if (!fav) return;

    // 旧版本的独立图标按钮，升级后清掉
    document.querySelector('.baf-ai-fav-wrap')?.remove();

    let menu = document.getElementById(MENU_ID);
    if (!menu) {
      menu = document.createElement('div');
      menu.id = MENU_ID;
      menu.className = 'baf-ai-menu';
      menu.setAttribute('role', 'menu');
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'baf-ai-menu-item';
      item.setAttribute('role', 'menuitem');
      item.innerHTML = `${MENU_ICON}<span>AI 收藏</span>`;
      item.addEventListener('click', onAiFavClick);
      menu.appendChild(item);
      document.body.appendChild(menu);
    }

    // SPA 切换视频会换掉按钮节点，每个新节点只绑一次
    if (fav.dataset.bafBound === '1') return;
    fav.dataset.bafBound = '1';

    let hideTimer = null;
    const show = () => {
      clearTimeout(hideTimer);
      const rect = fav.getBoundingClientRect();
      menu.style.left = `${Math.max(8, rect.left + window.scrollX)}px`;
      menu.style.top = `${rect.bottom + window.scrollY + 6}px`;
      menu.dataset.open = '';
    };
    // 离开后延迟关闭，给鼠标从按钮移到菜单的时间
    const hide = () => {
      hideTimer = setTimeout(() => {
        delete menu.dataset.open;
      }, 180);
    };
    fav.addEventListener('mouseenter', show);
    fav.addEventListener('mouseleave', hide);
    menu.addEventListener('mouseenter', show);
    menu.addEventListener('mouseleave', hide);
  }

  function scheduleEnsure() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      ensureMenu();
    }, 300);
  }

  // 撤销由全站 bridge.js 处理（任意 B 站页面都能执行），这里只保留视频页入口。

  const observer = new MutationObserver(scheduleEnsure);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scheduleEnsure();
})();
