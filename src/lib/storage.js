// 内容脚本与设置页共用的本地存储封装。
// 注意：MV3 内容脚本不支持 ES module，这里用普通脚本 + 全局命名空间。
(function () {
  const KEY = 'baf_settings';

  const DEFAULTS = {
    protocol: 'chat',        // chat | responses | anthropic | gemini
    baseUrl: '',
    apiKey: '',
    model: '',
    confidenceThreshold: 0.8, // 高置信度直接收藏的门槛，默认 0.8
    autoFavorite: false,      // 默认关闭，必须由用户主动开启
    pauseOnFullscreenChoice: true,
    captureComments: true,
    captureDanmaku: false,
    // 现有收藏夹都不合适时，是否允许让模型建议新建
    allowNewFolder: true,
    // 联网方式：off 不联网；native 用服务商自带联网；tavily / anysearch 先搜再拼提示词
    webProvider: 'native',
    webTavilyKey: '',
    webAnysearchKey: '',
    // 初判把握达到这个值就跳过搜索与复判，省一次调用
    searchSkipThreshold: 0.85,
    // 旧版的 ask 与 off 都不主动提醒，用户可在弹窗里开启。
    nativeFavorite: 'off'
  };

  function getSettings() {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(KEY, data => {
        // 没读到原配置时不能把默认值合并后写回，避免丢失用户填好的服务。
        if (chrome.runtime?.lastError) return reject(new Error('无法读取设置，请重新打开插件后再试。'));
        resolve(Object.assign({}, DEFAULTS, data[KEY] || {}));
      });
    });
  }

  function saveSettings(patch) {
    return getSettings().then(current => {
      const next = Object.assign({}, current, patch);
      return new Promise((resolve, reject) => {
        chrome.storage.local.set({ [KEY]: next }, () => {
          if (chrome.runtime?.lastError) return reject(new Error('设置没有保存，请检查浏览器存储空间后重试。'));
          resolve(next);
        });
      });
    });
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.storage = { KEY, DEFAULTS, getSettings, saveSettings, getPreferences, savePreference, clearPreferences };

  // 偏好：用户手动改选收藏夹时留下的记录，按目标收藏夹累计。
  const PREF_KEY = 'baf_preferences';

  function getPreferences() {
    return new Promise(resolve => {
      chrome.storage.local.get(PREF_KEY, data => resolve(data[PREF_KEY] || []));
    });
  }

  function savePreference(entry) {
    return getPreferences().then(list => {
      const next = list.concat([{ ...entry, at: Date.now() }]).slice(-500); // 只保留最近 500 条，避免无限增长
      return new Promise(resolve => {
        chrome.storage.local.set({ [PREF_KEY]: next }, () => resolve(next));
      });
    });
  }

  function clearPreferences() {
    return new Promise(resolve => {
      chrome.storage.local.set({ [PREF_KEY]: [] }, () => resolve([]));
    });
  }
})();
