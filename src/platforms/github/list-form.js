// 只在扩展隔离环境内处理 GitHub 返回的表单，不插入宿主 DOM，也不把表单字段送到后台。
(() => {
  'use strict';
  const BAF = globalThis.BAF = globalThis.BAF || {};
  if (BAF.githubListForm) return;

  let pending;
  const TTL = 5000;
  const origin = 'https://github.com';

  function meta(root, name) {
    const nodes = root.querySelectorAll(`meta[name="${name}"]`);
    return nodes.length === 1 ? nodes[0].getAttribute('content') : null;
  }

  function sameSource(request) {
    return location.origin === origin && location.href === request.href &&
      meta(document, 'user-login') === request.login && meta(document, 'octolytics-actor-id') === request.accountId;
  }

  function stale() {
    throw Object.assign(new Error('仓库或账号状态已变化'), { stale: true });
  }

  async function read(url, accept, fragment = false) {
    const headers = { Accept: accept };
    if (fragment) headers['X-Requested-With'] = 'XMLHttpRequest';
    const response = await fetch(url, {
      credentials: 'same-origin', cache: 'no-store', redirect: 'manual', headers, signal: AbortSignal.timeout(5000)
    });
    // 不跟随重定向。仓库文档重定向时只能退回自有标签重新核实，表单和权限异常直接停手。
    if (response.type === 'opaqueredirect' && !fragment && accept === 'text/html' && !url.startsWith(origin + '/search?')) {
      throw new Error('仓库文档不可用');
    }
    if (response.type === 'opaqueredirect' || [401, 403, 404, 429].includes(response.status)) stale();
    if (response.status !== 200 || response.url !== url ||
        response.headers.get('content-type')?.split(';')[0] !== accept) throw new Error('不支持的页面');
    if (accept === 'application/json') return response.json();
    const template = document.createElement('template');
    template.innerHTML = await response.text();
    return template.content;
  }

  function validSource(request) {
    return sameSource(request) && /^[1-9]\d*$/.test(request.accountId) &&
      /^[\w-]+\/[\w.-]+$/.test(request.repo) && !/\/(?:\.|\.\.)$/.test(request.repo);
  }

  // GitHub 的精确搜索包含当前用户的 Star 布尔值，不用星标总数、列表归属或旧页面推断。
  async function searchRepository(request) {
    // GitHub 默认排除 fork，即使 repo: 指向完整仓库名也会漏掉派生仓库。
    const url = origin + '/search?type=repositories&q=' + encodeURIComponent('repo:' + request.repo + ' fork:true');
    const doc = await read(url, 'text/html');
    if (!sameSource(request) || meta(doc, 'user-login') !== request.login ||
        meta(doc, 'octolytics-actor-id') !== request.accountId) stale();
    const nodes = doc.querySelectorAll('react-app[app-name="blackbird-search"] script[type="application/json"][data-target="react-app.embeddedData"]');
    if (!nodes.length) return null;
    if (nodes.length !== 1) stale();
    const route = JSON.parse(nodes[0].textContent)?.payload?.blackbirdSearchRoute;
    if (!route) return null;
    if (route.type !== 'repositories' || route.logged_in !== true || !Array.isArray(route.results) ||
        !Array.isArray(route.errors) || route.errors.length || route.warn_limited_results !== false) stale();
    // 新仓库和部分派生仓库可能没有被收录。此时没有证据，不能按未 Star 处理。
    if (!route.results.length && route.result_count === 0) return null;
    if (route.results.length !== 1 || route.result_count !== 1 || route.page !== 1 || route.page_count !== 1) stale();
    const row = route.results[0];
    const repo = row?.repo?.repository;
    if (!Number.isSafeInteger(repo?.id) || repo.id <= 0 || row.id !== String(repo.id) ||
        (request.itemId && request.itemId !== row.id) || typeof repo.owner_login !== 'string' ||
        typeof repo.name !== 'string' || (repo.owner_login + '/' + repo.name).toLowerCase() !== request.repo.toLowerCase() ||
        row.public !== true || row.type !== 'Public' || typeof row.starred_by_current_user !== 'boolean') stale();
    if (isDetail(request)) {
      // 详情页可能因局部导航留下重复标记，只接受与搜索结果完全一致的仓库。
      const ids = document.querySelectorAll('meta[name="octolytics-dimension-repository_id"]');
      const names = document.querySelectorAll('meta[name="octolytics-dimension-repository_nwo"]');
      if (!ids.length || [...ids].some(n => n.getAttribute('content')?.trim() !== row.id) ||
          [...names].some(n => n.getAttribute('content')?.trim().toLowerCase() !== request.repo.toLowerCase())) stale();
      checkPublic(document);
    }
    return row;
  }

  // 准备、提交前复查、写后回读各自取证。仅页面未提供该结构或未收录时才沿用仓库文档。
  async function verifyStar(request, expected) {
    const row = await searchRepository(request);
    if (row) {
      if (row.starred_by_current_user !== expected) stale();
      return;
    }
    // 零搜索结果、缺少控件或没有列表归属都不能证明未 Star。
    if (!expected) throw new Error('缺少首次 Star 的明确证据');
    checkRepository(await read(origin + '/' + request.repo, 'text/html'), request);
  }
  function isDetail(request) {
    return request.href.split(/[?#]/)[0].replace(/\/$/, '').toLowerCase() === origin + '/' + request.repo.toLowerCase();
  }

  function checkPublic(doc) {
    const labels = doc.querySelectorAll('#repo-title-component [data-testid="repo-visibility-label"]');
    // 与后台菜单一致，部分仓库仅在标题区标明可见性，已有标记则必须全部一致。
    const flags = doc.querySelectorAll('meta[name="octolytics-dimension-repository_public"]');
    if ([...flags].some(flag => flag.getAttribute('content')?.trim() !== 'true') ||
        (!flags.length && !labels.length) || labels.length > 1 ||
        (labels.length && !['Public', '公开', '公共', '公开仓库', '公開'].includes(labels[0].textContent.trim()))) stale();
  }

  function checkRepository(doc, request) {
    if (!sameSource(request) || meta(doc, 'user-login') !== request.login ||
        meta(doc, 'octolytics-actor-id') !== request.accountId ||
        meta(doc, 'octolytics-dimension-repository_id') !== request.itemId ||
        meta(doc, 'octolytics-dimension-repository_nwo')?.toLowerCase() !== request.repo.toLowerCase()) stale();
    checkPublic(doc);
    const stars = doc.querySelectorAll('button[data-testid="star-button"]');
    const label = stars[0]?.getAttribute('aria-label')?.toLowerCase();
    if (stars.length !== 1 || !label) throw new Error('无原生星标按钮');
    if (label !== 'unstar ' + request.repo.toLowerCase() || stars[0].getAttribute('aria-pressed') === 'false') stale();
    const icons = stars[0].querySelectorAll('svg.octicon-star, svg.octicon-star-fill');
    if (icons.length > 1 || icons[0]?.getAttribute('class').split(/\s+/).includes('octicon-star')) stale();
  }

  function snapshot(request, rows) {
    const collections = [], membershipIds = [], ids = new Set();
    for (const row of rows) {
      const id = String(row.id);
      if (!/^[1-9]\d*$/.test(id) || ids.has(id) || typeof row.name !== 'string' || !row.name.trim() ||
          typeof row.repoIncluded !== 'boolean') throw new Error('列表不完整');
      ids.add(id);
      collections.push({ id: 'list-' + id, title: row.name.trim() });
      if (row.repoIncluded) membershipIds.push('list-' + id);
    }
    return {
      platform: 'github', complete: true, account: { id: request.accountId, name: request.login },
      item: { id: request.itemId, title: request.repo, kind: 'repository' },
      collections, membershipIds
    };
  }

  async function readForm(request, readOnly = false) {
    const fragment = await read(origin + '/' + request.repo + '/lists', 'text/html', true);
    const roots = fragment.querySelectorAll('.js-user-list-menu-content-root');
    const forms = fragment.querySelectorAll('form');
    const form = forms[0];
    if (roots.length !== 1 || forms.length !== 1 || !roots[0].contains(form)) return null;
    if (roots[0].getAttribute('data-batch-update-url') !== '/stars/' + request.login + '/list-menu-batch' ||
        roots[0].getAttribute('data-repository-id') !== request.itemId ||
        form.getAttribute('action') !== '/' + request.repo + '/lists' ||
        form.method.toLowerCase() !== 'post') stale();
    if (form.querySelector('[role="alert"],[aria-busy="true"],input[type="checkbox"],[role="option"][disabled],[aria-disabled="true"]')) return null;
    const rows = [...form.querySelectorAll('button[role="option"]')].map(node => ({
      id: node.getAttribute('data-value'),
      name: node.textContent.trim(),
      repoIncluded: node.getAttribute('aria-selected') === 'true' ? true
        : node.getAttribute('aria-selected') === 'false' ? false : null
    }));
    const fresh = snapshot(request, rows);
    if (!rows.length || form.querySelectorAll('[role="option"]').length !== rows.length) return null;
    if (readOnly) return fresh;
    const body = new FormData(form);
    if (body.has('repository_id') && body.get('repository_id') !== request.itemId) stale();
    if (body.getAll('repository_id').length !== 1 || !body.has('list_ids[]') ||
        body.getAll('user_list_menu_dirty').length !== 1) return null;
    return { body, fresh };
  }

  // 两路各自校验后再合并，不能让先到的网络错误掩盖另一路的身份冲突或拒绝。
  async function withRepository(request, readData, expectedStarred = true) {
    const [repo, data] = await Promise.allSettled([
      verifyStar(request, expectedStarred),
      readData(request)
    ]);
    if (repo.reason?.stale || data.reason?.stale || !sameSource(request)) return { stale: true };
    if (data.status === 'rejected' || !data.value) return null;
    const fresh = data.value.fresh || data.value;
    if (!expectedStarred) {
      if (fresh.membershipIds.length) return { stale: true };
      if (repo.status !== 'fulfilled') return null;
    }
    if (repo.status === 'fulfilled') {
      // 列表本身没有 Star 字段；只有本轮独立核验成功才能补上它。
      fresh.details = { starred: expectedStarred };
      return data.value;
    }
    // 本轮列表仍有效，但不能用列表或旧页面推断账号、公开性和 Star。
    const { collections, membershipIds } = fresh;
    const partial = { needsHeader: true, collections, membershipIds };
    return data.value.fresh ? { body: data.value.body, fresh: partial } : partial;
  }

  // 首读先确认公开仓库，再交叉检查两个列表来源。只读分支不构造表单体或签发提交票据。
  async function inspect(request) {
    if (!validSource(request)) return { stale: true };
    try {
      const row = await searchRepository(request);
      if (!row) return null;
      const current = { ...request, itemId: row.id };
      const [form, lists] = await Promise.allSettled([readForm(current, true), readLists(current)]);
      if (form.reason?.stale || lists.reason?.stale || !sameSource(request)) stale();
      const result = lists.value;
      if (!form.value || !result || !result.collections.length) return null;
      const names = new Map(form.value.collections.map(item => [item.id, item.title]));
      const selected = new Set(form.value.membershipIds);
      if (names.size !== result.collections.length || result.collections.some(item => names.get(item.id) !== item.title) ||
          selected.size !== result.membershipIds.length || result.membershipIds.some(id => !selected.has(id)) ||
          (!row.starred_by_current_user && selected.size)) stale();
      const starred = row.starred_by_current_user;
      const details = { starred, about: typeof row.hl_trunc_description === 'string'
        ? row.hl_trunc_description.replace(/<[^>]*>/g, '').slice(0, 200) : '',
        topics: Array.isArray(row.topics) ? row.topics.filter(t => typeof t === 'string').slice(0, 10) : [],
        language: typeof row.language === 'string' ? row.language.slice(0, 30) : '', readme: '' };
      // 仅匹配的仓库详情页可补充 README，搜索、推荐等卡片不读取宿主页面正文。
      if (isDetail(current)) {
        const local = BAF.githubDetails(starred);
        details.readme = local.readme;
        if (local.about) details.about = local.about;
        if (local.language) details.language = local.language;
        if (local.topics.length) details.topics = local.topics;
      }
      return { ...result, details };
    } catch (error) {
      return error?.stale ? { stale: true } : null;
    }
  }

  async function prepare(request) {
    if (!validSource(request) || !/^[1-9]\d*$/.test(request.itemId)) return { stale: true };
    const result = await withRepository(request, readForm, request.firstStar !== true);
    if (!result || result.stale) return result;
    // 网络准备不消耗票据时间；签发后补查、落盘和提交共用同一截止时间。
    // 后台只拿到编号和快照，实际表单留在当前文档。
    const ticket = crypto.randomUUID();
    pending = { ticket, request, ...result, expires: performance.now() + TTL };
    setTimeout(() => discard(ticket), TTL);
    return { ticket, fresh: result.fresh };
  }

  function discard(ticket) {
    if (pending?.ticket === ticket) pending = undefined;
  }

  async function commit({ ticket, change, header }) {
    if (!pending || pending.ticket !== ticket) return { notSubmitted: true };
    const { request, body, fresh, checked, expires } = pending;
    discard(ticket);
    if (!checked) return { notSubmitted: true };
    if (request.firstStar && (change?.type !== 'add' || fresh.details?.starred !== false ||
        checked.details?.starred !== false || fresh.membershipIds.length || checked.membershipIds.length)) {
      return { notSubmitted: true };
    }
    // 任一轮只拿到列表片段时，都要匹配后台独立核实的身份和 Star。
    if ((fresh.needsHeader || checked.needsHeader) && (header?.accountId !== request.accountId ||
        header.itemId !== request.itemId || header.starred !== true)) return { notSubmitted: true };
    const ids = new Set(fresh.membershipIds);
    if (performance.now() >= expires || !sameSource(request) || !['add', 'remove'].includes(change?.type) ||
        !fresh.collections.some(c => c.id === change.id) || ids.has(change.id) !== (change.type === 'remove')) {
      return { notSubmitted: true };
    }
    if (change.type === 'add') ids.add(change.id);
    else ids.delete(change.id);
    body.set('list_ids[]', '');
    for (const id of ids) body.append('list_ids[]', id.slice(5));
    body.set('user_list_menu_dirty', '1');
    // 路径只由后台校验过的仓库生成。发出后即使超时、跳转或返回 422 也绝不换路径补写。
    const url = origin + '/' + request.repo + '/lists';
    try {
      const response = await fetch(url, {
        method: 'POST', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body
      });
      if (response.status !== 200 || response.url !== url || response.redirected) return { submitted: false };
      await response.arrayBuffer();
      return { submitted: true };
    } catch {
      return { submitted: false };
    }
  }

  async function readLists(request) {
    const url = origin + '/' + request.repo + '/_header/lists?reloadAt=' + Date.now();
    const data = await read(url, 'application/json');
    if (String(data.repositoryId) !== request.itemId) stale();
    if (!Array.isArray(data.lists)) return null;
    const after = snapshot(request, data.lists);
    if (data.listsContainingRepoCount !== after.membershipIds.length ||
        data.repoIsOnAnyList !== (after.membershipIds.length > 0)) stale();
    return after;
  }

  async function recheck(ticket) {
    if (!pending || pending.ticket !== ticket || performance.now() >= pending.expires) return null;
    const current = pending;
    if (!validSource(current.request)) return null;
    const latest = await withRepository(current.request, readLists, current.request.firstStar !== true);
    if (pending !== current || performance.now() >= current.expires) return null;
    if (!latest || latest.stale) discard(ticket);
    else current.checked = latest;
    return latest;
  }

  async function verify(request) {
    if (!validSource(request) || !/^[1-9]\d*$/.test(request.itemId)) return { stale: true };
    return withRepository(request, readLists);
  }

  window.addEventListener('pagehide', () => { pending = undefined; });
  BAF.githubListForm = { inspect, prepare, recheck, commit, discard, verify };
})();
