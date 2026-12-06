// 管理页：展示 AI 收藏历史，并支持把单条记录撤销回原状。
(function () {
  const listEl = document.getElementById('list');
  const emptyEl = document.getElementById('empty');
  const statusEl = document.getElementById('status');
  const BILI_VIDEO_PATTERN = 'https://www.bilibili.com/video/*';

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = kind || '';
  }

  function fmtTime(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // 页面上没有视频页可用时要自己开一个；等内容脚本加载完再发消息。
  function waitForTabComplete(tabId) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error('打开视频页超时'));
      }, 15000);
      function onUpdated(id, info) {
        if (id === tabId && info.status === 'complete') {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(onUpdated);
          resolve();
        }
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  }

  // 撤销必须借用 B 站页面：写接口要页面 Cookie 和 bilibili.com referer，扩展页拿不到。
  async function runUndo(item) {
    let tab = (await chrome.tabs.query({ url: BILI_VIDEO_PATTERN }))[0];
    let created = null;
    try {
      if (!tab) {
        created = await chrome.tabs.create({ url: `https://www.bilibili.com/video/av${item.aid}`, active: false });
        await waitForTabComplete(created.id);
        tab = created;
      }
      const res = await chrome.tabs.sendMessage(tab.id, {
        type: 'baf:undo',
        aid: item.aid,
        folderId: item.folderId
      });
      if (!res || !res.ok) throw new Error((res && res.error) || 'B 站没有返回成功');
    } finally {
      // 临时标签无论成功、失败还是超时都要关掉，避免留下后台页。
      if (created) chrome.tabs.remove(created.id);
    }
  }

  function buildRow(item) {
    const li = document.createElement('li');
    const meta = document.createElement('div');
    meta.className = 'meta';

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = item.videoTitle || '（未记录标题）';

    const sub = document.createElement('div');
    sub.className = 'sub';
    const conf = typeof item.confidence === 'number' ? ` · 把握 ${Math.round(item.confidence * 100)}%` : '';
    sub.textContent = `${fmtTime(item.at || 0)} 收藏到「${item.folderTitle || '未知收藏夹'}」${conf}`;

    meta.append(title, sub);
    li.appendChild(meta);

    if (item.undone) {
      const tag = document.createElement('span');
      tag.className = 'tag done';
      tag.textContent = '已撤销';
      li.appendChild(tag);
      return li;
    }

    if (!BAF.history.canUndo(item)) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = '无法撤销';
      li.appendChild(tag);
      return li;
    }

    const btn = document.createElement('button');
    btn.className = 'undo';
    btn.type = 'button';
    btn.textContent = '撤销';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = '撤销中…';
      setStatus('');
      try {
        await runUndo(item);
        await BAF.history.markUndone(item.id);
        setStatus('已从收藏夹移出，可以到 B 站确认。', 'ok');
        await render();
      } catch (error) {
        setStatus(`撤销失败：${error.message}`, 'err');
        btn.disabled = false;
        btn.textContent = '撤销';
      }
    });
    li.appendChild(btn);
    return li;
  }

  async function render() {
    const items = await BAF.history.list();
    listEl.textContent = '';
    const newestFirst = items.slice().reverse(); // 最新的排在最上面
    emptyEl.hidden = newestFirst.length > 0;
    listEl.hidden = newestFirst.length === 0;
    for (const item of newestFirst) listEl.appendChild(buildRow(item));
  }

  render().catch(error => setStatus(`读取记录失败：${error.message}`, 'err'));
})();
