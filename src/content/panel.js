// 视频页的推荐、手选和确认共用一个面板。页面文字、AI 输出和用户输入都按纯文本展示。
(function () {
  let current = null;
  // 动效统一走 BAF.motion；未加载时按无动画处理，不能因此打不开面板。
  const motion = () => (globalThis.BAF && globalThis.BAF.motion) || null;
  // 逐行错开只给可点的候选和收藏夹行，提示文字不参与。
  const ROWS = '.baf-cand, .baf-folder';
  let leaving = null;

  function node(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function button(label, click, primary = false) {
    const el = node('button', primary ? 'baf-btn primary' : 'baf-btn', label);
    el.type = 'button';
    el.addEventListener('click', click);
    return el;
  }

  function open(anchor, { onClose, focus = true }) {
    current?.close();
    // 新面板出现时，上一个面板的退场层立即移除，不留两层。
    leaving?.remove();
    leaving = null;
    const el = node('div', 'baf-panel');
    el.tabIndex = -1;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'AI 收藏');
    const head = node('div', 'baf-panel-head');
    const exit = button('', dismiss);
    exit.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>';
    exit.className = 'baf-panel-close';
    exit.setAttribute('aria-label', '关闭');
    const title = node('strong', '', 'AI 收藏');
    head.append(title, exit);
    const body = node('div', 'baf-panel-body');
    body.setAttribute('aria-live', 'polite');
    const foot = node('div', 'baf-panel-foot');
    el.append(head, body, foot);
    let timer;
    const events = new AbortController();
    const active = () => current?.el === el;

    // 页面、账号或视频切换由外部调用 close()：立即移除，不播退场。
    function close() {
      if (!active()) return;
      current = null;
      clearTimeout(timer);
      events.abort();
      const restore = el.contains(document.activeElement);
      el.remove();
      onClose();
      if (restore && anchor.isConnected) anchor.focus({ preventScroll: true });
    }

    // 面板自己发起的关闭（关闭按钮、Esc、结果定时）：立即取消交互、归还焦点，只留短暂的退场视觉层。
    function dismiss() {
      if (!active()) return;
      current = null;
      clearTimeout(timer);
      events.abort();
      const restore = el.contains(document.activeElement);
      const fx = motion();
      if (fx) {
        leaving = el;
        fx.leave(el, () => { if (leaving === el) leaving = null; });
      } else el.remove();
      onClose();
      if (restore && anchor.isConnected) anchor.focus({ preventScroll: true });
    }

    function place(nextAnchor = anchor) {
      if (!active()) return;
      anchor = nextAnchor;
      const stage = BAF.player.stage();
      const host = stage || document.body;
      if (el.parentElement !== host) host.appendChild(el);
      const compact = el.dataset.compact === 'true';
      const { offsetWidth: width, offsetHeight: height } = el;
      const rect = anchor.getBoundingClientRect();
      // 固定定位的可用宽度不含滚动条，窄屏也要给右边留出 8px。
      const roomX = document.documentElement.clientWidth - width;
      const roomY = innerHeight - height;
      // 始终选空间更大的一侧，避免加载、推荐和成功三种高度让面板来回跳。
      const up = rect.top > innerHeight - rect.bottom;
      const x = stage ? (compact ? roomX - 24 : roomX / 2) : rect.left;
      const y = stage ? (compact ? roomY - 84 : roomY / 2) :
        (up ? rect.top - height - 8 : rect.bottom + 8);
      el.style.left = `${Math.max(8, Math.min(roomX - 8, x))}px`;
      el.style.top = `${Math.max(8, Math.min(roomY - 8, y))}px`;
      el.style.setProperty('--baf-origin', stage ? 'center' : up ? 'left bottom' : 'left top');
    }

    current = { el, close };
    place();
    if (focus) el.focus({ preventScroll: true });
    motion()?.arrive(el);
    const options = { signal: events.signal };
    window.addEventListener('resize', () => place(), options);
    window.addEventListener('scroll', () => place(), options);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.stopPropagation();
        dismiss();
      }
    }, { ...options, capture: true });
    // 播放器把点击、空格和方向键当成播放控制，面板里的输入和选择不能穿透。
    for (const name of ['click', 'dblclick', 'keydown', 'keyup', 'pointerdown', 'mousedown']) {
      el.addEventListener(name, event => event.stopPropagation());
    }

    function show(heading, children, actions = [], compact = false) {
      if (!active()) return;
      clearTimeout(timer);
      // 快速切换时，先量当前动画帧，再解除旧高度限制以取得新内容的自然高度。
      const height = el.offsetHeight;
      const top = el.offsetTop;
      const fx = motion();
      fx?.stop(el, body);
      el.dataset.compact = String(compact);
      title.textContent = heading;
      exit.setAttribute('aria-label', '关闭');
      const refocus = el.contains(document.activeElement);
      body.replaceChildren(...children);
      foot.replaceChildren(...actions);
      body.scrollTop = 0;
      place();
      if (fx) {
        fx.stagger(body, ROWS);
        fx.resize(el, body, { height, top }, { height: el.offsetHeight, top: el.offsetTop }, place);
      }
      if (refocus) el.focus({ preventScroll: true });
    }

    const note = text => node('div', 'baf-panel-note', text);
    function progress(text, submitted = false) {
      const label = note(text);
      label.classList.add('baf-loading');
      show('AI 收藏', [label], [], true);
      exit.setAttribute('aria-label', submitted ? '关闭提示，已提交的操作仍会核对' : '关闭');
    }

    function error(text, actions = []) {
      show('AI 收藏', [node('div', 'baf-panel-error', text)],
        actions.map(item => button(item.label, item.onClick, item.primary)));
    }

    function success(text, undo) {
      const row = node('div', 'baf-done');
      const message = node('span', 'baf-done-text', text);
      row.appendChild(message);
      if (undo) {
        const back = button('撤销', async () => {
          clearTimeout(timer);
          back.disabled = true;
          back.textContent = '撤销中…';
          try {
            const result = await undo();
            if (!active()) return;
            if (result.state !== 'done') {
              error(result.reason || '还没确认撤销结果，请在操作历史里核对。');
              return;
            }
            show('AI 收藏', [note('已撤销')], [], true);
            timer = setTimeout(dismiss, 1800);
          } catch {
            error('还没确认撤销结果，请在操作历史里核对。');
          }
        });
        row.appendChild(back);
      }
      show('AI 收藏', [row], [], true);
      timer = setTimeout(dismiss, 8000);
    }

    function reminder(folderTitle, choose) {
      show('三连后提醒', [note(`视频已收藏，也可以放进「${folderTitle}」。`)],
        [button('看看建议', choose, true), button('不用了', dismiss)], true);
      timer = setTimeout(dismiss, 12000);
    }

    function recommend({ suggestions, steps, folders, select, more }) {
      const saved = new Set(folders.filter(f => f.fav_state === 1).map(f => String(f.id)));
      const cards = suggestions.map((item, i) => {
        const card = button('', () => select(item));
        card.className = i ? 'baf-cand' : 'baf-cand best';
        const top = node('span', 'baf-cand-top');
        top.appendChild(node('span', 'baf-cand-title', item.folderTitle));
        if (saved.has(String(item.folderId))) {
          top.appendChild(node('span', 'baf-cand-badge', '已收藏'));
          card.disabled = true;
        } else if (i === 0) {
          top.appendChild(node('span', 'baf-cand-badge', '首选'));
        }
        card.appendChild(top);
        if (item.reason) card.appendChild(node('span', 'baf-cand-reason', item.reason));
        return card;
      });
      const info = node('details', 'baf-details');
      info.append(node('summary', '', '推荐详情'), note(steps.join(' · ')));
      for (const item of suggestions) {
        const count = Number.isFinite(item.mediaCount) ? `，已有 ${item.mediaCount} 个视频` : '';
        info.appendChild(note(`${item.folderTitle} · 把握 ${Math.round(item.confidence * 100)}%${count}`));
      }
      info.addEventListener('toggle', () => place());
      show('AI 推荐', [...cards, info], [changeFolder(more)]);
    }

    function alreadySaved(title, more) {
      show('AI 收藏', [note(`已经在「${title}」里了，其他收藏位置没有变化。`)], [changeFolder(more)]);
    }

    function changeFolder(more) {
      const change = button('换个收藏夹', more);
      change.classList.add('baf-change-folder');
      change.insertAdjacentHTML('afterbegin',
        '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">' +
        '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>');
      return change;
    }

    function picker({ folders, select, back, retry, suggestion, hint, onPick }) {
      const input = node('input', 'baf-input');
      input.type = 'text';
      input.placeholder = '搜收藏夹，或输入新名称';
      input.setAttribute('aria-label', input.placeholder);
      input.value = suggestion?.title || '';
      const list = node('div', 'baf-folders');
      const create = button('创建并收藏', () => select({ folderTitle: input.value.trim() }), true);
      const privacy = note('新收藏夹仅自己可见，撤销收藏会保留这个夹。');
      function filter() {
        const name = input.value.trim();
        const matches = folders.filter(f => f.title.toLowerCase().includes(name.toLowerCase()));
        list.replaceChildren();
        for (const folder of matches) {
          const item = button(folder.title, () => select({ folderId: folder.id, folderTitle: folder.title }));
          item.className = 'baf-folder';
          if (folder.fav_state === 1) {
            item.disabled = true;
            item.appendChild(node('span', 'baf-cand-badge', '已收藏'));
          }
          list.appendChild(item);
        }
        const same = matches.some(f => f.title.trim() === name);
        create.hidden = !name || same || name.length > 30;
        privacy.hidden = create.hidden;
        if (same) list.prepend(note('已有同名收藏夹，请直接选择。'));
        else if (name.length > 30) list.appendChild(note('新名称最多 30 个字。'));
        else if (!matches.length && !name) list.appendChild(note('还没有收藏夹，可以在上面输入名称新建。'));
        list.scrollTop = 0;
        place();
      }
      // 连接失败本身不打断播放，开始搜索或手选时才视为用户正在选择。
      input.addEventListener('input', () => { onPick(); filter(); });
      const actions = [create];
      if (back) actions.push(button('返回', back));
      if (retry) actions.push(button('重试', retry));
      const children = [input, list, privacy];
      if (hint) children.unshift(note(hint));
      if (suggestion) children.unshift(note(suggestion.reason || '可以修改名称，或清空后选已有收藏夹。'));
      // 先填好列表再显示，首屏的行才能赶上逐行错开；之后打字只筛行、不重播动画。
      filter();
      show(suggestion ? 'AI 建议新建收藏夹' : '换个收藏夹', children, actions);
      input.focus({ preventScroll: true });
    }

    function chooseMode(target, originals, save, back) {
      const destination = target.folderId ? `「${target.folderTitle}」` : `新私密收藏夹「${target.folderTitle}」`;
      const original = originals.map(f => `「${f.title}」`).join('、');
      const move = () => {
        if (originals.length === 1) return save('move', originals[0]);
        const items = originals.map(f => {
          const item = button(f.title, () => save('move', f));
          item.className = 'baf-folder';
          return item;
        });
        show('从哪个收藏夹移出？', [note(`点一个移到${destination}，其他收藏夹不变。`), ...items],
          [button('返回', () => chooseMode(target, originals, save, back))]);
      };
      const copy = button('再存一份', () => save('copy'), true);
      const action = button('移动', move);
      const explain = originals.length > 1 ? '移动时再选一个要移出的位置。' : `移动会从${original}移出。`;
      show(`收藏到${destination}`, [note(`已经在${original}。再存一份会保留原来的收藏。${explain}`)],
        [copy, action, button('返回', back)]);
    }

    return { active, place, close, progress, error, success, alreadySaved, reminder, recommend, picker, chooseMode };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.panel = { open };
})();
