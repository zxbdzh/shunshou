// GitHub 收藏面板：读取快照之后的推荐、手选、新建、提交、核对和定向移出都在这里。
// 写入与 AI 只在真实用户点击后发送；仓库名、列表名和模型文本一律按纯文本渲染。
(function () {
  if (!globalThis.document || !globalThis.chrome || !globalThis.chrome.runtime) return;
  const BAF = globalThis.BAF = globalThis.BAF || {};
  if (BAF.githubPanel) return;

  const runtime = chrome.runtime;
  const NOTE = '确认后才写入 GitHub。';
  const FALLBACK = '没有收到后台回应，请重新打开面板。';
  const STALE_HINT = '页面或账号已经变化，这次没有写入。请重新读取后再选一次。';
  const { icon } = BAF.snapshotPanel;
  const CSS = `
.baf-gh-msg { margin: 12px 9px 6px; color: var(--muted); }
.baf-gh-msg.is-error, .baf-gh-preview .is-error { color: var(--danger); }
.baf-gh-preview { display: flex; gap: 8px; align-items: center; justify-content: space-between; padding: 2px 8px; color: var(--muted); }
.baf-gh-preview button { flex: none; }
.baf-snap-fields.baf-gh-fields { margin-bottom: 12px; }
/* 推荐和列表共用正文，桌面首屏尽量放下三条推荐，窄窗让出安全边距。 */
.baf-snap { width: min(398px, calc(100vw - 16px)); max-height: min(600px, calc(100dvh - 16px)); }
.baf-gh-fields .baf-gh-btn { margin-left: auto; padding: 3px 6px; color: var(--accent); border: none; }
.baf-gh-reco { display: flex; flex-direction: column; align-items: stretch; gap: 8px; margin: 0 9px 10px; }
.baf-gh-reco p { margin: 0; overflow-wrap: break-word; }
.baf-gh-search, .baf-gh-input {
  box-sizing: border-box; width: 100%; padding: 6px 9px; border: 1px solid var(--line); border-radius: 7px;
  background: var(--paper); color: var(--ink); font: inherit;
}
/* 搜索留在正文流里：面板只有正文一个滚动区，吸顶会盖住半行列表。 */
.baf-gh-search { margin-bottom: 8px; }
.baf-gh-row { cursor: pointer; }
.baf-gh-row:not(.is-member):hover { background: var(--hover); }
.baf-gh-ready .baf-snap-label { margin-bottom: 4px; }
.baf-gh-ready .baf-gh-row { align-items: flex-start; padding-top: 2px; padding-bottom: 2px; }
.baf-gh-ready .baf-gh-row > svg { margin-top: 9px; }
.baf-gh-ready .baf-gh-row .baf-gh-badge { margin-top: 7px; }
.baf-gh-row .baf-gh-badge { color: var(--accent); white-space: nowrap; }
.baf-gh-ready .baf-gh-row[aria-selected="true"] { box-shadow: inset 0 0 0 1px var(--accent); }
.baf-gh-new .baf-gh-input { min-width: 0; }
.baf-gh-reco .baf-gh-btn {
  align-self: flex-start; max-width: 100%; padding: 4px 9px; font-size: 12px; text-align: left;
  white-space: normal; overflow-wrap: break-word;
}
.baf-gh-reco .baf-gh-btn.is-quick { align-self: stretch; padding: 6px 9px; font-size: 13px; font-weight: 600; border-color: var(--accent); }
.baf-gh-row .baf-snap-name { display: flex; flex-direction: column; gap: 2px; }
.baf-gh-row.is-member { cursor: default; background: var(--soft); color: var(--accent); font-weight: 600; margin-bottom: 3px; }
.baf-gh-row[aria-selected="true"] { background: var(--soft); color: var(--accent); font-weight: 600; }
/* 理由单独成段、跟着标题走，三条建议互不串行。 */
.baf-gh-reason { min-width: 0; font-size: 12px; line-height: 1.45; color: var(--muted); font-weight: 400; overflow-wrap: break-word; }
.baf-gh-badge { flex: none; display: flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 500; }
.baf-gh-badge svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.55; stroke-linecap: round; stroke-linejoin: round; }
.baf-gh-empty { margin: 6px 9px; color: var(--muted); }
.baf-gh-new { display: flex; align-items: center; gap: 8px; margin: 10px 9px 0; }
.baf-gh-check { display: flex; flex: none; align-items: center; gap: 4px; color: var(--muted); font-size: 12px; white-space: nowrap; }
/* 主操作在正文之外的固定底栏：列表滚动时不被遮挡，也不会从下方露出半行。 */
.baf-gh-dock .baf-gh-new { margin: 0 0 8px; }
.baf-gh-dock .baf-gh-actions { margin: 0; }
.baf-gh-dock .baf-gh-msg { margin: 2px 8px 8px; }
.baf-gh-dock .baf-gh-btn.is-primary { width: 100%; }
.baf-gh-dock .baf-gh-progress { width: 100%; justify-content: center; min-height: 32px; margin: 0; color: var(--ink); }
.baf-gh-dock .baf-gh-btn.is-toggle { width: 100%; color: var(--muted); }
.baf-gh-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 9px 4px; }
.baf-gh-btn {
  padding: 5px 12px; border: 1px solid var(--line); border-radius: 7px; background: var(--paper);
  color: var(--ink); font: inherit; cursor: pointer;
}
.baf-gh-btn:hover { background: var(--hover); }
.baf-gh-btn[disabled] { opacity: .55; cursor: default; }
.baf-gh-btn.is-primary { border-color: var(--accent); background: var(--accent); color: var(--paper); }
.baf-gh-btn.is-danger { border-color: var(--danger); color: var(--danger); }
`;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function button(text, className) {
    const node = el('button', 'baf-gh-btn' + (className ? ' ' + className : ''), text);
    node.type = 'button';
    return node;
  }

  // 提交、移出、核对、推荐都只认真实点击：脚本或页面伪造的事件不能触发任何后台动作。
  function onClick(node, handler) {
    node.addEventListener('click', event => {
      if (event.isTrusted !== true) return;
      event.preventDefault();
      handler();
    });
  }


  function statusText(record) {
    const title = String(record.title || '');
    switch (record.status) {
      case 'saved': return `已加入「${title}」。`;
      case 'partial': return '只完成了一部分：已 Star，未加入列表。请重新读取，再单独加入。';
      case 'pending': return '结果待核对，只能先核对现状，不要重复提交。';
      case 'removed': return `已从「${title}」移出。`;
      case 'failed': return 'GitHub 没有完成这次写入，请重新读取后再试。';
      default: return '这条记录已关闭。';
    }
  }

  function open(options = {}) {
    const { anchor, label = 'AI 收藏', subtitle = '', onClose, onRetry, onReread } = options;
    let { requestId } = options;
    const state = {
      phase: 'loading',
      message: '正在读取列表…',
      snapshot: null,
      preview: null,
      notice: '',
      query: '',
      selectedId: '',
      newTitle: '',
      isPrivate: false,
      recommend: { state: 'idle' },
      result: null,
      resultError: '',
      resultCode: '',
      confirmRemove: false,
      busy: false,
      focusId: '',
      composing: false
    };
    let root = null;
    let dock = null;
    let ui = null;
    let closed = false;
    let api = null;

    function send(message) {
      return Promise.resolve()
        .then(() => runtime.sendMessage(message))
        .then(response => response || { ok: false, error: FALLBACK },
          () => ({ ok: false, error: FALLBACK }));
    }

    function collections() {
      return state.snapshot?.collections ?? state.preview?.collections ?? [];
    }

    function starred() {
      return !!(state.snapshot && state.snapshot.details && state.snapshot.details.starred === true);
    }

    function titleOf(id) {
      const found = collections().find(item => item && item.id === id);
      return found ? String(found.title || '') : '';
    }

    function targetPayload() {
      if (state.selectedId) return { collectionId: state.selectedId };
      const title = state.newTitle.trim();
      if (!title) return null;
      return { create: { title, isPrivate: state.isPrivate === true } };
    }

    // 按钮文字写清这次点击到底会做什么：是否 Star、加入还是新建、公开还是私密。
    function submitLabel() {
      const payload = targetPayload();
      if (!payload) return '请选择列表或填写新名称';
      if (payload.collectionId) {
        const title = titleOf(payload.collectionId);
        return starred() ? `加入「${title}」` : `Star 并加入「${title}」`;
      }
      const scope = payload.create.isPrivate ? '私密' : '公开';
      return starred()
        ? `新建${scope}列表「${payload.create.title}」并加入（已 Star）`
        : '新建' + scope + '列表「' + payload.create.title + '」、Star 并加入';
    }

    // 状态变化一律经共用面板的 update 走高度过渡，不能只在面板里暗改 DOM。
    function render() {
      if (closed || !root) return;
      // 公共层先量旧高度，再通过 renderContent 渲染一次新状态。
      const scope = root.getRootNode?.() || root;
      const focused = scope.activeElement;
      const field = focused?.tagName === 'INPUT' ? focused.getAttribute('aria-label') : null;
      const caret = field && [focused.selectionStart, focused.selectionEnd];
      const scroll = root.scrollTop;
      // 末行滚入视口后下方还有列表留白。核对结果增高底栏时继续贴底，防止裁掉末行。
      const atEnd = scroll > 0 && root.scrollHeight - root.clientHeight - scroll <= 16;
      api.update({ note: state.busy || state.phase === 'result' ? '' : NOTE });
      if (state.phase === 'ready' || state.preview) root.scrollTop = atEnd ? root.scrollHeight : scroll;
      // 推荐返回时不要丢弃正在键入的新名称或搜索光标；新建输入框在底栏里，root 里找不到。
      if (field && (state.phase === 'ready' || state.preview) && !state.busy) {
        const input = [...(dock ? dock.querySelectorAll('input') : []), ...root.querySelectorAll('input')]
          .find(node => node.getAttribute('aria-label') === field);
        input?.focus({ preventScroll: true });
        input?.setSelectionRange(...caret);
      }
    }

    function select(id) {
      if (state.busy || (!state.preview && state.phase !== 'ready')) return;
      state.selectedId = state.selectedId === id ? '' : id;
      state.notice = '';
      state.newTitle = '';
      state.composing = false;
      state.focusId = id;
      if (ui) {
        ui.refreshList();
        ui.syncControls();
        ui.renderReco();
      }
    }

    // stale 一律不自动重发：快照已过期，只能由用户重新读取后再选一次。
    function applyResponse(response) {
      state.busy = false;
      state.message = '';
      const record = response && response.record && typeof response.record.id === 'string' ? response.record : null;
      const code = String((response && response.code) || '');
      state.result = record;
      state.resultCode = record ? '' : code;
      state.resultError = record ? '' : code === 'stale'
        ? STALE_HINT
        : (typeof response?.error === 'string' && response.error ? response.error : FALLBACK);
      state.confirmRemove = false;
      state.phase = 'result';
      render();
    }

    function submitSave() {
      if (closed || state.busy) return;
      if (state.phase !== 'ready') return;
      const payload = targetPayload();
      if (!payload || !requestId) return;
      state.busy = true;
      state.phase = 'ready';
      state.notice = '';
      state.message = '';
      render();
      send({ type: 'github:save', requestId, ...payload }).then(applyResponse);
    }

    function operate(type) {
      const record = state.result;
      if (!record || state.busy) return;
      state.busy = true;
      state.confirmRemove = false;
      state.message = type === 'remove' ? '正在移出…' : '正在核对…';
      render();
      send({ type: type === 'remove' ? 'github:remove' : 'github:verify', operationId: record.id })
        .then(applyResponse);
    }

    // 首次自动推荐不带 explicit；用户点「AI 推荐 / 重试」时带 explicit，后台据此区分重试。
    function requestRecommend(explicit = false) {
      if (state.phase !== 'ready' || state.busy || state.recommend.state === 'loading' || !requestId) return;
      state.recommend = { state: 'loading' };
      render();
      send(explicit ? { type: 'github:recommend', requestId, explicit: true }
        : { type: 'github:recommend', requestId }).then(response => {
        if (closed || state.busy || state.phase !== 'ready') return;
        if (response && response.ok === true) {
          const known = new Set(collections().map(item => item && item.id));
          const seen = new Set();
          const suggestions = [];
          for (const item of Array.isArray(response.suggestions) ? response.suggestions : []) {
            if (!item || !known.has(item.id) || seen.has(item.id) || suggestions.length === 3) continue;
            seen.add(item.id);
            suggestions.push({ id: item.id, reason: String(item.reason == null ? '' : item.reason) });
          }
          state.recommend = {
            state: 'done',
            summary: String(response.summary == null ? '' : response.summary),
            suggestions,
            newTitle: typeof response.newTitle === 'string' ? response.newTitle : ''
          };
        } else {
          state.recommend = {
            state: 'error',
            code: String((response && response.code) || ''),
            error: typeof response?.error === 'string' && response.error ? response.error : FALLBACK
          };
        }
        render();
      });
    }

    function paint(container, dockNode) {
      const msg = el('p', 'baf-gh-msg');
      const fields = el('div', 'baf-snap-fields baf-gh-fields');
      const ready = el('div', 'baf-gh-ready');
      const reco = el('div', 'baf-gh-reco');
      const search = el('input', 'baf-gh-search');
      search.type = 'search';
      search.placeholder = '搜索已有列表';
      search.setAttribute('aria-label', '搜索已有列表');
      const heading = el('div', 'baf-snap-label', '收藏位置');
      const summary = el('span');
      heading.appendChild(summary);
      const list = el('ul', 'baf-snap-list');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', '已有列表');
      const empty = el('p', 'baf-gh-empty');
      const newBox = el('div', 'baf-gh-new');
      const newTitle = el('input', 'baf-gh-input');
      newTitle.type = 'text';
      newTitle.placeholder = '新列表名称';
      newTitle.maxLength = 100;
      newTitle.setAttribute('aria-label', '新建列表名称');
      const checkLabel = el('label', 'baf-gh-check');
      const privateBox = el('input');
      privateBox.type = 'checkbox';
      checkLabel.append(privateBox, el('span', '', '私密（默认公开）'));
      newBox.append(newTitle, checkLabel);
      const actions = el('div', 'baf-gh-actions');
      const submit = button('提交', 'is-primary');
      const toggle = button('新建列表', 'is-toggle');
      toggle.setAttribute('aria-expanded', 'false');
      actions.append(toggle, submit);
      dockNode.classList.add('baf-gh-dock');
      ready.append(reco, search, heading, list, empty);

      const result = el('div', 'baf-gh-result');
      const resultMsg = el('p', 'baf-gh-msg');
      const resultActions = el('div', 'baf-gh-actions');
      result.append(resultMsg, resultActions);

      search.value = state.query;
      newTitle.value = state.newTitle;
      privateBox.checked = state.isPrivate;
      // 搜索只筛行、不改面板状态，就地刷新以保留输入光标。
      search.addEventListener('input', () => {
        state.query = search.value;
        refreshList();
        renderReco();
      });
      // 新建和已有列表互斥：打字即放弃已选的行。
      newTitle.addEventListener('input', () => {
        state.newTitle = newTitle.value;
        state.selectedId = '';
        renderReco();
        refreshList();
        syncControls();
      });
      privateBox.addEventListener('change', () => {
        state.isPrivate = privateBox.checked === true;
        syncControls();
      });
      // 新建区默认折叠：首屏只留推荐和列表，展开后再输入名称。
      onClick(toggle, () => {
        state.notice = '';
        state.composing = !state.composing;
        if (!state.composing) state.newTitle = '';
        syncControls();
        renderReco();
        if (state.composing) newTitle.focus({ preventScroll: true });
        refreshList();
      });
      onClick(submit, submitSave);

      container.replaceChildren(msg, fields, ready, result);
      const notice = el('div', 'baf-gh-msg');
      notice.setAttribute('role', 'status');
      dockNode.replaceChildren(notice, newBox, actions);

      function syncControls() {
        notice.hidden = !state.notice;
        notice.textContent = state.notice;
        const payload = targetPayload();
        submit.textContent = submitLabel();
        submit.disabled = state.busy || !payload;
        // 没有目标时不显示禁用按钮，首屏底栏只留「新建列表」。
        submit.hidden = !payload && !state.busy;
        toggle.hidden = !!payload;
        toggle.textContent = state.composing ? '收起新建' : '新建列表';
        toggle.setAttribute('aria-expanded', state.composing ? 'true' : 'false');
        toggle.disabled = state.busy;
        newBox.hidden = !state.composing;
        search.disabled = state.busy;
        newTitle.disabled = state.busy;
        privateBox.disabled = state.busy;
        if (newTitle.value !== state.newTitle) newTitle.value = state.newTitle;
      }

      function refreshList() {
        const members = new Set(Array.isArray(state.snapshot && state.snapshot.membershipIds)
          ? state.snapshot.membershipIds : []);
        const reasons = new Map(state.recommend.state === 'done'
          ? state.recommend.suggestions.map(item => [item.id, item.reason]) : []);
        const query = state.query.trim().toLowerCase();
        const rows = collections().filter(item => item && (!query ||
          String(item.title || '').toLowerCase().includes(query)));
        // 已有位置、推荐顺序、其他列表，组内保持 GitHub 原顺序。
        const suggested = [...reasons.keys()];
        const rank = item => members.has(item.id) ? -1 : reasons.has(item.id) ? suggested.indexOf(item.id) : 4;
        rows.sort((a, b) => rank(a) - rank(b));
        summary.textContent = state.preview ? `上次读取 · ${collections().length} 个列表`
          : `已加入 ${members.size} / ${collections().length}`;
        list.replaceChildren();
        rows.forEach((item, index) => {
          const member = members.has(item.id);
          const row = el('li', 'baf-snap-row baf-gh-row' + (member ? ' joined is-member' : ''));
          row.setAttribute('role', 'option');
          row.setAttribute('aria-selected', state.selectedId === item.id ? 'true' : 'false');
          row.append(icon('folder'));
          const name = el('span', 'baf-snap-name', item.title);
          row.append(name);
          const reason = reasons.get(item.id);
          if (reason && !member) name.append(el('span', 'baf-gh-reason', reason));
          const badge = el('span', 'baf-gh-badge');
          if (member) {
            row.setAttribute('aria-disabled', 'true');
            badge.append(icon('check'), el('span', '', '已加入'));
            row.append(badge);
          } else {
            if (state.preview && state.selectedId === item.id) {
              badge.append(el('span', '', '已预选'));
              row.append(badge);
            } else if (reason) {
              badge.append(el('span', '', state.selectedId === item.id ? '已选择' : '推荐'));
              row.append(badge);
            }
            row.tabIndex = 0;
            onClick(row, () => select(item.id));
            row.addEventListener('keydown', event => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              if (event.isTrusted !== true) return;
              select(item.id);
            });
          }
          list.append(row);
          if (state.focusId === item.id) row.focus({ preventScroll: true });
        });
        state.focusId = '';
        empty.hidden = rows.length > 0;
        empty.textContent = collections().length ? '没有匹配的列表。' : '当前账号还没有列表，可以新建一个。';
      }

      function renderReco() {
        if (state.preview) return;
        reco.replaceChildren();
        const recoState = state.recommend;
        if (recoState.state === 'idle') {
          const ask = button('AI 推荐');
          ask.disabled = state.busy;
          onClick(ask, () => requestRecommend(true));
          reco.append(ask);
          return;
        }
        if (recoState.state === 'loading') {
          reco.append(el('p', 'baf-snap-message', '正在推荐，可先手选列表。'));
          return;
        }
        if (recoState.state === 'done') {
          const first = recoState.suggestions.find(entry => !state.snapshot.membershipIds.includes(entry.id));
          if (recoState.summary) reco.append(el('p', '', recoState.summary));
          if (first && !state.query && !state.selectedId && !state.composing) {
            const title = titleOf(first.id);
            const quick = button((starred() ? '加入' : 'Star 并加入') + '「' + title + '」', 'is-quick');
            quick.disabled = state.busy;
            onClick(quick, () => {
              if (closed || state.busy || state.query || state.selectedId || state.composing) return;
              state.selectedId = first.id;
              submitSave();
            });
            reco.append(quick);
          }
          if (!recoState.suggestions.length && !recoState.newTitle) {
            reco.append(el('p', 'baf-gh-msg', '没有合适的现有列表，可以手动选择或新建。'));
          }
          if (recoState.newTitle) {
            const use = button(`用「${recoState.newTitle}」新建`);
            use.disabled = state.busy;
            onClick(use, () => {
              state.newTitle = recoState.newTitle;
              state.selectedId = '';
              state.composing = true;
              refreshList();
              syncControls();
              newTitle.focus({ preventScroll: true });
            });
            reco.append(use);
          }
          return;
        }
        reco.append(el('p', 'baf-gh-msg is-error', recoState.error));
        if (recoState.code === 'consent' || recoState.code === 'unconfigured') {
          const settings = button('打开设置');
          onClick(settings, () => send({ type: 'github:open', page: 'settings' }));
          reco.append(settings);
        } else {
          // 后台休眠后只保留提交凭据，缺少推荐所需正文，不能反复重试旧请求。
          const stale = recoState.code === 'stale';
          const retry = button(stale ? '重新读取仓库' : '重试推荐');
          retry.disabled = state.busy;
          onClick(retry, () => stale ? onReread?.() : requestRecommend(true));
          reco.append(retry);
        }
      }

      function renderResult() {
        resultActions.replaceChildren();
        const record = state.result;
        const add = (text, handler, className) => {
          const node = button(text, className);
          node.disabled = state.busy;
          onClick(node, handler);
          resultActions.append(node);
          return node;
        };
        const reread = () => { if (typeof onReread === 'function') onReread(); };
        const history = () => send({ type: 'github:open', page: 'history' });
        if (!record) {
          resultMsg.className = 'baf-gh-msg is-error';
          resultMsg.textContent = state.resultError;
          // 没有操作号就无法核对，也不允许重发写入，只能去历史页或重新读取。
          if (state.resultCode === 'pending') {
            add('打开历史核对', history);
          }
          add('重新读取', reread);
          return;
        }
        resultMsg.className = 'baf-gh-msg';
        resultMsg.textContent = statusText(record);
        const status = record.status;
        if (status === 'saved' && record.canRemove === true) {
          if (state.confirmRemove) {
            resultMsg.textContent = `确认从「${record.title}」移出？移出不会取消 Star。`;
            add('确认移出', () => operate('remove'), 'is-danger');
            add('取消', () => { state.confirmRemove = false; render(); });
          } else {
            add('移出', () => { state.confirmRemove = true; render(); }, 'is-danger');
          }
        }
        if (status === 'pending') {
          add('核对', () => operate('verify'), 'is-primary');
          add('打开历史', history);
          return;
        }
        // 部分成功和已移出都不提供重放：只能从新快照重新开始。
        add('重新读取', reread);
      }

      msg.textContent = state.message;
      msg.className = state.phase === 'error' ? 'baf-gh-msg is-error' : 'baf-snap-message';
      msg.hidden = !!state.preview || !msg.textContent;
      msg.setAttribute('role', 'status');
      fields.replaceChildren();
      if (state.snapshot) {
        const account = state.snapshot.account;
        if (account?.name) {
          const identity = el('span');
          identity.append(icon('account'), el('span', '', account.name));
          fields.append(identity);
        }
        // 提交后原快照可能已过期，只在回读确认后显示新的 Star 状态。
        const confirmed = ['saved', 'removed', 'partial'].includes(state.result?.status);
        if (confirmed || (state.phase !== 'result' && !state.busy)) {
          const marked = confirmed || starred();
          const star = el('span', marked ? 'marked' : '');
          star.append(icon('star'), el('span', '', marked ? '已 Star' : '未 Star'));
          fields.append(star);
        }
      }
      fields.hidden = !state.snapshot;
      ready.hidden = state.phase !== 'ready' && !state.preview;
      result.hidden = state.phase !== 'result';
      // 结果页不需要主操作底栏，避免旧按钮悬在底部。
      dockNode.hidden = state.phase !== 'ready';
      if (state.preview || state.phase === 'error') {
        // 预览没有可提交的快照，底栏不挂载提交、新建或 AI 控件。
        const info = el('div', 'baf-gh-preview');
        if (state.preview) {
          const status = el('span', state.phase === 'error' ? 'is-error' : '', state.message);
          status.setAttribute('role', 'status');
          info.append(status);
          search.disabled = false;
          reco.hidden = true;
          refreshList();
        }
        if (state.phase === 'error') {
          const retry = button('重新读取');
          onClick(retry, () => { if (!closed && state.phase === 'error') (onRetry || onReread)?.(); });
          info.append(retry);
        }
        dockNode.replaceChildren(info);
        dockNode.hidden = false;
      }
      if (state.phase === 'ready') {
        if (state.recommend.state === 'done') {
          const again = button('重新推荐');
          again.disabled = state.busy;
          onClick(again, () => requestRecommend(true));
          fields.append(again);
        }
        renderReco();
        refreshList();
        syncControls();
        if (state.busy) {
          msg.className = 'baf-snap-message baf-gh-progress';
          msg.hidden = false;
          msg.textContent = '1/3　正在核对收藏位置…';
          actions.replaceChildren(msg);
        }
      }
      if (state.phase === 'result') renderResult();

      // 更新底栏即可，保留列表位置，不重复触发展开动效或播报迟到的状态。
      let verifying = false;
      function progress(stage) {
        if (closed || !state.busy || state.phase !== 'ready' || verifying) return;
        if (stage === 'saving') msg.textContent = '2/3　正在保存到 GitHub…';
        if (stage === 'verifying') {
          verifying = true;
          msg.textContent = '3/3　正在核对保存结果…';
        }
      }
      return { refreshList, syncControls, renderReco, progress };
    }

    api = BAF.snapshotPanel.open({
      anchor,
      label,
      subtitle,
      note: NOTE,
      extraCSS: CSS,
      onClose: () => {
        closed = true;
        if (typeof onClose === 'function') onClose();
      },
      renderContent(container, _model, panelApi, dockNode) {
        root = container;
        dock = dockNode;
        if (panelApi) api = panelApi;
        ui = paint(container, dockNode);
      }
    });

    return {
      progress(stage) { ui?.progress(stage); },
      clearPreview() {
        if (closed || !state.preview) return;
        state.preview = null;
        state.query = state.selectedId = '';
        state.message = state.phase === 'loading' ? '正在读取列表…' : '目录缓存已清除，请重新读取。';
        render();
      },
      preview(catalog, login) {
        if (closed || state.phase !== 'loading' || state.preview || !catalog.collections?.length) return;
        state.preview = { accountId: catalog.accountId, collections: catalog.collections };
        state.message = login + ' · 正在核对仓库，可先预选列表';
        render();
      },
      retry(nextId) {
        if (closed || state.phase !== 'error') return;
        requestId = nextId;
        state.phase = 'loading';
        state.snapshot = null;
        state.message = state.preview ? '正在重新核对仓库…' : '正在读取列表…';
        render();
      },
      // 读取完成：展示快照并开放手选、推荐和提交。
      show(snapshot) {
        if (closed) return;
        const preselected = state.preview && state.selectedId;
        const oldTitle = preselected && titleOf(preselected);
        if (state.preview && snapshot.account.id !== state.preview.accountId) {
          state.preview = null;
          state.query = state.selectedId = '';
          state.phase = 'error';
          state.message = '账号已变化，请重新读取。';
          render();
          return;
        }
        state.preview = null;
        state.snapshot = snapshot;
        if (snapshot.readOnly) {
          const selected = snapshot.collections.filter(c => snapshot.membershipIds.includes(c.id));
          state.phase = 'error';
          state.message = '无法核实账号编号，仅查看。请刷新 GitHub 后重试。' +
            (selected.length ? ' 已加入：' + selected.map(c => c.title).join('、') : '');
          render();
          return;
        }
        state.phase = 'ready';
        state.message = '';
        if (preselected) {
          const title = titleOf(preselected);
          if (!title || snapshot.membershipIds.includes(preselected)) {
            state.selectedId = '';
            state.notice = title ? `已加入「${title}」，无需重复提交。` : '预选的列表已不存在，请重新选择。';
          } else if (oldTitle !== title) {
            state.notice = `「${oldTitle}」已改名为「${title}」，请核对后再提交。`;
          }
        }
        state.newTitle = '';
        state.composing = false;
        state.isPrivate = false;
        state.recommend = { state: 'idle' };
        state.result = null;
        state.resultError = '';
        state.resultCode = '';
        if (snapshot.canRecommend && !preselected) requestRecommend();
        else render();
      },
      fail(message, verifiedActor) {
        if (closed) return;
        state.phase = 'error';
        if (!verifiedActor || verifiedActor !== state.preview?.accountId) {
          state.preview = null;
          state.query = state.selectedId = '';
        }
        state.message = state.preview ? '目录未更新。' + message : message;
        render();
      },
      close(settings) {
        if (api && typeof api.close === 'function') api.close(settings);
      }
    };
  }

  BAF.githubPanel = { open };
})();
