// 视频页入口：在 B 站收藏按钮后面插入「顺手收了」，点击后给出建议并确认收藏。
(function () {
  const BTN_ID = 'baf-ai-fav-btn'; // 兼容旧版本残留节点
  const MENU_ID = 'baf-ai-menu';
  let scheduled = false;
  let busy = false;


  // 面板上的「去设置」「去登录」：内容脚本不能直接打开设置页，经后台转发。
  const openSettings = () => chrome.runtime.sendMessage({ type: 'baf:open-options' }).catch(() => {});
  const openLogin = () => window.open('https://passport.bilibili.com/login', '_blank', 'noopener');

  // 失败后的「重试」：复用同一个面板，busy 期间不重复发起。
  function retryIn(panel) {
    return () => {
      if (busy) return;
      busy = true;
      classifyAndShow(panel)
        .catch(error => panel.error(error.message || '出错了'))
        .finally(() => { busy = false; });
    };
  }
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

  // 步骤清单按设置动态生成：关掉评论、关掉联网时少几步，避免进度条空转。
  function buildSteps(settings) {
    const steps = ['读取收藏夹'];
    if (settings.captureComments) steps.push('抓评论');
    steps.push('模型初判');
    if (settings.webProvider === 'native') steps.push('联网复判');
    else if (settings.webProvider === 'tavily' || settings.webProvider === 'anysearch') {
      steps.push('联网搜索', '模型复判');
    }
    steps.push('收藏');
    return steps;
  }

  async function requestModel(config, user, webSearch = false) {
    const response = await chrome.runtime.sendMessage({
      type: 'baf:classify',
      config,
      system: BAF.classify.system(),
      user,
      webSearch
    });
    if (!response || !response.ok) throw new Error((response && response.error) || '模型没有响应');
    return response.text;
  }

  async function classifyAndShow(panel) {
    const settings = await BAF.storage.getSettings();
    const retry = retryIn(panel);
    if (!settings.baseUrl || !settings.model) {
      panel.error('先在扩展设置里填写模型接口和模型名。', [{ label: '去设置', primary: true, onClick: openSettings }]);
      return;
    }

    const steps = buildSteps(settings);
    // 用游标推进步骤：任何一步失败都停在当前步，用户能看到卡在哪
    let cursor = 0;
    const advance = note => panel.progress(steps, ++cursor, note);
    panel.progress(steps, 0, '读取你的收藏夹…');

    let nav;
    try {
      nav = await BAF.api.getNav();
    } catch (error) {
      // -101 是 B 站未登录的固定错误码。
      panel.error(
        error.code === -101 ? '请先登录 B 站账号。' : `读取账号失败：${error.message}`,
        error.code === -101
          ? [
              { label: '去登录', primary: true, onClick: openLogin },
              { label: '重试', onClick: retry }
            ]
          : [{ label: '重试', primary: true, onClick: retry }]
      );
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
      panel.error('识别不到当前视频的编号，刷新页面再试。', [{ label: '重试', primary: true, onClick: retry }]);
      return;
    }

    if (settings.captureComments) {
      advance('读取评论…');
      video.comments = await fetchComments(aid);
    }

    const preferences = await BAF.storage.getPreferences();
    advance('AI 正在判断…');
    const basePrompt = BAF.classify.buildPrompt(video, folders, preferences);
    let plan;
    try {
      plan = BAF.classify.parsePlan(await requestModel(settings, basePrompt), folders);
    } catch (error) {
      panel.error(`模型请求失败：${error.message}`, [
        { label: '重试', primary: true, onClick: retry },
        { label: '去设置', onClick: openSettings }
      ]);
      return;
    }

    // 初判够有把握就不联网，省一次调用；门槛在设置里可调
    const topConfidence = plan.suggestions[0]?.confidence ?? 0;
    const skipThreshold = Number(settings.searchSkipThreshold) || 0.85;
    const wantsSearch = settings.webProvider !== 'off' && topConfidence < skipThreshold;

    // 跳过联网时把步骤文案改掉：否则用户看到「联网复判」打勾，会以为真的查过网页
    if (!wantsSearch && settings.webProvider !== 'off') {
      const idx = steps.findIndex(s => s === '联网复判' || s === '联网搜索');
      if (idx >= 0) {
        steps[idx] = '把握够高，跳过联网';
        // 传副本才会重建步骤清单（panel 按引用判断是否换了一组步骤）
        panel.progress(steps.slice(), cursor, '把握够高，跳过联网…');
      }
    }

    if (wantsSearch && settings.webProvider === 'native') {
      advance('模型联网复核…');
      try {
        plan = BAF.classify.parsePlan(await requestModel(settings, basePrompt, true), folders);
      } catch (error) {
        // 联网失败不阻塞，但要留在面板上：否则用户看到步骤停在半路，以为卡死
        panel.progress(steps, cursor, `联网失败（${error.detail || error.message}），按本地判断…`);
      }
    } else if (wantsSearch) {
      advance('搜索网页…');
      let searchLines = '';
      let searchNote = '';
      try {
        const apiKey = settings.webProvider === 'tavily' ? settings.webTavilyKey : settings.webAnysearchKey;
        const res = await chrome.runtime.sendMessage({
          type: 'baf:search',
          provider: settings.webProvider,
          apiKey,
          query: BAF.websearch.buildQuery(video)
        });
        if (res && res.ok) {
          searchLines = BAF.websearch.toPromptLines(res.results);
          if (!searchLines) {
            // 整段查询（标题+标签+简介）偶尔会被服务端判成无效词，用标题再搜一次
            panel.progress(steps, cursor, '换个短查询再搜…');
            try {
              const retry = await chrome.runtime.sendMessage({
                type: 'baf:search',
                provider: settings.webProvider,
                apiKey,
                query: (video.title || '').slice(0, 60)
              });
              if (retry && retry.ok) searchLines = BAF.websearch.toPromptLines(retry.results);
            } catch {
              // 降级失败就按本地判断继续，不额外打断
            }
            // 请求成功但没搜到，和「请求失败」是两件事，文案要分开
            if (!searchLines) searchNote = '没有搜到相关网页';
          }
        } else {
          searchNote = (res && res.error) || '搜索服务没有响应';
        }
      } catch (error) {
        searchNote = error.message || '搜索服务没有响应';
      }
      // 把具体原因带出来，否则用户只知道「失败」，没法判断是密钥还是网络
      advance(searchLines ? '结合搜索结果复核…' : `联网失败${searchNote ? `（${searchNote}）` : ''}，按本地判断…`);
      try {
        const user = BAF.classify.buildPrompt(video, folders, preferences, searchLines);
        plan = BAF.classify.parsePlan(await requestModel(settings, user), folders);
      } catch {
        // 复判失败时保留初判结果
      }
    }

    const suggestions = plan.suggestions;
    // 结果出来：前面的步骤全部打勾，停在最后一步等用户点选
    panel.progress(steps, steps.length - 1, '');

    if (!suggestions.length) {
      // 关掉「允许新建收藏夹」时直接结束，不弹新建确认
      if (plan.newFolder && settings.allowNewFolder !== false) {
        // 现有收藏夹都不合适：先让用户确认名称，确认后才真正创建。
        let createdFolderId = null;
        panel.newFolderPlan(
          {
            title: plan.newFolder.title,
            reason: plan.newFolder.reason,
            note: `当前已有 ${folders.length} 个收藏夹，B 站对数量有上限`
          },
          {
            confirm: async () => {
              // 记住已创建的 id：收藏失败重试时不能重复建同名收藏夹
              if (!createdFolderId) {
                const created = await BAF.api.createFolder({ mid: nav.mid, title: plan.newFolder.title });
                // 接口可能直接返回 id，也可能包在 info 里
                createdFolderId = created && (created.id || (created.info && created.info.id));
                if (!createdFolderId) throw new Error('收藏夹创建成功但没拿到编号，请到 B 站确认');
              }
              await BAF.api.moveResource({ mid: nav.mid, aid, addMediaIds: [createdFolderId] });
              const entry = await BAF.history.add({
                type: 'favorite',
                mid: nav.mid,
                aid,
                videoTitle: video.title,
                folderId: createdFolderId,
                folderTitle: plan.newFolder.title,
                createdFolder: true
              });
              // AI 说都不合适、用户自己建了新夹，这也是明确偏好；写失败不影响已完成的收藏
              await BAF.preferences.recordCorrection({
                video,
                folder: { folderId: createdFolderId, folderTitle: plan.newFolder.title },
                suggested: null
              }).catch(() => {});
              return entry;
            },
            // 撤销只把视频移出新建的收藏夹，空收藏夹留着，避免误删用户后来放进去的东西
            undo: async entry => {
              await BAF.api.moveResource({ mid: nav.mid, aid, delMediaIds: [createdFolderId] });
              await BAF.history.markUndone(entry.id);
            }
          }
        );
        return;
      }
      panel.error(
        plan.newFolder
          ? `模型建议新建「${plan.newFolder.title}」，但设置里关掉了「允许新建收藏夹」。`
          : '模型没有给出可用的收藏夹建议，换个模型或稍后再试。',
        [{ label: '重试', primary: true, onClick: retry }]
      );
      return;
    }

    const record = item =>
      BAF.history.add({
        type: 'favorite',
        mid: nav.mid,
        aid,
        videoTitle: video.title,
        folderId: item.folderId,
        folderTitle: item.folderTitle,
        confidence: item.confidence
      });

    // 撤销一次收藏：把视频移出该收藏夹，并把记录标成已撤销。
    const undoFavorite = async (item, entry) => {
      await BAF.api.moveResource({ mid: nav.mid, aid, delMediaIds: [item.folderId] });
      await BAF.history.markUndone(entry.id);
    };

    const top = suggestions[0];
    if (!BAF.decision.needsConfirm(top, settings)) {
      // 达到门槛且用户开了开关：跳过确认直接收藏，但一定写历史，方便撤销。
      panel.progress(steps, steps.length - 1, `把握 ${Math.round(top.confidence * 100)}%，直接收藏到「${top.folderTitle}」…`);
      try {
        await BAF.api.moveResource({ mid: nav.mid, aid, addMediaIds: [top.folderId] });
        const entry = await record(top).catch(() => null);
        panel.success(`已直接收藏到「${top.folderTitle}」`, entry && (() => undoFavorite(top, entry)));
      } catch (error) {
        panel.error(`自动收藏失败：${error.message}`, [{ label: '重试', primary: true, onClick: retry }]);
      }
      return;
    }

    panel.candidates(suggestions, {
      confirm: async item => {
        await BAF.api.moveResource({ mid: nav.mid, aid, addMediaIds: [item.folderId] });
        // 用户没选 AI 的首位候选：记一笔，下次分类会更偏向这个收藏夹
        if (item.folderId !== suggestions[0].folderId) {
          await BAF.preferences.recordCorrection({ video, folder: item, suggested: suggestions[0] }).catch(() => {});
        }
        // 记录写失败也不影响已完成的收藏，只是这次没有撤销入口
        return record(item).catch(() => null);
      },
      undo: undoFavorite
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
    const panel = BAF.panel.open(anchor, { focus: true });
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

  // hover 收藏按钮时弹出二级菜单，点击「顺手收了」才走 AI 流程；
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
      item.innerHTML = `${MENU_ICON}<span>顺手收了</span>`;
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

  // ---------- 三连后提示改夹 ----------
  // B 站长按点赞约 1 秒出现进度环，松手（约 4 秒）直接执行三连，
  // 中间只有 SVGA 动画、没有可插入面板的位置。所以不拦截原生长按：
  // 等它收藏完成后查视频落在哪个夹，和 AI 建议不同就在收藏按钮旁提示改夹。
  const TRIPLE_HOLD_MS = 1500; // 短于这个时长不算长按
  const TRIPLE_SETTLE_MS = 1800; // 松手后 B 站才真正发收藏请求，给它发完的时间

  let tripleHoldTimer = null;
  let tripleArmed = false;
  let tripleBusy = false;

  function onTripleDown(event) {
    if (event.button !== 0) return;
    if (!event.target.closest?.('.video-like')) return;
    tripleArmed = false;
    clearTimeout(tripleHoldTimer);
    tripleHoldTimer = setTimeout(() => {
      tripleArmed = true;
    }, TRIPLE_HOLD_MS);
  }

  function onTripleUp() {
    clearTimeout(tripleHoldTimer);
    if (!tripleArmed) return;
    tripleArmed = false;
    setTimeout(() => checkTripleFavorite(), TRIPLE_SETTLE_MS);
  }

  async function checkTripleFavorite() {
    if (tripleBusy) return;
    tripleBusy = true;
    // 记下当前视频地址：判断要几秒，期间切了视频就放弃，避免给错视频改夹
    const href = location.href;
    try {
      const settings = await BAF.storage.getSettings();
      if (settings.nativeFavorite !== 'on' || !settings.baseUrl || !settings.model) return;

      const video = getVideoInfo();
      const aid = await resolveAid(video);
      if (!aid) return;

      const nav = await BAF.api.getNav();
      // 带 rid 查询时每项都有 fav_state，能直接看出视频被收进了哪个夹
      const folders = await BAF.api.listFolders(nav.mid, aid);
      const current = folders.find(f => f.fav_state === 1);
      if (!current || location.href !== href) return;

      const preferences = await BAF.storage.getPreferences();
      const prompt = BAF.classify.buildPrompt(video, folders, preferences);
      const plan = BAF.classify.parsePlan(await requestModel(settings, prompt), folders);
      const top = plan.suggestions[0];
      // 已有的目标关系不属于这次改夹，不能让随后撤销把它删掉。
      if (top && folders.some(f => f.id === top.folderId && f.fav_state === 1)) return;
      // 没建议，或建议的就是当前的夹，不用打扰
      if (!top || String(top.folderId) === String(current.id) || location.href !== href) return;

      const anchor = findFavButton();
      if (!anchor) return;
      const panel = BAF.panel.open(anchor);
      panel.suggestion(
        top,
        {
          confirm: async item => {
            // 加目标夹、从原夹移出，一步完成改夹
            await BAF.api.moveResource({
              mid: nav.mid,
              aid,
              addMediaIds: [item.folderId],
              delMediaIds: [current.id]
            });
            return BAF.history.add({
              type: 'move',
              mid: nav.mid,
              aid,
              videoTitle: video.title,
              folderId: item.folderId,
              folderTitle: item.folderTitle,
              fromFolderId: current.id,
              fromFolderTitle: current.title,
              confidence: item.confidence
            });
          },
          // 撤销改夹：加回原收藏夹、从目标夹移出
          undo: async (item, entry) => {
            await BAF.api.moveResource({ mid: nav.mid, aid, addMediaIds: [current.id], delMediaIds: [item.folderId] });
            await BAF.history.markUndone(entry.id);
          }
        },
        { from: current.title, confirm: '改到这里', ok: `已改到「${top.folderTitle}」` }
      );
    } catch (error) {
      // 顺带功能：失败只记日志，不在看视频时弹错误
      console.warn('[BAF] 三连后检查失败', error);
    } finally {
      tripleBusy = false;
    }
  }

  // 用捕获阶段挂在 document 上：B 站会重渲染按钮，绑到具体节点上会丢
  document.addEventListener('mousedown', onTripleDown, true);
  document.addEventListener('mouseup', onTripleUp, true);

  // 撤销由全站 bridge.js 处理（任意 B 站页面都能执行），这里只保留视频页入口。

  const observer = new MutationObserver(scheduleEnsure);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scheduleEnsure();
})();
