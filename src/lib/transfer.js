// 单条移动与撤销：写前留存操作，写后只核对，不自动重发。
(function () {
  function isId(value) {
    return typeof value === 'string' ? /^[1-9][0-9]*$/.test(value) : Number.isSafeInteger(value) && value > 0;
  }

  async function inspect(api, op, undo = false) {
    const { mid, aid, fromFolderId, folderId, removeOnly = false } = op || {};
    const favorite = undo && op?.type === 'favorite' && fromFolderId == null && !removeOnly;
    if (![mid, aid, folderId].every(isId) || (!favorite && !isId(fromFolderId))
        || String(fromFolderId) === String(folderId) || typeof removeOnly !== 'boolean' || typeof undo !== 'boolean') {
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
      const unclear = { state: 'unknown', canClose: true, reason: 'B 站未返回明确的收藏状态，请到收藏夹确认。' };
      if (!Array.isArray(folders) || folders.some(folder => !isId(folder?.id))) return unclear;
      if (favorite) {
        const found = folders.filter(f => String(f.id) === String(folderId));
        if (found.length !== 1 || ![0, 1].includes(found[0].fav_state)) return unclear;
        return { state: found[0].fav_state ? 'ready' : 'applied' };
      }
      const source = folders.filter(folder => String(folder.id) === String(fromFolderId));
      const target = folders.filter(folder => String(folder.id) === String(folderId));
      if (source.length > 1 || target.length > 1) return unclear;
      if (!source.length || !target.length) {
        return { state: 'changed', canClose: true, reason: '原收藏夹或目标收藏夹已不存在。' };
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
      return { state: 'changed', canClose: true, reason: '视频的收藏关系已变化，请到收藏夹确认。' };
    } catch (error) {
      if (error?.code === -101) return { state: 'changed', reason: '请先登录原 B 站账号。' };
      return { state: 'unknown', reason: '读取 B 站账号或收藏夹失败，无法确认收藏状态。' };
    }
  }

  async function execute(api, op, undo = false, beforeWrite) {
    op = { ...op };
    const before = await inspect(api, op, undo);
    if (before.state === 'applied') {
      return { state: 'changed', reason: '收藏关系已是预期结果，本次没有执行操作。' };
    }
    if (before.state !== 'ready') return before;

    const { aid, fromFolderId, folderId, removeOnly } = op;
    // 仅核对通过后才记录在途操作。保存失败必须抛出，不能被当成写请求丢响应。
    if (beforeWrite) await beforeWrite();
    try {
      await api.moveResource({
        mid: op.mid, aid,
        addMediaIds: undo ? (fromFolderId ? [fromFolderId] : []) : removeOnly ? [] : [folderId],
        delMediaIds: undo ? (removeOnly ? [] : [folderId]) : [fromFolderId]
      });
    } catch (error) {
      // B 站明确拒绝（如切号）和网络丢回复不同。后者可能已经生效，绝不补发。
      if (Number.isInteger(error?.code) && error.code < -1) {
        return { state: 'failed', reason: error.message || 'B 站拒绝了操作。' };
      }
    }
    return verify(api, op, undo);
  }

  async function verify(api, op, undo) {
    const after = await inspect(api, op, undo);
    if (after.state === 'applied') return { state: 'done' };
    // 旧值可能尚未同步；只有核对过原账号的收藏列表，才允许用户决定是否结束等待。
    return {
      state: 'unknown', unchanged: after.state === 'ready',
      canClose: after.state === 'ready' || after.state === 'duplicate' || !!after.canClose,
      reason: (after.reason || '暂未看到收藏变化。') + '请稍后再次核对，未重发操作。'
    };
  }
  // 关闭页面只可能留下一个在途操作；核对后只补本地记录，不接着执行队列。
  async function settle(draft, row, result) {
    const op = draft.pending;
    if (result.state === 'done') {
      const saved = await BAF.history.add(op);
      row.done = !saved.undone;
      row.historyId = op.id;
      row.removeOnly = !!op.removeOnly;
      if (row.done && draft.completed) draft.completed[op.id] = row.removeOnly ? null : op.folderId;
      row.error = saved.undone ? '已撤销' : '';
    } else {
      row.error = result.reason || '未移动，请重新确认。';
    }
    row.unknown = Boolean(op && result.state === 'unknown');
    row.duplicate = result.state === 'duplicate';
    row.selected = false;
    row.manual = true;
    if (!row.unknown) delete draft.pending;
    await BAF.organizer.save(draft);
    return result;
  }

  async function move(api, draft, row, op) {
    if (draft.pending || !BAF.organizer.pending(row) || row.aid !== op.aid ||
        draft.mid !== op.mid || draft.folderId !== op.fromFolderId || row.target.folderId !== op.folderId) {
      throw new Error('本批选择已变化，请重新确认。');
    }
    const result = await execute(api, op, false, async () => {
      // 草稿没有保存成功，就没有发出请求，也不应锁死当前页面。
      await BAF.organizer.save({ ...draft, pending: op });
      draft.pending = op;
    });
    return settle(draft, row, result);
  }

  async function recover(api, draft) {
    const op = draft.pending;
    const row = draft.rows.find(r => r.aid === op.aid);
    if (!row || draft.mid !== op.mid || draft.folderId !== op.fromFolderId || row.target?.folderId !== op.folderId) {
      throw new Error('在途记录与草稿不符，请到 B 站核对。');
    }
    return settle(draft, row, await verify(api, op, false));
  }

  async function undo(api, item) {
    // 旧页面上的按钮可能已经失效。写前核对失败，不能覆盖历史里已有的撤销结果。
    const result = item.undoPending ? await verify(api, item, true) :
      await execute(api, item, true, () => BAF.history.setUndoState(item.id, 'pending'));
    if (result.state === 'done' || result.state === 'failed') await BAF.history.setUndoState(item.id, result.state);
    return result;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.transfer = { inspect, execute, move, recover, undo };
})();
