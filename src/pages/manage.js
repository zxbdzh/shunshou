// 管理页：批量整理收藏夹 + 展示操作历史并支持撤销。
(function () {
  const BILI_ANY = 'https://www.bilibili.com/*';

  const listEl = document.getElementById('list');
  const emptyEl = document.getElementById('empty');
  const historyStatusEl = document.getElementById('history-status');
  const folderEl = document.getElementById('folder');
  const scanBtn = document.getElementById('scan');
  const applyBtn = document.getElementById('apply');
  const stopBtn = document.getElementById('stop');
  const batchStatusEl = document.getElementById('batch-status');
  const reportEl = document.getElementById('report');
  const reportSummaryEl = document.getElementById('report-summary');
  const reportBodyEl = document.getElementById('report-body');

  const barEl = document.getElementById('batch-bar');
  const barFill = barEl.firstElementChild;
  const checkAllEl = document.getElementById('checkAll');

  let folders = [];
  let rows = [];
  let stopRequested = false;

  function setStatus(el, text, kind) {
    el.textContent = text;
    el.className = `status${kind ? ' ' + kind : ''}`;
  }

  // 进度条只动 transform，和视频页面板同一种细条
  function setProgress(done, total) {
    barEl.hidden = false;
    barFill.style.transform = `scaleX(${total ? Math.min(done / total, 1) : 0})`;
  }

  function clearProgress() {
    barEl.hidden = true;
    barFill.style.transform = 'scaleX(0)';
  }

  function fmtTime(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function waitForTabComplete(tabId) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error('打开 B 站页面超时'));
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

  // 新开的后台标签要等 content script 注入完成，否则写请求会静默丢失
  async function waitForBridge(tabId, timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const res = await chrome.tabs.sendMessage(tabId, { type: 'baf:ping' });
        if (res && res.ok) return true;
      } catch {
        // 还没注入，继续等
      }
      await BAF.rateLimit.delay(300);
    }
    return false;
  }

  // 所有 B 站接口都在页面上下文里执行（写接口要 Cookie 和 referer）。
  // 依次尝试已打开的 B 站页面；扩展更新前打开的旧标签没有内容脚本，跳过它。
  async function withBiliTab(fn) {
    const tabs = await chrome.tabs.query({ url: BILI_ANY });
    for (const tab of tabs) {
      try {
        return await fn(tab);
      } catch (error) {
        if (!/Receiving end does not exist|Could not establish connection/i.test(error.message || '')) {
          throw error;
        }
      }
    }

    const created = await chrome.tabs.create({ url: 'https://www.bilibili.com/', active: false });
    try {
      await waitForTabComplete(created.id);
      if (!(await waitForBridge(created.id))) throw new Error('B 站页面没有准备好，稍后再试');
      return await fn(created);
    } finally {
      chrome.tabs.remove(created.id);
    }
  }

  // content script 在 document_idle 注入，刚打开的页面可能还没准备好，连接失败时短暂重试。
  async function sendToTab(tab, message) {
    let lastError = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const res = await chrome.tabs.sendMessage(tab.id, message);
        if (res) return res;
        lastError = new Error('B 站页面没有响应');
      } catch (error) {
        // 业务错误直接抛出；只有连接失败（页面还没注入）才重试
        if (error.message && !/Receiving end does not exist|Could not establish connection/i.test(error.message)) {
          throw error;
        }
        lastError = error;
      }
      await BAF.rateLimit.delay(400);
    }
    throw lastError || new Error('B 站页面没有响应');
  }

  async function callBili(tab, method, args) {
    const res = await sendToTab(tab, { type: 'baf:api', method, args });
    if (!res.ok) throw new Error(res.error || 'B 站接口调用失败');
    return res.data;
  }

  // ---------- 操作历史 ----------

  async function runUndo(item) {
    await withBiliTab(async tab => {
      const msg = { type: 'baf:undo', aid: item.aid, folderId: item.folderId };
      if (item.type === 'move' && item.fromFolderId) msg.backFolderId = item.fromFolderId;
      const res = await sendToTab(tab, msg);
      if (!res.ok) throw new Error(res.error || 'B 站没有返回成功');
    });
  }

  function buildHistoryRow(item) {
    const li = document.createElement('li');
    const meta = document.createElement('div');
    meta.className = 'meta';

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = item.videoTitle || '（未记录标题）';

    const sub = document.createElement('div');
    sub.className = 'sub';
    const conf = typeof item.confidence === 'number' ? ` · 把握 ${Math.round(item.confidence * 100)}%` : '';
    const verb = item.type === 'move' ? '移动到' : '收藏到';
    sub.textContent = `${fmtTime(item.at || 0)} ${verb}「${item.folderTitle || '未知收藏夹'}」${conf}`;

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
    btn.className = 'btn';
    btn.type = 'button';
    btn.textContent = '撤销';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = '撤销中…';
      setStatus(historyStatusEl, '');
      try {
        await runUndo(item);
        await BAF.history.markUndone(item.id);
        setStatus(historyStatusEl, '已撤销，可以到 B 站确认。', 'ok');
        await renderHistory();
      } catch (error) {
        setStatus(historyStatusEl, `撤销失败：${error.message}`, 'err');
        btn.disabled = false;
        btn.textContent = '撤销';
      }
    });
    li.appendChild(btn);
    return li;
  }

  async function renderHistory() {
    const items = await BAF.history.list();
    listEl.textContent = '';
    const newestFirst = items.slice().reverse(); // 最新的排在最上面
    emptyEl.hidden = newestFirst.length > 0;
    listEl.hidden = newestFirst.length === 0;
    for (const item of newestFirst) listEl.appendChild(buildHistoryRow(item));
  }

  // ---------- 批量整理 ----------

  async function loadFolders() {
    try {
      folders = await withBiliTab(async tab => {
        const nav = await callBili(tab, 'getNav', []);
        if (!nav || !nav.mid) throw new Error('请先登录 B 站');
        return callBili(tab, 'listFolders', [nav.mid]);
      });
      folderEl.textContent = '';
      if (!folders.length) {
        folderEl.appendChild(new Option('还没有收藏夹', ''));
        setStatus(batchStatusEl, '账号下还没有收藏夹。');
        return;
      }
      for (const folder of folders) {
        folderEl.appendChild(new Option(`${folder.title}（${folder.media_count ?? 0}）`, String(folder.id)));
      }
      folderEl.disabled = false;
      scanBtn.disabled = false;
    } catch (error) {
      folderEl.textContent = '';
      folderEl.appendChild(new Option('读取失败', ''));
      setStatus(batchStatusEl, `读取收藏夹失败：${error.message}`, 'err');
    }
  }

  function cell(text, className) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = text;
    return td;
  }

  function updateApplyState() {
    const selected = rows.filter(row => row.selected && row.suggestion && row.aid).length;
    const selectable = rows.filter(row => row.suggestion && row.aid && !row.done).length;
    applyBtn.hidden = rows.length === 0;
    applyBtn.disabled = selected === 0;
    applyBtn.textContent = selected ? `执行勾选（${selected}）` : '执行勾选';
    // 表头全选框：有建议且还没移动的才算可选，部分选中显示半选
    checkAllEl.disabled = selectable === 0;
    checkAllEl.checked = selectable > 0 && selected === selectable;
    checkAllEl.indeterminate = selected > 0 && selected < selectable;
  }

  function renderReport(folder) {
    reportBodyEl.textContent = '';
    const withSuggestion = rows.filter(row => row.suggestion).length;
    reportSummaryEl.textContent = `「${folder ? folder.title : ''}」共 ${rows.length} 条，${withSuggestion} 条有建议`;
    reportEl.hidden = rows.length === 0;

    rows.forEach(row => {
      const tr = document.createElement('tr');

      const checkCell = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = row.selected;
      cb.addEventListener('change', () => {
        row.selected = cb.checked;
        updateApplyState();
      });
      cb.disabled = !row.suggestion || row.done;
      checkCell.appendChild(cb);
      tr.appendChild(checkCell);

      tr.appendChild(cell(row.title || '（无标题）', 'c-title'));
      tr.appendChild(cell(row.suggestion ? row.suggestion.folderTitle : '—', 'c-folder'));
      tr.appendChild(cell(row.suggestion ? `${Math.round(row.suggestion.confidence * 100)}%` : '—', 'c-conf'));
      // 移动过的行不回到「等待执行」状态，理由栏直接写结果
      const reasonCell = cell('', 'c-reason');
      if (row.error) {
        if (row.failed) reasonCell.classList.add('err'); // 扫描阶段的说明（已在原夹、没有建议）保持灰色
        reasonCell.textContent = row.error;
      } else if (row.done) {
        reasonCell.classList.add('done');
        reasonCell.textContent = '已移动';
      } else {
        reasonCell.textContent = (row.suggestion && row.suggestion.reason) || '';
      }
      tr.appendChild(reasonCell);
      reportBodyEl.appendChild(tr);
    });
    updateApplyState();
  }

  async function scan() {
    const folderId = folderEl.value;
    const folder = folders.find(f => String(f.id) === String(folderId));
    stopRequested = false;
    rows = [];
    reportEl.hidden = true;
    applyBtn.hidden = true;
    scanBtn.disabled = true;
    stopBtn.hidden = false;
    setStatus(batchStatusEl, '读取收藏列表…');

    try {
      const settings = await BAF.storage.getSettings();
      if (!settings.baseUrl || !settings.model) throw new Error('先在设置页填写模型接口和模型名');
      const preferences = await BAF.storage.getPreferences();

      const items = await withBiliTab(async tab => {
        const all = [];
        for (let page = 1; page <= 20; page++) {
          if (stopRequested) break;
          const data = await callBili(tab, 'listFolderContent', [folderId, page, 20]);
          all.push(...data.items);
          if (!data.hasMore || !data.items.length) break;
        }
        return all;
      });
      if (!items.length) {
        setStatus(batchStatusEl, '这个收藏夹是空的。');
        return;
      }

      rows = await BAF.batch.buildReport(
        items,
        async video => {
          const response = await chrome.runtime.sendMessage({
            type: 'baf:classify',
            config: settings,
            system: BAF.classify.system(),
            user: BAF.classify.buildPrompt(video, folders, preferences)
          });
          if (!response || !response.ok) throw new Error((response && response.error) || '模型请求失败');
          return BAF.classify.parseSuggestions(response.text, folders);
        },
        {
          folderId: Number(folderId),
          onProgress: p => {
            setStatus(batchStatusEl, `分类中 ${p.done}/${p.total}…`);
            setProgress(p.done, p.total);
          },
          shouldStop: () => stopRequested
        }
      );

      renderReport(folder);
      setStatus(batchStatusEl, stopRequested ? '已停止，报告只包含已分类的部分。' : '报告已生成，勾选后点「执行勾选」。');
    } catch (error) {
      setStatus(batchStatusEl, `扫描失败：${error.message}`, 'err');
    } finally {
      scanBtn.disabled = false;
      stopBtn.hidden = true;
      clearProgress();
    }
  }

  async function applyMoves() {
    const selected = rows.filter(row => row.selected && row.suggestion && row.aid);
    if (!selected.length) return;
    if (!confirm(`把 ${selected.length} 个视频移动到建议的收藏夹？`)) return;

    stopRequested = false;
    applyBtn.disabled = true;
    scanBtn.disabled = true;
    stopBtn.hidden = false;
    setStatus(batchStatusEl, `开始移动 ${selected.length} 条…`);

    try {
      const folderId = folderEl.value;
      const results = await withBiliTab(async tab => {
        // 先确认 bridge 可用；否则 runMoves 会把连接错误当成单条失败吞掉，没法换标签重试
        if (!(await waitForBridge(tab.id, 2000))) throw new Error('Receiving end does not exist');
        return BAF.batch.runMoves(rows, payload => callBili(tab, 'moveResource', [payload]), {
          onProgress: p => {
            setStatus(batchStatusEl, `移动中 ${p.done}/${p.total}…`);
            setProgress(p.done, p.total);
          },
          shouldStop: () => stopRequested
        });
      });

      // B 站写接口成功后常会重渲染页面、吞掉 sendMessage 的响应，
      // 所以不能拿返回值的 ok 当结果，重新拉原收藏夹按 aid 核对真实结果。
      const remaining = await withBiliTab(async tab => {
        const all = [];
        for (let page = 1; page <= 20; page++) {
          const data = await callBili(tab, 'listFolderContent', [folderId, page, 20]);
          all.push(...data.items);
          if (!data.hasMore || !data.items.length) break;
        }
        return all;
      });
      const remainingAids = new Set(remaining.map(item => String(item.id)));

      const moved = results.filter(r => !remainingAids.has(String(r.aid)));
      const failed = results.length - moved.length;
      // 把失败原因写回报告行，否则界面只显示「失败 N 条」看不到原因
      for (const result of results) {
        if (!remainingAids.has(String(result.aid))) continue;
        const row = rows.find(r => String(r.aid) === String(result.aid));
        if (row) {
          row.error = result.error || '移动失败，视频仍在原收藏夹';
          row.failed = true; // 只有执行阶段的失败标红
        }
      }
      // 每次成功移动都留痕，之后可以单条撤销；同时取消勾选，避免重复执行。
      for (const result of moved) {
        // runMoves 返回的是行的副本，状态要写回 rows 里的原行，否则取消勾选和「已移动」都不生效
        const row = rows.find(r => String(r.aid) === String(result.aid));
        if (!row) continue;
        row.selected = false;
        row.done = true;
        await BAF.history.add({
          type: 'move',
          aid: row.aid,
          videoTitle: row.title,
          folderId: row.suggestion.folderId,
          folderTitle: row.suggestion.folderTitle,
          fromFolderId: row.fromFolderId,
          confidence: row.suggestion.confidence
        });
      }
      renderReport(folders.find(f => String(f.id) === String(folderEl.value)));

      const suffix = failed ? `，失败 ${failed} 条` : '';
      setStatus(
        batchStatusEl,
        `完成：移动 ${moved.length} 条${suffix}${stopRequested ? '（已提前停止）' : ''}`,
        failed ? 'err' : 'ok'
      );
      await renderHistory();
    } catch (error) {
      setStatus(batchStatusEl, `执行失败：${error.message}`, 'err');
    } finally {
      applyBtn.disabled = false;
      scanBtn.disabled = false;
      stopBtn.hidden = true;
      clearProgress();
      updateApplyState();
    }
  }

  scanBtn.addEventListener('click', scan);
  applyBtn.addEventListener('click', applyMoves);

  checkAllEl.addEventListener('change', () => {
    for (const row of rows) {
      if (row.suggestion && row.aid && !row.done) row.selected = checkAllEl.checked;
    }
    renderReport(folders.find(f => String(f.id) === String(folderEl.value)));
  });
  stopBtn.addEventListener('click', () => {
    stopRequested = true;
    setStatus(batchStatusEl, '正在停止，当前这一条完成后结束…');
  });

  renderHistory().catch(error => setStatus(historyStatusEl, `读取记录失败：${error.message}`, 'err'));
  loadFolders();
})();
