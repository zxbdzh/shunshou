// 任意 B 站页面都可作为接口宿主：管理页没有 B 站 Cookie 和 referer，
// 读写收藏的请求转发到这里，由页面上下文调用 bili-api。
(function () {
  if (!globalThis.BAF || !globalThis.BAF.api) return;

  const ALLOWED = ['getNav', 'listFolders', 'listFolderContent', 'moveResource', 'createFolder'];

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    // 管理页新开标签后先 ping，确认 bridge 已注入再发真实请求
    if (msg?.type === 'baf:ping') {
      sendResponse({ ok: true });
      return;
    }

    // 撤销放在全站 bridge 里，管理页借用首页或任意 B 站标签都能执行
    if (msg?.type === 'baf:undo') {
      const payload = { aid: msg.aid, delMediaIds: [msg.folderId] };
      if (msg.backFolderId) payload.addMediaIds = [msg.backFolderId];
      BAF.api
        .moveResource(payload)
        .then(() => sendResponse({ ok: true }))
        .catch(error => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    if (msg?.type !== 'baf:api') return;
    if (!ALLOWED.includes(msg.method)) {
      sendResponse({ ok: false, error: '不支持的方法' });
      return;
    }
    Promise.resolve(BAF.api[msg.method](...(msg.args || [])))
      .then(data => sendResponse({ ok: true, data }))
      .catch(error => sendResponse({ ok: false, error: error.message, code: error.code }));
    return true; // 异步回复
  });
})();
