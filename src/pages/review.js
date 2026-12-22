// 管理页的行审阅界面：只展示当前这一批并收集用户的判断。
// 不保存草稿、不调用接口、不写历史；用户改动直接写回 row，再由 onChange() 通知调用方刷新。
(function () {
  const state = { view: '', openKey: null, query: '', mark: null };
  let last = null;
  let markTimer = 0;
  // 逐条分类时行对象是同一个，重画整张列表也能认出哪一行是新来的
  const seen = new WeakSet();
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

  const folderOf = (ctx, id) => ctx.folders.find(f => String(f.id) === String(id));

  // 待判断中先展示去向再移出；其他视图里跟到改投后的分组。新操作会取消旧反馈。
  function showMark(host, ctx) {
    const marked = host.querySelector('.is-leaving, .is-flash');
    if (!marked) return;
    marked.scrollIntoView({ block: 'nearest' });
    marked.querySelector('.rv-btn')?.focus({ preventScroll: true });
    markTimer = setTimeout(() => {
      // 提示结束只更新这一行；整批重画会让已经移到下一条的键盘焦点丢失。
      const { leaving } = state.mark;
      state.mark = null;
      if (!leaving) {
        marked.classList.remove('is-flash');
        marked.querySelector('.is-route').remove();
        return;
      }
      const list = marked.parentElement;
      const next = marked.nextElementSibling || marked.previousElementSibling;
      const focused = marked.contains(document.activeElement);
      marked.remove();
      if (!next) list.replaceWith(buildList(ctx.rows, ctx));
      if (focused) (next || host.querySelector('.rv-empty')).querySelector('.rv-btn').focus({ preventScroll: true });
    }, state.mark.leaving ? 1400 : 1800);
  }

  function clearMark() {
    clearTimeout(markTimer);
    state.mark = null;
  }

  // 本批里已选、且去向是某个夹的条数；只数本批，不推算 B 站收藏夹的真实数量
  const pickedFor = (rows, id) => rows.filter(r => r.selected && movable(r) && String(r.target?.folderId) === String(id)).length;

  function pick(row, folder, ctx) {
    const id = folder.folderId != null ? folder.folderId : folder.id;
    const title = folder.folderTitle != null ? folder.folderTitle : folder.title;
    // 去向写「改投前 → 改投后」；这条原来没有目标时，起点就是正在整理的原夹
    const prev = row.target;
    const fromId = prev ? prev.folderId : ctx.folderId;
    const fromTitle = prev ? prev.folderTitle : (folderOf(ctx, ctx.folderId)?.title || '原收藏夹');
    const before = { from: pickedFor(ctx.rows, fromId), to: pickedFor(ctx.rows, id) };
    row.target = { folderId: id, folderTitle: title };
    row.kept = false;
    row.selected = true; // 手动选了目标就等于要移动
    row.manual = true;
    row.error = '';
    row.duplicate = false; // 换了目标夹，旧的重复标记不再适用
    state.openKey = null;
    state.query = '';
    state.mark = {
      row, leaving: state.view === 'pending', fresh: true,
      from: { id: fromId, title: fromTitle, before: before.from, after: pickedFor(ctx.rows, fromId) },
      to: { id, title, before: before.to, after: pickedFor(ctx.rows, id) }
    };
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
      panel.appendChild(el('div', 'rv-panel-label', 'AI 推荐'));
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

  // 改投后的去向：写明从哪到哪、还没移动；两夹只报本批已选条数的变化
  function routeLine() {
    const { from, to } = state.mark;
    const node = el('div', 'rv-target is-route');
    node.setAttribute('role', 'status');
    const same = String(from.id) === String(to.id);
    node.append(el('strong', null, same ? `已选「${to.title}」` : `${from.title} → ${to.title}`), el('span', null, ' · 待确认'));
    const changes = (same ? [to] : [from, to]).filter(f => f.before !== f.after)
      .map(f => `「${f.title}」${f.before} → ${f.after} 条`);
    if (changes.length) node.append(el('div', 'rv-route-count', '本批已选' + changes.join('，')));
    return node;
  }

  function buildRow(row, ctx) {
    const li = el('li', 'rv-row');
    const canEdit = ctx.editable && editable(row);
    const target = targetOf(row);
    const suggestion = row.suggestion;
    // 目标夹和 AI 建议不是同一个时，AI 的把握只属于它自己那行，不跟着新目标走
    const manualTarget = !!row.target && (!suggestion || String(row.target.folderId) !== String(suggestion.folderId));
    const marked = state.mark?.row === row;
    if (marked) li.classList.add(state.mark.leaving ? 'is-leaving' : 'is-flash');
    if (ctx.scanning && !seen.has(row)) li.classList.add('is-new');
    seen.add(row);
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
    if (row.done) tags.appendChild(el('span', 'rv-tag ok', row.removeOnly ? '仅移出原夹' : '已移动'));
    if (row.unknown) tags.appendChild(el('span', 'rv-tag warn', '状态不明'));
    if (row.kept) tags.appendChild(el('span', 'rv-tag', '不移动'));
    if (row.duplicate) tags.appendChild(el('span', 'rv-tag warn', '这个收藏夹里已有此视频'));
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
    if (marked) body.appendChild(routeLine());
    if (row.kept) {
      body.appendChild(el('div', 'rv-target', '保留在当前收藏夹'));
    } else if (manualTarget) {
      body.appendChild(el('div', 'rv-target is-manual', `选了「${row.target.folderTitle || '未命名收藏夹'}」· 手动选择`));
    } else if (!target && suggestion && String(suggestion.folderId) === String(ctx.folderId)) {
      body.appendChild(el('div', 'rv-target', '建议保留在这里，也可以换个收藏夹'));
    }

    const actions = el('div', 'rv-actions');
    const open = canEdit && state.openKey != null && keyOf(row) === state.openKey;
    const retarget = button(open ? '收起' : '换个收藏夹', 'btn rv-btn', () => {
      clearMark();
      state.openKey = open ? null : keyOf(row);
      state.query = '';
      ctx.rerender();
      if (!open) {
        // 底栏会覆盖末行新展开的面板，先让结果区进入可视范围。
        document.querySelector('.rv-panel')?.scrollIntoView({ block: 'nearest' });
        document.querySelector('.rv-search')?.focus();
      }
    });
    retarget.disabled = !canEdit;
    actions.appendChild(retarget);

    if (row.kept) {
      const back = button('重新选择', 'btn rv-btn', () => {
        row.kept = false;
        row.selected = movable(row);
        row.manual = true;
        ctx.onChange();
      });
      back.disabled = !canEdit;
      actions.appendChild(back);
    } else {
      const keep = button('不移动', 'btn rv-btn', () => {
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
          title: row.kept ? '不移动' : target ? `「${target.folderTitle || '未命名收藏夹'}」` : '还没选收藏夹',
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
    // 刚改投的那条已不算待判断，多留一会儿让用户看清去向再移出。
    const filtering = state.view === 'pending';
    const visible = filtering
      ? rows.filter(row => pending(row) || state.mark?.row === row)
      : rows;
    if (!visible.length) {
      const empty = el('div', 'rv-empty', '这一批没有需要你选的视频。');
      empty.appendChild(button('看全部', 'btn rv-btn', () => {
        clearMark();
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

    const views = el('div', 'rv-views');
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', '查看方式');
    for (const [id, text, count] of [['pending', '需要你来选', pendingCount], ['all', '全部', rows.length], ['group', '按收藏夹查看', rows.length]]) {
      const item = button(`${text} ${count}`, 'rv-view', () => {
        state.view = id;
        clearMark();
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
    // 「待判断」只动当前看得见的行；「全部 / 按目标夹」才是整批，隐藏行不会被取消或改动
    const filtered = state.view === 'pending';
    const scope = filtered ? rows.filter(pending) : rows;
    const all = button(filtered ? '全选可移动项' : '全选本批', 'btn rv-btn', () => setAll(scope, true, ctx));
    all.disabled = !ctx.editable || !scope.some(row => !row.selected && movable(row));
    bulk.appendChild(all);
    if (!filtered) {
      const none = button('取消本批全选', 'btn rv-btn', () => setAll(scope, false, ctx));
      none.disabled = !ctx.editable || !scope.some(row => row.selected && movable(row));
      bulk.appendChild(none);
    }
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
      rows,
      scanning: !!last.scanning,
      onChange: typeof last.onChange === 'function' ? last.onChange : () => {},
      rerender: draw
    };

    host.textContent = '';
    host.hidden = rows.length === 0;
    if (!rows.length) return;
    host.append(buildHead(rows, ctx), buildList(rows, ctx));
    if (state.mark?.fresh) {
      state.mark.fresh = false;
      showMark(host, ctx);
    }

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
    // 勾选、改门槛、开始执行或切换批次后，上一笔的计数和动画都不再适用。
    if (!state.mark?.fresh || last.busy || last.reset) clearMark();
    // 暂停后可能在「待判断」或分组里，续扫时高亮的视图也要和实际显示的整批一致。
    if (last.scanning || last.reset || !state.view) {
      state.view = !last.scanning && rows.some(pending) ? 'pending' : 'all';
      state.openKey = null;
      state.query = '';
    }
    draw();
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.review = { render };
})();
