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

    // 没填模型时不能讲用法（点了没反应），只给去体验和去设置两个入口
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
  $('setupNow').addEventListener('click', () => openSettings());
  $('tryDemo').addEventListener('click', () => openSettings('#demo'));
  $('retryLoad').addEventListener('click', load);

  load();
})();
