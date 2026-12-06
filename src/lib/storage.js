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
    // 点 B 站原生收藏时是否也跑 AI：ask 首次询问 / on 开启 / off 关闭
    nativeFavorite: 'ask'
  };

  function getSettings() {
    return new Promise(resolve => {
      chrome.storage.local.get(KEY, data => {
        resolve(Object.assign({}, DEFAULTS, data[KEY] || {}));
      });
    });
  }

  function saveSettings(patch) {
    return getSettings().then(current => {
      const next = Object.assign({}, current, patch);
      return new Promise(resolve => {
        chrome.storage.local.set({ [KEY]: next }, () => resolve(next));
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
