// 单条收藏关系的读取、变更与结果核对。不接管重试或历史。
(function () {
  function isId(value) {
    return typeof value === 'string' ? /^[1-9][0-9]*$/.test(value) : Number.isSafeInteger(value) && value > 0;
  }

  async function inspect(api, op, undo = false) {
    const { mid, aid, fromFolderId, folderId, removeOnly = false } = op || {};
    if (![mid, aid, fromFolderId, folderId].every(isId) || String(fromFolderId) === String(folderId)
        || typeof removeOnly !== 'boolean' || typeof undo !== 'boolean') {
      return { state: 'changed', reason: '操作信息无效，请重新选择视频和收藏夹。' };
    }

    try {
      const nav = await api.getNav();
      if (nav?.isLogin === false) return { state: 'changed', reason: '请先登录原 B 站账号。' };
      if (!isId(nav?.mid) || (nav.isLogin !== undefined && nav.isLogin !== true)) {
        return { state: 'unknown', reason: '无法确认当前 B 站账号。' };
      }
      if (String(nav.mid) !== String(mid)) {
        return { state: 'changed', reason: '当前 B 站账号与原操作不一致，请切回原账号。' };
      }

      const folders = await api.listFolders(nav.mid, aid);
      const unclear = { state: 'unknown', reason: 'B 站未返回明确的收藏状态，请到收藏夹确认。' };
      if (!Array.isArray(folders) || folders.some(folder => !isId(folder?.id))) return unclear;
      const source = folders.filter(folder => String(folder.id) === String(fromFolderId));
      const target = folders.filter(folder => String(folder.id) === String(folderId));
      if (source.length > 1 || target.length > 1) return unclear;
      if (!source.length || !target.length) {
        return { state: 'changed', reason: '原收藏夹或目标收藏夹已不存在。' };
      }
      const from = source[0].fav_state;
      const to = target[0].fav_state;
      if (![0, 1].includes(from) || ![0, 1].includes(to)) return unclear;

      // 正向结果一定是仅目标夹有视频；仅移出时，正向起点是两夹都有。
      if (from === 0 && to === 1) return { state: undo ? 'ready' : 'applied' };
      if (from === 1 && to === Number(removeOnly)) return { state: undo ? 'applied' : 'ready' };
      if (!undo && !removeOnly && from === 1 && to === 1) {
        return { state: 'duplicate', reason: '原收藏夹和目标收藏夹都已有这个视频。' };
      }
      return { state: 'changed', reason: '视频的收藏关系已变化，请到收藏夹确认。' };
    } catch (error) {
      if (error?.code === -101) return { state: 'changed', reason: '请先登录原 B 站账号。' };
      return { state: 'unknown', reason: '读取 B 站账号或收藏夹失败，无法确认收藏状态。' };
    }
  }

  async function execute(api, op, undo = false) {
    op = { ...op };
    const before = await inspect(api, op, undo);
    if (before.state === 'applied') {
      return { state: 'changed', reason: '收藏关系已是预期结果，本次没有执行操作。' };
    }
    if (before.state !== 'ready') return before;

    const { aid, fromFolderId, folderId, removeOnly } = op;
    try {
      await api.moveResource({
        aid,
        addMediaIds: undo ? [fromFolderId] : removeOnly ? [] : [folderId],
        delMediaIds: undo ? (removeOnly ? [] : [folderId]) : [fromFolderId]
      });
    } catch {
      // 写请求可能已生效但回复丢失：只读回核对，不补发。
    }
    const after = await inspect(api, op, undo);
    if (after.state === 'applied') return { state: 'done' };
    if (after.state === 'ready') return { state: 'failed', reason: '核对后，视频的收藏关系未变化。' };
    if (after.state === 'duplicate') return { state: 'changed', reason: `${after.reason}移动未完成。` };
    return after;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.transfer = { inspect, execute };
})();
