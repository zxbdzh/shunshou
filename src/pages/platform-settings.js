// 平台开关与 GitHub AI 数据许可。开关即时保存；许可按账号和服务来源绑定，写入前重新核对两者。
(() => {
  const $ = id => document.getElementById(id);
  const toggle = $('githubEnabled');
  const disconnect = $('githubDisconnect');
  const disconnectHint = $('githubDisconnectHint');
  const status = $('githubStatus');
  const loginHint = $('githubLoginHint');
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

  async function loadAccount() {
    const result = await github({ type: 'github:account' });
    const ok = !!result?.ok && !!result.account?.id;
    renderAccount(ok ? result : null);
    loginHint.hidden = ok;
    setAIStatus(ok ? '' : (result?.error || '没能确认当前 GitHub 账号。'), ok ? '' : 'err');
  }

  // 账号或服务来源变了就不能沿用刚才看到的许可，先让用户重新确认。
  async function recheck() {
    const latest = await github({ type: 'github:account' });
    if (!latest?.ok || !latest.account?.id) {
      renderAccount(null);
      loginHint.hidden = false;
      setAIStatus(latest?.error || '没能确认当前 GitHub 账号，请刷新设置页。', 'err');
      return null;
    }
    if (!shown || latest.account.id !== shown.account.id) {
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
    if (aiBusy || !shown) return;
    aiBusy = true;
    saveBtn.disabled = clearBtn.disabled = true;
    consentAi.disabled = consentManual.disabled = true;
    syncLearning();
    try {
      const latest = await recheck();
      if (!latest) return;
      const result = await github({ ...message, accountId: latest.account.id, origin: latest.origin });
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

  async function refresh(notice) {
    try {
      const result = await platform('platform:status');
      if (!result?.ok) throw new Error();
      toggle.checked = result.enabled;
      disconnect.hidden = disconnectHint.hidden = !result.enabled;
      disconnect.disabled = false;
      toggle.disabled = false;
      status.textContent = notice || (result.enabled ? 'GitHub 已启用，使用网页登录账号。' : '开启 GitHub 需要允许访问 github.com。');
      if (result.enabled) await loadAccount();
      else {
        renderAccount(null);
        loginHint.hidden = true;
        setAIStatus('');
      }
    } catch {
      toggle.disabled = true;
      status.textContent = '无法检查平台状态，请刷新设置页。';
    }
  }

  toggle.addEventListener('change', async () => {
    const enabled = toggle.checked;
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
    if (busy || aiBusy || !toggle.checked) return;
    busy = toggle.disabled = disconnect.disabled = true;
    let notice;
    try {
      // 先撤当前账号的同意，再停用并注销脚本。不能替其他账号更改许可。
      const account = shown && await recheck();
      if (!account) {
        notice = '请先打开已登录的 GitHub 页面，刷新本页核实账号后再撤回。';
      } else {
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
      }
    } catch {
      notice = '未能确认全部权限已撤回，请检查扩展管理页。';
    } finally {
      busy = false;
      await refresh(notice);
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
