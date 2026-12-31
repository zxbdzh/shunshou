// 平台开关与 GitHub AI 数据许可。开关即时保存；许可按账号和服务来源绑定，写入前重新核对两者。
(() => {
  const $ = id => document.getElementById(id);
  const toggle = $('githubEnabled');
  const disconnect = $('githubDisconnect');
  const disconnectHint = $('githubDisconnectHint');
  const status = $('githubStatus');
  const loginHint = $('githubLoginHint');
  const retry = $('githubRetry');
  const aiBox = $('githubAI');
  const accountEl = $('githubAccount');
  const aiState = $('githubAIState');
  const consentAi = $('githubConsentAi');
  const consentManual = $('githubConsentManual');
  const learning = $('githubLearning');
  const saveBtn = $('githubSave');
  const clearBtn = $('githubClear');
  const catalogStatus = $('githubCatalogStatus');
  const clearCatalog = $('githubClearCatalog');
  const aiStatus = $('githubAIStatus');

  const platform = (type, enabled) => chrome.runtime.sendMessage({ type, platform: 'github', enabled });
  const github = message => chrome.runtime.sendMessage(message).catch(() => null);
  const CLEAR_LABEL = '清除这个账号的改选习惯（保留同意）';

  let busy = false;
  let aiBusy = false;
  let clearing = false; // 清除要连点两次确认，避免误触丢掉习惯记录
  let shown = null; // 当前展示的账号与许可状态，写入前用来发现账号或服务来源变化
  let generation = 0;

  // 仅给只读查询设超时。不会放弃已派发的写入或自动重做授权。
  async function timedRead(request) {
    let timer;
    try {
      return await Promise.race([request, new Promise(resolve => {
        timer = setTimeout(() => resolve({ ok: false, error: '检测超时，请刷新 GitHub 页面后重新检测。' }), 5000);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  function setAIStatus(text, kind = '') {
    aiStatus.textContent = text;
    aiStatus.className = `status ${kind}`;
  }

  function syncLearning() {
    learning.disabled = !consentAi.checked || aiBusy;
  }

  function renderCatalog(at) {
    clearCatalog.disabled = aiBusy || !Number.isFinite(at);
    catalogStatus.textContent = Number.isFinite(at) ? '上次更新：' + new Date(at).toLocaleString() : '当前账号暂无缓存';
  }

  function renderAccount(result) {
    shown = result;
    aiBox.hidden = !result;
    disconnect.disabled = !result || busy || aiBusy;
    if (!result) return;
    renderCatalog(result.catalogAt);
    accountEl.textContent = `当前账号：${result.account.name}`;
    if (!result.configured) {
      aiState.textContent = '还没有配置 AI 服务，先在上面保存服务，才能同意启用 AI。手动分类不受影响。';
    } else if (result.consent) {
      aiState.textContent = `已同意把仓库资料和列表名称发给 ${result.origin}。`;
    } else {
      aiState.textContent = `当前 AI 服务：${result.origin}。选好下面的许可后保存。`;
    }
    consentAi.disabled = !result.configured || aiBusy;
    consentManual.disabled = aiBusy;
    (result.consent && result.configured ? consentAi : consentManual).checked = true;
    learning.checked = result.learning === true;
    syncLearning();
  }

  async function readAccount() {
    const token = generation;
    const result = await timedRead(github({ type: 'github:account' }));
    if (token !== generation) return null;
    if (result?.ok && /^[1-9]\d*$/.test(result.account?.id) && result.account.name) return result;
    // AI 区在身份不明时必须隐藏，因此失败原因和重试入口放在开关下方。
    renderAccount(null);
    status.textContent = result?.error || '没能读取 GitHub 账号，请重新检测。';
    loginHint.hidden = retry.disabled = false;
    return null;
  }

  // 账号或服务来源变了就不能沿用刚才看到的许可，先让用户重新确认。
  async function recheck() {
    const token = generation;
    status.textContent = '正在复核 GitHub 账号…';
    const latest = await readAccount();
    if (!latest || token !== generation) return null;
    status.textContent = 'GitHub 已启用，使用网页登录账号。';
    if (!shown || latest.account.id !== shown.account.id || latest.account.name !== shown.account.name) {
      renderAccount(latest);
      setAIStatus('GitHub 账号已变化，已切换到新账号，请重新确认许可。', 'err');
      return null;
    }
    if (latest.origin !== shown.origin || latest.configured !== shown.configured) {
      renderAccount(latest);
      setAIStatus('AI 服务来源已变化，请重新确认许可后保存。', 'err');
      return null;
    }
    return latest;
  }

  function setClearing(value) {
    clearing = value;
    clearBtn.textContent = value ? '再点一次确认清除改选习惯' : CLEAR_LABEL;
  }

  async function write(message, done) {
    if (busy || aiBusy || !shown) return;
    const token = generation;
    aiBusy = true;
    saveBtn.disabled = clearBtn.disabled = true;
    consentAi.disabled = consentManual.disabled = true;
    syncLearning();
    try {
      const latest = await recheck();
      if (!latest) return;
      const result = await github({ ...message, accountId: latest.account.id, origin: latest.origin });
      if (token !== generation) return;
      if (!result?.ok) {
        setAIStatus(result?.error || '没能保存，请重试。', 'err');
        return;
      }
      renderAccount(result);
      setAIStatus(done, 'ok');
    } finally {
      aiBusy = false;
      saveBtn.disabled = clearBtn.disabled = false;
      if (shown) renderAccount(shown);
    }
  }

  async function refresh(notice = '') {
    // 禁用、跨页设置变化或新一轮检测都必须先撤下旧许可，迟到的结果不能复活它。
    const token = ++generation;
    renderAccount(null);
    setClearing(false);
    setAIStatus('');
    loginHint.hidden = retry.disabled = true;
    status.textContent = '正在检查站点权限…';
    const result = await timedRead(platform('platform:status').catch(() => null));
    if (token !== generation) return;
    if (!result?.ok) {
      toggle.disabled = true;
      disconnect.hidden = disconnectHint.hidden = true;
      status.textContent = result?.error || '无法检查平台状态，请重新检测。';
      loginHint.hidden = retry.disabled = false;
      return;
    }
    toggle.disabled = false;
    toggle.checked = result.enabled;
    disconnect.hidden = disconnectHint.hidden = !result.enabled;
    if (!result.enabled) {
      status.textContent = notice || '开启 GitHub 需要允许访问 github.com。';
      return;
    }
    status.textContent = 'GitHub 已启用，正在检测当前账号…';
    const account = await readAccount();
    if (token !== generation || !account) return;
    renderAccount(account);
    status.textContent = notice || 'GitHub 已启用，使用网页登录账号。';
  }

  retry.addEventListener('click', () => {
    if (!busy && !aiBusy && !retry.disabled) refresh();
  });

  toggle.addEventListener('change', async () => {
    const enabled = toggle.checked;
    generation++;
    renderAccount(null);
    loginHint.hidden = retry.disabled = true;
    status.textContent = enabled ? '正在开启 GitHub…' : '正在关闭 GitHub…';
    toggle.disabled = busy = true;
    let notice;
    try {
      if (enabled && !await chrome.permissions.request({ permissions: ['scripting'], origins: ['https://github.com/*'] })) {
        notice = '未获得授权，GitHub 仍处于关闭状态。';
      } else if (!(await platform('platform:configure', enabled))?.ok) {
        throw new Error();
      }
    } catch {
      notice = '未能更改平台状态，请检查站点权限后重试。';
    } finally {
      busy = false;
      await refresh(notice);
    }
  });

  disconnect.addEventListener('click', async () => {
    if (busy || aiBusy || !toggle.checked || !shown) return;
    busy = toggle.disabled = disconnect.disabled = true;
    let notice;
    try {
      // 先撤当前账号的同意，再停用并注销脚本。不能替其他账号更改许可。
      const account = await recheck();
      if (!account) return;
      if (account.consent) {
        const result = await github({ type: 'github:consent', accountId: account.account.id,
          consent: false, origin: account.origin, learning: false });
        if (!result?.ok || result.consent !== false) throw new Error();
      }
      if (!(await platform('platform:configure', false))?.ok) throw new Error();
      // 自定义服务可能使用同一主机，不能撤掉该服务需要的访问权限。
      const settings = await BAF.storage.getSettings();
      const shared = settings.baseUrl && new URL(settings.baseUrl).hostname === 'github.com';
      const origins = shared ? [] : ['https://github.com/*'];
      const permissions = ['scripting'];
      await chrome.permissions.remove({ origins, permissions });
      const grants = await chrome.permissions.getAll();
      if (grants.permissions.includes('scripting') || origins.some(site => grants.origins.includes(site))) throw new Error();
      notice = shared ? '已关闭 GitHub，保留 AI 服务共用的站点权限。' : '已关闭 GitHub 并撤回权限。';
    } catch {
      notice = '未能确认全部权限已撤回，请检查扩展管理页。';
    } finally {
      busy = false;
      if (notice) await refresh(notice);
      else {
        toggle.disabled = false;
        disconnect.disabled = !shown;
      }
    }
  });
  consentAi.addEventListener('change', () => { setClearing(false); syncLearning(); });
  consentManual.addEventListener('change', () => { setClearing(false); syncLearning(); });
  saveBtn.addEventListener('click', () => {
    setClearing(false);
    const consent = consentAi.checked;
    write({ type: 'github:consent', consent, learning: consent && learning.checked },
      consent ? '已保存许可。' : '已设为仅手动分类，不会调用 AI。');
  });
  clearBtn.addEventListener('click', () => {
    if (!clearing) {
      setClearing(true);
      setAIStatus('只会清除这个账号的改选习惯，同意和许可保持不变。再点一次确认。');
      return;
    }
    setClearing(false);
    write({ type: 'github:clear' }, '已清除改选习惯，许可保持不变。');
  });

  clearCatalog.addEventListener('click', async () => {
    if (aiBusy || busy || !shown || clearCatalog.disabled) return;
    clearCatalog.disabled = true;
    try {
      const account = await recheck();
      if (!account) return;
      const result = await github({ type: 'github:clearCatalog', accountId: account.account.id });
      if (result?.ok && result.account?.id === shown?.account.id) {
        shown.catalogAt = null;
        catalogStatus.textContent = '目录缓存已清除，收藏和历史不变。';
      } else {
        catalogStatus.textContent = '未能清除目录缓存，请重新确认账号。';
      }
    } finally {
      clearCatalog.disabled = !Number.isFinite(shown?.catalogAt);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (!busy && area === 'local' && changes['platform:github']) refresh();
    if (!busy && area === 'local' && shown && changes.baf_github_catalogs) {
      shown.catalogAt = changes.baf_github_catalogs.newValue?.[shown.account.id]?.at ?? null;
      renderCatalog(shown.catalogAt);
    }
  });
  setClearing(false);
  refresh();
})();
