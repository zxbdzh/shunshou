// 工具栏弹窗：先讲清视频页怎么用，再放两个常改的开关；改动即存，完整设置跳 options.html。
(function () {
  const $ = id => document.getElementById(id);
  const statusEl = $('status');

  function setStatus(text, kind = '') {
    statusEl.textContent = text;
    statusEl.className = `status ${kind}`;
    if (!text) return;
    setTimeout(() => {
      // 只清掉自己写的那条，避免覆盖后续操作的状态
      if (statusEl.textContent === text) statusEl.textContent = '';
    }, 1600);
  }

  async function patch(changes) {
    try {
      await BAF.storage.saveSettings(changes);
      setStatus('已保存', 'ok');
    } catch (error) {
      // 保存失败时把开关拨回真实设置，免得界面显示成已生效
      await load();
      setStatus(`保存失败：${error.message}`, 'err');
    }
  }

  function openSettings(hash) {
    // openOptionsPage 走 manifest 里的 options_page，不需要额外权限
    if (chrome.runtime.openOptionsPage && !hash) {
      chrome.runtime.openOptionsPage();
      window.close();
    } else {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/options.html' + (hash || '')) });
      window.close();
    }
  }

  async function load() {
    // 未授权的网站可能没有 URL；不为判断工具栏状态额外索取浏览记录权限。
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url?.startsWith('https://github.com/')) {
      const state = await chrome.runtime.sendMessage({ type: 'platform:status', platform: 'github' }).catch(() => null);
      $('github').hidden = false;
      $('githubState').textContent = !state?.ok ? '状态未知' : state.enabled ? '已启用' : '未启用';
      $('githubState').className = state?.enabled ? 'enabled' : '';
      $('githubHint').textContent = state?.enabled
        ? '点 Star 旁的「AI 收藏」，手选列表或查看推荐。'
        : '开启后可在仓库页和搜索结果中查看收藏位置。';
      if (!state?.ok) $('githubHint').textContent = '无法读取状态，请在设置中检查网站权限。';
      document.querySelector('.foot-links').hidden = true;
      $('platformSettings').hidden = false;
      $('githubHistory').hidden = !state?.enabled;
      return;
    }
    let s;
    try {
      s = await BAF.storage.getSettings();
    } catch (error) {
      // 读不到设置就只显示错误，不显示开关，否则用户以为改的是真设置
      $('loadError').hidden = false;
      $('loadErrorText').textContent = `${error.message}。请关掉弹窗再打开一次。`;
      $('needSetup').hidden = true;
      $('ready').hidden = true;
      return;
    }
    $('loadError').hidden = true;
    $('autoFavorite').checked = s.autoFavorite;
    // 旧的 ask 等同于没开；这里不再问，直接按开关显示
    $('nativeFavorite').checked = s.nativeFavorite === 'on';

    // 未连接时，体验和设置分别跳到对应位置。
    const needSetup = !s.baseUrl || !s.model;
    $('needSetup').hidden = !needSetup;
    $('ready').hidden = needSetup;
  }

  $('autoFavorite').addEventListener('change', event => {
    patch({ autoFavorite: event.target.checked });
  });
  $('nativeFavorite').addEventListener('change', event => {
    patch({ nativeFavorite: event.target.checked ? 'on' : 'off' });
  });
  $('openSettings').addEventListener('click', () => openSettings());
  $('setupNow').addEventListener('click', () => openSettings('#sec-model'));
  $('tryDemo').addEventListener('click', () => openSettings('#demo'));
  $('retryLoad').addEventListener('click', load);

  load();
})();
