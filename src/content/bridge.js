// 任意 B 站页面都可作为接口宿主：管理页没有 B 站 Cookie 和 referer，
// 读写收藏的请求转发到这里，由页面上下文调用 bili-api。
(function () {
  if (!globalThis.BAF || !globalThis.BAF.api) return;

  const ALLOWED = ['getNav', 'listFolders', 'listFolderContent', 'moveResource', 'createFolder'];

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    // 管理页新开标签后先 ping，确认 bridge 已注入再发真实请求
    if (msg?.type === 'baf:ping') {
      sendResponse({ ok: true, organizer: true });
      return;
    }

    if (msg?.type !== 'baf:api') return;
    if (!ALLOWED.includes(msg.method)) {
      sendResponse({ ok: false, error: '不支持的方法' });
      return;
    }
    Promise.resolve(BAF.api[msg.method](...(msg.args || [])))
      .then(data => sendResponse({ ok: true, data }))
      // DOMException 的超时也有数字 code，不能当成 B 站明确拒绝。
      .catch(error => sendResponse({ ok: false, error: error.message,
        code: error instanceof BAF.api.BiliError ? error.code : undefined }));
    return true; // 异步回复
  });
})();
