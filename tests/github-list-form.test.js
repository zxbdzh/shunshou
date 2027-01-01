// 模拟 GitHub 返回的独立仓库文档和表单，所有请求仅进入内存，不连接 GitHub。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../src/platforms/github/list-form.js', import.meta.url), 'utf8');
const origin = 'https://github.com';
const request = { href: origin + '/search?type=repositories', repo: 'demo/project',
  itemId: '42', login: 'demo', accountId: '5' };
const change = { type: 'add', id: 'list-12' };
const node = (attrs, textContent) => ({ getAttribute: k => attrs[k] ?? null, textContent });

function fixture(options = {}) {
  const state = { writes: [], calls: [], now: 0, actor: '5', members: options.members || ['11'] };
  const location = { origin, href: request.href };
  const metas = {
    'user-login': 'demo', 'octolytics-actor-id': '5', 'octolytics-dimension-repository_id': '42',
    'octolytics-dimension-repository_nwo': 'demo/project', 'octolytics-dimension-repository_public': 'true'
  };
  const rows = () => [11, 12].map(id => ({ id, name: '目录' + id, repoIncluded: state.members.includes(String(id)) }));
  const route = {
    type: 'repositories', logged_in: true, page: 1, page_count: 1, result_count: 1,
    errors: [], warn_limited_results: false,
    results: [{ id: '42', public: true, type: 'Public', starred_by_current_user: true,
      repo: { repository: { id: 42, owner_login: 'demo', name: 'project', ...options.repository } },
      language: 'JavaScript', topics: ['demo'], hl_trunc_description: 'Demo', ...options.result }],
    ...options.route
  };
  const doc = {
    querySelectorAll(selector) {
      if (selector.includes('blackbird-search')) {
        if (!options.search) return [];
        // 公开 fork 对照中，未包含 fork 的精确搜索正常返回零条，且没有报错。
        const result = options.fork && state.query !== 'repo:demo/project fork:true'
          ? { ...route, results: [], result_count: 0, page_count: 0 } : route;
        const data = node({}, JSON.stringify({ payload: { blackbirdSearchRoute: result } }));
        return options.duplicateScript ? [data, data] : [data];
      }
      const key = /^meta\[name="([^"]+)"\]$/.exec(selector)?.[1];
      if (key === 'octolytics-dimension-repository_public' && options.flags) {
        return options.flags.map(content => node({ content }));
      }
      if (key) return [node({ content: options.meta?.[key] ?? metas[key] })];
      if (selector.includes('repo-visibility-label')) return (options.labels ?? ['Public']).map(title => node({}, title));
      if (selector.includes('star-button')) return [{
        ...node({ 'aria-label': options.star ?? 'Unstar demo/project', 'data-telemetry-action': 'repo.header.toggle_star' }),
        querySelectorAll: () => (options.icons ?? []).map(icon => node({ class: icon }))
      }];
      throw Error(selector);
    }
  };
  const form = {
    ...node({ action: options.action ?? '/demo/project/lists' }), method: 'post',
    querySelector() { return options.disabled || null; },
    querySelectorAll() {
      return rows().map(r => node({ 'data-value': options.forcedId ?? String(r.id),
        'aria-selected': options.selected ?? String(r.repoIncluded) }, r.name));
    }
  };
  const root = { ...node({ 'data-repository-id': options.itemId ?? '42',
    'data-batch-update-url': '/stars/' + (options.owner ?? 'demo') + '/list-menu-batch' }),
    contains: n => n === form };
  const fragment = { querySelectorAll: selector => selector === 'form' ? (options.duplicate ? [form, form] : [form]) : [root] };
  const document = {
    querySelectorAll: selector => selector.includes('actor-id') ? [node({ content: state.actor })]
      : selector.includes('user-login') ? [node({ content: 'demo' })]
      : selector.includes('repository_id') ? (options.sourceIds || ['42']).map(content => node({ content }))
      : selector.includes('repository_nwo') ? [node({ content: 'demo/project' })]
      : selector.includes('repository_public') ? [node({ content: options.sourcePublic ?? 'true' })] : [],
    createElement: () => ({ set innerHTML(type) { this.content = type === 'form' ? fragment : doc; } })
  };
  const sandbox = {
    BAF: { githubDetails: () => ({ readme: '仅详情页简介', topics: [], about: '', language: '' }) },
    document, location, window: { addEventListener(type, listener) { state[type] = listener; } },
    performance: { now: () => state.now }, crypto: { randomUUID: () => 'once' }, setTimeout() {},
    AbortSignal, FormData: class extends FormData {
      constructor(input) {
        super();
        assert.equal(input, form);
        this.append('fixture', 'page-only');
        this.append('repository_id', '42');
        this.append('user_list_menu_dirty', '0');
        this.append('list_ids[]', '');
      }
    },
    async fetch(url, opts) {
      state.calls.push({ url, opts });
      const path = new URL(url).pathname;
      if (path === '/search') state.query = new URL(url).searchParams.get('q');
      if (path === '/search' && options.searchRedirect) return { type: 'opaqueredirect', status: 0 };
      if (opts.method === 'POST') {
        const body = opts.body;
        state.writes.push({ url, ids: body.getAll('list_ids[]'), dirty: body.get('user_list_menu_dirty') });
        if (options.postError) throw Error('offline');
        if (options.rejected) return { url, status: 422 };
        state.members = body.getAll('list_ids[]').filter(Boolean);
        return { url, status: 200, async arrayBuffer() {
          if (options.lostBody) throw Error('response interrupted');
          return new ArrayBuffer(0);
        } };
      }
      if (path === options.offline) throw Error('offline');
      if (path === options.denied) {
        await Promise.resolve();
        return { status: 403 };
      }
      if (path === '/demo/project/lists') state.now += options.formDelay || 0;
      if (path === '/demo/project/_header/lists') state.now += options.recheckDelay || 0;
      if (options.repoRedirect && path === '/demo/project') return { type: 'opaqueredirect', status: 0 };
      if (options.redirect && path.endsWith('/lists')) return { type: 'opaqueredirect', status: 0 };
      return {
        url, status: 200, headers: { get: () => opts.headers.Accept },
        text: async () => path.endsWith('/lists') ? 'form' : 'html',
        json: async () => ({ repositoryId: 42, lists: rows(), repoIsOnAnyList: !!state.members.length,
          listsContainingRepoCount: state.members.length, ...options.verify })
      };
    }
  };
  vm.runInNewContext(code, sandbox);
  return { state, location, route, api: sandbox.BAF.githubListForm };
}

test('fork 和普通仓库首读、重读都按当前 Star 和实时归属返回完整目录', async () => {
  for (const fork of [true, false]) {
    const { api, state, route, location } = fixture({ search: true, fork, members: [], result: { starred_by_current_user: false } });
    location.href = origin + '/' + request.repo;
    const detail = { ...request, href: location.href, itemId: undefined };
    for (const starred of [false, true]) {
      route.results[0].starred_by_current_user = starred;
      state.members = starred ? ['12'] : [];
      const result = await api.inspect(detail);
      assert.equal(result?.complete, true, JSON.stringify({ fork, starred, query: state.query }));
      assert.equal(result.item.id, '42');
      assert.equal(result.details.starred, starred);
      assert.deepEqual(Array.from(result.collections, c => c.id), ['list-11', 'list-12']);
      assert.deepEqual([...result.membershipIds], starred ? ['list-12'] : []);
    }
    assert.equal(state.writes.length, 0);
  }
});

test('fork 的上游结果、上游表单和读取中跳转都不能产生可写快照', async () => {
  const href = origin + '/demo/project';
  for (const patch of [{ repository: { owner_login: 'upstream' } }, { action: '/upstream/project/lists' },
    { verify: { repositoryId: 81 } }]) {
    const { api, state, location } = fixture({ search: true, fork: true, ...patch });
    location.href = href;
    assert.equal((await api.inspect({ ...request, href }))?.stale, true);
    assert.equal(state.writes.length, 0);
  }
  const { api, state, location } = fixture({ search: true, fork: true });
  location.href = href;
  const reading = api.inspect({ ...request, href });
  location.href = origin + '/upstream/project';
  assert.equal((await reading).stale, true);
  assert.equal(state.writes.length, 0);
});

test('精确搜索首读、追加和移出各取新证据，仓库首页不可用也不访问它', async () => {
  const { api, state } = fixture({ search: true, repoRedirect: true });
  const first = await api.inspect({ ...request, itemId: undefined });
  assert.equal(first.item.id, '42');
  assert.equal(first.details.starred, true);
  assert.equal(first.details.language, 'JavaScript');
  assert.deepEqual([...first.details.topics], ['demo']);
  assert.deepEqual([...first.membershipIds], ['list-11']);
  assert.equal(state.writes.length, 0);
  for (const type of ['add', 'remove']) {
    const ready = await api.prepare(request);
    assert.equal(ready.fresh.complete, true);
    const checked = await api.recheck(ready.ticket);
    assert.deepEqual([...checked.membershipIds], [...ready.fresh.membershipIds]);
    assert.equal((await api.commit({ ticket: ready.ticket, change: { ...change, type } })).submitted, true);
    const after = await api.verify(request);
    assert.deepEqual([...after.membershipIds], type === 'add' ? ['list-11', 'list-12'] : ['list-11']);
  }
  assert.equal(state.calls.filter(c => c.url === origin + '/demo/project').length, 0);
  assert.equal(state.calls.filter(c => c.url === origin + '/search?type=repositories&q=repo%3Ademo%2Fproject%20fork%3Atrue').length, 7);
  assert.ok(state.calls.filter(c => !c.opts.method).every(c => c.opts.cache === 'no-store' && c.opts.redirect === 'manual'));
  assert.equal(state.writes.length, 2);
});

test('首次 Star 只接受两次明确未标星且无归属，提交后重新确认已标星', async () => {
  const first = { ...request, firstStar: true };
  const { api, state, route } = fixture({ search: true, result: { starred_by_current_user: false }, members: [] });
  const prepared = await api.prepare(first);
  assert.equal(prepared.fresh?.details.starred, false);
  assert.equal((await api.recheck(prepared.ticket)).details.starred, false);
  const payload = { ticket: prepared.ticket, change };
  assert.equal((await api.commit(payload)).submitted, true);
  assert.equal((await api.commit(payload)).notSubmitted, true);
  assert.deepEqual(state.writes, [{ url: origin + '/demo/project/lists', ids: ['', '12'], dirty: '1' }]);
  assert.equal((await api.verify(request)).stale, true, '只有列表已加入不算 Star 成功');
  route.results[0].starred_by_current_user = true;
  const after = await api.verify(request);
  assert.equal(after.details.starred, true);
  assert.deepEqual([...after.membershipIds], ['list-12']);
  assert.equal(state.calls.some(c => c.url === origin + '/demo/project'), false);
});

test('首次 Star 不允许推测未标星、覆盖已有归属或在复查冲突后继续写', async () => {
  const first = { ...request, firstStar: true };
  for (const mode of ['unindexed', 'already', 'member', 'changed', 'offline', 'denied', 'unstarredRemove']) {
    const opts = { search: true, members: mode === 'member' ? ['11'] : [], result: { starred_by_current_user: mode === 'already' } };
    if (mode === 'unindexed') opts.route = { results: [], result_count: 0 };
    const { api, state, route } = fixture(opts);
    const prepared = await api.prepare(first);
    if (mode === 'unindexed') assert.equal(prepared, null);
    else if (mode === 'already' || mode === 'member') assert.equal(prepared.stale, true);
    else {
      if (mode === 'changed') route.results[0].starred_by_current_user = true;
      if (mode === 'offline') opts.offline = '/search';
      if (mode === 'denied') opts.denied = '/search';
      await api.recheck(prepared.ticket);
      const result = await api.commit({ ticket: prepared.ticket, change: mode === 'unstarredRemove' ? { ...change, type: 'remove' } : change });
      assert.equal(result.notSubmitted, true, mode);
    }
    assert.equal(state.writes.length, 0, mode);
  }
});

test('未 Star 可手选，但不能据此放行已 Star 操作；首读拒绝错误归属或未核实空目录', async () => {
  const { api, state } = fixture({ search: true, result: { starred_by_current_user: false }, members: [] });
  assert.equal((await api.inspect(request)).details.starred, false);
  assert.equal((await api.prepare(request)).stale, true);
  assert.equal((await api.verify(request)).stale, true);
  assert.equal(state.writes.length, 0);
  for (const options of [{ verify: { repositoryId: 99 } }, { verify: { lists: [], listsContainingRepoCount: 0, repoIsOnAnyList: false } },
    { verify: { lists: [{ id: 11, name: '目录11', repoIncluded: true }] } }, { result: { starred_by_current_user: false } }]) {
    const snapshot = await fixture({ search: true, ...options }).api.inspect(request);
    assert.notEqual(snapshot?.complete, true);
  }
});

test('精确搜索在匹配详情页才读取 README，同值重复编号兼容，冲突或非公开时不读取列表', async () => {
  const href = origin + '/demo/project?tab=readme#intro';
  const { api, location } = fixture({ search: true, sourceIds: ['42', '42'] });
  const card = await api.inspect(request);
  assert.equal(card.details.readme, '');
  location.href = href;
  const detail = await api.inspect({ ...request, href });
  assert.equal(detail.details.readme, '仅详情页简介');
  for (const options of [{ sourceIds: ['42', '2'] }, { sourcePublic: 'false' }]) {
    const h = fixture({ search: true, ...options });
    h.location.href = href;
    assert.equal((await h.api.inspect({ ...request, href })).stale, true);
    assert.equal(h.state.calls.some(call => call.url.includes('/lists')), false);
  }
});

test('写后必须重新查询当前用户的 Star，不能用提交前的搜索结果报成功', async () => {
  const { api, state, route } = fixture({ search: true });
  const ready = await api.prepare(request);
  route.results[0].starred_by_current_user = false;
  const result = await api.verify(request);
  assert.equal(result.stale, true);
  assert.equal(state.calls.filter(call => call.url.includes('/search?')).length, 2);
  api.discard(ready.ticket);
});

test('精确搜索的账号、仓库、公开性、Star 或唯一性冲突绝不改走首页提交', async () => {
  for (const options of [{ meta: { 'octolytics-actor-id': '8' } }, { meta: { 'user-login': 'other' } },
    { repository: { owner_login: 'other' } }, { repository: { name: 'renamed' } },
    { repository: { id: 51 } }, { result: { id: '51' } }, { result: { public: false } },
    { result: { type: 'Private' } }, { result: { starred_by_current_user: 'true' } },
    { route: { result_count: 2 } }, { route: { logged_in: false } }, { duplicateScript: true },
    { route: { errors: ['unavailable'] } }, { route: { warn_limited_results: true } },
    { denied: '/search' }, { searchRedirect: true }]) {
    const { api, state } = fixture({ search: true, ...options });
    assert.equal((await api.prepare(request))?.stale, true, JSON.stringify(options));
    assert.equal((await api.verify(request))?.stale, true, JSON.stringify(options));
    assert.equal((await api.inspect(request))?.stale, true, JSON.stringify(options));
    assert.equal(state.calls.some(c => c.url === origin + '/demo/project'), false);
    assert.equal(state.writes.length, 0);
  }
});

test('尚未被搜索收录时不把零结果当作未 Star 或空目录，保留原核验兼容路径', async () => {
  const { api } = fixture({ search: true, route: { results: [], result_count: 0, page_count: 0 } });
  assert.equal(await api.inspect(request), null);
  assert.equal((await api.prepare(request)).fresh.details.starred, true);
});

test('完整表单按原归属追加或移出，不能重复提交，表单字段不出隔离环境', async () => {
  for (const [members, type, expected] of [
    [['11'], 'add', ['11', '12']], [['11', '12'], 'remove', ['11']], [['12'], 'remove', []]
  ]) {
    const { api, state } = fixture({ members });
    const ready = await api.prepare(request);
    assert.deepEqual([...ready.fresh.membershipIds], members.map(id => 'list-' + id));
    assert.doesNotMatch(JSON.stringify(ready), /page-only/);
    assert.equal(state.writes.length, 0);
    const latest = await api.recheck(ready.ticket);
    assert.deepEqual([...latest.membershipIds], [...ready.fresh.membershipIds]);
    const args = { ticket: ready.ticket, change: { ...change, type } };
    assert.equal((await api.commit(args)).submitted, true);
    assert.equal((await api.commit(args)).notSubmitted, true);
    assert.deepEqual(state.writes, [{ url: origin + '/demo/project/lists', ids: ['', ...expected], dirty: '1' }]);
    const body = state.calls.find(c => c.opts.method === 'POST').opts.body;
    assert.deepEqual(body.getAll('fixture'), ['page-only']);
    assert.deepEqual(body.getAll('repository_id'), [request.itemId]);
    const after = await api.verify(request);
    assert.deepEqual([...after.membershipIds], expected.map(id => 'list-' + id));
    assert.ok(state.calls.every(c => c.opts.credentials === 'same-origin' && c.opts.signal));
    assert.equal(state.calls.filter(c => c.url === origin + '/demo/project').length, 3);
  }
});

test('仓库不符、私库、换号、Star 变化、表单指向异常、列表缺损和登录跳转不能写入', async () => {
  for (const options of [
    { meta: { 'octolytics-dimension-repository_id': '55' } },
    { meta: { 'octolytics-dimension-repository_public': 'false' } },
    { meta: { 'octolytics-actor-id': '6' } }, { owner: 'other' }, { itemId: '98' },
    { action: 'https://example.org/lists' }, { star: 'Star demo/project' }, { selected: 'unknown' },
    { forcedId: '11' }, { duplicate: true }, { disabled: true }, { redirect: true }
  ]) {
    const { api, state } = fixture(options);
    assert.ok(!(await api.prepare(request))?.ticket);
    assert.equal(state.writes.length, 0);
  }
});

test('首页跳转后保留本轮列表数据，但不冒充已核实的完整快照', async () => {
  const { api, state } = fixture({ repoRedirect: true });
  const prepared = await api.prepare(request);
  assert.ok(prepared?.ticket);
  assert.equal(prepared.fresh.needsHeader, true);
  assert.equal(prepared.fresh.complete, undefined);
  assert.equal(prepared.fresh.details, undefined);
  assert.deepEqual([...prepared.fresh.membershipIds], ['list-11']);
  assert.doesNotMatch(JSON.stringify(prepared), /page-only/);
  assert.equal((await api.commit({ ticket: prepared.ticket, change })).notSubmitted, true);
  state.members = ['11', '12'];
  const after = await api.verify(request);
  assert.equal(after.needsHeader, true);
  assert.equal(after.complete, undefined);
  assert.deepEqual([...after.membershipIds], ['list-11', 'list-12']);
  assert.equal(state.writes.length, 0);
  assert.equal((await fixture({ repoRedirect: true, owner: 'other' }).api.prepare(request)).stale, true);
  assert.equal(await fixture({ repoRedirect: true, disabled: true }).api.prepare(request), null);
  assert.equal((await fixture({ repoRedirect: true, redirect: true }).api.prepare(request)).stale, true);
});

test('补查的账号、仓库和 Star 全部匹配才会提交，拒绝也消费票据', async () => {
  const proof = { accountId: request.accountId, itemId: request.itemId, starred: true };
  for (const patch of [{ accountId: '9' }, { itemId: '99' }, { starred: false }, {}]) {
    const { api, state } = fixture({ repoRedirect: true });
    const { ticket } = await api.prepare(request);
    await api.recheck(ticket);
    const result = await api.commit({ ticket, change, header: { ...proof, ...patch } });
    assert.equal(result.submitted === true, !Object.keys(patch).length);
    assert.equal((await api.commit({ ticket, change, header: proof })).notSubmitted, true);
    assert.equal(state.writes.length, Object.keys(patch).length ? 0 : 1);
  }
});

test('并行预检一端网络失败时，另一端的拒绝、账号或表单冲突仍禁止回退', async () => {
  const repo = '/demo/project', lists = repo + '/lists';
  for (const options of [
    { offline: repo, denied: lists }, { offline: lists, denied: repo },
    { offline: lists, meta: { 'octolytics-actor-id': '6' } },
    { offline: lists, star: 'Star demo/project' }, { offline: repo, owner: 'other' }
  ]) {
    const { api } = fixture(options);
    assert.equal((await api.prepare(request))?.stale, true, JSON.stringify(options));
  }
  assert.equal(await fixture({ offline: lists }).api.prepare(request), null);
});

test('公开仓库可只显示标题标签，缺少公开证据或存在矛盾时预检和回读均停止', async () => {
  for (const options of [{ flags: [] }, { flags: [], labels: ['公共'] }, { flags: ['true', 'true'], labels: [] }]) {
    const { api } = fixture(options);
    assert.ok((await api.prepare(request))?.ticket, JSON.stringify(options));
    assert.equal((await api.verify(request))?.complete, true);
  }
  for (const options of [{ flags: [], labels: [] }, { flags: ['true', 'false'] },
    { labels: ['Private'] }, { labels: ['Public', 'Private'] }]) {
    const { api } = fixture(options);
    assert.equal((await api.prepare(request))?.stale, true);
    assert.equal((await api.verify(request))?.stale, true);
  }
});

test('原生按钮的星标图标与 Unstar 冲突时，预检和回读都拒绝', async () => {
  for (const icons of [['octicon-star'], ['octicon-star-fill octicon-star'], ['octicon-star-fill', 'octicon-star']]) {
    const { api } = fixture({ icons });
    assert.equal((await api.prepare(request))?.stale, true);
    assert.equal((await api.verify(request))?.complete === true, false);
  }
  const { api } = fixture({ icons: ['octicon-star-fill'] });
  assert.ok((await api.prepare(request)).ticket);
});

test('表单准备后的归属复查不复用旧数据，已撤销的表单不能再查询', async () => {
  const { api, state } = fixture();
  const { ticket } = await api.prepare(request);
  state.members = [];
  assert.deepEqual([...(await api.recheck(ticket)).membershipIds], []);
  api.discard(ticket);
  assert.equal(await api.recheck(ticket), null);
  assert.equal(state.writes.length, 0);
});

test('准备耗时不占用签发后的五秒，复查不续期，过期时即使定时器未触发也不提交', async () => {
  for (const elapsed of [1300, 4999, 5000]) {
    const { api, state } = fixture({ search: true, formDelay: 4100, recheckDelay: 1300 });
    const { ticket } = await api.prepare(request);
    assert.equal(state.now, 4100);
    assert.equal((await api.recheck(ticket)).complete, true);
    assert.equal(state.now, 5400);
    state.now = 4100 + elapsed;
    const receipt = await api.commit({ ticket, change });
    assert.equal(elapsed < 5000 ? receipt.submitted : receipt.notSubmitted, true, String(elapsed));
    assert.equal(state.writes.length, elapsed < 5000 ? 1 : 0);
  }
});

test('准备完成后另一设备取消 Star，即使列表始终为空也不得提交', async () => {
  const { api, state, route } = fixture({ search: true, members: [] });
  const { ticket } = await api.prepare(request);
  route.results[0].starred_by_current_user = false;
  assert.equal((await api.recheck(ticket))?.stale, true);
  assert.equal((await api.commit({ ticket, change })).notSubmitted, true);
  assert.equal(state.writes.length, 0);
});

test('复查中票据到期、复查未做或账号证据缺失不能直接提交', async () => {
  for (const mode of ['expired', 'skipped', 'partial']) {
    const options = { search: true, recheckDelay: mode === 'expired' ? 5000 : 0 };
    const { api, state } = fixture(options);
    const { ticket } = await api.prepare(request);
    if (mode === 'partial') {
      options.offline = '/search';
      assert.equal((await api.recheck(ticket)).needsHeader, true);
    } else if (mode === 'expired') assert.equal(await api.recheck(ticket), null);
    assert.equal((await api.commit({ ticket, change })).notSubmitted, true, mode);
    assert.equal(state.writes.length, 0);
  }
});

test('过期、页面离开、导航、账号变化或撤销准备后，旧票据都不能用', async () => {
  for (const cause of ['expired', 'pagehide', 'url', 'actor', 'discard']) {
    const { api, state, location } = fixture();
    const { ticket } = await api.prepare(request);
    await api.recheck(ticket);
    if (cause === 'expired') state.now += 5100;
    if (cause === 'pagehide') state.pagehide();
    if (cause === 'url') location.href += '&q=changed';
    if (cause === 'actor') state.actor = '9';
    if (cause === 'discard') api.discard(ticket);
    assert.equal((await api.commit({ ticket, change })).notSubmitted, true);
    assert.equal(state.writes.length, 0);
  }
});

test('写入异常只发一次；回读编号、数量和归属标记不一致不能确认', async () => {
  for (const options of [{ postError: true }, { rejected: true }, { lostBody: true }]) {
    const { api, state } = fixture(options);
    const { ticket } = await api.prepare(request);
    await api.recheck(ticket);
    assert.equal((await api.commit({ ticket, change })).submitted, false);
    assert.equal((await api.commit({ ticket, change })).notSubmitted, true);
    assert.equal(state.writes.length, 1);
    const after = await api.verify(request);
    assert.deepEqual([...after.membershipIds], options.lostBody ? ['list-11', 'list-12'] : ['list-11']);
  }
  for (const verify of [{ repositoryId: 54 }, { listsContainingRepoCount: 2 }, { repoIsOnAnyList: false }]) {
    const { api } = fixture({ verify });
    assert.equal((await api.verify(request))?.stale, true);
  }
});
