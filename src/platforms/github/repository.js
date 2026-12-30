// GitHub 自有后台仓库页：read 只展开菜单并读取；write 仅操作同一文档已核验的原生控件。
// 注入时可能仍在解析 HTML。后台固定返回的 documentId，页面脚本不注册消息或写入存储。
// 失败统一抛错并带 code，错误文本不包含仓库名、账号或列表名。
(function () {
  'use strict';

  // 同 URL 重载交接时后台可能先命中旧文档，不得重置该文档的接管与写入状态。
  if (globalThis.BAF?.githubRepository) return;
  const SELECT = {
    // 只用机器可读属性定位，不匹配 Public、Star 等英文文案，也不依赖按钮文字。
    toggle: 'button[data-testid="star-dropdown-button"][aria-haspopup="dialog"]',
    star: 'button[data-testid="star-button"]',
    dialog: '[role="dialog"]',
    listbox: 'ul[role="listbox"][aria-multiselectable="true"]',
    option: 'li[role="option"]',
    // 表单里的隐藏字段常带值，不能当成用户在筛选。
    filter: 'input:not([type="hidden"]):not([hidden]):not([aria-hidden="true"]), textarea:not([hidden]):not([aria-hidden="true"])',
    busy: '[role="progressbar"], [aria-busy="true"], [data-loading="true"]',
    alert: '[role="alert"], [role="alertdialog"]'
  };
  // 隐藏标签的定时器可能被节流，DOM 事件用于及时唤醒；目录稳定性等待不缩短。
  const PAGE_TIMEOUT = 15000;
  const MENU_TIMEOUT = 12000;
  const SETTLE_MS = 600;
  // 写入后等待原生保存结束的总时限，覆盖菜单关闭、Star 更新和新列表提交。
  const WRITE_TIMEOUT = 12000;
  // README 只保留文字介绍：代码、图片和徽章不是用途数据。
  const SKIP_TEXT = new Set(['PRE', 'CODE', 'IMG', 'SVG', 'PICTURE', 'VIDEO', 'SCRIPT', 'STYLE']);

  const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
  const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

  // 页面被切到前台、获得焦点或被用户接管后永久失效，即使再次隐藏也不复用。
  let exposed = false;
  // 同一文档内的读取结果，供写入前确认菜单仍停在读取时的状态。
  let session = null;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || document.hasFocus()) exposed = true;
  });

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
  }

  async function waitFor(check, timeout, code, message, stableMs = 0, root = document) {
    if (!stableMs) {
      const immediate = check();
      if (immediate) return immediate;
    }
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(changed);
      let previous, stableTimer;
      const timer = setTimeout(() => finish(reject, Object.assign(new Error(message), { code })), timeout);
      function finish(done, value) {
        observer.disconnect();
        clearTimeout(timer);
        clearTimeout(stableTimer);
        document.removeEventListener('readystatechange', changed);
        document.removeEventListener('visibilitychange', changed);
        done(value);
      }
      function changed() {
        try {
          const value = check();
          if (!stableMs) {
            if (value) finish(resolve, value);
            return;
          }
          // 只在目标内容改变时重新计时，页面其他动画或更新不延长等待。
          if (value === previous) return;
          previous = value;
          clearTimeout(stableTimer);
          if (value) stableTimer = setTimeout(() => finish(resolve, value), stableMs);
        } catch (error) {
          finish(reject, error);
        }
      }
      observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
      document.addEventListener('readystatechange', changed);
      document.addEventListener('visibilitychange', changed);
      if (stableMs) changed();
    });
  }
  function meta(name) {
    // 重复的 meta 说明页面异常，按未知处理。
    const nodes = document.querySelectorAll(`meta[name="${name}"]`);
    if (nodes.length !== 1) return null;
    return (nodes[0].getAttribute('content') || '').trim() || null;
  }

  // 只合并内容一致的仓库标识；账号和公开状态仍沿用各自的严格校验。
  function repositoryField(selector) {
    const values = new Set([...document.querySelectorAll(selector)].map(node =>
      (node.getAttribute('content') || '').trim().toLowerCase()));
    if (values.size > 1) fail('repo_identity_conflict', '页面中的仓库标识互相冲突');
    return values.values().next().value;
  }

  function assertHidden() {
    if (exposed || document.hidden !== true || document.visibilityState !== 'hidden' || document.hasFocus()) {
      fail('not_hidden', '仓库页已可见或被聚焦');
    }
  }

  function assertPage(target) {
    assertHidden();
    // 只认后台构造的仓库首页；改名、站内跳转或重定向后的地址都不符。
    if (location.href !== `https://github.com/${target.repo}`) fail('page_changed', '仓库地址与请求不一致');
    if (meta('user-login') !== target.login) fail('account_mismatch', '登录账号与来源不一致');
    const name = repositoryField('meta[name="octolytics-dimension-repository_nwo"]');
    if (name) {
      if (name !== target.repo.toLowerCase()) fail('repo_mismatch', '仓库名称与请求不一致');
    } else {
      // 只在缺少名称时使用页面声明的完整分享地址，不能用地址栏自己证明自己。
      const share = repositoryField('meta[property="og:url"]');
      if (!share) fail('repo_identity_missing', '缺少仓库名称和分享地址');
      if (share !== location.href.toLowerCase()) fail('repo_mismatch', '仓库分享地址与请求不一致');
    }
    // 公开标记可能和仓库名称、编号一起重复。任意一份为空、私有或未知都不能放行。
    const flags = document.querySelectorAll('meta[name="octolytics-dimension-repository_public"]');
    const labels = document.querySelectorAll('#repo-title-component [data-testid="repo-visibility-label"]');
    if ([...flags].some(flag => flag.getAttribute('content')?.trim() !== 'true') ||
        (!flags.length && !labels.length) || labels.length > 1 ||
        (labels.length && !['Public', '公开', '公共', '公开仓库', '公開'].includes(labels[0].textContent.trim()))) {
      fail('not_public', '只读取公开仓库');
    }
    const repoId = repositoryField('meta[name="octolytics-dimension-repository_id"]');
    if (!/^\d+$/.test(repoId || '')) fail('identity_unknown', '无法确认仓库稳定编号');
    if (target.itemId && (repoId !== target.itemId || (meta('octolytics-actor-id') || 'github:' + target.login) !== target.accountId)) {
      fail('page_changed', '账号或仓库在操作中变化');
    }
    return repoId;
  }

  // 汉化可能改写或移除 aria-label。若按钮仍指向具体仓库，图标不能覆盖仓库冲突。
  function starredOf(star, repo) {
    const label = (star.getAttribute('aria-label') || '').trim();
    const byLabel = label === `Star ${repo}` || label === `标星 ${repo}` ? false
      : label === `Unstar ${repo}` || label === `取消标星 ${repo}` || label === `取消星标 ${repo}` ? true : null;
    const pressed = star.getAttribute('aria-pressed');
    const byPressed = pressed === 'true' ? true : pressed === 'false' ? false : null;
    if (byLabel !== null && byPressed !== null && byLabel !== byPressed) {
      fail('star_state_unknown', 'Star 按钮名称与按下状态矛盾');
    }
    let starred = byLabel ?? byPressed;
    const paths = label.match(/[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+/gi);
    if (paths?.some(path => path.toLowerCase() !== repo.toLowerCase())) {
      fail('star_state_unknown', 'Star 按钮名称与当前仓库不一致');
    }
    // 仅用仓库头部原生按钮的唯一空心或实心图标补证，旁边的数量与个人状态无关。
    if (star.getAttribute('data-telemetry-action') === 'repo.header.toggle_star') {
      const icons = star.querySelectorAll('svg.octicon-star, svg.octicon-star-fill');
      if (icons.length > 1) fail('star_state_unknown', 'Star 按钮包含多个星标图标');
      if (icons.length === 1) {
        const classes = icons[0].getAttribute('class').split(/\s+/);
        const filled = classes.includes('octicon-star-fill');
        if (filled && classes.includes('octicon-star')) fail('star_state_unknown', 'Star 图标状态冲突');
        if (starred !== null && starred !== filled) fail('star_state_unknown', 'Star 图标与按钮状态矛盾');
        starred = filled;
      }
    }
    if (starred === null) fail('star_state_unknown', '无法确认当前 Star 状态');
    return starred;
  }

  function action(target, headerOnly = false) {
    const toggles = [...document.querySelectorAll(SELECT.toggle)];
    if (toggles.length > 1) fail('action_unknown', '仓库操作区不唯一');
    if (document.readyState === 'loading') return null;
    const toggle = toggles[0];
    // 补证不触碰下拉按钮，不等待它完成加载；实际菜单操作仍要求可用。
    if (!headerOnly && (!toggle?.isConnected || toggle.getAttribute('data-loading') !== 'false')) return null;
    const stars = [...document.querySelectorAll(SELECT.star)];
    if (stars.length > 1) fail('action_unknown', '仓库星标按钮不唯一');
    const star = stars[0];
    if (!star || star.isConnected !== true) return null;
    if (headerOnly && (star.getAttribute('aria-busy') === 'true' || star.getAttribute('data-loading') === 'true')) return null;
    return { toggle, starred: starredOf(star, target.repo) };
  }

  function ready(target, headerOnly) {
    return waitFor(() => {
      assertHidden();
      // 只读仓库头可在 HTML 解析后开始，操作下拉仍要等事件绑定完成。
      if (document.readyState !== 'complete' && !(headerOnly && document.readyState === 'interactive')) return null;
      const repoId = assertPage(target);
      const state = action(target, headerOnly);
      return state && { repoId, ...state };
    }, PAGE_TIMEOUT, 'page_not_ready', '仓库页操作区未就绪');
  }

  function dialogFor(toggle) {
    const controlled = toggle.getAttribute('aria-controls');
    if (controlled) {
      const host = document.getElementById(controlled);
      if (!host) return null;
      if (host.getAttribute('role') === 'dialog') return host;
      const dialogs = [...host.querySelectorAll(SELECT.dialog)];
      if (dialogs.length > 1) fail('menu_unknown', '菜单包含多个对话框');
      return dialogs[0] || null;
    }
    const dialogs = [...document.querySelectorAll(SELECT.dialog)];
    if (dialogs.length > 1) fail('menu_unknown', '页面存在多个对话框');
    return dialogs[0] || null;
  }

  async function openMenu(target, state) {
    const now = action(target);
    if (assertPage(target) !== state.repoId || now?.toggle !== state.toggle || now.starred !== state.starred) {
      fail('page_changed', '仓库操作区在展开菜单前变化');
    }
    if (document.querySelector(SELECT.dialog) || document.querySelector(SELECT.option)) {
      fail('menu_unknown', '列表菜单已打开');
    }
    // 只点这一次原生下拉按钮；读取阶段绝不点列表项，也不发 Escape，避免触发保存。
    state.toggle.click();
    return waitFor(() => {
      const repoId = assertPage(target);
      if (repoId !== state.repoId) fail('page_changed', '仓库在读取过程中变化');
      const toggles = [...document.querySelectorAll(SELECT.toggle)];
      if (toggles.length !== 1 || toggles[0] !== state.toggle) fail('page_changed', '仓库操作区已变化');
      return state.toggle.getAttribute('aria-expanded') !== 'false' ? dialogFor(state.toggle) : null;
    }, MENU_TIMEOUT, 'menu_not_ready', '列表菜单未打开');
  }

  function signature(dialog) {
    const rows = [...dialog.querySelectorAll(SELECT.option)].map(option => [
      option.getAttribute('data-id') || '',
      option.getAttribute('aria-selected') || '',
      option.getAttribute('aria-labelledby') || option.getAttribute('aria-label') || '',
      nameOf(option),
      option.getAttribute('aria-setsize') || '',
      option.getAttribute('aria-posinset') || ''
    ].join('\u0000'));
    return [rows.join('\u0001'), dialog.childElementCount, dialog.getAttribute('aria-busy') || ''].join('\u0002');
  }

  function busy(dialog) {
    return dialog.getAttribute('aria-busy') === 'true' || Boolean(dialog.querySelector(SELECT.busy));
  }

  // 600ms 稳定只能说明渲染已静止，不能单独证明目录完整；完整性由 checkStructure 和总数标记判断。
  async function settledMenu(target, toggle) {
    const dialog = dialogFor(toggle);
    if (!dialog) fail('menu_unknown', '列表菜单已关闭');
    await waitFor(() => {
      assertPage(target);
      if (dialogFor(toggle) !== dialog) fail('menu_unknown', '列表菜单已变化');
      if (dialog.querySelector(SELECT.alert)) fail('menu_unknown', '列表菜单显示错误');
      return busy(dialog) ? null : signature(dialog);
    }, MENU_TIMEOUT, 'menu_unknown', '列表菜单未加载完成', SETTLE_MS, dialog);
    // 只监听菜单内部变化；整块菜单被换掉时，旧节点不能作为当前结果。
    if (dialogFor(toggle) !== dialog) fail('menu_unknown', '列表菜单已变化');
    return dialog;
  }

  function nameOf(option) {
    const refs = (option.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    if (refs.length) {
      // 名称只从 aria-labelledby 指向的节点或 aria-label 取，innerText 可能为空。
      const nodes = refs.map(id => document.getElementById(id));
      if (nodes.some(node => !node)) return '';
      const parts = nodes.map(node => (node.textContent || '').trim());
      return parts.every(Boolean) ? parts.join(' ') : '';
    }
    return (option.getAttribute('aria-label') || '').trim();
  }

  // aria-setsize 是总项数；与已渲染数量不符说明截断、虚拟滚动未遍历完或漏项。
  function checkCoverage(options) {
    const sizes = options.map(option => option.getAttribute('aria-setsize'));
    if (sizes.every(size => size === null)) {
      // 有位置标记却没有总数说明只渲染了一部分，不能当作完整目录。
      if (options.some(option => option.getAttribute('aria-posinset') !== null)) {
        fail('list_unknown', '列表位置标记缺少总数');
      }
      return;
    }

    if (sizes.some(size => size === null)) fail('list_unknown', '列表总数标记不完整');
    const total = sizes[0];
    if (!/^\d+$/.test(total) || sizes.some(size => size !== total)) {
      fail('list_unknown', '列表总数标记不一致');
    }
    if (Number(total) !== options.length) fail('list_unknown', '列表数量与总数标记不符');
    const positions = options.map(option => option.getAttribute('aria-posinset') || '');
    if (positions.some(value => !/^\d+$/.test(value)) ||
        new Set(positions).size !== options.length ||
        positions.some(value => Number(value) < 1 || Number(value) > options.length)) {
      fail('list_unknown', '列表位置标记不连续');
    }
  }
  // 实测结构：dialog 内唯一 ul[role=listbox][aria-multiselectable=true]，选项是其直属 li。
  // 真实非空账号没有 aria-setsize，只有这种非虚拟、无分页/骨架/隐藏行的结构才能作为完整证据。
  function checkStructure(dialog) {
    const pagination = /^(?:load more|show more|more|next|next page|加载更多|载入更多|显示更多|更多|下一页)(?:…|\.{3})?$/;
    const boxes = [...dialog.querySelectorAll(SELECT.listbox)];
    if (boxes.length !== 1) fail('list_unknown', '无法确认唯一的列表容器');
    const box = boxes[0];
    const hidden = node => node.hidden === true || node.getAttribute('hidden') !== null ||
      node.getAttribute('aria-hidden') === 'true' ||
      Boolean(node.style && (node.style.display === 'none' || node.style.visibility === 'hidden'));
    if (hidden(box)) fail('list_unknown', '列表容器被隐藏');
    const options = [...dialog.querySelectorAll(SELECT.option)];
    for (const option of options) {
      if (option.parentElement !== box) fail('list_unknown', '列表选项不属于同一容器');
    }
    for (const child of [...box.children]) {
      if (child.tagName !== 'LI' || child.getAttribute('role') !== 'option') {
        fail('list_unknown', '列表容器包含额外行');
      }
      if (hidden(child)) fail('list_unknown', '列表包含隐藏行');
    }
    for (const node of [...dialog.querySelectorAll('*')]) {
      const testid = (node.getAttribute('data-testid') || '').toLowerCase();
      const className = (node.getAttribute('class') || '').toLowerCase();
      const rel = (node.getAttribute('rel') || '').toLowerCase();
      const label = (node.getAttribute('aria-label') || '').trim().toLowerCase();
      const interactive = node.tagName === 'BUTTON' || node.tagName === 'A' ||
        node.getAttribute('role') === 'button' || node.getAttribute('role') === 'link';
      const text = interactive ? (node.textContent || '').trim().toLowerCase() : '';
      // Primer 的搜索图标容器也叫 SpinnerVisible，加载完还保留隐藏的 SVG。只认实际可见的转圈图标。
      const spinner = node.tagName.toLowerCase() === 'svg' && /spinner/.test(className);
      const style = spinner && (typeof getComputedStyle === 'function' ? getComputedStyle(node) : node.style);
      if ((spinner && style?.visibility !== 'hidden' && style?.display !== 'none') ||
          /(skeleton|placeholder|pagination|load-?more|shimmer)/.test(testid + ' ' + className) ||
          /(^|\s)next(\s|$)/.test(rel) ||
          pagination.test(label) || pagination.test(text) ||
          node.getAttribute('role') === 'progressbar' || node.getAttribute('aria-busy') === 'true' ||
          node.getAttribute('data-loading') === 'true' || node.getAttribute('role') === 'alert' ||
          node.getAttribute('role') === 'alertdialog') {
        fail('list_unknown', '列表仍包含加载、分页或错误状态');
      }
    }
    return { box, options };
  }

  // 只有完整容器零子项且页面给出明确空态时才接受空目录；未知一律拒绝。
  function emptyState(dialog, box) {
    if (box.children.length) return false;
    for (const node of [...dialog.querySelectorAll('*')]) {
      if (node === box) continue;
      const testid = (node.getAttribute('data-testid') || '').toLowerCase();
      const role = node.getAttribute('role');
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') continue;
      const message = (node.textContent || '').trim();
      if (role === 'status' && /^(?:还没有列表|暂无列表|尚无清单|您尚无任何清单|no lists(?: yet)?|you (?:don't have|have no) (?:any )?lists(?: yet)?)[.!。！]?$/i.test(message)) return true;
      if (/^(?:lists-empty|no-lists)$/.test(testid) && message) return true;
    }
    return false;
  }

  function lists(dialog) {
    if (busy(dialog)) fail('menu_unknown', '列表仍在加载');
    if (dialog.querySelector(SELECT.alert)) fail('menu_unknown', '列表菜单显示错误');
    const filtering = [...dialog.querySelectorAll(SELECT.filter)].some(input => (input.value || '').trim() !== '');
    if (filtering) fail('menu_unknown', '列表菜单处于筛选状态');
    const { box, options } = checkStructure(dialog);
    if (!options.length) {
      if (!emptyState(dialog, box)) fail('menu_unknown', '列表菜单没有选项，无法确认空账号');
      return { collections: [], membershipIds: [] };
    }
    checkCoverage(options);
    const seen = new Set();
    const collections = [];
    const membershipIds = [];
    for (const option of options) {
      const id = (option.getAttribute('data-id') || '').trim();
      if (!/^(?:list-)?\d+$/.test(id)) fail('list_unknown', '列表缺少稳定编号');
      if (seen.has(id)) fail('list_unknown', '列表编号重复');
      seen.add(id);
      const title = nameOf(option);
      if (!title) fail('list_unknown', '列表缺少名称');
      const selected = option.getAttribute('aria-selected');
      if (selected !== 'true' && selected !== 'false') fail('list_unknown', '列表选中状态不明');
      collections.push({ id, title });
      if (selected === 'true') membershipIds.push(id);
    }
    return { collections, membershipIds };
  }
  // README 只取可见文字：跳过代码块、图片和徽章，限制在 800 字以内。
  function textOf(node) {
    if (!node || SKIP_TEXT.has(node.tagName)) return '';
    if (node.hidden || node.getAttribute?.('aria-hidden') === 'true') return '';
    // 混有行内链接的段落仍保留文字节点，不能只遍历元素子节点。
    const children = Array.from(node.childNodes || node.children || []);
    const raw = children.length ? children.map(textOf).join(' ') : node.textContent || '';
    return raw.replace(/\s+/g, ' ').trim();
  }

  function repositoryDetails(starred) {
    return {
      starred,
      about: textOf(document.querySelector('[data-testid="repo-description"]')),
      topics: [...new Set([...document.querySelectorAll('a.topic-tag')].map(textOf).filter(Boolean))],
      language: textOf(document.querySelector('[itemprop="programmingLanguage"]')),
      readme: textOf(document.querySelector('#readme article, article.markdown-body')).slice(0, 800)
    };
  }

  function sameCollections(actual, expected) {
    if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) return false;
    const key = item => item.id + '\u0000' + item.title;
    const left = actual.map(key).sort();
    const right = expected.map(key).sort();
    return left.every((value, index) => value === right[index]);
  }

  function sameIds(actual, expected) {
    if (!Array.isArray(actual) || !Array.isArray(expected) || actual.length !== expected.length) return false;
    const left = [...actual].sort();
    const right = [...expected].sort();
    return left.every((value, index) => value === right[index]);
  }

  function labeled(node, names) {
    const labels = node?.labels;
    return labels?.length === 1 && names.includes((labels[0].textContent || '').trim());
  }

  function pressEscape(node) {
    node.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true
    }));
  }

  function optionOf(dialog, id) {
    const options = [...dialog.querySelectorAll(SELECT.option)].filter(option => option.getAttribute('data-id') === id);
    return options.length === 1 ? options[0] : null;
  }

  function expectedOf(request) {
    const expected = request?.expected;
    if (!expected || typeof expected.starred !== 'boolean' || !Array.isArray(expected.collections) ||
        !Array.isArray(expected.membershipIds)) fail('bad_input', '写入缺少预期的收藏状态');
    return expected;
  }

  function waitSelected(dialog, id, selected, target) {
    return waitFor(() => {
      assertPage(target);
      const option = optionOf(dialog, id);
      return option?.getAttribute('aria-selected') === String(selected) ? option : null;
    }, WRITE_TIMEOUT, 'unconfirmed', '列表选中状态未更新');
  }

  function waitMenuClosed(target, toggle) {
    return waitFor(() => {
      assertPage(target);
      return !document.querySelector(SELECT.option) && toggle.getAttribute('aria-expanded') !== 'true';
    }, WRITE_TIMEOUT, 'unconfirmed', '列表菜单未关闭');
  }

  function waitStarred(target, starred) {
    return waitFor(() => {
      assertPage(target);
      return action(target)?.starred === starred;
    }, WRITE_TIMEOUT, 'unconfirmed', 'Star 状态未更新');
  }

  // 汉化可能只替换部分控件。每项精确匹配，仍要求唯一的原生表单和按钮。
  function createButtons(form) {
    return [...form.querySelectorAll('button')].filter(node => ['Create', '创建'].includes((node.textContent || '').trim()));
  }

  function isCreateForm(box, field) {
    return labeled(box, ['Private', '私有', '私密', '专用']) && labeled(field, ['Name', '名称']);
  }

  async function createList(dialog, title, isPrivate, target, attempt) {
    const entries = [...dialog.querySelectorAll('button')].filter(node =>
      ['Create list', '创建清单', '创建列表'].includes((node.textContent || '').trim()));
    if (entries.length !== 1 || entries[0].disabled === true) fail('menu_unknown', '无法确认新建列表入口');
    entries[0].click();
    const { form, box, field } = await waitFor(() => {
      assertPage(target);
      const boxes = [...document.querySelectorAll('[role="dialog"] input[type="checkbox"]')];
      if (boxes.length > 1) fail('menu_unknown', '新建表单复选框不唯一');
      const box = boxes[0];
      if (!box) return null;
      const form = box.closest('[role="dialog"]');
      if (!form) fail('menu_unknown', '无法确认新建表单');
      const fields = [...form.querySelectorAll('input[type="text"]')];
      if (fields.length > 1) fail('menu_unknown', '新建表单名称输入不唯一');
      return fields[0] ? { form, box, field: fields[0] } : null;
    }, WRITE_TIMEOUT, 'menu_unknown', '新建列表表单未出现');
    if (!isCreateForm(box, field) ||
        box.disabled === true || field.disabled === true || field.value) {
      fail('menu_unknown', '新建表单字段与预期不符');
    }
    if (box.checked !== isPrivate) box.click();
    if (box.checked !== isPrivate || box.indeterminate === true) fail('menu_unknown', '无法确认列表可见性');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (typeof setter !== 'function') fail('menu_unknown', '无法填写列表名称');
    setter.call(field, title);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => {
      assertPage(target);
      const buttons = createButtons(form);
      if (buttons.length > 1) fail('menu_unknown', '新建表单提交按钮不唯一');
      return buttons[0] && buttons[0].disabled !== true;
    }, WRITE_TIMEOUT, 'menu_unknown', '新建列表无法提交');
    // 受控输入可能异步回填，提交前再确认页面和用户选择都没有变化。
    await pause(350);
    assertPage(target);
    const still = createButtons(form);
    if (box.isConnected !== true || field.isConnected !== true || box.checked !== isPrivate || box.indeterminate === true ||
        !isCreateForm(box, field) || field.value !== title ||
        (form.querySelector('textarea') && (form.querySelector('textarea').value || '') !== '') ||
        still.length !== 1 || still[0].disabled === true) {
      fail('menu_unknown', '新建表单在提交前发生变化');
    }
    attempt();
    still[0].click();
    await waitFor(() => field.isConnected !== true, WRITE_TIMEOUT, 'unconfirmed', '新建列表结果未确认');
  }

  async function write(request) {
    const repo = request?.repo;
    const login = request?.login;
    const change = request?.action;
    if (typeof repo !== 'string' || !REPO.test(repo) || /(^|\/)\.{1,2}$/.test(repo)) fail('bad_input', '仓库标识不合法');
    if (typeof login !== 'string' || !LOGIN.test(login)) fail('bad_input', '账号标识不合法');
    if (!change || typeof change.type !== 'string') fail('bad_input', '缺少写入操作');
    const expected = expectedOf(request);
    const target = { repo, login, itemId: session?.repoId, accountId: session?.accountId };
    if (!session || session.repo !== repo || session.login !== login) fail('page_changed', '页面读取状态已失效');
    if (!/^[1-9]\d*$/.test(session.accountId)) fail('identity_unknown', '缺少账号编号');
    if (session.attempted) fail('page_changed', '本次读取已经执行过写入');
    assertPage(target);
    if ((meta('octolytics-actor-id') || 'github:' + login) !== session.accountId) {
      fail('account_mismatch', '登录账号已变化');
    }
    // 新版下拉按钮没有 aria-expanded，以仍绑定的可见对话框为准，显式关闭时不放行。
    const expanded = session.toggle?.getAttribute('aria-expanded');
    const anchored = session.dialog?.getAttribute('data-component') === 'AnchoredOverlay' &&
      session.dialog.getAttribute('data-visibility-visible') !== null;
    if (session.dialog?.isConnected !== true || session.toggle?.isConnected !== true ||
        !(expanded === 'true' || (expanded === null && anchored))) {
      fail('page_changed', '列表菜单已变化');
    }
    if (dialogFor(session.toggle) !== session.dialog) fail('page_changed', '列表菜单已变化');
    const current = lists(session.dialog);
    if (!sameCollections(current.collections, expected.collections) ||
        !sameIds(current.membershipIds, expected.membershipIds)) {
      fail('stale', '列表或归属在写入前发生变化');
    }
    if (expected.itemId !== undefined && expected.itemId !== session.repoId) {
      fail('stale', '仓库身份在写入前发生变化');
    }
    const now = action(target);
    if (now?.toggle !== session.toggle) fail('page_changed', '仓库操作区在写入前变化');
    if (now.starred !== expected.starred) fail('stale', 'Star 状态在写入前发生变化');
    const attempt = () => { session.attempted = true; };

    if (change.type === 'add' || change.type === 'remove') {
      if (typeof change.id !== 'string' || !change.id) fail('bad_input', '目标列表标识不合法');
      const member = current.membershipIds.includes(change.id);
      if (change.type === 'add' && member) fail('stale', '目标列表已在收藏中');
      if (change.type === 'remove' && !member) fail('stale', '目标列表已不在收藏中');
      const option = optionOf(session.dialog, change.id);
      if (!option || option.getAttribute('aria-disabled') === 'true') fail('stale', '目标列表不可用');
      attempt();
      option.click();
      const selected = await waitSelected(session.dialog, change.id, change.type === 'add', target);
      // 原生菜单会整组保存，必须确认除了目标以外没有任何变化。
      const expectedIds = change.type === 'add' ? current.membershipIds.concat(change.id)
        : current.membershipIds.filter(id => id !== change.id);
      const selectedState = lists(session.dialog);
      if (!sameCollections(selectedState.collections, current.collections) ||
          !sameIds(selectedState.membershipIds, expectedIds)) fail('unconfirmed', '其他位置出现变化');
      assertPage(target);
      if (dialogFor(session.toggle) !== session.dialog) fail('unconfirmed', '列表菜单在保存前变化');
      pressEscape(selected);
      await waitMenuClosed(target, session.toggle);
      // 菜单关闭后 GitHub 已开始保存。首次 Star 的状态变化与提交缓冲可同时等待。
      const closedAt = performance.now();
      await waitStarred(target, change.type === 'add' || expected.starred);
      return { submitted: true, starWaitMs: performance.now() - closedAt };
    }

    if (change.type === 'create') {
      const title = typeof change.title === 'string' ? change.title.trim() : '';
      if (!title || typeof change.isPrivate !== 'boolean') fail('bad_input', '新建列表参数不合法');
      if (current.collections.some(item => item.title === title)) fail('stale', '同名列表已存在');
      await createList(session.dialog, title, change.isPrivate, target, attempt);
      return { submitted: true };
    }

    fail('bad_input', '不支持的写入操作');
  }


  async function read(request) {
    const repo = request?.repo;
    const login = request?.login;
    if (typeof repo !== 'string' || !REPO.test(repo) || /(^|\/)\.{1,2}$/.test(repo)) fail('bad_input', '仓库标识不合法');
    if (typeof login !== 'string' || !LOGIN.test(login)) fail('bad_input', '账号标识不合法');
    const headerOnly = request.headerOnly === true;
    const target = { repo, login };
    if (headerOnly) {
      if (!/^[1-9]\d*$/.test(request.itemId) || !/^[1-9]\d*$/.test(request.accountId)) fail('identity_unknown', '缺少核对编号');
      target.itemId = request.itemId;
      target.accountId = request.accountId;
    }
    const state = await ready(target, headerOnly);
    const actor = meta('octolytics-actor-id');
    if (headerOnly) {
      // 不点菜单，不给写入建立会话。只返回新文档给出的证据。
      if (assertPage(target) !== state.repoId || action(target, true)?.starred !== state.starred) {
        fail('page_changed', '读取期间仓库状态已变化');
      }
      return { account: { id: actor, name: login }, item: { id: state.repoId, title: repo, kind: 'repository' },
        details: { starred: state.starred } };
    }
    await openMenu(target, state);
    const dialog = await settledMenu(target, state.toggle);
    const snapshot = lists(dialog);
    const finalId = assertPage(target);
    if (meta('octolytics-actor-id') !== actor) fail('account_mismatch', '登录账号已变化');
    const finalState = action(target);
    if (!finalState || finalState.toggle !== state.toggle || finalId !== state.repoId || finalState.starred !== state.starred) {
      fail('page_changed', '仓库在读取过程中变化');
    }
    // 写前、写后只核对收藏状态，不重复遍历 README 和主题。
    const details = request.stateOnly ? { starred: finalState.starred } : repositoryDetails(finalState.starred);
    session = {
      repo, login, repoId: finalId, accountId: actor || 'github:' + login,
      toggle: finalState.toggle, dialog,
      starred: finalState.starred, attempted: false
    };

    return {
      platform: 'github',
      // 只读预览不持久化身份。没有数字 ID 时仅在本次请求内用登录名核对。
      account: { id: actor || 'github:' + login, name: login },
      item: { id: finalId, title: repo, kind: 'repository' },
      collections: snapshot.collections,
      membershipIds: snapshot.membershipIds,
      complete: true,
      details
    };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.githubRepository = { read, write };
})();
