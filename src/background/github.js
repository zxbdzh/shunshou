// 页面只能提交意图。账号、收藏目录、服务地址和可移出的操作由扩展核对。
(() => {
  const stale = { ok: false, code: 'stale', error: '页面或账号已变化，请重新打开「AI 收藏」。' };
  const noAccount = { ok: false, error: '请在同一窗口打开已登录的 GitHub 页面，再刷新这里。' };
  const entryUrl = name => chrome.runtime.getURL('src/pages/' + name + '.html');

  async function identify(tabId, documentId) {
    const target = { tabId };
    if (documentId) target.documentIds = [documentId];
    const [read] = await chrome.scripting.executeScript({
      target,
      func: () => {
        if (location.origin !== 'https://github.com') return null;
        const meta = key => document.querySelector('meta[name="' + key + '"]')?.content;
        return { id: meta('octolytics-actor-id'), name: meta('user-login'), url: location.href };
      }
    });
    const account = read?.result;
    return /^[1-9]\d*$/.test(account?.id) && account.name ? account : null;
  }

  // 不取历史最后一次账号，也不在多个冲突的登录状态中猜测。
  async function visibleAccount(sender, readers) {
    const tabs = await chrome.tabs.query({ windowId: sender.tab.windowId, url: 'https://github.com/*' });
    let current;
    for (const tab of tabs) {
      if (readers.has(tab.id) || tab.discarded) continue;
      const account = await identify(tab.id).catch(() => null);
      if (!account || (current && (current.id !== account.id || current.name !== account.name))) return null;
      current = { id: account.id, name: account.name };
    }
    return current;
  }

  async function extensionPage(message, sender, options, context) {
    const account = await visibleAccount(sender, context.readers);
    if (!account || !await context.ensureEnabled()) return noAccount;
    // 管理页切换账号时，之前加载的历史不能作为写入许可。
    const permitted = context.ensureEnabled;
    context.ensureEnabled = async () => await permitted() &&
      (await visibleAccount(sender, context.readers))?.id === account.id;
    const ai = BAF.githubAI;
    const accountInfo = async state => ({ ok: true, account, ...state,
      catalogAt: options ? (await BAF.githubCatalog.get(account.id).catch(() => null))?.at ?? null : null });
    if (message.type === 'github:account') return accountInfo(await ai.state(account));
    if (message.accountId !== account.id) return noAccount;
    if (options) {
      if (message.type === 'github:clearCatalog') {
        if (!await context.ensureEnabled()) return noAccount;
        await BAF.githubCatalog.clear(account.id);
        return accountInfo(await ai.state(account));
      }
      if (message.type === 'github:clear') return accountInfo(await ai.clear(account));
      if (message.type !== 'github:consent' || typeof message.consent !== 'boolean' ||
          typeof message.learning !== 'boolean') return stale;
      const state = await ai.state(account);
      if (message.consent && (!state.configured || state.origin !== message.origin)) return stale;
      return accountInfo(await ai.configure(account, message));
    }
    if (message.type === 'github:history') {
      const records = await BAF.githubOperations.list(account.id);
      if (!await context.ensureEnabled()) return noAccount;
      return { ok: true, records };
    }
    if (!['github:verify', 'github:remove', 'github:dismiss'].includes(message.type)) return stale;
    return BAF.githubOperations.handle(context, account, message.operationId, message.type.slice(7));
  }

  async function receive(message, sender, { jobs, readers, enabled, restore, persist, forget }) {
    if (sender.id !== chrome.runtime.id || (sender.frameId != null && sender.frameId !== 0)) return stale;
    const page = sender.url?.split('#')[0];
    const options = page === entryUrl('options');
    const history = page === entryUrl('manage');
    const adapter = BAF.platforms.get('github');
    if (options || history) {
      // 扩展页面可能没有 sender.tab。优先按浏览器提供的文档找窗口，只有唯一窗口时才允许回退。
      if (!Number.isInteger(sender.tab?.windowId)) {
        const contexts = sender.documentId && chrome.runtime.getContexts
          ? await chrome.runtime.getContexts({ documentIds: [sender.documentId] }) : [];
        let windowId = contexts[0]?.windowId;
        if (!Number.isInteger(windowId) || windowId < 0) {
          const windows = new Set((await chrome.tabs.query({ url: 'https://github.com/*' }))
            .filter(tab => !readers.has(tab.id)).map(tab => tab.windowId));
          if (windows.size !== 1) return noAccount;
          [windowId] = windows;
        }
        if (!Number.isInteger(windowId) || windowId < 0) return noAccount;
        sender = { ...sender, tab: { windowId } };
      }
    } else if (!sender.tab || sender.frameId !== 0 || !sender.documentId ||
        readers.has(sender.tab.id) || BAF.platforms.match(sender.url) !== 'github') return stale;
    const ensureEnabled = () => enabled(adapter);
    if (!await ensureEnabled()) return { ok: false, error: '请先在「支持的平台」开启 GitHub。' };
    const context = { sender, readers, ensureEnabled, active: () => true, signal: new AbortController().signal };
    if (options || history) return extensionPage(message, sender, options, context);
    if (message.type === 'github:open') {
      if (!['settings', 'history'].includes(message.page)) return stale;
      const url = message.page === 'history' ? entryUrl('manage') + '#github-history' : entryUrl('options') + '#sec-platforms';
      await chrome.tabs.create({ windowId: sender.tab.windowId, url });
      return { ok: true };
    }

    const job = await restore(sender.tab.id);
    const fromResult = message.type === 'github:verify' || message.type === 'github:remove';
    if (!job?.snapshot || job.platform !== 'github') return stale;
    if (job.documentId !== sender.documentId || job.url !== sender.url) return stale;
    if (fromResult ? !message.operationId || message.operationId !== job.operationId : message.requestId !== job.requestId) return stale;
    const { snapshot, controller } = job;
    if (!/^[1-9]\d*$/.test(snapshot.account.id)) {
      return { ok: false, code: 'identity_unknown', error: '无法确认账号编号，请刷新 GitHub 后重试。' };
    }
    const active = () => jobs.get(sender.tab.id) === job && !controller.signal.aborted;
    const canUse = async () => {
      if (!active()) return false;
      if (!await ensureEnabled()) {
        if (active()) await forget(sender.tab.id);
        return false;
      }
      const who = await identify(sender.tab.id, sender.documentId).catch(() => null);
      const same = who?.url === job.url && who.id === snapshot.account.id && who.name === snapshot.account.name;
      if (!same && active()) await forget(sender.tab.id);
      return active() && same;
    };
    if (!await canUse()) return stale;
    Object.assign(context, { active, signal: controller.signal, ensureEnabled: canUse });
    if (fromResult) {
      if (job.handling) return stale;
      context.panelSnapshot = snapshot;
      job.handling = true;
      try {
        return await BAF.githubOperations.handle(context, snapshot.account, message.operationId, message.type.slice(7));
      } finally { job.handling = false; }
    }
    if (job.used) return stale;
    if (message.type === 'github:recommend') {
      // 恢复不自动重发 AI；主动重试只有内存中仍有完整资料时才可继续。
      if (job.restored) return { ...stale, error: '后台会话已恢复，重新推荐前请先重新读取仓库。当前选择仍可提交。' };
      if (message.explicit !== true && job.recommendation) return {
        ...job.recommendation, newTitle: job.recommendation.newTitle?.title || ''
      };
      if (job.asking || (message.explicit !== true && job.aiRequested)) return stale;
      job.asking = true;
      job.aiRequested = true;
      try {
        if (!await persist(sender.tab.id, job) || !await canUse() || job.used) return stale;
        const response = await BAF.githubAI.recommend(snapshot, async () => !job.used && await canUse());
        if (job.used || !await canUse()) return stale;
        if (!response.ok) return response;
        job.recommendation = response;
        if (!await persist(sender.tab.id, job) || !await canUse() || job.used) return stale;
        return { ...response, newTitle: response.newTitle?.title || '' };
      } finally { job.asking = false; }
    }
    if (message.type !== 'github:save' || (message.collectionId !== undefined) === (message.create !== undefined)) return stale;
    const action = message.create ? { type: 'create', title: message.create.title, isPrivate: message.create.isPrivate }
      : { type: 'add', id: message.collectionId };
    // 在第一个异步写入点前消费请求。操作结果丢失也不能重放。
    job.used = true;
    if (!await persist(sender.tab.id, job) || !await canUse()) return stale;
    if (action.type === 'create') {
      const token = BAF.githubCatalog.generation;
      context.rememberCatalog = fresh => BAF.githubCatalog.remember(fresh, token).catch(() => {});
    }
    // 进度只回给发起保存的文档，面板关闭或消息送达失败都不能中断写后核对。
    context.report = stage => {
      if (!active()) return;
      chrome.tabs.sendMessage(sender.tab.id, { type: 'github:saveProgress', requestId: job.requestId,
        accountId: snapshot.account.id, repo: snapshot.item.title, stage },
        { documentId: job.documentId }).catch(() => {});
    };
    const response = await BAF.githubOperations.run(context, snapshot, action);
    const record = response.record;
    job.operationId = record?.id;
    // 提交权已提前消费，操作结果以历史和回读为准；补记操作号失败不能把已保存误报成未提交。
    if (active() && record?.id) await persist(sender.tab.id, job).catch(() => {});
    if (record?.status === 'saved' && record.canRemove && job.recommendation?.suggestions?.length) {
      await BAF.githubAI.learn(snapshot, job.recommendation, record.collectionId).catch(() => {});
    }
    return response;
  }
  BAF.githubMessages = { receive, identify };
})();
