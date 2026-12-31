// GitHub 写入受理：写前落盘待核对记录、账号互斥、回读判定，并按账号保存可复核的历史。
// 只有 run/list/handle 三个入口，由后台消息分派调用；页面自报的仓库、账号和列表名都不作为依据。
(() => {
  'use strict';

  const KEY = 'baf_github_operation:';
  const LIMIT = 200; // 普通记录的上限；待核对记录不参与淘汰，否则用户失去核对入口。
  const PENDING = '结果待核对，请稍后重新核对，不要重复提交。';
  const FAILED = 'GitHub 没有完成这次写入，请重新读取后再试。';
  const STALE = '这次操作记录已变化，请刷新后重新核对。';

  const queues = new Map();

  function fail(message) {
    throw new Error(message);
  }

  function display(record) {
    return {
      id: record.id, repo: record.repo, title: record.title, at: record.at,
      status: record.status,
      // 只有本次回读确认过的新增才显示移出入口，待核对记录不给撤销权。
      canRemove: record.status === 'saved' && record.canRemove === true,
      collectionId: record.collectionId || '', isPrivate: record.isPrivate === true
    };
  }

  function recordsKey(accountId) {
    return KEY + accountId;
  }

  async function readRecords(accountId) {
    const data = await chrome.storage.local.get(recordsKey(accountId));
    const records = data?.[recordsKey(accountId)];
    return Array.isArray(records) ? records : [];
  }

  async function writeRecords(accountId, records) {
    const kept = records.filter((record, index, all) =>
      record.status === 'pending' || index >= all.length - LIMIT);
    await chrome.storage.local.set({ [recordsKey(accountId)]: kept });
    return kept;
  }

  async function store(accountId, record) {
    const records = await readRecords(accountId);
    const index = records.findIndex(item => item.id === record.id);
    if (index === -1) records.push(record);
    else records[index] = record;
    return writeRecords(accountId, records);
  }

  // 同一账号的受理和核对串行执行，避免两个标签同时改写同一份历史。
  function exclusive(accountId, task) {
    const previous = queues.get(accountId) || Promise.resolve();
    const next = previous.then(task, task);
    queues.set(accountId, next.catch(() => {}));
    return next;
  }

  function checkSnapshot(snapshot) {
    if (!snapshot || snapshot.platform !== 'github' || snapshot.complete !== true) {
      fail('没有读到完整的仓库状态，请重新读取。');
    }
    const { account, item, details } = snapshot;
    if (!account || typeof account.id !== 'string' || !/^[1-9]\d*$/.test(account.id) ||
        typeof account.name !== 'string' || !account.name) fail('无法确认 GitHub 账号，请重新读取。');
    if (!item || typeof item.id !== 'string' || !item.id ||
        typeof item.title !== 'string' || !item.title) fail('无法确认这个仓库，请重新读取。');
    if (!Array.isArray(snapshot.collections) || !Array.isArray(snapshot.membershipIds)) {
      fail('没有读到完整的列表，请重新读取。');
    }
    if (!details || typeof details.starred !== 'boolean') fail('无法确认 Star 状态，请重新读取。');
    return snapshot;
  }

  function titleOf(snapshot, id) {
    const collection = snapshot.collections.find(item => item?.id === id);
    return collection && typeof collection.title === 'string' ? collection.title : '';
  }

  // 目标只从已读快照推导：已有列表必须在目录里，移出必须本来就在归属里。
  function targetOf(snapshot, action) {
    if (!action || typeof action !== 'object') fail('缺少要执行的收藏动作。');
    const known = new Set(snapshot.collections.map(item => item?.id).filter(Boolean));
    const members = new Set(snapshot.membershipIds);
    if (action.type === 'add') {
      if (typeof action.id !== 'string' || !known.has(action.id)) fail('这个列表已不在当前账号里，请重新读取。');
      if (members.has(action.id)) fail('仓库已经在这个列表里。');
      return { collectionId: action.id, title: titleOf(snapshot, action.id) };
    }
    if (action.type === 'remove') {
      if (typeof action.id !== 'string' || !members.has(action.id)) fail('仓库不在这个列表里，请重新读取。');
      return { collectionId: action.id, title: titleOf(snapshot, action.id) };
    }
    if (action.type === 'create') {
      const title = typeof action.title === 'string' ? action.title.trim() : '';
      if (!title || title.length > 100) fail('请填写要新建的列表名称。');
      if (typeof action.isPrivate !== 'boolean') fail('请明确新列表是公开还是私密。');
      if (snapshot.collections.some(item => (item?.title || '').trim().toLowerCase() === title.toLowerCase())) {
        fail('已有同名列表，请直接选择它。');
      }
      return { collectionId: '', title };
    }
    fail('不支持这个收藏动作。');
  }

  function sameSet(left, right) {
    if (left.size !== right.size) return false;
    for (const value of left) if (!right.has(value)) return false;
    return true;
  }

  // 回读判定：账号、仓库、目录和归属都要完整对得上；没有服务端明确拒绝时，读到原状态只算待核对。
  function judge(before, after, action, target) {
    const misread = () => ({ status: 'pending', collectionId: target.collectionId, title: target.title });
    if (!after || typeof after !== 'object' || after.platform !== 'github' || after.complete !== true ||
        !after.account || after.account.id !== before.account.id || after.account.name !== before.account.name ||
        !after.item || after.item.id !== before.item.id || after.item.title !== before.item.title ||
        !Array.isArray(after.collections) || !Array.isArray(after.membershipIds) ||
        typeof after.details?.starred !== 'boolean') return misread();

    const current = new Map();
    for (const item of after.collections) if (typeof item?.id === 'string') current.set(item.id, item);
    const beforeCatalog = new Set(before.collections.map(item => item?.id));
    const was = new Set(before.membershipIds);
    const now = new Set(after.membershipIds);
    if (current.size !== after.collections.length || now.size !== after.membershipIds.length) return misread();
    // 目录少了列表、归属不在目录里都说明回读不完整，不能拿来判定本次写入。
    if ([...beforeCatalog].some(id => !current.has(id))) return misread();
    if ([...now].some(id => !current.has(id))) return misread();

    let id = target.collectionId;
    if (action.type === 'create') {
      const fresh = [...current.values()].filter(item => !beforeCatalog.has(item.id));
      // 新建必须恰好多出一个稳定编号，名称还要和用户选的一致，否则不猜。
      if (fresh.length !== 1 || fresh[0].title !== target.title) return misread();
      id = fresh[0].id;
    } else if (current.size !== beforeCatalog.size) {
      return misread();
    }
    const title = current.get(id)?.title || target.title;
    if (target.title && title !== target.title) return misread();
    const verdict = status => ({ status, collectionId: id, title });

    if (after.details.starred !== true) return verdict('pending');
    if (action.type === 'remove') {
      // 目标还在列表里只说明这次移出没有生效；没有明确拒绝证据不能判失败。
      if (now.has(id)) return verdict('pending');
      const expected = new Set([...was].filter(value => value !== id));
      return verdict(sameSet(now, expected) ? 'removed' : 'pending');
    }
    if (now.has(id)) {
      const expected = new Set(was);
      expected.add(id);
      return verdict(sameSet(now, expected) ? 'saved' : 'pending');
    }
    // Star 有变化但目标没进列表：没有明确失败证据，只能待核对，不能引导补加。
    return verdict('pending');
  }

  // 来源页关闭或取消只应停止尚未落盘的读取；已持久化的操作由后台自己核对完。
  function independence(context, repo, login, state) {
    const controller = new AbortController();
    const source = context?.signal;
    if (source) {
      if (source.aborted) controller.abort();
      else source.addEventListener('abort', () => { if (!state.committed) controller.abort(); }, { once: true });
    }
    const active = typeof context?.active === 'function' ? context.active : () => true;
    return {
      ...context,
      message: { repo, login },
      signal: controller.signal,
      active: () => state.committed ? !controller.signal.aborted : active() === true
    };
  }

  function staleError() {
    const error = new Error('GitHub 已停用或网站权限已撤回，请重新启用后再试。');
    error.code = 'stale';
    return error;
  }

  // 平台开关、网站权限和来源页都可能在读取后变化，落盘前后各确认一次。
  async function usable(context) {
    if (context?.signal?.aborted === true) return false;
    if (typeof context?.active === 'function' && context.active() !== true) return false;
    if (typeof context?.ensureEnabled === 'function' && await context.ensureEnabled() !== true) return false;
    return true;
  }

  // 还没碰到原生操作就失效：这次 pending 不算数，移出还原原来的成功记录。
  async function withdraw(accountId, attempt, seed) {
    const record = seed
      ? { ...seed, status: 'saved', canRemove: seed.canRemove === true, checked: seed.checked === true, remove: false }
      : { ...attempt, status: 'closed', canRemove: false, checked: true };
    try {
      await store(accountId, record);
    } catch {
      // 关闭失败也只能停手，留待用户核对。
    }
  }

  async function perform(context, account, before, action, target, seed) {
    const accountId = account.id;
    const validateFresh = seed ? fresh => {
      if (fresh.account.id !== accountId || fresh.account.name !== account.name || fresh.item.title !== seed.repo) {
        fail('没能核对到当前状态，请稍后重试。');
      }
      const collection = fresh.collections.find(item => item.id === seed.collectionId);
      // 只有身份已核对、但仓库编号、列表名称或完整归属不符，才收回旧移出权。
      if (fresh.item.id !== seed.itemId || !collection || collection.title !== seed.title ||
          fresh.details.starred !== true ||
          !sameSet(new Set(fresh.membershipIds), new Set([...seed.membershipIds, seed.collectionId]))) {
        const error = new Error(STALE);
        error.code = 'history_stale';
        throw error;
      }
      before = fresh;
    } : undefined;
    const adapter = globalThis.BAF.platforms.get('github');
    if (typeof adapter?.mutate !== 'function') return { ok: false, error: '当前版本还不能写入 GitHub。' };
    // 历史移出是在已确认的成功记录上重试，不能覆盖它原来的新增凭据。
    const attempt = seed
      ? { ...seed, status: 'pending', checked: false, remove: true }
      : {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          at: Date.now(),
          status: 'pending',
          checked: false,
          remove: false,
          canRemove: false,
          repo: before.item.title,
          itemId: before.item.id,
          collectionId: target.collectionId,
          // 原目录用于识别新建出来的列表，不能事后从前端补。
          collectionIds: before.collections.map(item => item?.id).filter(Boolean),
          title: target.title,
          action: action.type,
          isPrivate: action.type === 'create' ? action.isPrivate === true : false,
          membershipIds: [...before.membershipIds],
          starred: before.details.starred === true
        };
    const state = { committed: false };
    const beforeWrite = async () => {
      if (state.committed) return;
      // 读取后平台可能已被关闭或撤权，落盘前再确认一次。
      if (!await usable(context)) throw staleError();
      await store(accountId, attempt);
      // 落盘期间也可能失效；还没碰原生操作就把这条记录收回去，避免留下假锁或假写。
      if (!await usable(context)) {
        await withdraw(accountId, attempt, seed);
        throw staleError();
      }
      state.committed = true;
    };
    let after;
    try {
      after = await adapter.mutate(independence(context, attempt.repo, account.name, state),
        before, action, beforeWrite, validateFresh);
    } catch (error) {
      // 移出前两次快照校验都在实际提交之前，落盘后发现冲突也要收回原移出权。
      if (error?.code === 'history_stale' && seed) return await staleRecord(accountId, seed);
      if (!state.committed) {
        if (error?.code === 'stale') return { ok: false, error: error.message || STALE, code: 'stale' };
        const reason = adapter.readError?.(error?.code);
        if (reason) return { ok: false, error: reason };
        return { ok: false, error: seed && !before ? '没能核对到当前状态，请稍后重试。' :
          '这次操作没能开始，请重新读取后再试。' };
      }
      if (error?.code === 'not_submitted') {
        await withdraw(accountId, attempt, seed);
        return { ok: false, error: STALE, code: 'stale' };
      }
      // 只有服务端明确拒绝才记为失败；其余已可能写入的异常一律保留待核对，绝不重放。
      if (error?.code === 'rejected') {
        // 历史移出被明确拒绝时，原来确认过的新增仍然成立，凭据不能丢。
        const failed = seed
          ? { ...attempt, status: 'saved', canRemove: attempt.canRemove === true, checked: true, remove: false }
          : { ...attempt, status: 'failed', canRemove: false };
        try {
          await store(accountId, failed);
        } catch {
          // 结果已确定，落盘失败也不能报成成功。
        }
        return { ok: false, error: FAILED, code: 'failed', record: display(failed) };
      }
      return { ok: false, error: PENDING, code: 'pending', record: display(attempt) };
    }
    const verdict = judge(before, after, action, target);
    const next = seed
      ? { ...attempt, ...verdict,
          status: verdict.status === 'removed' ? 'removed' : 'pending',
          remove: verdict.status !== 'removed',
          // 移出没有生效时保留原来的新增凭据，核对后还能重新发起。
          canRemove: verdict.status === 'removed' ? false : attempt.canRemove === true }
      : { ...attempt, ...verdict, canRemove: verdict.status === 'saved' && !after.unconfirmedWrite };
    try {
      await store(accountId, next);
    } catch {
      return { ok: false, error: PENDING, code: 'pending', record: display(attempt) };
    }
    // 只有新建已核实成功才用回读目录更新预览，不能把用户输入提前当成新列表。
    if (action.type === 'create' && next.status === 'saved') await context.rememberCatalog?.(after);
    if (next.status === 'saved' || next.status === 'partial' || next.status === 'removed') {
      return { ok: true, record: display(next) };
    }
    return { ok: false, error: PENDING, code: 'pending', record: display(next) };
  }

  async function run(context, before, action) {
    let target;
    try {
      checkSnapshot(before);
      target = targetOf(before, action);
    } catch (error) {
      return { ok: false, error: error.message };
    }
    const accountId = before.account.id;
    return exclusive(accountId, async () => {
      try {
        const records = await readRecords(accountId);
        if (records.some(item => item.itemId === before.item.id && item.status === 'pending')) {
          return { ok: false, error: '这个仓库还有一次操作待核对，请先核对。', code: 'pending' };
        }
        return await perform(context, before.account, before, action, target);
      } catch {
        return { ok: false, error: '没能完成这次操作，请重新读取后再试。' };
      }
    });
  }

  async function list(accountId) {
    if (typeof accountId !== 'string' || !/^[1-9]\d*$/.test(accountId)) return [];
    const records = await readRecords(accountId);
    return records.slice().reverse().map(display);
  }

  // 复核按历史里的仓库与身份重新读取，调用者不能指定要操作的对象。
  async function reread(context, account, record) {
    const message = { repo: record.repo, login: account.name };
    try {
      const snapshot = await globalThis.BAF.platforms.readSnapshot('github', { ...context, message });
      if (!snapshot || snapshot.account.id !== account.id || snapshot.account.name !== account.name ||
          snapshot.item.title !== record.repo) return null;
      return snapshot;
    } catch {
      return null;
    }
  }

  async function staleRecord(accountId, record) {
    // 不能按旧记录操作时先关掉移出入口，避免页面上重复尝试。
    await store(accountId, { ...record, canRemove: false, checked: true });
    return { ok: false, error: STALE, code: 'stale' };
  }

  async function verify(account, record, fresh) {
    if (record.remove === true || record.status === 'removed') {
      // 只有回到移出前的完整归属才算 removed；还留在目标列表时继续保持待核对，
      // 不能凭一次旧回读恢复 saved，否则会引导重复移出。
      const was = new Set(record.membershipIds);
      const now = new Set(fresh.membershipIds);
      const removed = fresh.details.starred === true && sameSet(now, was);
      const next = { ...record, status: removed ? 'removed' : 'pending', checked: true,
        remove: !removed, canRemove: !removed && record.canRemove === true };
      await store(account.id, next);
      if (removed) return { ok: true, record: display(next) };
      return { ok: false, error: PENDING, code: 'pending', record: display(next) };
    }
    const before = {
      platform: 'github', complete: true,
      account: { id: account.id, name: account.name },
      item: { id: record.itemId, title: record.repo, kind: 'repository' },
      collections: record.collectionIds.map(id => ({ id, title: '' })),
      membershipIds: record.membershipIds,
      details: { starred: record.starred === true }
    };
    // 复核已有位置时以稳定 ID 为准；改名后的现状可展示，但不补发移出权限。
    const target = { collectionId: record.collectionId, title: record.title };
    if (record.action === 'add' && !record.canRemove) target.title = titleOf(fresh, record.collectionId);
    const type = record.action;
    const verdict = judge(before, fresh, { type }, target);
    const next = { ...record, ...verdict, checked: true,
      canRemove: verdict.status === 'saved' && record.canRemove === true };
    await store(account.id, next);
    if (next.status === 'saved' || next.status === 'partial' || next.status === 'removed') {
      return { ok: true, record: display(next) };
    }
    return { ok: false, error: PENDING, code: 'pending', record: display(next) };
  }

  async function handle(context, account, operationId, verb) {
    if (!account || typeof account.id !== 'string' || !/^[1-9]\d*$/.test(account.id) ||
        typeof account.name !== 'string' || !account.name) return { ok: false, error: '无法确认 GitHub 账号。' };
    if (typeof operationId !== 'string' || !operationId) return { ok: false, error: STALE, code: 'stale' };
    if (verb !== 'remove' && verb !== 'verify' && verb !== 'dismiss') {
      return { ok: false, error: STALE, code: 'stale' };
    }
    return exclusive(account.id, async () => {
      try {
        const records = await readRecords(account.id);
        const record = records.find(item => item.id === operationId);
        if (!record || record.status === 'closed') return { ok: false, error: STALE, code: 'stale' };
        if (verb === 'dismiss') {
          // 待核对记录要先核对过一次，确认仍无法判定才允许关闭。
          if (record.status !== 'pending' || record.checked !== true) {
            return { ok: false, error: STALE, code: 'stale' };
          }
          const closed = { ...record, status: 'closed', canRemove: false, checked: true };
          await store(account.id, closed);
          return { ok: true, record: display(closed) };
        }
        if (verb === 'remove' && (record.status !== 'saved' || record.canRemove !== true || !record.collectionId)) {
          return { ok: false, error: STALE, code: 'stale' };
        }
        if (verb === 'remove' && records.some(item => item.itemId === record.itemId && item.status === 'pending')) {
          return { ok: false, error: '这个仓库还有一次操作待核对，请先核对。', code: 'pending' };
        }
        if (verb === 'remove') {
          const target = { collectionId: record.collectionId, title: record.title };
          return await perform(context, account, null, { type: 'remove', id: record.collectionId }, target, record);
        }
        const fresh = await reread(context, account, record);
        if (!fresh) {
          // 仓库改名或移除后可能始终读不到旧路径；允许人工核对后关闭本地记录，绝不代为写入。
          if (verb === 'verify' && record.status === 'pending') {
            const checked = { ...record, checked: true };
            await store(account.id, checked);
            return { ok: false, code: 'pending', record: display(checked), error: '未能核对旧仓库地址，请到 GitHub 确认。' };
          }
          return { ok: false, error: '没能核对到当前状态，请稍后重试。' };
        }
        // 仓库稳定编号变了就说明不是同一个仓库，旧记录不能再用。
        if (fresh.item.id !== record.itemId) return await staleRecord(account.id, record);
        return await verify(account, record, fresh);
      } catch {
        return { ok: false, error: '没能完成这次核对，请刷新后重试。' };
      }
    });
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.githubOperations = { run, list, handle };
})();
