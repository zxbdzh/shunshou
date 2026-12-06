// 后台 service worker：后续在这里统一发起模型请求（内容脚本受页面 CORS 限制）。
// 当前只做消息路由占位，避免提前引入未使用的依赖。

chrome.runtime.onInstalled.addListener(() => {
  // 首次安装时打开设置页，引导用户填模型配置。
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message && message.type === 'baf:ping') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return true;
  }
  return false;
});
