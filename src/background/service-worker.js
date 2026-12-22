// 后台 service worker：统一转发模型请求。
// 内容脚本受页面 CORS 限制，不能直接请求任意模型接口，所以由后台代发。
importScripts('../lib/ai-protocols.js', '../lib/websearch.js');

chrome.runtime.onInstalled.addListener(({ reason }) => {
  // 扩展和浏览器更新也会触发这个事件，只有首次安装才展示示例。
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return false;

  if (message.type === 'baf:ping') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return true;
  }
  // 内容脚本不能直接打开设置页，由后台代开。
  if (message.type === 'baf:open-options') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'baf:classify') {
    const { config, system, user, webSearch } = message;
    BAF.ai
      .callModel(config, { system, user, webSearch })
      .then(result => sendResponse({ ok: true, text: result.text }))
      .catch(error => sendResponse({ ok: false, error: error.detail || error.message }));
    return true; // 异步响应
  }

  // 外置搜索放在后台：内容脚本受页面 CORS 限制，不能直接请求搜索服务。
  if (message.type === 'baf:search') {
    const { provider, apiKey, query } = message;
    BAF.websearch
      .search(provider, apiKey, query)
      .then(results => sendResponse({ ok: true, results }))
      .catch(error => sendResponse({ ok: false, error: error.detail || error.message }));
    return true;
  }

  return false;
});
