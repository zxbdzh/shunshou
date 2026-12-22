// 视频页的一次 AI 收藏。推荐阶段只读，所有写入都交给 videoSave 在提交前最后核对。
(function () {
  async function recommend({ video, folders, settings, active, steps }) {
    const preferences = await BAF.storage.getPreferences();
    const { protocol, baseUrl, model, apiKey, webSearchTool } = settings;
    async function classify(searchLines = '', webSearch = false) {
      if (!active()) return null;
      const response = await chrome.runtime.sendMessage({
        type: 'baf:classify', config: { protocol, baseUrl, model, apiKey, webSearchTool }, webSearch,
        system: BAF.classify.system(), user: BAF.classify.buildPrompt(video, folders, preferences, searchLines)
      });
      if (!response?.ok || !BAF.classify.extractJson(response.text)) throw new Error('没有收到可用的建议');
      return BAF.classify.parsePlan(response.text, folders);
    }

    const first = await classify();
    if (!active() || !first) return null;
    const provider = settings.webProvider;
    const best = first.suggestions[0];
    if (!provider || provider === 'off' || (best && best.confidence >= settings.searchSkipThreshold)) return first;

    // 第二次判断是补充。搜索超时、没有结果或服务商不支持时保留第一次的建议。
    try {
      let lines = '';
      if (provider !== 'native') {
        const key = provider === 'tavily' ? settings.webTavilyKey : settings.webAnysearchKey;
        if (!key) return first;
        const result = await chrome.runtime.sendMessage({
          type: 'baf:search', provider, apiKey: key, query: BAF.websearch.buildQuery(video)
        });
        if (!result?.ok || !result.results?.length) return first;
        lines = BAF.websearch.toPromptLines(result.results);
      }
      const next = await classify(lines, provider === 'native');
      if (next && (next.suggestions.length || next.newFolder)) {
        steps.push(lines ? '参考了网页搜索结果' : '请 AI 服务补充判断');
        return next;
      }
    } catch {
      steps.push('未能获取更多信息，使用第一次建议');
    }
    return first;
  }

  async function readLocations(resolveAid, active) {
    const aid = await resolveAid();
    if (!active()) return;
    if (!aid) throw new Error('没能识别这条视频，请刷新后重试。');
    const nav = await BAF.api.getNav();
    if (!active()) return;
    if (!nav?.isLogin || !nav.mid) throw Object.assign(new Error('请先登录 B 站。'), { code: -101 });
    const mid = nav.mid;
    const folders = await BAF.api.listFolders(mid, aid);
    if (!active()) return;
    if (!Array.isArray(folders) || folders.some(f => !f?.id || typeof f.title !== 'string' || ![0, 1].includes(f.fav_state))) {
      throw new Error('没能读到完整的收藏状态，请稍后重试。');
    }
    const originals = folders.filter(f => f.fav_state === 1);
    return { mid, aid, folders, originals };
  }
  async function run({ triple, active, show, close, finish, choose, resolveAid, fetchComments, video }) {
    const settings = await BAF.storage.getSettings();
    if (!active()) return;
    if (triple && settings.nativeFavorite !== 'on') return close();
    if (!settings.baseUrl || !settings.model) {
      if (triple) return close();
      show().error('先设置你的 AI 服务。还没选好？可以先试试示例，不会改动收藏。', [
        { label: '去体验或设置', primary: true, onClick: () => {
          chrome.runtime.sendMessage({ type: 'baf:open-options' });
          close();
        } }
      ]);
      return;
    }
    const current = await readLocations(resolveAid, active);
    if (!active() || !current) return;
    const { mid, aid, folders, originals } = current;
    // 旧收藏不能证明这次三连成功。只处理同一账号、同一视频刚新增的收藏位置。
    if (triple && (String(mid) !== String(triple.mid) || String(aid) !== String(triple.aid) ||
        !originals.some(f => !triple.originals.some(old => String(old.id) === String(f.id))))) return close();

    const steps = ['参考了视频信息和你的收藏夹'];
    const pause = () => choose(settings.pauseOnFullscreenChoice !== false);
    let plan;
    let saving = false;

    async function save(target, mode, from) {
      if (saving || !active()) return;
      saving = true;
      const panel = show();
      panel.progress('正在核对收藏位置…');
      let creating = !target.folderId;
      let result;
      try {
        result = await BAF.videoSave.save({
          mid, aid, videoTitle: video.title, target, mode, from, active,
          onSubmit() {
            panel.progress(creating ? '已提交新建请求，关闭后不再收藏，可能留下空夹。' :
              '已提交给 B 站，正在核对。关闭提示不会取消这次操作。', true);
            creating = false;
          }
        });
      } catch {
        result = { state: 'unknown', reason: '还无法确认结果，请先到 B 站核对收藏。' };
      }
      if (result.state === 'done') {
        const suggested = plan?.suggestions[0];
        if (!suggested || String(suggested.folderId) !== String(target.folderId)) {
          // 收藏已经生效，记不下偏好也不能把成功改成失败。
          BAF.preferences.recordCorrection({ video, folder: result.entry || target, suggested }).catch(() => {});
        }
      }
      if (!active()) return;
      if (result.state !== 'done') {
        panel.error(result.reason || '还没确认结果，请先到 B 站核对收藏。');
        return;
      }
      finish();
      const verb = mode === 'move' ? '已移动到' : '已收藏到';
      const undo = result.entry ? () => BAF.videoSave.undo(result.entry) : null;
      panel.success(verb + '「' + result.folderTitle + '」' + (undo ? '' : '。历史未保存，请到 B 站管理。'), undo);
    }

    function select(target, back) {
      if (!active() || saving) return;
      if (originals.some(f => String(f.id) === String(target.folderId))) return;
      if (!originals.length) return save(target, 'add');
      show().chooseMode(target, originals, (mode, from) => save(target, mode, from), back);
    }

    function pick(options = {}) {
      if (!active()) return;
      show().picker({ folders, onPick: pause, select: target => {
        pause();
        select(target, () => pick(options));
      }, ...options });
    }

    function cards() {
      if (!active()) return;
      pause();
      show().recommend({
        suggestions: plan.suggestions, steps, folders,
        select: target => select(target, cards), more: () => pick({ back: cards })
      });
    }

    async function suggest() {
      if (!active()) return;
      if (!triple) {
        finish();
        show().progress('AI 正在帮你挑收藏夹…');
      }
      try {
        plan = await recommend({ video, folders, settings, active, steps });
      } catch {
        if (!active()) return;
        if (triple) return close();
        return pick({ hint: 'AI 暂时用不了。可以自己选，也可以重试。', retry: suggest });
      }
      if (!active() || !plan) return;
      const top = plan.suggestions[0];
      const alreadySaved = top && originals.some(f => String(f.id) === String(top.folderId));
      if (triple) {
        if (!top || alreadySaved) return close();
        show().reminder(top.folderTitle, () => {
          if (!active()) return;
          pause();
          select(top, cards);
        });
        return;
      }
      if (!top) {
        const suggestion = settings.allowNewFolder === false ? null : plan.newFolder;
        pause();
        return pick({ suggestion, hint: suggestion ? '' : 'AI 没找到合适的收藏夹，请自己选一个。', retry: suggest });
      }
      if (!originals.length && !BAF.decision.needsConfirm(top, settings)) return save(top, 'add');
      if (alreadySaved) {
        return show().error('已收藏到「' + top.folderTitle + '」，其他收藏位置没有变化。', [
          { label: '换个收藏夹', onClick: () => { pause(); pick(); } }
        ]);
      }
      cards();
    }

    if (settings.captureComments) {
      video.comments = await fetchComments(aid);
      if (video.comments) steps.push('参考了评论');
    }
    return suggest();
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.videoFlow = { run, readLocations };
})();
