// 整理页只在用户主动操作时分类或写入；打开草稿时至多只读核对上次中断的那条。
(function () {
  const $ = id => document.getElementById(id);
  // GitHub 历史入口由 github-history.js 独立处理，不经过 B 站登录。
  if (location.hash === '#github-history') return;
  const org = BAF.organizer;
  const same = (a, b) => String(a) === String(b);
  const folderEl = $('folder');
  const historyStatusEl = $('history-status');
  const barEl = $('batch-bar');
  const barFill = barEl.firstElementChild;
  const stopped = () => stopRequested;
  const source = () => folders.find(f => same(f.id, folderEl.value));
  let mid, draft, busy, stopRequested, saveError;
  let loadedFolderId;
  let folders = [];
  let lastBatch = [];
  let finished = null; // 完成本轮后仅在当前页保留汇总，开始新任务或换夹即清空。
  let saving = Promise.resolve();
  let reset = true;

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function button(label, click, style = '') {
    const el = element('button', label, 'btn ' + style);
    el.type = 'button';
    el.onclick = click;
    return el;
  }

  function confirmAction(title, message, action, details = []) {
    const dialog = element('dialog', '', 'confirm-action');
    const heading = element('h2', title);
    heading.id = 'confirm-title';
    dialog.setAttribute('aria-labelledby', heading.id);
    const cancel = button('取消', () => dialog.close());
    cancel.autofocus = true;
    const ok = button(action, () => dialog.close('ok'), 'primary');
    const actions = element('footer');
    actions.append(cancel, ok);
    const body = element('div', '', 'confirm-body');
    body.append(element('p', message), ...details);
    dialog.append(heading, body, actions);
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.onclose = () => {
        dialog.remove();
        resolve(dialog.returnValue === 'ok');
      };
      dialog.showModal();
    });
  }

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

  const status = (message, kind) => setStatus($('batch-status'), message, kind);

  // 消息通道可能随标签页一起挂起；超时只停止等待，不重发。
  async function within(request, ms) {
    let timer;
    try {
      return await Promise.race([request, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待响应超时，请稍后核对。')), ms);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  // 只在分配标签时尝试其他宿主；任务一旦开始，绝不因断线重放整段写入。
  async function connected(id) {
    try {
      return (await within(chrome.tabs.sendMessage(id, { type: 'baf:ping' }), 1000))?.organizer === true;
    } catch {
      return false;
    }
  }

  function client(tab) {
    async function call(method, ...args) {
      const response = await within(chrome.tabs.sendMessage(tab.id, { type: 'baf:api', method, args }), 20000);
      if (!response?.ok) throw Object.assign(new Error(response?.error || 'B 站页面没有响应'), { code: response?.code });
      return response.data;
    }
    return {
      getNav: () => call('getNav'),
      listFolders: (owner, aid) => call('listFolders', owner, aid),
      read: (folderId, page) => call('listFolderContent', folderId, page, 20),
      moveResource: payload => call('moveResource', payload),
      createFolder: title => call('createFolder', { mid, title, privacy: 1 })
    };
  }

  async function withBili(fn) {
    const tabs = await chrome.tabs.query({ url: 'https://www.bilibili.com/*' });
    for (const tab of tabs) {
      if (await connected(tab.id)) return fn(client(tab));
    }
    const tab = await chrome.tabs.create({ url: 'https://www.bilibili.com/', active: false });
    try {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        if (await connected(tab.id)) return await fn(client(tab));
        await BAF.rateLimit.delay(300);
      }
      throw new Error('连接 B 站超时，请刷新 B 站页面后重试。');
    } finally {
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  async function account(api) {
    const nav = await api.getNav();
    if (!nav?.mid || nav.isLogin === false) throw new Error('请先登录 B 站，再刷新整理页。');
    if (mid && !same(mid, nav.mid)) throw new Error('账号已切换，请刷新整理页。');
    return nav.mid;
  }

  async function run(mode, job) {
    if (busy) return;
    busy = mode;
    stopRequested = false;
    if (mode !== 'undo') finished = null;
    const output = mode === 'undo' ? historyStatusEl : $('batch-status');
    setStatus(output, '');
    try {
      render();
      await saving;
      if (saveError && mode !== 'discard') {
        await org.save(draft);
        saveError = null;
      }
      if (mode !== 'load' && draft && !same(folderEl.value, draft.folderId)) {
        throw new Error('当前收藏夹与草稿不一致，请重新选夹。');
      }
      await job();
    } catch (error) {
      if (mode === 'load') folderEl.value = loadedFolderId ?? '';
      setStatus(output, error.message || '操作中断，请重新核对。', 'err');
    } finally {
      clearProgress();
      if (['load', 'apply', 'undo', 'recover'].includes(mode)) {
        await renderHistory().catch(error => setStatus(historyStatusEl, error.message, 'err'));
      }
      busy = '';
      render();
    }
  }

  // 连续勾选也保持落盘顺序，切夹或移动前等最后一笔完成。
  function changed() {
    const current = draft;
    saving = saving.then(() => org.save(current)).then(() => { saveError = null; }, error => {
      saveError = error;
      status('草稿未保存，请检查本地存储空间。', 'err');
    });
    render();
  }

  const videoLabel = item => item.videoTitle || '未记录标题';
  const folderLabel = item => item.folderTitle ? '「' + item.folderTitle + '」' : '目标收藏夹';

  function renderHistoryRow(item) {
    const li = element('li');
    const meta = element('div', '', 'meta');
    const from = item.fromFolderTitle ? '「' + item.fromFolderTitle + '」' : '原收藏夹';
    const to = folderLabel(item);
    const what = item.removeOnly ? '仅从' + from + '移出，保留' + to : item.type === 'move' ? from + ' → ' + to : '收藏到' + to;
    meta.append(element('div', videoLabel(item), 'title'), element('div', fmtTime(item.at) + ' · ' + what, 'sub'));
    li.append(meta);
    if (item.undone) li.append(element('span', '已撤销', 'tag done'));
    else if (item.undoClosed) li.append(element('span', '已结束核对', 'tag'));
    else if (!item.mid || !BAF.history.canUndo(item)) li.append(element('span', item.mid ? '无法撤销' : '旧记录 · 账号未知', 'tag'));
    else li.append(button(item.undoPending ? '核对撤销' : '撤销', () => run('undo', () => undo([item]))));
    return li;
  }

  async function renderHistory() {
    const records = (await BAF.history.list()).filter(i => !i.mid || same(i.mid, mid)).reverse();
    const batchId = records.find(i => i.batchId)?.batchId;
    lastBatch = batchId ? records.filter(i => i.batchId === batchId && BAF.history.canUndo(i)) : [];
    $('undo-batch').hidden = !lastBatch.length;
    const pending = lastBatch.filter(i => i.undoPending).length;
    $('undo-batch').textContent = pending ? '核对撤销（' + pending + '）' : '撤销最近一批（' + lastBatch.length + '）';
    $('list').replaceChildren(...records.map(renderHistoryRow));
    $('empty').hidden = !!records.length;
    $('list').hidden = !records.length;
  }

  async function confirmClose(api, item, result) {
    if (!result.canClose) return false;
    const title = '「' + videoLabel(item) + '」';
    const confirmed = result.unchanged
      ? await confirmAction('确认上次操作没有生效？', title + '的收藏状态暂未变化，B 站也可能还在处理。请先到 B 站核实，取消可稍后再核对。', '我已核实，未生效')
      : await confirmAction('结束这条核对？', title + result.reason + '结束后不记为成功，也不会重新发送。', '我已核实，结束核对');
    // 用户可能去 B 站核实时换了账号，不能替原账号解除保护。
    if (confirmed) await account(api);
    return confirmed;
  }

  async function undo(items) {
    if (!items.length) return;
    const pending = items.filter(i => i.undoPending);
    // 有未核对的撤销，先只读核对，不在同一次点击中继续写。
    if (pending.length) items = pending;
    else {
      const message = items[0].type === 'favorite' ? '从目标收藏夹移出，不影响其他夹。' :
        '移回原夹。原本两边都有的只加回原夹，不删除任何收藏夹。';
      const details = items.map(i => element('div', videoLabel(i) + ' · ' + folderLabel(i)));
      if (!await confirmAction('撤销 ' + items.length + ' 条记录？', message, '确认撤销', details)) return;
    }
    let done = 0, reason = '';
    await withBili(async api => {
      const limit = BAF.rateLimit.createLimiter(800);
      for (const item of items) {
        setStatus(historyStatusEl, '正在核对 ' + videoLabel(item));
        const result = await limit(() => BAF.transfer.undo(api, item));
        if (result.state !== 'done') {
          reason = result.reason;
          if (item.undoPending && await confirmClose(api, item, result)) {
            await BAF.history.setUndoState(item.id, result.unchanged ? 'failed' : 'closed');
            reason = result.unchanged ? '已手动确认未撤销。需要撤销时请重新确认。' : '已结束核对，未记为撤销成功。';
          }
          break;
        }
        done++;
        if (draft && org.reconcileUndo(draft, new Set([item.id]))) await org.save(draft);
        if (finished) delete finished[item.id];
      }
    });
    setStatus(historyStatusEl, '已核对撤销 ' + done + ' 条。' + (reason || (pending.length ? '其余记录请重新确认。' : '')), reason ? 'err' : 'ok');
  }

  function operation(row, batchId) {
    return {
      id: batchId + ':' + row.aid, batchId, mid, type: 'move', aid: row.aid, videoTitle: row.title,
      fromFolderId: draft.folderId, fromFolderTitle: source().title, ...row.target
    };
  }

  async function apply() {
    const batchId = crypto.randomUUID();
    const selected = draft.rows.filter(org.pending);
    const verified = [];
    const details = [];
    const limit = BAF.rateLimit.createLimiter(800);
    await withBili(async api => {
      for (const [i, row] of selected.entries()) {
        if (stopped()) return;
        status('核对两个收藏夹 ' + (i + 1) + '/' + selected.length + '…');
        setProgress(i, selected.length);
        const op = operation(row, batchId);
        const result = await limit(() => BAF.transfer.inspect(api, op));
        row.duplicate = result.state === 'duplicate';
        if (!row.duplicate && result.state !== 'ready') {
          row.error = result.reason || '已不在原夹，未操作。';
          row.selected = false;
          row.manual = true;
          await org.save(draft);
          if (result.state === 'unknown') throw new Error(result.reason);
          continue;
        }
        const line = element(row.duplicate ? 'label' : 'div', '', 'confirm-line');
        const check = element('input');
        if (row.duplicate) {
          check.type = 'checkbox';
          line.append(check);
        }
        line.append(element('span', row.title), element('strong', (row.duplicate ? '两边都有 · 仅移出原夹，保留' : '→ ') + '「' + op.folderTitle + '」'));
        details.push(line);
        verified.push({ row, op, check });
      }
      if (stopped()) return;
      await org.save(draft);
      if (!verified.length) throw new Error('没有可以移动的视频，请先为视频选择其他收藏夹。');
      const duplicates = verified.filter(x => x.row.duplicate).length;
      const message = '从「' + source().title + '」移动 ' + (verified.length - duplicates) + ' 条，不影响其他夹。' +
        (duplicates ? '另外 ' + duplicates + ' 条两边都有，只有单独勾选才移出原夹。' : '') +
        (verified.length < selected.length ? '已跳过 ' + (selected.length - verified.length) + ' 条状态变化的视频。' : '');
      if (!await confirmAction('确认要移动的视频', message, '确认移动', details)) {
        status('已取消，未移动。');
        return;
      }
      const queue = [];
      for (const item of verified) {
        if (item.row.duplicate && !item.check.checked) {
          Object.assign(item.row, { selected: false, manual: true });
          continue;
        }
        item.op.removeOnly = item.row.duplicate;
        queue.push(item);
      }
      await org.save(draft);
      const verifiedMoves = {};
      let reason = '';
      for (const [i, {row, op}] of queue.entries()) {
        if (stopped()) break;
        status('正在移动并核对 ' + (i + 1) + '/' + queue.length + '…');
        setProgress(i, queue.length);
        const result = await limit(() => stopped() ? null : BAF.transfer.move(api, draft, row, op));
        if (!result) break;
        render();
        if (result.state === 'done') verifiedMoves[op.id] = op.removeOnly ? null : op.folderId;
        else {
          reason = result.reason;
          break;
        }
      }
      const resultText = describeMoves(verifiedMoves) + reason;
      status(resultText || '没有移动视频。', reason ? 'err' : 'ok');
    });
    if (stopped()) status('已暂停，已完成的操作已保存，剩余项目需重新确认。');
    reset = true;
  }

  async function recover(api) {
    status('核对上次中断的操作…');
    const result = await BAF.transfer.recover(api, draft);
    if (busy === 'recover' && await confirmClose(api, draft.pending, result)) {
      const row = draft.rows.find(r => r.aid === draft.pending.aid);
      row.unknown = false;
      row.error = result.unchanged ? '已手动确认未移动，请重新选择。' : '已结束核对，未记为移动成功。';
      if (!result.unchanged) row.target = null;
      delete draft.pending;
      await org.save(draft);
      return status(row.error);
    }
    status(result.state === 'done' ? '上次移动已生效。其余项目需重新确认。' : result.reason, draft.pending ? 'err' : '');
  }

  function setFolders(list, preferred) {
    if (draft && !list.some(f => same(f.id, draft.folderId))) throw new Error('原收藏夹已不存在，请刷新整理页。');
    folders = list;
    folderEl.replaceChildren(...list.map(f => new Option(f.title + '（' + (f.media_count ?? 0) + '）', f.id)));
    if (list.some(f => same(f.id, preferred))) folderEl.value = preferred;
  }

  async function loadDraft(api) {
    const folder = source();
    if (!folder) return status('账号下还没有收藏夹。');
    // 读完新草稿再换掉旧草稿。切夹失败时选择器也要回到原夹。
    const restored = await org.restore(mid, folder.id);
    draft = restored;
    loadedFolderId = folder.id;
    reset = true;
    if (!draft) return status('最近收藏的先整理，新收藏留到下一轮。');
    $('size').value = draft.size;
    $('threshold').value = Math.round(draft.threshold * 100);
    // 已撤销记录可能来自另一个来源夹的历史区，不能继续显示为已移动。
    const undone = new Set((await BAF.history.list()).filter(i => i.undone).map(i => i.id));
    if (org.reconcileUndo(draft, undone)) await org.save(draft);
    if (draft.pending) return recover(api);
    status('已恢复本机草稿，未自动继续。');
  }

  async function load() {
    await withBili(async api => {
      mid = await account(api);
      const list = await api.listFolders(mid);
      await account(api);
      setFolders(list, list.find(f => f.title === '默认收藏夹')?.id);
      await loadDraft(api);
    });
  }

  async function model(config, prompt) {
    const reply = await within(chrome.runtime.sendMessage({ type: 'baf:classify', config, ...prompt }), 95000);
    if (!reply?.ok) throw new Error(reply?.error || 'AI 服务暂时没有响应');
    return reply.text;
  }

  async function scan() {
    const settings = await BAF.storage.getSettings();
    if (!settings.baseUrl || !settings.model) throw new Error('请先到设置页连接 AI 服务。');
    const folderId = source().id;
    await withBili(async api => {
      await account(api);
      if (draft) return;
      status('正在读取本轮清单…');
      const limit = BAF.rateLimit.createLimiter(350);
      const items = await org.snapshot(page => limit(() => api.read(folderId, page)), (count, total, verifying) => {
        status(verifying ? '正在核对本轮清单顺序…' : '已读取 ' + count + ' 条视频，正在准备本轮清单…');
        // 多页要读两遍，复核时接着走后半程，避免进度突然倒退。
        setProgress((verifying ? total : 0) + count, 2 * total);
      }, stopped);
      if (!items?.length) return;
      await account(api);
      const created = org.start(mid, folderId, items, +$('threshold').value / 100, +$('size').value);
      await org.save(created, true);
      draft = created;
    });
    if (!draft) return status(stopped() ? '清单未读完，已停止。' : '这个收藏夹中没有可整理的视频。');
    const preferences = await BAF.storage.getPreferences();
    const items = org.remaining(draft);
    const total = draft.rows.length + items.length;
    status('正在分类，建议会逐条出现…');
    await BAF.batch.buildReport(items, async video => {
      const reply = await model(settings, {
        system: BAF.classify.system(), user: BAF.classify.buildPrompt(video, folders, preferences)
      });
      const parsed = BAF.classify.extractJson(reply);
      if (!Array.isArray(parsed?.suggestions) && !parsed?.folder && !parsed?.newFolder) throw new Error('没能读懂 AI 的推荐');
      const suggestions = BAF.classify.parseSuggestions(reply, folders);
      if (!suggestions.length && (parsed.suggestions?.length || parsed.folder)) throw new Error('未能匹配已有收藏夹');
      return suggestions;
    }, {
      folderId, threshold: draft.threshold, shouldStop: stopped,
      onProgress: async ({row}) => {
        draft.rows.push(row);
        await org.save(draft);
        status(total === draft.items.length ? '正在分类…' : '正在分类，本批 ' + draft.rows.length + ' / ' + total + '…');
        setProgress(draft.rows.length, total);
        render();
      }
    });
    reset = true;
    if (stopped()) return status('已暂停，进度已保存。');
    const unmatched = draft.rows.filter(r => r.unmatched && !r.manual);
    if (!draft.grouped) {
      // 发出前记下本批已请求，关页恢复也不重复产生归组费用。
      draft.grouped = true;
      await org.save(draft);
      if (unmatched.length >= 3 && settings.allowNewFolder !== false) {
        status('正在为没有合适去向的视频建议新夹…');
        try {
          const reply = await model(settings, org.groupPrompt(unmatched));
          draft.groups = org.groupsFrom(reply, unmatched, folders);
        } catch {
          draft.groupError = '未获取到新夹建议，可以自己选收藏夹。';
        }
        await org.save(draft);
      }
    }
    status(draft.groupError || '分类完成。没决定的可以最后再看。');
  }

  function members(group) {
    return draft.rows.filter(r => group.ids.includes(r.aid) && !r.target && !r.kept && !r.done);
  }

  function proposals() {
    const host = $('proposals');
    host.replaceChildren();
    for (const group of draft?.groups || []) {
      const rows = members(group);
      if (rows.length < 3 || group.dismissed) continue;
      const card = element('div', '', 'card proposal');
      const head = element('div', '', 'proposal-head');
      head.append(element('strong', '建议新建「' + group.title + '」 · ' + rows.length + ' 条'));
      const skip = button('不建', () => { group.dismissed = true; changed(); });
      const create = button(group.creating ? '核对新夹' : '查看并创建', () => run('create', () => createGroup(group)));
      skip.disabled = create.disabled = !!busy || !!draft.pending;
      head.append(skip, create);
      card.append(head, element('div', rows.map(r => r.title).join('、'), 'hint'));
      host.append(card);
    }
  }

  async function createGroup(group) {
    const rows = members(group);
    if (rows.length < 3 || group.dismissed) return;
    if (!group.creating) {
      if ((await BAF.storage.getSettings()).allowNewFolder === false) throw new Error('设置中已关闭新建收藏夹。');
      if (!await confirmAction('创建私密夹「' + group.title + '」？',
        '创建后将勾选以下视频。确认移动前不会改动收藏，撤销也不会删除新夹。',
        '创建私密夹', rows.map(row => element('div', row.title)))) return;
    }
    await withBili(async api => {
      await account(api);
      let list = await api.listFolders(mid);
      const matches = () => list.filter(f => f.title.trim() === group.title);
      await account(api);
      if (!group.creating && matches().length) {
        setFolders(list, draft.folderId);
        throw new Error('已有同名收藏夹，请点「换个收藏夹」选择它。');
      }
      if (!group.creating) {
        group.creating = true;
        await org.save(draft);
        try {
          const created = await api.createFolder(group.title);
          group.createdId = created?.id || created?.info?.id || null;
        } catch {
          // 可能只是回复丢失，仍读列表核对，禁止自动重发。
        }
        await org.save(draft);
        await account(api);
        list = await api.listFolders(mid);
      }
      const found = matches();
      if (found.length !== 1 || (group.createdId && !same(found[0].id, group.createdId))) {
        throw new Error('未能确认新夹，请先到 B 站查看；不会重复创建。');
      }
      const folder = found[0];
      if (!group.createdId && !await confirmAction('使用「' + folder.title + '」？',
        '上次未收到建夹结果，已找到同名收藏夹。请确认是你要的夹。', '使用这个夹')) return;
      setFolders(list, draft.folderId);
      for (const row of rows) {
        row.target = { folderId: folder.id, folderTitle: folder.title };
        Object.assign(row, { selected: true, manual: true, error: '' });
      }
      group.dismissed = true;
      await org.save(draft);
      status('已为 ' + rows.length + ' 条视频选好「' + folder.title + '」，确认后才移动。');
    });
  }

  function render() {
    const rows = draft?.rows || [];
    const selected = rows.filter(org.pending).length;
    const waiting = rows.filter(r => !r.done && !r.kept && !r.selected).length;
    const scanning = busy === 'scan';
    const blocked = !!busy || !!draft?.pending;
    const complete = draft && (draft.reviewing || draft.grouped);
    const more = draft && draft.cursor + rows.length < draft.items.length;
    const later = (draft?.deferred.length || 0) + waiting;
    const count = draft ? Math.min(draft.items.length, draft.cursor + rows.length) : 0;
    $('progress-text').textContent = draft ? '本轮已分类 ' + count + ' / ' + draft.items.length +
      (draft.reviewing ? ' · 回看暂存的视频' : '') + (draft.deferred.length ? ' · 另有 ' + draft.deferred.length + ' 条暂存' : '') : '';
    folderEl.disabled = !!busy || !folders.length;
    $('size').disabled = blocked || !!(draft && !complete);
    $('threshold').disabled = blocked;
    $('scan').disabled = !!busy || !source();
    $('scan').textContent = draft?.pending ? '核对上次移动' : draft ? '继续分类' : '开始整理';
    $('scan').hidden = scanning || !!(complete && !draft.pending);
    $('stop').hidden = !scanning && busy !== 'apply';
    $('stop').disabled = !!stopRequested;
    $('discard').hidden = !draft;
    $('discard').disabled = blocked;
    $('apply').hidden = !complete || !!draft?.pending || scanning || busy === 'apply';
    $('apply').disabled = blocked || !selected;
    $('apply').textContent = '核对并移动（' + selected + '）';
    $('next').hidden = $('apply').hidden;
    $('next').disabled = blocked || !!selected || !!(draft?.reviewing && waiting === rows.length && !draft.deferred.length);
    $('next').textContent = more ? '下一批' : later ? '查看暂存视频' : '完成本轮';
    $('undo-batch').disabled = blocked;
    $('list').inert = blocked;
    if (finished) status('本轮已完成。' + describeMoves(finished), 'ok');
    // 撤销只针对最近一批。来自其他轮次或其他来源夹的按钮留在历史区。
    const latest = finished && lastBatch.length && lastBatch.every(item => Object.hasOwn(finished, item.id));
    const undoHost = latest ? document.querySelector('.batch-actions') : historyStatusEl.parentElement;
    if ($('undo-batch').parentElement !== undoHost) undoHost.append($('undo-batch'));
    proposals();
    BAF.review.render({ rows, folders, folderId: draft?.folderId, scanning, busy: blocked, reset, onChange: changed });
    reset = false;
  }

  function describeMoves(completed) {
    const { moved, folders, removed } = org.summary(completed);
    const details = [];
    if (moved) details.push(`已将 ${moved} 条视频移至 ${folders} 个收藏夹`);
    if (removed) details.push(`${removed} 条仅移出原夹`);
    return details.length ? details.join('，') + '。' : '';
  }

  async function next() {
    const mode = org.advance(draft, +$('size').value);
    reset = true;
    if (mode === 'finished') {
      await org.discard(draft);
      finished = draft.completed;
      draft = null;
      if (!finished) status('本轮已完成，可在操作历史中查看移动记录。', 'ok');
      window.scrollTo(0, 0);
      return;
    }
    org.setThreshold(draft, draft.threshold);
    await org.save(draft);
    if (mode === 'scan') return scan();
    status('这是之前暂存的视频。选好收藏夹或点「不移动」，即可完成本轮。');
  }

  function init() {
    folderEl.onchange = () => run('load', () => withBili(async api => {
      await account(api);
      await loadDraft(api);
    }));
    $('threshold').onchange = () => {
      if (!draft) return;
      org.setThreshold(draft, +$('threshold').value / 100);
      changed();
    };
    $('scan').onclick = () => draft?.pending ? run('recover', () => withBili(recover)) : run('scan', scan);
    $('apply').onclick = () => run('apply', apply);
    $('stop').onclick = () => {
      stopRequested = true;
      $('stop').disabled = true;
      status('完成正在处理的这一条后暂停…');
    };
    $('next').onclick = () => run('scan', next);
    $('discard').onclick = () => run('discard', async () => {
      if (!await confirmAction('丢弃本轮草稿？', '将清除当前夹的进度和未执行的选择，不会撤销已经完成的操作。', '丢弃草稿')) return;
      await org.discard(draft);
      draft = null;
      saveError = null;
      reset = true;
      status('本轮草稿已丢弃。');
    });
    $('undo-batch').onclick = () => run('undo', () => undo(lastBatch));
    return run('load', load);
  }

  // 同一扩展的多个管理页不能同时覆盖草稿或重复确认。页面关闭自动释放。
  navigator.locks.request('baf-organizer', { ifAvailable: true }, async lock => {
    if (!lock) return status('已有整理页打开，请先关闭它再刷新此页。', 'err');
    await init();
    await new Promise(resolve => window.addEventListener('pagehide', resolve, { once: true }));
  }).catch(error => status(error.message, 'err'));
})();
