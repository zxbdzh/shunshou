// 管理页的行审阅界面：只展示当前这一批并收集用户的判断。
// 不保存草稿、不调用接口、不写历史；用户改动直接写回 row，再由 onChange() 通知调用方刷新。
(function () {
  const state = { view: '', openKey: null, query: '' };
  let last = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(text, className, onClick) {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  // 封面只收 B 站自己的 https 图片域，其余地址一律用占位，页面不会去加载任意外链
  function coverUrl(value) {
    try {
      const url = new URL(String(value || ''));
      return url.protocol === 'https:' && /^i\d+\.hdslb\.com$/i.test(url.hostname) ? url.href : '';
    } catch {
      return '';
    }
  }

  function pct(value) {
    return Number.isFinite(value) ? `${Math.round(value * 100)}%` : '';
  }

  const targetOf = row => row.target;
  const editable = row => !row.done && !row.unknown;
  // 展开改投面板时记住这一行：有编号按编号认，没有编号的行按对象本身认
  const keyOf = row => (row.aid != null ? `a${row.aid}` : row);
  // 能勾选的条件：还没处理、没被要求留在原夹、有目标、有视频编号
  const movable = row => editable(row) && !row.kept && !!targetOf(row) && !!row.aid;
  const pending = row => !row.done && !row.kept && !row.selected;

  function pick(row, folder, ctx) {
    row.target = {
      folderId: folder.folderId != null ? folder.folderId : folder.id,
      folderTitle: folder.folderTitle != null ? folder.folderTitle : folder.title
    };
    row.kept = false;
    row.selected = true; // 手动选了目标就等于要移动
    row.manual = true;
    row.error = '';
    row.duplicate = false; // 换了目标夹，旧的重复标记不再适用
    state.openKey = null;
    state.query = '';
    ctx.onChange();
  }

  function setAll(rows, value, ctx) {
    for (const row of rows) {
      if (!movable(row) || row.selected === value) continue;
      row.selected = value;
      row.manual = true;
    }
    ctx.onChange();
  }

  function buildCover(row) {
    const cover = el('div', 'rv-cover');
    const src = coverUrl(row.cover);
    const fallback = () => cover.replaceChildren(el('span', 'rv-cover-empty'));
    if (!src) {
      fallback();
      return cover;
    }
    const img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', fallback);
    img.src = src;
    cover.appendChild(img);
    return cover;
  }

  function buildPanel(row, ctx) {
    const panel = el('div', 'rv-panel');
    // 原收藏夹不作为改投目标，移动回原夹等于什么都没做
    const sameFolder = (a, b) => String(a) === String(b);
    const usable = folder => !sameFolder(folder.folderId != null ? folder.folderId : folder.id, ctx.folderId);
    const label = folder => String(folder.folderTitle != null ? folder.folderTitle : folder.title || '未命名收藏夹');
    const candidates = (Array.isArray(row.candidates) ? row.candidates : []).filter(c => c && usable(c) && ctx.folders.some(f => sameFolder(f.id, c.folderId)));
    if (candidates.length) {
      panel.appendChild(el('div', 'rv-panel-label', '候选收藏夹'));
      const chips = el('div', 'rv-chips');
      for (const candidate of candidates) {
        const score = pct(candidate.confidence);
        const chip = button(score ? `${label(candidate)} · ${score}` : label(candidate), 'btn rv-btn rv-chip', () => pick(row, candidate, ctx));
        if (candidate.reason) chip.title = candidate.reason;
        chips.appendChild(chip);
      }
      panel.appendChild(chips);
    }

    panel.appendChild(el('div', 'rv-panel-label', '搜索全部收藏夹'));
    const search = el('input', 'rv-search');
    search.type = 'search';
    search.placeholder = '输入收藏夹名称';
    search.value = state.query;
    search.setAttribute('aria-label', '搜索收藏夹');
    const results = el('div', 'rv-results');
    const fill = () => {
      results.textContent = '';
      const query = state.query.trim().toLowerCase();
      const hits = ctx.folders.filter(f => usable(f) && label(f).toLowerCase().includes(query));
      if (!hits.length) {
        results.appendChild(el('div', 'rv-none', '没有匹配的收藏夹'));
        return;
      }
      for (const folder of hits) results.appendChild(button(label(folder), 'btn rv-btn rv-chip', () => pick(row, folder, ctx)));
    };
    search.addEventListener('input', () => {
      state.query = search.value;
      fill();
    });
    fill();
    panel.append(search, results);
    return panel;
  }

  function buildRow(row, ctx) {
    const li = el('li', 'rv-row');
    const canEdit = ctx.editable && editable(row);
    const target = targetOf(row);
    const suggestion = row.suggestion;
    // 目标夹和 AI 建议不是同一个时，AI 的把握只属于它自己那行，不跟着新目标走
    const manualTarget = !!row.target && (!suggestion || String(row.target.folderId) !== String(suggestion.folderId));

    const check = el('input', 'rv-check');
    check.type = 'checkbox';
    check.checked = !!row.selected && !row.kept;
    check.disabled = !canEdit || !movable(row);
    check.setAttribute('aria-label', `移动「${row.title || '无标题'}」`);
    check.addEventListener('change', () => {
      row.selected = check.checked;
      row.manual = true;
      ctx.onChange();
    });

    const body = el('div', 'rv-body');
    body.appendChild(el('div', 'rv-title', row.title || '（无标题）'));

    const tags = el('div', 'rv-tags');
    if (row.done) tags.appendChild(el('span', 'rv-tag ok', '已移动'));
    if (row.unknown) tags.appendChild(el('span', 'rv-tag warn', '状态不明'));
    if (row.kept) tags.appendChild(el('span', 'rv-tag', '留在原夹'));
    if (row.duplicate) tags.appendChild(el('span', 'rv-tag warn', '目标夹已有这个视频'));
    if (row.error && !row.kept) tags.appendChild(el('span', row.unmatched ? 'rv-tag' : 'rv-tag err', row.error));
    if (!row.aid && !row.done) tags.appendChild(el('span', 'rv-tag', '缺少视频编号，无法移动'));
    if (tags.childElementCount) body.appendChild(tags);

    if (suggestion) {
      const ai = el('div', 'rv-ai');
      ai.appendChild(el('span', 'rv-ai-label', 'AI 建议'));
      ai.appendChild(el('strong', null, `「${suggestion.folderTitle || '未命名收藏夹'}」`));
      const score = pct(suggestion.confidence);
      if (score) ai.appendChild(el('span', 'rv-score', `把握 ${score}`));
      if (suggestion.reason) ai.appendChild(el('div', 'rv-reason', suggestion.reason));
      body.appendChild(ai);
    }

    if (row.kept) {
      body.appendChild(el('div', 'rv-target', '留在原夹，不移动'));
    } else if (manualTarget) {
      body.appendChild(el('div', 'rv-target is-manual', `改投「${row.target.folderTitle || '未命名收藏夹'}」· 手动选择`));
    } else if (!target && suggestion && String(suggestion.folderId) === String(ctx.folderId)) {
      body.appendChild(el('div', 'rv-target', '建议留在原夹，请确认或改投'));
    }

    const actions = el('div', 'rv-actions');
    const open = canEdit && state.openKey != null && keyOf(row) === state.openKey;
    const retarget = button(open ? '收起' : '改投', 'btn rv-btn', () => {
      state.openKey = open ? null : keyOf(row);
      state.query = '';
      ctx.rerender();
      if (!open) document.querySelector('.rv-search')?.focus({preventScroll: true});
    });
    retarget.disabled = !canEdit;
    actions.appendChild(retarget);

    if (row.kept) {
      const back = button('改回', 'btn rv-btn', () => {
        row.kept = false;
        row.selected = movable(row);
        row.manual = true;
        ctx.onChange();
      });
      back.disabled = !canEdit;
      actions.appendChild(back);
    } else {
      const keep = button('留在原夹', 'btn rv-btn', () => {
        row.kept = true;
        row.selected = false;
        row.manual = true;
        state.openKey = null;
        ctx.onChange();
      });
      keep.disabled = !canEdit;
      actions.appendChild(keep);
    }

    li.append(check, buildCover(row), body, actions);
    if (open) li.appendChild(buildPanel(row, ctx));
    return li;
  }

  function buildGroups(rows, ctx) {
    const groups = new Map();
    for (const row of rows) {
      const target = targetOf(row);
      const key = row.kept ? 'keep' : target ? `f${target.folderId}` : 'none';
      if (!groups.has(key)) {
        groups.set(key, {
          title: row.kept ? '留在原夹' : target ? `「${target.folderTitle || '未命名收藏夹'}」` : '未选择目标',
          rows: []
        });
      }
      groups.get(key).rows.push(row);
    }
    const ordered = [...groups.values()]
      .map(group => ({ ...group, moves: group.rows.filter(row => row.selected && movable(row)).length }))
      .sort((a, b) => b.moves - a.moves || a.title.localeCompare(b.title, 'zh-Hans-CN'));

    const wrap = el('div', 'rv-groups');
    for (const group of ordered) {
      const head = el('div', 'rv-group-head');
      head.appendChild(el('strong', null, group.title));
      head.appendChild(el('span', null, `预计移入 ${group.moves} 条 · 共 ${group.rows.length} 条`));
      const list = el('ul', 'rv-list');
      for (const row of group.rows) list.appendChild(buildRow(row, ctx));
      wrap.append(head, list);
    }
    return wrap;
  }

  function buildList(rows, ctx) {
    if (state.view === 'group') return buildGroups(rows, ctx);
    // 扫描中整批还没齐，先把已扫到的逐条都摆出来，不按「待判断」筛掉已经默认勾选的行
    const visible = state.view === 'pending' && !ctx.scanning ? rows.filter(pending) : rows;
    if (!visible.length) {
      const empty = el('div', 'rv-empty', '这一批没有待判断的条目。');
      empty.appendChild(button('看全部', 'btn rv-btn', () => {
        state.view = 'all';
        ctx.rerender();
      }));
      return empty;
    }
    const list = el('ul', 'rv-list');
    for (const row of visible) list.appendChild(buildRow(row, ctx));
    return list;
  }

  function buildHead(rows, ctx) {
    const head = el('div', 'rv-head');
    const pendingCount = rows.filter(pending).length;
    const moveCount = rows.filter(row => row.selected && movable(row)).length;
    head.appendChild(el('div', 'rv-summary', `共 ${rows.length} 条 · 待判断 ${pendingCount} 条 · 预计移动 ${moveCount} 条`));

    const views = el('div', 'rv-views');
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', '查看方式');
    for (const [id, text, count] of [['pending', '待判断', pendingCount], ['all', '全部', rows.length], ['group', '按目标夹', rows.length]]) {
      const item = button(`${text} ${count}`, 'rv-view', () => {
        state.view = id;
        state.openKey = null;
        ctx.rerender();
      });
      if (state.view === id) {
        item.classList.add('is-on');
        item.setAttribute('aria-pressed', 'true');
      }
      item.disabled = ctx.scanning;
      views.appendChild(item);
    }
    head.appendChild(views);

    const bulk = el('div', 'rv-bulk');
    const disabled = !ctx.editable || !rows.some(movable);
    const all = button('全选本批', 'btn rv-btn', () => setAll(rows, true, ctx));
    const none = button('取消全选', 'btn rv-btn', () => setAll(rows, false, ctx));
    all.disabled = disabled;
    none.disabled = disabled;
    bulk.append(all, none);
    head.appendChild(bulk);
    return head;
  }

  function draw() {
    const host = document.getElementById('report');
    if (!host || !last) return;
    const rows = Array.isArray(last.rows) ? last.rows : [];
    // 整块重画会丢焦点，正在搜索时把光标放回原处
    const keepFocus = !!document.activeElement && document.activeElement.classList.contains('rv-search');
    const ctx = {
      folders: Array.isArray(last.folders) ? last.folders : [],
      folderId: last.folderId,
      editable: !last.busy,
      scanning: !!last.scanning,
      onChange: typeof last.onChange === 'function' ? last.onChange : () => {},
      rerender: draw
    };

    host.textContent = '';
    host.hidden = rows.length === 0;
    if (!rows.length) return;
    host.append(buildHead(rows, ctx), buildList(rows, ctx));

    if (keepFocus) {
      const input = host.querySelector('.rv-search');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }

  function render(opts) {
    last = opts || {};
    const rows = Array.isArray(last.rows) ? last.rows : [];
    if (last.reset || !state.view) {
      state.view = !last.scanning && rows.some(pending) ? 'pending' : 'all';
      state.openKey = null;
      state.query = '';
    }
    draw();
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.review = { render };
})();
