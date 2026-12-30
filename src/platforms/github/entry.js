// GitHub 入口：定位公开仓库入口、读取快照，并交给隔离面板完成推荐、手选、提交与核对。
// 面板本身只响应用户点击；来源页只负责传当前仓库、登录名和请求号。
(function () {
  if (!globalThis.document || !globalThis.chrome || !globalThis.chrome.runtime) return;
  if (!document.body) return;
  if (globalThis.__bafGithubEntry) return;
  const panel = globalThis.BAF && globalThis.BAF.snapshotPanel;
  const githubPanel = globalThis.BAF && globalThis.BAF.githubPanel;
  if (!panel || !githubPanel) {
    console.warn('[AI 收藏] 共用面板或 GitHub 面板未加载，GitHub 入口跳过');
    return;
  }
  globalThis.__bafGithubEntry = true;

  const runtime = chrome.runtime;
  const RUN_KEY = '__bafGithubEntry';
  const READ_ERROR = '读取失败，请稍后重试。';
  const CARD_ROUTES = new Set(['feed', 'explore', 'trending']);
  const RESERVED = new Set([
    'about', 'apps', 'codespaces', 'collections', 'contact', 'dashboard', 'enterprise', 'explore',
    'features', 'feed', 'issues', 'join', 'login', 'logout', 'marketplace', 'new', 'notifications',
    'orgs', 'pricing', 'pulls', 'search', 'security', 'settings', 'site', 'sponsors', 'stars',
    'topics', 'trending', 'users', 'watching'
  ]);
  const STAR_SELECTOR = [
    'button[data-component="Button"]:has(svg.octicon-star, svg.octicon-star-fill)',
    '[data-testid="star-button"]',
    'form[action$="/star"] button',
    'form[action$="/unstar"] button',
    'button[aria-label="Star"]',
    'button[aria-label="Unstar"]',
    'button[aria-label^="Star "]',
    'button[aria-label^="Unstar "]'
  ].join(', ');
  const HEADING_SELECTOR = 'h1 a[href], h2 a[href], h3 a[href], h4 a[href]';
  const ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 1C6.7 5.7 7.3 6.3 12 7C7.3 7.7 6.7 8.3 6 13C5.3 8.3 4.7 7.7 0 7C4.7 6.3 5.3 5.7 6 1ZM12 8C12.5 11 13 11.5 16 12C13 12.5 12.5 13 12 16C11.5 13 11 12.5 8 12C11 11.5 11.5 11 12 8Z"/></svg>';

  const abort = new AbortController();
  const mounted = new Map();
  const pending = new Map();
  let observer = null;
  let current = null;
  let stopped = false;
  let booted = false;
  let seq = 0;

  const CSS = `
.baf-gh-entry {
  --baf-blue: var(--fgColor-accent, #0969da);
  --baf-soft: var(--bgColor-accent-muted, #ddf4ff);
  display: inline-flex; align-items: center; justify-content: center; flex: none; gap: 6px;
  box-sizing: border-box; margin-left: 8px; padding: 0 10px; height: 28px;
  border: 1px solid var(--button-default-borderColor-rest, var(--borderColor-default, #d1d9e0));
  border-radius: 6px; background: var(--button-default-bgColor-rest, var(--bgColor-muted, #f6f8fa));
  color: var(--fgColor-default, #1f2328); box-shadow: var(--shadow-resting-xsmall, 0 1px 0 #1f232809);
  font: 500 13px/1 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
  cursor: pointer; white-space: nowrap; vertical-align: middle;
}
.baf-gh-entry svg { width: 16px; height: 16px; flex: none; fill: var(--baf-blue); }
.baf-gh-entry:hover, .baf-gh-entry[aria-expanded="true"] {
  background: var(--baf-soft); color: var(--baf-blue); border-color: var(--borderColor-accent-muted, var(--baf-blue));
}
.baf-gh-entry:focus-visible { outline: 2px solid var(--baf-blue); outline-offset: 2px; }
.baf-gh-entry-card { position: relative; width: 28px; padding: 0; margin-left: 6px; align-self: center; }
[class*="starButtonWrapper"] + .baf-gh-entry-card { align-self: flex-start; margin-top: 4px; }
.baf-gh-entry-card .baf-gh-entry-label {
  position: absolute; bottom: calc(100% + 6px); right: 0;
  padding: 5px 8px; border-radius: 6px; background: var(--fgColor-default, #1f2328);
  color: var(--bgColor-default, #fff); font-size: 12px; line-height: 16px; opacity: 0; pointer-events: none;
}
.baf-gh-entry-card[aria-expanded="false"]:is(:hover,:focus-visible) .baf-gh-entry-label { opacity: 1; }
@media (prefers-reduced-motion: no-preference) {
  .baf-gh-entry { transition: background-color .14s, border-color .14s; }
  .baf-gh-entry svg { transition: transform .16s; }
  .baf-gh-entry:hover svg { transform: rotate(-9deg); }
}
`;

  function installStyle() {
    if (document.documentElement.hasAttribute('data-baf-gh-style')) return;
    if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in document) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } else {
      const style = document.createElement('style');
      style.textContent = CSS;
      (document.head || document.documentElement).appendChild(style);
    }
    document.documentElement.setAttribute('data-baf-gh-style', '');
  }

  function actorId() {
    return document.querySelector('meta[name="octolytics-actor-id"]')?.getAttribute('content') || '';
  }

  function readLogin() {
    const meta = document.querySelector('meta[name="user-login"]');
    const value = meta && String(meta.getAttribute('content') || '').trim();
    return value || '';
  }

  function repoFromHref(href) {
    const value = String(href || '').trim();
    if (!value || value[0] === '#' || value[0] === '?') return null;
    let path;
    try {
      const url = new URL(value, location.origin);
      // 协议相对地址会解析到外站，一律只认同源链接。
      if (url.origin !== location.origin) return null;
      path = url.pathname;
    } catch {
      return null;
    }
    const parts = path.split('/').filter(Boolean);
    if (parts.length < 2 || RESERVED.has(parts[0])) return null;
    try {
      return `${decodeURIComponent(parts[0])}/${decodeURIComponent(parts[1])}`;
    } catch {
      return null;
    }
  }

  function pageRepo() {
    const meta = document.querySelector('meta[name="octolytics-dimension-repository_nwo"]');
    if (!meta) return null;
    const parts = String(meta.getAttribute('content') || '').split('/').filter(Boolean);
    return parts.length === 2 ? parts.join('/') : null;
  }

  function pagePublic() {
    const meta = document.querySelector('meta[name="octolytics-dimension-repository_public"]');
    const label = document.querySelector('#repo-title-component [data-testid="repo-visibility-label"]');
    if (meta && meta.getAttribute('content') !== 'true') return false;
    return label ? ['Public', '公开', '公共', '公开仓库', '公開'].includes(label.textContent.trim()) : !!meta;
  }

  // 结果卡通常没有公开标记。已知私库不挂入口，读取列表前由仓库页正向核实公开状态。
  function cardPrivate(card) {
    return !!card.querySelector('.octicon-lock, [data-testid="private-repo"], svg.octicon-lock');
  }

  function isCardRoute() {
    const parts = location.pathname.split('/').filter(Boolean);
    const first = parts[0] || '';
    if (first === 'search') {
      return parts.length === 1 && new URLSearchParams(location.search).get('type') === 'repositories';
    }
    return (parts.length === 1 && CARD_ROUTES.has(first)) || (first === 'trending' && parts.length === 2);
  }

  // 从标题链接向上找最近的独立行：只含这一条标题和它自己的 Star。
  function cardFor(link) {
    const list = link.closest('[data-testid="results-list"]');
    let node = link.parentElement;
    while (node && node !== list && node !== document.body) {
      const stars = node.querySelectorAll(STAR_SELECTOR);
      const headings = node.querySelectorAll(HEADING_SELECTOR);
      if (stars.length === 1 && headings.length === 1) return node;
      if (stars.length > 1 || headings.length > 1) return null;
      node = node.parentElement;
    }
    return null;
  }

  function collectTargets(login) {
    if (isCardRoute()) {
      // 推荐和趋势卡片同时包含 Star/Unstar 两个表单，以同一组的目标为准。
      const groups = document.querySelectorAll('.starring-container');
      if (groups.length && !location.pathname.startsWith('/search')) {
        const cards = [];
        for (const host of groups) {
          const form = host.querySelector('form[action$="/star"]');
          const action = form?.getAttribute('action');
          const repo = repoFromHref(action);
          if (!repo || action !== '/' + repo + '/star' || cardPrivate(host)) continue;
          cards.push({ repo, login, host, compact: true });
        }
        return cards;
      }
      const links = document.querySelectorAll(HEADING_SELECTOR);
      const targets = [];
      const seen = new Set();
      for (const link of links) {
        const card = cardFor(link);
        if (!card || seen.has(card) || cardPrivate(card)) continue;
        const repo = repoFromHref(link.getAttribute('href'));
        const star = card.querySelector(STAR_SELECTOR);
        if (!repo || !star || !star.isConnected) continue;
        seen.add(card);
        targets.push({ repo, login, host: star, compact: true });
      }
      return targets;
    }
    const repo = pageRepo();
    if (!repo || !pagePublic()) return [];
    const star = document.querySelector('button[data-testid="star-button"]');
    if (!star || !star.isConnected) return [];
    return [{ repo, login, host: star, compact: false }];
  }

  function insertEntry(star, entry) {
    const box = star.closest && star.closest('form');
    // 从 Star 向上找到和下拉按钮共有的操作组，避免插进 GitHub 的分段按钮内部。
    const item = star.closest('li');
    const toggle = item?.querySelector('[data-testid="star-dropdown-button"]');
    let group = star;
    if (toggle) {
      while (group.parentElement !== item && !group.contains(toggle)) group = group.parentElement;
    }
    // 搜索行的按钮容器会收缩到单个 Star 的宽度，把入口放到同行的操作区。
    const wrapper = star.closest('[class*="starButtonWrapper"]');
    const host = wrapper || box || group;
    host.insertAdjacentElement('afterend', entry);
  }

  function makeEntry(target) {
    const entry = document.createElement('button');
    entry.className = `baf-gh-entry${target.compact ? ' baf-gh-entry-card' : ''}`;
    entry.setAttribute('aria-label', 'AI 收藏');
    entry.setAttribute('aria-expanded', 'false');
    entry.setAttribute('data-baf-gh-entry', '');
    entry.innerHTML = `${ICON}<span class="baf-gh-entry-label">AI 收藏</span>`;
    entry.type = 'button';

    const record = { ...target, element: entry, requestId: '' };
    entry.addEventListener('click', event => {
      if (event.isTrusted !== true) return;
      event.preventDefault();
      event.stopPropagation();
      read(record);
    }, { signal: abort.signal });
    insertEntry(target.host, entry);
    return record;
  }

  function removeEntry(record) {
    for (const request of [...pending.values()]) {
      if (request.record === record) cancelRequest(request.requestId);
    }
    record.element.remove();
    mounted.delete(record.host);
  }

  function sync() {
    if (stopped || !booted) return;
    const login = readLogin();
    if (!login) {
      for (const record of [...mounted.values()]) removeEntry(record);
      return;
    }

    const targets = collectTargets(login);
    const keep = new Set();
    for (const target of targets) {
      let record = mounted.get(target.host);
      if (record && record.element.isConnected && record.element.parentElement) {
        if (record.repo !== target.repo || record.login !== login) {
          for (const request of [...pending.values()]) {
            if (request.record === record) cancelRequest(request.requestId);
          }
          record.repo = target.repo;
          record.login = login;
        }
        keep.add(record.element);
        continue;
      }
      if (record) removeEntry(record);
      record = makeEntry(target);
      if (record.element.isConnected) {
        mounted.set(target.host, record);
        keep.add(record.element);
      }
    }
    for (const record of [...mounted.values()]) {
      if (!keep.has(record.element) || !record.element.isConnected) removeEntry(record);
    }
    for (const request of [...pending.values()]) {
      if (!request.record.element.isConnected || request.record.repo !== request.repo ||
          request.login !== login || request.actor !== actorId()) {
        cancelRequest(request.requestId);
      }
    }
  }

  function cancelRequest(requestId) {
    const request = pending.get(requestId);
    if (!request) return;
    pending.delete(requestId);
    runtime.sendMessage({ type: 'platform:cancel', requestId }).catch(() => {});
    if (request.record.element.isConnected) request.record.element.setAttribute('aria-expanded', 'false');
    if (current && current.requestId === requestId) {
      const closing = current;
      current = null;
      closing.close({ restoreFocus: false });
    }
  }

  function read(record, retry = false) {
    // 在局部刷新与下一帧重新挂载之间点击，也要核对仓库及账号。
    sync();
    if (stopped || !record.element.isConnected || mounted.get(record.host) !== record) return;
    const login = readLogin();
    if (!login) return;
    const resume = retry && current && current.requestId === record.requestId && pending.has(record.requestId);
    if (retry && !resume) return;
    if (resume) pending.delete(record.requestId);
    else {
      if (record.requestId) cancelRequest(record.requestId);
      if (current) current.close({ restoreFocus: false });
    }

    const requestId = `baf-gh-${++seq}-${Math.random().toString(36).slice(2, 10)}`;
    record.requestId = requestId;
    record.login = login;
    const actor = actorId();
    pending.set(requestId, { requestId, record, repo: record.repo, login, actor });
    record.element.setAttribute('aria-expanded', 'true');

    if (resume) current.retry(requestId);
    else current = githubPanel.open({
      label: 'AI 收藏',
      subtitle: record.repo,
      anchor: record.element,
      requestId,
      onClose: () => cancelRequest(record.requestId),
      onRetry: () => read(record, true),
      onReread: () => read(record)
    });
    current.requestId = requestId;

    const fail = (message, verifiedActor) => {
      if (current && current.requestId === requestId) current.fail(message, verifiedActor);
    };

    runtime.sendMessage({
      type: 'platform:prepare',
      repo: record.repo,
      login,
      requestId
    }).then(response => {
      if (stopped || !pending.has(requestId) || record.requestId !== requestId) return;
      if (readLogin() !== login || actor !== actorId() || !record.element.isConnected) return cancelRequest(requestId);
      if (!response || response.ok !== true || !response.snapshot) {
        const error = response && typeof response.error === 'string' && response.error.trim()
          ? response.error.trim().slice(0, 200)
          : READ_ERROR;
        fail(error, response?.previewAccountId);
        return;
      }
      const snapshot = response.snapshot;
      if (snapshot.complete !== true) return fail('列表没有读全，请重新打开。');
      if (snapshot.platform !== 'github' || !snapshot.item || snapshot.item.title !== record.repo ||
          !snapshot.account || snapshot.account.name !== login ||
          !Array.isArray(snapshot.collections) || !Array.isArray(snapshot.membershipIds)) {
        return fail(READ_ERROR);
      }
      if (current && current.requestId === requestId) current.show(snapshot);
    }).catch(() => {
      if (stopped || record.requestId !== requestId) return;
      fail(READ_ERROR);
    });
  }

  function onMessage(message) {
    if (message?.type === 'github:catalog' || message?.type === 'github:saveProgress') {
      const request = pending.get(message.requestId);
      if (!request || current?.requestId !== message.requestId || request.repo !== message.repo ||
          request.login !== readLogin() || !request.actor || request.actor !== message.accountId ||
          actorId() !== request.actor || !request.record.element.isConnected) return;
      if (message.type === 'github:catalog') current.preview(message, request.login);
      else current.progress(message.stage);
    }
    if (message?.type === 'platform:disable' && (!message.platform || message.platform === 'github')) release();
  }

  function onStorage(changes, area) {
    if (area !== 'local' || !current) return;
    const change = changes.baf_github_catalogs;
    const actor = actorId();
    if (change?.oldValue?.[actor] && !change.newValue?.[actor]) current.clearPreview();
  }

  function release() {
    if (stopped) return;
    stopped = true;
    booted = false;
    abort.abort();
    panel.close({ restoreFocus: false });
    if (observer) observer.disconnect();
    runtime.onMessage.removeListener(onMessage);
    chrome.storage?.onChanged?.removeListener(onStorage);
    for (const record of [...mounted.values()]) removeEntry(record);
    mounted.clear();
    if (current) {
      const closing = current;
      current = null;
      closing.close({ restoreFocus: false });
    }
    for (const request of [...pending.values()]) cancelRequest(request.requestId);
    pending.clear();
    delete globalThis[RUN_KEY];
  }

  // 浏览器后退缓存会保留 DOM。离开文档时撤掉旧面板，切换标签或单纯久置则保留。
  window.addEventListener('pagehide', () => {
    panel.close({ restoreFocus: false });
  }, { signal: abort.signal });
  runtime.onMessage.addListener(onMessage);
  chrome.storage?.onChanged?.addListener(onStorage);
  runtime.sendMessage({ type: 'platform:status' }).then(status => {
    if (stopped) return;
    if (!status || status.ok !== true || status.enabled !== true) {
      release();
      return;
    }
    booted = true;
    installStyle();
    sync();
    // GitHub 页面经常局部更新，合并同一帧的变化，避免重复遍历整页。
    let queued = false;
    observer = new MutationObserver(records => {
      if (records.some(r => r.type === 'attributes' && r.target.tagName === 'META')) return sync();
      if (!queued) {
        queued = true;
        requestAnimationFrame(() => { queued = false; sync(); });
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['content', 'href', 'action'] });
    globalThis.BAF.githubEntry = { sync, release };
  }).catch(() => {
    if (!stopped) release();
  });
})();
