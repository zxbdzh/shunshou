// 加入已有列表或定向移出时优先使用原文档的隔离表单，不改宿主页面。
// 无法准备表单时走自有非激活仓库页。进入写入阶段后两条路径都只允许回读。
(() => {
  const origin = 'https://github.com';
  const loginPattern = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/;
  const reserved = new Set(['search', 'topics', 'users', 'orgs', 'settings', 'login', 'logout', 'sessions',
    'marketplace', 'collections', 'explore', 'trending', 'features', 'notifications', 'pulls', 'issues', 'feed']);
  const PAGE_TIMEOUT = 16000;
  const RELOAD_TIMEOUT = 20000;
  // 原生提交后留出请求发出的时间，立刻重载可能中断仍在提交的请求。
  const WRITE_SETTLE_MS = 800;
  const POLL_MS = 200;

  function failure(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  function validTarget(repo, login) {
    if (typeof repo !== 'string' || !/^[\w-]{1,39}\/[a-zA-Z0-9._-]{1,100}$/.test(repo) ||
        typeof login !== 'string' || !loginPattern.test(login)) return false;
    const [owner, name] = repo.split('/');
    return loginPattern.test(owner) && !reserved.has(owner.toLowerCase()) && !['.', '..'].includes(name);
  }

  function validate(url, repo, login) {
    if (!validTarget(repo, login)) return false;
    const { origin: from, pathname, searchParams } = new URL(url);
    if (from !== origin) return false;
    const path = pathname.replace(/\/$/, '');
    if (path === '/search') return searchParams.get('type') === 'repositories';
    return path === '/feed' || path === '/explore' || /^\/trending(\/[^/]+)?$/.test(path) ||
      path.split('/').slice(1, 3).join('/').toLowerCase() === repo.toLowerCase();
  }

  // 历史页等非 GitHub 来源没有原页文档可注入，账号由后台核对，只用消息里的仓库和登录名。
  function isGitHubSource(sender) {
    try {
      return new URL(sender.url).origin === origin;
    } catch {
      return false;
    }
  }

  async function checkSource(sender, login) {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
      injectImmediately: true,
      func: (href, expected) => {
        if (location.href !== href || document.querySelector('meta[name="user-login"]')?.content !== expected) return null;
        return document.querySelector('meta[name="octolytics-actor-id"]')?.content || 'github:' + expected;
      },
      args: [sender.url, login]
    });
    if (!result?.result) throw failure('account_mismatch', '来源页地址或登录账号已变化');
    return result.result;
  }

  function readInPage(request) {
    // executeScript 不保证把页面异常传回后台，只带回分类码，不传页面文本。
    return globalThis.BAF.githubRepository.read(request).catch(error => ({ readError: error?.code || 'unknown' }));
  }

  function writeInPage(request) {
    return globalThis.BAF.githubRepository.write(request);
  }

  function hiddenPage(sender, repo, readers) {
    const tabs = chrome.tabs;
    const url = origin + '/' + repo;
    const windowId = sender.tab.windowId;
    let tab = null;
    let documentId = null;
    let touched = false;
    let revision = 0;
    let wake = null;
    const updated = (tabId, update) => {
      if (tab && tabId === tab.id && (update.url || update.status)) {
        revision++;
        wake?.();
      }
    };
    const taken = tabId => { if (tab && tabId === tab.id) { touched = true; wake?.(); } };
    const activated = info => taken(info.tabId);

    async function current() {
      try {
        return await tabs.get(tab.id);
      } catch {
        touched = true;
        return null;
      }
    }

    async function owned() {
      if (touched) return false;
      const value = await current();
      return Boolean(value) && !touched && value.active !== true && value.windowId === windowId &&
        value.url === url && (!value.pendingUrl || value.pendingUrl === url);
    }

    async function start() {
      tab = await tabs.create({ url, active: false, windowId });
      readers.add(tab.id);
      touched = tab.active === true;
      tabs.onActivated.addListener(activated);
      tabs.onRemoved?.addListener(taken);
      tabs.onUpdated?.addListener(updated);
    }

    async function ready(active, signal, previous = null, headerOnly = false) {
      const error = previous ? failure('uncertain', '核对页面未出现自有的新文档') : failure('page_not_ready', '后台仓库页未就绪');
      const deadline = Date.now() + (previous ? RELOAD_TIMEOUT : PAGE_TIMEOUT);
      for (;;) {
        const checkedRevision = revision;
        const value = await current();
        if (!previous && !touched && [value?.url, value?.pendingUrl].some(link =>
          link === origin + '/login' || link?.startsWith(origin + '/login?'))) {
          throw failure('login_required', 'GitHub 要求登录');
        }
        if (!value || !active() || signal?.aborted || touched || value.active || value.windowId !== windowId ||
            (value.pendingUrl && value.pendingUrl !== url) || Date.now() >= deadline) throw error;
        if (value.url === url && (value.status === 'complete' ||
            (headerOnly && value.status === 'loading' && !value.pendingUrl))) {
          let pinned;
          try {
            // 提前注入仅用于读仓库头；所有需要点击菜单的路径仍等标签加载完成。
            const [injected] = await chrome.scripting.executeScript({
              target: { tabId: tab.id }, files: ['src/platforms/github/details.js', 'src/platforms/github/repository.js'],
              injectImmediately: true
            });
            pinned = injected?.documentId;
          } catch {
            // 导航交接期间脚本可能暂不能注入。
          }
          if (pinned && pinned !== previous) {
            documentId = pinned;
            return;
          }
        } else if (value.url && value.url !== url && value.url !== 'about:blank') {
          throw error;
        }
        // URL/status 变化会提前唤醒；同 URL 的新文档可能没有可区分的更新，保留短轮询兜底。
        await new Promise(resolve => {
          const timer = setTimeout(() => wake?.(), POLL_MS);
          wake = () => {
            clearTimeout(timer);
            wake = null;
            signal?.removeEventListener('abort', onAbort);
            resolve();
          };
          const onAbort = wake;
          if (signal?.aborted || touched || revision !== checkedRevision) wake();
          else signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
    }

    async function call(name, request) {
      if (name === 'write' && touched) throw failure('not_submitted', '临时页已被接管');
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, documentIds: [documentId] },
        injectImmediately: request.headerOnly === true,
        func: name === 'write' ? writeInPage : readInPage,
        args: [request]
      });
      if (name === 'read' && result?.result?.readError) throw failure(result.result.readError, '仓库读取失败');
      return result?.result;
    }

    // 写入后必须看到新文档再回读；旧文档里的菜单或状态不能当作结果。
    async function reloadAndRead(request, accountId) {
      if (!await owned()) throw failure('uncertain', '临时页已被接管，无法核对写入结果');
      const previous = documentId;
      await tabs.reload(tab.id);
      await ready(() => true, null, previous);
      if (touched || !await owned()) throw failure('uncertain', '临时页已被接管，无法核对写入结果');
      const snapshot = await call('read', request);
      if (!snapshot || snapshot.platform !== 'github' || snapshot.complete !== true ||
          snapshot.account?.id !== accountId || snapshot.account?.name !== request.login ||
          snapshot.item?.title !== request.repo || typeof snapshot.details?.starred !== 'boolean') {
        throw failure('uncertain', '回读结果与本次仓库不一致');
      }
      return snapshot;
    }

    async function sameDocument() {
      // 即使地址相同也要检查文档，用户接管或刷新后的证据不可用，也不能关闭新文档。
      const [same] = await chrome.scripting.executeScript({
        target: { tabId: tab.id, documentIds: [documentId] },
        injectImmediately: true,
        func: () => document.hidden && !document.hasFocus()
      });
      if (!same?.result) touched = true;
      return !touched;
    }

    async function closeIfOwned() {
      try {
        if (!await owned() || (documentId && !await sameDocument())) return;
        if (!touched && await owned()) await tabs.remove(tab.id);
      } catch {
        // 标签已被关闭或权限已撤回，无法证明归属时停止操作。
      }
    }

    function release() {
      readers.delete(tab?.id);
      tabs.onActivated.removeListener(activated);
      tabs.onRemoved?.removeListener?.(taken);
      tabs.onUpdated?.removeListener?.(updated);
    }

    return { start, ready, call, reloadAndRead, closeIfOwned, release, owned, sameDocument };
  }

  async function readSnapshot({ sender, message, readers, active, signal, onSource }, header = null) {
    const { repo, login } = message;
    const sourcePage = isGitHubSource(sender);
    if (sourcePage ? !validate(sender.url, repo, login) : !validTarget(repo, login)) throw new Error();
    const accountId = sourcePage ? await checkSource(sender, login) : null;
    if (header && accountId !== header.accountId) throw failure('stale', '来源账号已变化');
    if (accountId !== null) await onSource?.(accountId);
    if (!active()) return;
    // 仅面板首读使用轻量路径，写后补查和扩展历史不能递归回到首读。
    if (!header && sourcePage && message.type === 'platform:prepare' && /^[1-9]\d*$/.test(accountId)) {
      const current = await formStep(sender, 'inspect', { href: sender.url, repo, login, accountId }).catch(() => null);
      if (!active() || signal.aborted) return;
      if (current?.stale || await checkSource(sender, login) !== accountId) {
        throw failure('page_changed', '无法核实账号或仓库状态');
      }
      if (current) {
        checkedBefore(current, repo, login);
        if (current.account.id !== accountId) throw failure('account_mismatch', '登录账号已变化');
        return current;
      }
    }
    const page = hiddenPage(sender, repo, readers);
    try {
      await page.start();
      await page.ready(active, signal, null, !!header);
      if (!await page.owned() || !active() || signal.aborted) throw new Error();
      // 取消时尽快回收自有标签；固定文档，跳转后不能把读取交给新页面。
      const cancelled = new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error()), { once: true }));
      const request = header ? { repo, login, headerOnly: true, itemId: header.itemId, accountId } : { repo, login };
      const snapshot = await Promise.race([cancelled, page.call('read', request)]);
      if (snapshot?.account?.name !== login) throw failure('account_mismatch', '仓库页账号不一致');
      if (!active() || !await page.owned() ||
          snapshot.item?.title !== repo || typeof snapshot.details?.starred !== 'boolean') throw new Error();
      if (accountId !== null &&
          (snapshot.account.id !== accountId || await checkSource(sender, login) !== accountId)) {
        throw failure('account_mismatch', '账号已变化');
      }
      if (header && (!await page.sameDocument() || !active() || signal.aborted)) throw failure('stale', '核对页面已变化');
      return snapshot;
    } finally {
      await page.closeIfOwned();
      page.release();
    }
  }

  function sameCollections(actual, expected) {
    if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) return false;
    const key = item => item.id + '\u0000' + item.title;
    const left = actual.map(key).sort();
    const right = expected.map(key).sort();
    return left.every((value, index) => value === right[index]);
  }

  function sameIds(actual, expected) {
    if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) return false;
    const left = [...actual].sort();
    const right = [...expected].sort();
    return left.every((value, index) => value === right[index]);
  }

  function checkedBefore(before, repo, login) {
    const incomplete = () => failure('bad_input', '读取状态不完整，不能写入');
    if (!before || before.platform !== 'github' || before.complete !== true ||
        !before.account || typeof before.account.id !== 'string' || !before.account.id ||
        before.account.name !== login ||
        !before.item || typeof before.item.id !== 'string' || !/^\d+$/.test(before.item.id) ||
        before.item.title !== repo || before.item.kind !== 'repository' ||
        !before.details || typeof before.details.starred !== 'boolean' ||
        !Array.isArray(before.collections) || !Array.isArray(before.membershipIds)) throw incomplete();
    const ids = new Set();
    for (const collection of before.collections) {
      if (!collection || typeof collection.id !== 'string' || !collection.id ||
          typeof collection.title !== 'string' || ids.has(collection.id)) throw incomplete();
      ids.add(collection.id);
    }
    const members = new Set(before.membershipIds);
    if (members.size !== before.membershipIds.length || [...members].some(id => !ids.has(id))) throw incomplete();
    return before;
  }

  function changeOf(action, before) {
    if (!action || typeof action !== 'object') throw failure('bad_input', '缺少写入操作');
    if (action.type === 'add' || action.type === 'remove') {
      if (typeof action.id !== 'string' || !action.id) throw failure('bad_input', '目标列表标识不合法');
      if (!before.collections.some(collection => collection.id === action.id)) {
        throw failure('stale', '目标列表已不存在');
      }
      const member = before.membershipIds.includes(action.id);
      if (action.type === 'add' && member) throw failure('stale', '目标列表已在收藏中');
      if (action.type === 'remove' && !member) throw failure('stale', '目标列表已不在收藏中');
      return { type: action.type, id: action.id };
    }
    if (action.type === 'create') {
      const title = typeof action.title === 'string' ? action.title.trim() : '';
      if (!title || typeof action.isPrivate !== 'boolean') throw failure('bad_input', '新建列表参数不合法');
      if (before.collections.some(collection => collection.title === title)) {
        throw failure('stale', '同名列表已存在');
      }
      return { type: 'create', title, isPrivate: action.isPrivate };
    }
    throw failure('bad_input', '不支持的写入操作');
  }

  function compare(before, fresh, repo, login) {
    const stale = () => failure('stale', '账号、仓库、Star、列表或收藏位置与读取时不一致');
    if (fresh?.platform !== 'github' || fresh.complete !== true) throw stale();
    if (!fresh.account || fresh.account.id !== before.account.id || fresh.account.name !== login) throw stale();
    if (!fresh.item || fresh.item.id !== before.item.id || fresh.item.title !== repo ||
        fresh.item.kind !== 'repository') throw stale();
    if (!fresh.details || fresh.details.starred !== before.details.starred) throw stale();
    if (!sameCollections(fresh.collections, before.collections) ||
        !sameIds(fresh.membershipIds, before.membershipIds)) throw stale();
  }

  // 不接收来自页面的脚本、地址或字段。只有后台能向绑定的原文档发起表单操作。
  async function formStep(sender, step, request) {
    const [response] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
      world: 'ISOLATED',
      func: function listFormStep(step, request) {
        return globalThis.BAF?.githubListForm?.[step](request);
      },
      args: [step, request]
    });
    return response?.result;
  }

  // 只合并此次读取的列表和独立新文档的仓库信息；不以表单成功或缓存代替核验。
  async function completeFormSnapshot(context, request, partial) {
    if (!partial?.needsHeader) return partial;
    if (!await context.ensureEnabled()) throw failure('stale', '授权已失效');
    const header = await readSnapshot(context, request);
    if (header?.account?.id !== request.accountId || header.item?.id !== request.itemId ||
        header.details?.starred !== true || !await context.ensureEnabled()) throw failure('stale', '仓库或授权已变化');
    return { platform: 'github', complete: true, account: header.account, item: header.item,
      details: header.details, collections: partial.collections, membershipIds: partial.membershipIds };
  }

  async function submitForm(context, original, action, beforeWrite, validateFresh) {
    const { sender, message: { repo, login }, active, signal, ensureEnabled, report } = context;
    const request = { href: sender.url, repo, login, itemId: original.item.id, accountId: original.account.id };
    // 仅准备阶段可退回菜单，提交后只能回读。
    // 预期状态只由后台受理的快照决定。首次加入写前必须未 Star，写后必须已 Star。
    const expectedStarred = action.type === 'remove' || original.details.starred;
    const prepared = await formStep(sender, 'prepare', { ...request, firstStar: !expectedStarred }).catch(() => null);
    if (!active() || signal.aborted) {
      if (prepared?.ticket) await formStep(sender, 'discard', prepared.ticket).catch(() => {});
      throw failure('aborted', '请求已取消');
    }
    if (prepared == null) return null;
    if (prepared.stale) throw failure('stale', '仓库或账号已变化，请重新读取');
    const { ticket } = prepared;
    if (!ticket || typeof ticket !== 'string') throw failure('stale', '表单未就绪');
    let dispatched = false;
    try {
      const fresh = await completeFormSnapshot(context, request, prepared.fresh);
      checkedBefore(fresh, repo, login);
      if (fresh.details.starred !== expectedStarred || (!expectedStarred && fresh.membershipIds.length) ||
          original.item.title !== repo || original.account.name !== login) {
        throw failure('stale', '仓库或 Star 状态已变化');
      }
      if (validateFresh) {
        // 从结果面板移出时，原快照是加入前的状态，归属必须改由成功记录核对。
        if (fresh.account.id !== original.account.id || fresh.item.id !== original.item.id) {
          throw failure('stale', '账号或仓库已变化');
        }
        await validateFresh(fresh);
        if (!sameCollections(fresh.collections, original.collections)) throw failure('stale', '列表已变化');
      } else {
        compare(original, fresh, repo, login);
      }
      const change = changeOf(action, fresh);
      await beforeWrite();
      // GitHub 接收整组归属。落盘后同时重查 Star 和列表，不能从空归属推断仍已标星。
      const payload = { ticket, change };
      let allowed = false;
      try {
        const observed = await formStep(sender, 'recheck', ticket);
        const latest = await completeFormSnapshot(context, request, observed);
        checkedBefore(latest, repo, login);
        if (validateFresh) await validateFresh(latest);
        compare(fresh, latest, repo, login);
        if (prepared.fresh.needsHeader || observed.needsHeader) {
          payload.header = { accountId: latest.account.id, itemId: latest.item.id, starred: latest.details.starred };
        }
        // 落盘后 active 已独立于原任务，最后由 canUse 再检查原任务、权限与文档。
        allowed = await checkSource(sender, login) === request.accountId && await ensureEnabled() === true;
      } catch (error) {
        if (error?.code === 'history_stale') throw error;
        // 仍未提交，允许撤回待核对记录。
      }
      if (!allowed || !active() || signal.aborted) throw failure('not_submitted', '提交前状态或授权已失效');
      report?.('saving');
      dispatched = true;
      // 脚本失联或响应丢失并不表示没有写入。只读核验，不重发，也不换菜单写入。
      const receipt = await formStep(sender, 'commit', payload).catch(() => null);
      if (receipt?.notSubmitted === true) throw failure('not_submitted', '提交前文档或表单已失效');

      report?.('verifying');
      let after = await formStep(sender, 'verify', request).catch(() => null);
      // 明确冲突保留待核对。仅回读不可用时补查一次，不能再次提交。
      if (after?.stale) throw failure('uncertain', '保存后账号、仓库或 Star 状态已变化');
      if (after) after = await completeFormSnapshot(context, request, after);
      else if (await ensureEnabled()) after = await readSnapshot(context);
      checkedBefore(after, repo, login);
      if (!sameCollections(after.collections, fresh.collections)) throw failure('uncertain', '保存后列表目录有变化');
      // 没有回执只能确认当前归属，不能据此把并发写入算作本次新增。
      return receipt?.submitted === true ? after : { ...after, unconfirmedWrite: true };
    } finally {
      if (!dispatched) await formStep(sender, 'discard', ticket).catch(() => {});
    }
  }

  async function mutate(context, before, action, beforeWrite, validateFresh) {
    const { sender, message, readers, active, signal, ensureEnabled, report } = context;
    const { repo, login } = message;
    const sourcePage = isGitHubSource(sender);
    if (sourcePage ? !validate(sender.url, repo, login) : !validTarget(repo, login)) {
      throw failure('bad_input', '请求来源或仓库不合法');
    }
    if (typeof beforeWrite !== 'function') throw failure('bad_input', '缺少写入前保存步骤');
    if (typeof ensureEnabled !== 'function') throw failure('bad_input', '缺少后台启用状态检查');
    // 历史移出传入后台校验函数，只认当次自有文档读到的快照；常规保存仍先检查旧快照。
    const history = typeof validateFresh === 'function';
    let change;
    if (history) {
      if (before != null || action?.type !== 'remove') throw failure('bad_input', '历史移出参数不合法');
    } else {
      checkedBefore(before, repo, login);
      if (!/^[1-9]\d*$/.test(before.account.id)) throw failure('identity_unknown', '缺少账号编号');
      change = changeOf(action, before);
    }
    const accountId = sourcePage ? await checkSource(sender, login) : null;
    if (!history && accountId !== null && accountId !== before.account.id) throw failure('stale', '账号与读取时不一致');
    if (!active() || signal.aborted) throw failure('aborted', '请求已取消');

    const original = history ? context.panelSnapshot : before;
    if (sourcePage && sender.documentId && original && accountId === original.account.id &&
        (action.type === 'add' || (action.type === 'remove' && (history || original.details.starred === true))) &&
        original.collections.every(c => /^list-[1-9]\d*$/.test(c.id)) &&
        original.collections.some(c => c.id === action.id)) {
      const after = await submitForm(context, original, action, beforeWrite, validateFresh);
      if (after) return after;
      if (!active() || signal.aborted || !await ensureEnabled()) throw failure('aborted', '请求已取消');
    }

    const page = hiddenPage(sender, repo, readers);
    try {
      await page.start();
      await page.ready(active, signal);
      if (!await page.owned() || !active() || signal.aborted) throw failure('aborted', '请求已取消');
      const cancelled = new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(failure('aborted', '请求已取消')), { once: true }));
      const stateRequest = { repo, login, stateOnly: true };
      const fresh = await Promise.race([cancelled, page.call('read', stateRequest)]);
      if (history) {
        checkedBefore(fresh, repo, login);
        if (!/^[1-9]\d*$/.test(fresh.account.id)) throw failure('identity_unknown', '缺少账号编号');
        if (accountId !== null && (fresh.account.id !== accountId || await checkSource(sender, login) !== accountId)) {
          throw failure('stale', '账号与读取时不一致');
        }
      } else {
        compare(before, fresh, repo, login);
      }
      if (!await page.owned()) throw failure('aborted', '临时页已被接管');
      if (!active() || signal.aborted) throw failure('aborted', '请求已取消');
      if (history) {
        await validateFresh(fresh);
        change = changeOf(action, fresh);
      }
      await beforeWrite();
      // 记录已落盘但原生点击尚未发生：来源、后台启用权限或自有标签失效时必须明确未提交。
      let available = false;
      try {
        available = active() && !signal.aborted && await page.owned() &&
          (!sourcePage || await checkSource(sender, login) === accountId) && await ensureEnabled() === true;
      } catch {
        available = false;
      }
      if (!available || !active() || signal.aborted) {
        throw failure('not_submitted', '写入前来源、后台权限或临时页已失效');
      }
      // 待核对记录保存后，来源页关闭、面板取消或权限撤回都不再中止本次核验。
      report?.('saving');
      const submitted = await page.call('write', {
        repo, login, action: change,
        expected: {
          itemId: fresh.item.id,
          starred: fresh.details.starred,
          collections: fresh.collections,
          membershipIds: fresh.membershipIds
        }
      });
      if (submitted?.submitted !== true) throw failure('uncertain', '原生写入未确认');
      // 保留菜单关闭后至少 800ms 的缓冲，不能在原生保存尚未启动时重载。
      const elapsed = change.type === 'add' && !fresh.details.starred && Number.isFinite(submitted.starWaitMs)
        ? Math.max(0, submitted.starWaitMs) : 0;
      const remaining = WRITE_SETTLE_MS - elapsed;
      if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
      report?.('verifying');
      return await page.reloadAndRead(stateRequest, fresh.account.id);
    } finally {
      await page.closeIfOwned();
      page.release();
    }
  }

  // 首读和保存前的只读检查共用这些提示，不向页面透传脚本异常或跳转地址。
  const readErrors = {
    login_required: 'GitHub 跳到了登录页，本次没有写入。请确认登录后重新读取。',
    page_not_ready: '后台仓库页未能加载完成，请检查网络后重试。',
    page_changed: '仓库页面发生变化，请重新读取。',
    identity_unknown: '无法核实仓库编号，请刷新仓库页。',
    menu_not_ready: 'GitHub 的列表菜单没有打开。',
    menu_unknown: 'GitHub 列表菜单还在加载或内容异常，请重新读取。',
    list_unknown: 'GitHub 列表未读全，请重新读取。',
    star_state_unknown: '无法确认 Star 状态，请刷新仓库页后重试。',
    not_public: '未确认仓库为公开，已停止读取。',
    repo_identity_missing: '后台页缺少仓库标识，暂时无法核实。请重新读取。',
    repo_identity_conflict: '后台页的仓库标识互相冲突，已停止读取。',
    repo_mismatch: '后台页标明的仓库与所选仓库不一致，已停止读取。',
    account_mismatch: 'GitHub 登录账号已变化，请刷新页面。',
    not_hidden: '后台仓库页已被接管，请重新读取。',
    action_unknown: '未找到唯一的仓库操作区，请重新读取。'
  };
  BAF.platforms.register({
    id: 'github', origins: [origin],
    capabilities: { starred: true, multipleCollections: true, createCollection: true, save: true, remove: true },
    entryScripts: ['src/ui/motion.js', 'src/ui/snapshot-panel.js', 'src/platforms/github/panel.js',
      'src/platforms/github/details.js', 'src/platforms/github/list-form.js', 'src/platforms/github/entry.js'],
    readError: code => Object.hasOwn(readErrors, code) ? readErrors[code] : null,
    readSnapshot,
    mutate
  });
})();
