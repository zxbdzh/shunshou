// 动态平台只从注册表获取脚本和站点，页面消息不能指定注入文件或权限。
(() => {
  const jobs = new Map();
  const readers = new Set();
  const sessionPrefix = 'baf_platform_job:';
  const restoring = new Map();
  let revision = 0;
  let sessionPending = Promise.resolve();
  let sessionReady;
  function sessionTask(action) {
    const next = sessionPending.then(async () => {
      // 只在 GitHub 用到 session 时初始化，旧浏览器缺少该 API 也不影响其他后台入口。
      sessionReady ||= Promise.resolve().then(() => {
        if (!chrome.storage.session) throw new Error('无法保存 GitHub 会话');
        return chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
      });
      await sessionReady;
      return action();
    });
    sessionPending = next.catch(() => {});
    return next;
  }
  function forget(tabId, clearSession = true) {
    jobs.get(tabId)?.controller.abort();
    jobs.delete(tabId);
    // 仅记录正在恢复的任务，普通标签的 loading 事件不会积累失效计数。
    restoring.delete(tabId);
    return clearSession ? sessionTask(() => chrome.storage.session.remove(sessionPrefix + tabId)) : Promise.resolve();
  }
  async function forgetPlatform(id) {
    if (id === 'github') revision++;
    for (const [tabId, job] of jobs) if (job.platform === id) {
      job.controller.abort();
      jobs.delete(tabId);
    }
    if (id !== 'github') return;
    // 即使本机目录清理失败，也必须尝试销毁会话中的提交凭据。
    await Promise.all([BAF.githubCatalog.clear(), sessionTask(async () => {
      const saved = await chrome.storage.session.get(null);
      const keys = Object.keys(saved).filter(key => key.startsWith(sessionPrefix) && saved[key]?.platform === id);
      if (keys.length) await chrome.storage.session.remove(keys);
    })]);
  }
  function persist(tabId, job) {
    if (job.platform !== 'github' || !/^[1-9]\d*$/.test(job.snapshot?.account?.id)) return Promise.resolve(false);
    return sessionTask(async () => {
      if (jobs.get(tabId) !== job || job.controller.signal.aborted) return false;
      const snapshot = job.snapshot;
      // 只存原生写前比较所需字段，README、仓库简介、密钥和模型原文均不进入 session。
      const value = {
        version: 1, tabId, platform: job.platform, documentId: job.documentId,
        url: job.url, requestId: job.requestId, used: job.used === true,
        operationId: job.operationId || '', aiRequested: job.aiRequested === true,
        snapshot: {
          platform: snapshot.platform, complete: snapshot.complete,
          account: { id: snapshot.account.id, name: snapshot.account.name },
          item: { id: snapshot.item.id, title: snapshot.item.title, kind: snapshot.item.kind },
          details: { starred: snapshot.details.starred },
          collections: snapshot.collections.map(({ id, title }) => ({ id, title })),
          membershipIds: [...snapshot.membershipIds]
        }
      };
      if (job.recommendation) value.recommendation = {
        category: job.recommendation.category || '',
        suggestions: (job.recommendation.suggestions || []).map(({ id }) => ({ id }))
      };
      await chrome.storage.session.set({ [sessionPrefix + tabId]: value });
      return jobs.get(tabId) === job && !job.controller.signal.aborted;
    });
  }
  async function restore(tabId) {
    if (jobs.has(tabId)) return jobs.get(tabId);
    if (restoring.has(tabId)) return restoring.get(tabId).promise;
    const token = {};
    const currentRevision = revision;
    restoring.set(tabId, token);
    token.promise = sessionTask(async () => {
      if (restoring.get(tabId) !== token || currentRevision !== revision) return;
      const saved = (await chrome.storage.session.get(sessionPrefix + tabId))[sessionPrefix + tabId];
      if (restoring.get(tabId) !== token || currentRevision !== revision) return;
      if (saved?.version !== 1 || saved.tabId !== tabId || saved.platform !== 'github' ||
          typeof saved.documentId !== 'string' || typeof saved.requestId !== 'string' || !saved.requestId ||
          BAF.platforms.match(saved.url) !== 'github' || !/^[1-9]\d*$/.test(saved.snapshot?.account?.id) || !saved.snapshot.item ||
          !Array.isArray(saved.snapshot.collections) || !Array.isArray(saved.snapshot.membershipIds) ||
          typeof saved.snapshot.details?.starred !== 'boolean') return;
      const job = { ...saved, controller: new AbortController(), restored: true };
      jobs.set(tabId, job);
      return job;
    }).finally(() => {
      if (restoring.get(tabId) === token) restoring.delete(tabId);
    });
    return token.promise;
  }
  const key = id => 'platform:' + id;
  const hosts = adapter => adapter.origins.map(origin => origin + '/*');
  const allowed = adapter => chrome.permissions.contains({ origins: hosts(adapter), permissions: ['scripting'] });
  const selected = async id => (await chrome.storage.local.get(key(id)))[key(id)] === true;
  const enabled = async adapter => await selected(adapter.id) && await allowed(adapter);
  const failure = { ok: false, error: '未能核实账号、公开仓库或完整列表，请检查登录和站点权限后重试。' };

  const readErrors = {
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

  async function configure(adapter, enable) {
    const id = adapter.id;
    const registration = 'platform-' + id;
    if (!enable) {
      const cleared = forgetPlatform(id);
      await chrome.storage.local.set({ [key(id)]: false });
      await cleared.catch(() => {});
      // 权限撤回后可能已看不到原 URL，仍需通知加载过的内容脚本移除入口。
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(tabs.map(tab =>
        chrome.tabs.sendMessage(tab.id, { type: 'platform:disable', platform: id }, { frameId: 0 })));
      if (chrome.scripting) {
        await chrome.scripting.unregisterContentScripts({ ids: [registration] }).catch(() => {});
      }
      return;
    }
    if (!await allowed(adapter)) throw new Error();
    // 停用期间清理失败时，重新启用前必须先清掉旧提交凭据。
    if (id === 'github' && !await selected(id)) await forgetPlatform(id);
    const script = { id: registration, matches: hosts(adapter), js: adapter.entryScripts,
      runAt: 'document_idle', allFrames: false };
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [registration] });
    if (existing.length) await chrome.scripting.updateContentScripts([script]);
    else await chrome.scripting.registerContentScripts([script]);
    await chrome.storage.local.set({ [key(id)]: true });
    // 注册和开关已保存。旧页补挂不能卡住开关队列，休眠页恢复时入口会先复核启用状态。
    const tabs = await chrome.tabs.query({ url: script.matches });
    for (const tab of tabs) {
      if (!readers.has(tab.id) && !tab.discarded) {
        chrome.scripting.executeScript({ target: { tabId: tab.id }, files: script.js }).catch(() => {});
      }
    }
  }

  // 串行处理开关与撤权，旧的授权检查不能覆盖后来的关闭。
  let pending = Promise.resolve();
  function schedule(action) {
    const next = pending.then(action);
    pending = next.catch(() => {});
    return next;
  }

  async function receive(message, sender) {
    if (sender.id !== chrome.runtime.id) return failure;
    if (message.type.startsWith('github:')) {
      return BAF.githubMessages.receive(message, sender, { jobs, readers, enabled, restore, persist, forget });
    }
    const options = sender.url === chrome.runtime.getURL('src/pages/options.html') ||
      sender.url?.startsWith(chrome.runtime.getURL('src/pages/options.html#'));
    const internal = options || sender.url === chrome.runtime.getURL('src/pages/popup.html');
    const id = internal ? message.platform : BAF.platforms.match(sender.url);
    const adapter = BAF.platforms.get(id);
    if (!adapter?.entryScripts || (!internal && (sender.frameId !== 0 || !sender.documentId ||
        !sender.tab || readers.has(sender.tab.id)))) return failure;
    if (message.type === 'platform:configure') {
      if (!options || typeof message.enabled !== 'boolean') return failure;
      await schedule(() => configure(adapter, message.enabled));
      return { ok: true };
    }
    if (message.type === 'platform:status') return { ok: true, enabled: await enabled(adapter) };
    if (internal || typeof message.requestId !== 'string' || !message.requestId || message.requestId.length > 128) return failure;

    const source = sender.tab.id;
    if (message.type === 'platform:cancel') {
      const old = jobs.get(source) || (id === 'github' ? await restore(source) : undefined);
      if (old?.documentId === sender.documentId && old.url === sender.url && old.requestId === message.requestId) {
        await forget(source, old.platform === 'github');
      }
      return { ok: true };
    }
    if (message.type !== 'platform:prepare') return failure;
    const cleared = forget(source, id === 'github' || jobs.get(source)?.platform === 'github').catch(() => false);
    const controller = new AbortController();
    const job = { platform: id, documentId: sender.documentId, requestId: message.requestId, controller, url: sender.url };
    jobs.set(source, job);
    const active = () => !controller.signal.aborted && jobs.get(source) === job;
    const catalog = BAF.githubCatalog;
    const token = catalog.generation;
    let owner;
    const sameSource = async () => {
      if (!owner || !active() || token !== catalog.generation || !await enabled(adapter)) return false;
      const who = await BAF.githubMessages.identify(source, sender.documentId).catch(() => null);
      return active() && token === catalog.generation && who?.url === sender.url &&
        who.id === owner && who.name === message.login;
    };
    // 通过原文档单独发送预览。未通过 readSnapshot 前绝不创建可提交的 job.snapshot。
    const onSource = async accountId => {
      if (id !== 'github' || !/^[1-9]\d*$/.test(accountId)) return;
      owner = accountId;
      const cached = await catalog.get(owner).catch(() => null);
      if (!cached?.collections.length || !await sameSource()) return;
      await chrome.tabs.sendMessage(source, { type: 'github:catalog', requestId: job.requestId,
        accountId: owner, repo: message.repo, ...cached }, { documentId: sender.documentId }).catch(() => {});
    };
    try {
      await cleared;
      if (!active()) return failure;
      if (!await enabled(adapter)) return id === 'github'
        ? { ok: false, error: 'GitHub 已关闭或站点权限已撤回。' } : failure;
      const snapshot = await BAF.platforms.readSnapshot(id, {
        sender, message, active, readers, signal: controller.signal, onSource
      });
      if (!snapshot || !await enabled(adapter) || !active()) return failure;
      job.snapshot = snapshot;
      if (id === 'github' && /^[1-9]\d*$/.test(snapshot.account.id) && !await persist(source, job)) return failure;
      if (id !== 'github') return { ok: true, snapshot };
      // 页面只需展示字段，仓库简介、README 和学习数据留在后台。
      const readOnly = !/^[1-9]\d*$/.test(snapshot.account.id);
      if (!readOnly) await catalog.remember(snapshot, token).catch(() => {});
      const state = !readOnly && await BAF.githubAI.state(snapshot.account).catch(() => null);
      if (!active()) return failure;
      return { ok: true, snapshot: { ...snapshot, details: { starred: snapshot.details.starred },
        readOnly, canRecommend: !!(state?.configured && state.consent) } };
    } catch (error) {
      if (job.snapshot) {
        if (active()) await forget(source, id === 'github').catch(() => {});
        return { ok: false, error: '无法保存本次面板状态，请重新读取。' };
      }
      if (id !== 'github' || !active()) return failure;
      if (!await enabled(adapter)) return { ok: false, error: 'GitHub 已关闭或站点权限已撤回。' };
      const code = error?.code;
      const retain = !['account_mismatch', 'not_public', 'repo_mismatch', 'page_changed',
        'repo_identity_missing', 'repo_identity_conflict', 'identity_unknown'].includes(code) && await sameSource();
      const reason = Object.hasOwn(readErrors, code) ? readErrors[code] : '后台仓库页读取中断，请重新读取。';
      return { ok: false, error: reason, previewAccountId: retain ? owner : null };
    } finally {
      if (jobs.get(source) === job && !job.snapshot) await forget(source, id === 'github').catch(() => {});
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (typeof message?.type !== 'string' || !/^(platform|github):/.test(message.type)) return false;
    receive(message, sender).then(respond, () => respond(failure));
    return true;
  });
  chrome.tabs.onRemoved.addListener(tabId => { forget(tabId).catch(() => {}); });
  chrome.tabs.onUpdated?.addListener((tabId, change) => {
    if (change.status === 'loading' || change.url) forget(tabId).catch(() => {});
  });

  function reconcile() {
    for (const adapter of BAF.platforms.list()) {
      if (!adapter.entryScripts) continue;
      schedule(async () => {
        if (await selected(adapter.id)) await configure(adapter, await allowed(adapter));
      });
    }
  }
  chrome.permissions.onRemoved.addListener(removed => {
    for (const adapter of BAF.platforms.list()) {
      if (adapter.entryScripts && (!removed || removed.permissions?.includes('scripting') ||
          removed.origins?.some(origin => origin === '<all_urls>' || hosts(adapter).includes(origin)))) {
        forgetPlatform(adapter.id).catch(() => {});
      }
    }
    reconcile();
  });
  chrome.runtime.onInstalled.addListener(reconcile);
  chrome.runtime.onStartup.addListener(reconcile);
})();
