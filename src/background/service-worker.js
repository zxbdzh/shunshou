// 后台 service worker：统一转发模型请求。
// 内容脚本受页面 CORS 限制，不能直接请求任意模型接口，所以由后台代发。
importScripts('../lib/storage.js', '../lib/ai-protocols.js', '../lib/websearch.js',
  '../core/platforms.js', '../platforms/github/adapter.js', 'github-ai.js',
  'github-operations.js', 'github-catalog.js', 'github.js', 'platforms.js');

chrome.runtime.onInstalled.addListener(({ reason }) => {
  // 扩展和浏览器更新也会触发这个事件，只有首次安装才展示示例。
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return false;
  // 只有原有 B 站内容脚本和扩展自己的页面可调用旧协议。
  if (_sender.url && !_sender.url.startsWith(chrome.runtime.getURL('/')) &&
      !_sender.url.startsWith('https://www.bilibili.com/')) return false;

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
      // 服务端报错可能回显密钥或请求正文，不能转给页面或保存在整理草稿中。
      .catch(error => sendResponse({ ok: false, error: [401, 403].includes(error?.status)
        ? '请检查 AI 服务的密钥和模型权限。' : 'AI 暂时用不了，请检查设置或稍后重试。' }));
    return true; // 异步响应
  }

  // 外置搜索放在后台：内容脚本受页面 CORS 限制，不能直接请求搜索服务。
  if (message.type === 'baf:search') {
    const { provider, apiKey, query } = message;
    BAF.websearch
      .search(provider, apiKey, query)
      .then(results => sendResponse({ ok: true, results }))
      .catch(() => sendResponse({ ok: false, error: '暂时无法搜索网页。' }));
    return true;
  }

  return false;
});
