// 工具栏弹窗：只做三件常改的事，改动即存；完整设置跳 options.html。
(function () {
  const $ = id => document.getElementById(id);
  const statusEl = $('status');

  let saving = false;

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
    saving = true;
    try {
      await BAF.storage.saveSettings(changes);
      setStatus('已保存', 'ok');
    } catch (error) {
      setStatus('保存失败', '');
      throw error;
    } finally {
      saving = false;
    }
  }

  function openSettings() {
    // openOptionsPage 走 manifest 里的 options_page，不需要额外权限
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
      window.close();
    } else {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/options.html') });
    }
  }

  async function load() {
    const s = await BAF.storage.getSettings();
    $('autoFavorite').checked = s.autoFavorite;
    $('webProvider').value = ['off', 'native', 'tavily', 'anysearch'].includes(s.webProvider)
      ? s.webProvider
      : 'native';
    // 没填模型时，直接告诉用户要先去设置，避免在视频页点了没反应
    const needSetup = !s.baseUrl || !s.model;
    $('needSetup').classList.toggle('hidden', !needSetup);
    // 第一次打开（还没回答过）才问；答过不再出现
    $('askNative').classList.toggle('hidden', s.nativeFavorite !== 'ask');
  }

  function answerNative(value) {
    $('askNative').classList.add('hidden');
    patch({ nativeFavorite: value });
  }

  $('autoFavorite').addEventListener('change', event => {
    patch({ autoFavorite: event.target.checked });
  });
  $('webProvider').addEventListener('change', event => {
    patch({ webProvider: event.target.value });
  });
  $('openSettings').addEventListener('click', openSettings);
  $('setupNow').addEventListener('click', openSettings);
  $('askYes').addEventListener('click', () => answerNative('on'));
  $('askNo').addEventListener('click', () => answerNative('off'));

  load();
})();
