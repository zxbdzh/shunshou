// BAF.videoSave.save({mid, aid, videoTitle, target, from, mode, active, onSubmit})：成功返回 {state: 'done', entry, folderTitle}，其他返回 {state, reason}；undo(entry) 委托 BAF.transfer.undo。
(function () {
  const CANCELLED = {};
  const RESULT_STATES = new Set(['exists', 'changed', 'cancelled', 'unknown', 'failed']);

  function isId(value) {
    return typeof value === 'string'
      ? /^[1-9][0-9]*$/.test(value)
      : Number.isSafeInteger(value) && value > 0;
  }

  function reply(state, reason) {
    return reason ? { state, reason } : { state };
  }

  function activeNow(active) {
    try {
      return active() === true;
    } catch {
      return false;
    }
  }

  function beforeSubmit(active, onSubmit, tracker) {
    return () => {
      // bili-api 调用此同步钩子时已完成内部 getNav；这里到 fetch 之间没有 await。
      if (!activeNow(active)) throw CANCELLED;
      const returned = onSubmit();
      if (returned && typeof returned.then === 'function') {
        throw new Error('onSubmit 必须同步完成。');
      }
      tracker.submitted = true;
    };
  }

  function preSubmitError(error) {
    if (error === CANCELLED) return reply('cancelled', '面板已关闭或视频已切换，没有发送这次写入。');
    if (error?.code === -101) return reply('changed', 'B 站账号已变化，请切回原账号后重新确认。');
    return reply('failed', error?.message || '写入前核验失败，没有发送操作。');
  }

  function statesOf(folders) {
    if (!Array.isArray(folders)) return null;
    const states = new Map();
    for (const folder of folders) {
      if (!isId(folder?.id) || typeof folder.title !== 'string' || ![0, 1].includes(folder.fav_state)) return null;
      const id = String(folder.id);
      if (states.has(id)) return null;
      states.set(id, folder.fav_state);
    }
    return states;
  }

  async function snapshot(mid, aid) {
    let nav;
    try {
      nav = await BAF.api.getNav();
    } catch (error) {
      return error?.code === -101
        ? reply('changed', '请先登录原 B 站账号。')
        : reply('unknown', '读取 B 站账号失败，无法确认收藏关系。');
    }
    if (nav?.isLogin === false) return reply('changed', '请先登录原 B 站账号。');
    if (!isId(nav?.mid) || (nav.isLogin !== undefined && nav.isLogin !== true)) {
      return reply('unknown', '无法确认当前 B 站账号。');
    }
    if (String(nav.mid) !== String(mid)) return reply('changed', '当前 B 站账号与操作时不一致，请切回原账号。');

    let folders;
    try {
      folders = await BAF.api.listFolders(nav.mid, aid);
    } catch {
      return reply('unknown', '读取收藏夹失败，无法确认收藏关系。');
    }
    const states = statesOf(folders);
    if (!states) return reply('unknown', 'B 站没有返回完整的收藏夹状态，无法安全确认收藏关系。');
    return { state: 'ready', folders, states };
  }

  function resolveTarget(target, folders) {
    if (target.folderId !== undefined && target.folderId !== null) {
      const matches = folders.filter(folder => String(folder.id) === String(target.folderId));
      if (matches.length !== 1) return reply('changed', '目标收藏夹已不存在或不唯一，请重新选择。');
      if (matches[0].title !== target.folderTitle) {
        return reply('changed', '目标收藏夹名称已变化，请重新确认。');
      }
      return { state: 'ready', folder: matches[0] };
    }

    // 用户同意的是新私密夹。等待期间冒出的同名夹可能公开，必须回到列表明确点选。
    if (folders.some(folder => folder.title.trim() === target.folderTitle.trim())) {
      return reply('changed', '已经有同名收藏夹，请重新打开列表，选中要用的收藏夹。');
    }
    return { state: 'new' };
  }

  function checkRelations(folders, targetFolder, mode, from) {
    let sourceFolder = null;
    if (mode === 'move') {
      const sources = folders.filter(folder => String(folder.id) === String(from.id));
      if (sources.length !== 1 || sources[0].title !== from.title || sources[0].fav_state !== 1) {
        return { state: 'changed', reason: '选中的原收藏位置已变化，请重新确认移动。' };
      }
      sourceFolder = sources[0];
    }

    if (targetFolder?.fav_state === 1) {
      return { state: 'exists', reason: '目标收藏夹已经有这个视频，没有重复写入或移出原收藏。' };
    }
    if (mode === 'add' && folders.some(folder => folder.fav_state === 1)) {
      return { state: 'exists', reason: '视频已经收藏过；请明确选择再存一份或移动。' };
    }
    return { state: 'ready', sourceFolder };
  }

  function matches(states, wanted) {
    for (const [id, value] of wanted) {
      if (states.get(id) !== value) return false;
    }
    for (const [id, value] of states) {
      if (!wanted.has(id) && value === 1) return false;
    }
    return true;
  }

  function definiteRejection(error) {
    // 浏览器超时异常也带正数 code，只有接口返回的正数业务码能判为拒绝。
    return Number.isInteger(error?.code) && (error.code < -1 || (error.name === 'BiliError' && error.code > 0));
  }

  async function save(input) {
    const { mid, aid, videoTitle, target, from, mode, active, onSubmit } = input || {};
    if (!isId(mid) || !isId(aid) || !target || typeof target.folderTitle !== 'string' ||
        !target.folderTitle.trim() || (target.folderId == null && target.folderTitle.length > 30) ||
        !['add', 'copy', 'move'].includes(mode) ||
        typeof active !== 'function' || typeof onSubmit !== 'function' ||
        (target.folderId != null && !isId(target.folderId)) ||
        (mode === 'move' && (!isId(from?.id) || typeof from.title !== 'string' || !from.title))) {
      return reply('changed', '操作信息无效，请重新选择视频和收藏夹。');
    }
    if (!activeNow(active)) return reply('cancelled', '面板已关闭或视频已切换，没有发送写入。');

    let current = await snapshot(mid, aid);
    if (current.state !== 'ready') return current;
    const resolved = resolveTarget(target, current.folders);
    if (resolved.state !== 'ready' && resolved.state !== 'new') return resolved;
    let targetFolder = resolved.folder || null;
    let relation = checkRelations(current.folders, targetFolder, mode, from);
    if (relation.state !== 'ready') return relation;

    if (!targetFolder) {
      const tracker = { submitted: false };
      let createError = null;
      let created;
      try {
        created = await BAF.api.createFolder({
          mid,
          title: target.folderTitle,
          privacy: 1,
          beforeSubmit: beforeSubmit(active, onSubmit, tracker)
        });
      } catch (error) {
        createError = error;
      }
      if (!tracker.submitted) {
        return createError
          ? preSubmitError(createError)
          : reply('failed', '收藏夹接口未执行提交保护，未发送创建请求。');
      }

      current = await snapshot(mid, aid);
      if (current.state !== 'ready') return current;
      const matchesByName = current.folders.filter(folder => folder.title === target.folderTitle);
      if (!matchesByName.length) {
        if (createError && definiteRejection(createError)) {
          return reply('failed', createError.message || 'B 站拒绝创建收藏夹。');
        }
        return reply('unknown', '已提交创建收藏夹，但暂时无法确认结果；没有重发请求。');
      }
      if (matchesByName.length !== 1) return reply('changed', '创建后出现多个同名收藏夹，请重新选择。');
      targetFolder = matchesByName[0];
      const createdId = created && (created.id || created.info?.id);
      if (!isId(createdId)) {
        return reply('unknown', '还没确认新建的是哪个收藏夹，未继续收藏。请到 B 站核对。');
      }
      if (String(createdId) !== String(targetFolder.id)) {
        return reply('changed', '创建结果与当前同名收藏夹不一致，请到 B 站核对。');
      }
      // 创建耗时期间账号和收藏位置都可能变化，使用创建后读回的那一份列表。
      relation = checkRelations(current.folders, targetFolder, mode, from);
      if (relation.state !== 'ready') return relation;
    }

    const sourceFolder = relation.sourceFolder;
    const beforeStates = current.states;
    const tracker = { submitted: false };
    let writeError = null;
    try {
      await BAF.api.moveResource({
        mid,
        aid,
        addMediaIds: [targetFolder.id],
        delMediaIds: mode === 'move' ? [sourceFolder.id] : [],
        beforeSubmit: beforeSubmit(active, onSubmit, tracker)
      });
    } catch (error) {
      writeError = error;
    }
    if (!tracker.submitted) {
      return writeError
        ? preSubmitError(writeError)
        : reply('failed', '收藏接口未执行提交保护，未发送收藏请求。');
    }

    let after = await snapshot(mid, aid);
    // 接口成功后收藏列表可能还没同步。只在位置完全没变时补查，绝不重发写请求。
    for (const delay of [350, 1000]) {
      if (writeError || after.state !== 'ready' || !matches(after.states, beforeStates)) break;
      await new Promise(resolve => setTimeout(resolve, delay));
      after = await snapshot(mid, aid);
    }
    if (after.state !== 'ready') return after;
    const expected = new Map(beforeStates);
    expected.set(String(targetFolder.id), 1);
    if (mode === 'move') expected.set(String(sourceFolder.id), 0);
    if (matches(after.states, expected)) {
      const entryData = {
        type: mode === 'move' ? 'move' : 'favorite',
        mid,
        aid,
        videoTitle: typeof videoTitle === 'string' ? videoTitle : '',
        folderId: targetFolder.id,
        folderTitle: targetFolder.title
      };
      if (mode === 'move') {
        entryData.fromFolderId = sourceFolder.id;
        entryData.fromFolderTitle = sourceFolder.title;
      }
      if (Number.isFinite(target.confidence)) entryData.confidence = target.confidence;
      let entry = null;
      try {
        entry = await BAF.history.add(entryData);
      } catch {
        // 收藏已核实成功；历史写入失败不能把成功报告成失败。
      }
      return { state: 'done', entry: entry || null, folderTitle: targetFolder.title };
    }
    if (matches(after.states, beforeStates)) {
      if (definiteRejection(writeError)) return reply('failed', writeError.message || 'B 站拒绝了收藏操作。');
      const reason = writeError ? '没收到明确的收藏结果。' : 'B 站返回成功，但收藏位置还没变化。';
      return reply('unknown', reason + '请刷新后点原生收藏核对，未重复提交。');
    }
    return reply('changed', '提交后收藏关系与预期不一致，请到 B 站核对；没有重发操作。');
  }

  async function undo(entry) {
    if (!entry || !BAF.api || !BAF.transfer?.undo) {
      return reply('failed', '撤销信息或现有转移接口不可用。');
    }
    try {
      const result = await BAF.transfer.undo(BAF.api, entry);
      if (result?.state === 'done') return { state: 'done' };
      if (RESULT_STATES.has(result?.state)) return reply(result.state, result.reason);
      return reply('unknown', '无法确认撤销结果，请到收藏夹核对。');
    } catch (error) {
      return reply('unknown', (error?.message || '撤销结果无法确认。') + '没有自动重发操作。');
    }
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.videoSave = { save, undo };
})();
