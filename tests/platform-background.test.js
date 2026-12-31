import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function extension(shared = {}) {
  const source = { id: 'fake', url: 'https://github.com/search?type=repositories', tab: { id: 1, windowId: 2 }, frameId: 0, documentId: 'source' };
  const settings = { id: 'fake', url: 'chrome-extension://fake/src/pages/options.html#sec-platforms' };
  const state = { storage: shared.storage || {}, session: shared.session || {}, granted: true,
    opened: [], closed: [], calls: [], sourceOK: true, now: shared.now || 0 };
  state.previews = [];
  state.progress = [];
  const event = () => {
    const listeners = new Set();
    return { addListener: f => listeners.add(f), removeListener: f => listeners.delete(f),
      fire: (...args) => [...listeners].map(f => f(...args)) };
  };
  const runtime = { id: 'fake', getURL: path => 'chrome-extension://fake/' + path, onMessage: event(),
    getManifest: () => ({ version: 'test' }), onInstalled: event(), onStartup: event() };
  const tabs = {
    onActivated: event(), onRemoved: event(),
    async create(options) {
      state.opened.push(options);
      state.tab = { ...options, status: 'complete', id: 3 };
      return state.tab;
    },
    onUpdated: event(),
    async query() { return [source.tab]; },
    async sendMessage(id, message, options) {
      if (message.type === 'github:catalog') state.previews.push(structuredClone({ id, message, options }));
      else if (message.type === 'github:saveProgress') state.progress.push(structuredClone({ id, message, options }));
      else state.calls.push(message.type);
    },
    async get() { return state.tab; },
    async reload() {
      state.version = (state.version || 0) + 1;
      state.member = state.requested;
    },
    async remove(id) { state.closed.push(id); }
  };
  const scripting = {
    async registerContentScripts([s]) { state.script = s; },
    async unregisterContentScripts() { state.script = null; },
    async getRegisteredContentScripts() { return []; },
    async executeScript({ target, files, args, func }) {
      const documentId = 'reader-' + (state.version || 0);
      if (files) return [{ documentId }];
      if (target.tabId === 1) {
        if (func?.name === 'listFormStep') return [{ result: await state.form?.(...args) }];
        if (!args) return [{ result: state.sourceOK ? { id: state.actor || '5', name: state.login || 'demo', url: source.url } : null }];
        await state.checkingSource?.();
        if (target.documentIds) assert.equal(target.documentIds[0], 'source');
        return [{ result: state.sourceOK ? state.actor || '5' : null }];
      }
      assert.equal(target.documentIds[0], documentId);
      if (!args) return [{ result: true }];
      if (func.name === 'writeInPage') {
        const records = state.storage['baf_github_operation:5'];
        assert.equal(records.at(-1).status, 'pending');
        state.calls.push(args[0].action.type);
        state.requested = args[0].action.type === 'add';
        return [{ result: { submitted: true } }];
      }
      await state.duringRead?.(tabs);
      return [{ result: { platform: 'github', complete: true, account: { id: state.actor || '5', name: 'demo' },
        item: { id: '2', title: args[0].repo, kind: 'repository' }, details: { starred: true },
        collections: [{ id: '12', title: '示例' }], membershipIds: state.member ? ['12'] : [],
        ...state.snapshotPatch } }];
    }
  };
  const permissions = { onRemoved: event(), contains: async () => state.granted };
  const chrome = { runtime, tabs, permissions, scripting, storage: { local: {
    async get(key, cb) { cb?.(state.storage); return state.storage; },
    async set(values, cb) { Object.assign(state.storage, structuredClone(values)); cb?.(); },
    async remove(key) { delete state.storage[key]; }
  }, session: {
    async setAccessLevel(options) { state.accessLevel = options.accessLevel; },
    async get(key) {
      const saved = structuredClone(key === null ? state.session : { [key]: state.session[key] });
      await state.beforeSessionGet?.(key);
      return saved;
    },
    async set(values) {
      await state.beforeSessionSet?.(values);
      Object.assign(state.session, structuredClone(values));
    },
    async remove(keys) { for (const key of [].concat(keys)) delete state.session[key]; }
  } } };
  if (shared.noSession) delete chrome.storage.session;
  if (shared.noAccessLevel) delete chrome.storage.session.setAccessLevel;
  if (shared.accessError) chrome.storage.session.setAccessLevel = async () => { throw new Error('access unavailable'); };
  class Clock extends Date { static now() { return state.now; } }
  const ctx = vm.createContext({ chrome, URL, AbortController, setTimeout, clearTimeout, Date: Clock });
  ctx.importScripts = (...files) => {
    for (const file of files) {
      if (file.startsWith('../lib/') && !file.endsWith('/storage.js')) continue;
      vm.runInContext(readFileSync(new URL('../src/background/' + file, import.meta.url), 'utf8'), ctx);
    }
  };
  ctx.importScripts('service-worker.js');
  state.send = (message, from = source) => new Promise(resolve => {
    if (!runtime.onMessage.fire(message, from, resolve).includes(true)) resolve(null);
  });
  state.configure = (enabled, from = settings) => state.send({ type: 'platform:configure', platform: 'github', enabled }, from);
  state.prepare = (repo = 'demo/project', from) => state.send({ type: 'platform:prepare', repo, login: 'demo', requestId: 'req' }, from);
  state.restart = () => extension({ storage: state.storage, session: state.session, now: state.now });
  return Object.assign(state, { source, permissions, tabs, chrome, ctx });
}

test('站点授权不等于启用，只允许扩展设置页启用，撤权停用', async () => {
  const s = extension();
  assert.equal((await s.configure(true, s.source)).ok, false);
  assert.equal((await s.prepare()).ok, false);
  assert.equal((await s.configure(true)).ok, true);
  assert.deepEqual([...s.script.matches], ['https://github.com/*']);
  s.granted = false;
  s.permissions.onRemoved.fire();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.script, null);
  assert.equal(s.storage['platform:github'], false);
  assert.deepEqual(s.calls, ['platform:disable']);
  assert.equal((await s.prepare()).ok, false);
  assert.equal(s.opened.length, 0);
});

test('只读请求按来源分派，核对文档并回收后台标签，不接受网页提供的权限、写入或 AI 请求', async () => {
  const s = extension();
  await s.configure(true);
  for (const repo of ['a/..', 'a/b/c', 'settings/profile', 'https://other.example/a']) {
    assert.equal((await s.prepare(repo)).ok, false);
  }
  for (const patch of [{ frameId: 2 }, { url: 'https://github.com.example.com/search' },
    { url: 'https://github.com/search?type=code' }, { url: 'https://github.com/search' }, { url: 'https://github.com/a/b' }]) {
    assert.equal((await s.prepare('demo/project', { ...s.source, ...patch })).ok, false);
  }
  for (const type of ['baf:classify', 'baf:search']) assert.equal(await s.send({ type }), null);
  assert.equal((await s.send({ type: 'github:save' })).ok, false);
  assert.equal(s.opened.length, 0);
  const result = await s.prepare();
  assert.equal(result.snapshot.details.starred, true);
  assert.deepEqual(result.snapshot.membershipIds, []);
  assert.equal(s.opened[0].active, false);
  assert.deepEqual(s.closed, [3]);
});

test('接管后即便又隐藏也不关页，来源换号或取消后不返回旧快照', async () => {
  for (const reason of ['activate', 'switch', 'cancel']) {
    const s = extension();
    await s.configure(true);
    s.duringRead = async tabs => {
      if (reason === 'activate') tabs.onActivated.fire({ tabId: 3 });
      if (reason === 'switch') s.sourceOK = false;
      if (reason === 'cancel') await s.send({ type: 'platform:cancel', requestId: 'req' });
    };
    assert.equal((await s.prepare()).ok, false);
    assert.deepEqual(s.closed, reason === 'activate' ? [] : [3]);
  }
});

test('推荐、提交与移出绑定当前文档，重复提交只受理一次', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  const calls = [];
  s.ctx.BAF.githubAI = {
    async recommend(snapshot, guard) {
      assert.equal(await guard(), true);
      return { ok: true, suggestions: [{ id: '12' }], newTitle: { title: '分类' } };
    },
    async learn() { calls.push('learn'); }
  };
  s.ctx.BAF.githubOperations = {
    async run(context, snapshot, action) {
      assert.equal(snapshot.item.title, 'demo/project');
      calls.push(action.type);
      return { ok: true, record: { id: 'op', status: 'saved', canRemove: true, collectionId: action.id } };
    },
    async handle(context, account, id, verb) { calls.push(verb); return { ok: true }; }
  };
  const ask = { type: 'github:recommend', requestId: 'req' };
  assert.equal((await s.send(ask, { ...s.source, documentId: 'forged' })).ok, false);
  assert.equal((await s.send(ask)).newTitle, '分类');
  const save = { type: 'github:save', requestId: 'req', collectionId: '12' };
  assert.equal((await s.send({ ...save, create: {} })).ok, false);
  const results = await Promise.all([s.send(save), s.send(save)]);
  assert.equal(results.filter(r => r.ok).length, 1);
  assert.equal((await s.send({ type: 'github:remove', operationId: 'other' })).ok, false);
  assert.equal((await s.send({ type: 'github:remove', operationId: 'op' })).ok, true);
  assert.deepEqual(calls, ['add', 'learn', 'remove']);
  await s.send({ type: 'platform:cancel', requestId: 'req' });
  assert.equal((await s.send(save)).ok, false);
});

test('开启 GitHub 不等待休眠页补挂，已登录网页与休眠标签共存时仍能识别账号', async () => {
  const s = extension();
  const settings = { ...s.source, url: 'chrome-extension://fake/src/pages/options.html' };
  s.tabs.query = async () => [{ id: 1 }, { id: 2, frozen: true }, { id: 3, discarded: true }];
  const injected = [], checked = [];
  s.chrome.scripting.executeScript = async ({ target, files }) => {
    if (files) injected.push(target.tabId);
    else checked.push(target.tabId);
    if (target.tabId !== 1) return new Promise(() => {});
    return [{ result: { id: '5', name: 'demo' } }];
  };
  let ready;
  s.configure(true).then(value => { ready = value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ready?.ok, true);
  assert.ok(injected.includes(1) && !injected.includes(3));
  const response = await s.send({ type: 'github:account' }, settings);
  assert.equal(response.account?.id, '5');
  assert.deepEqual(checked, [1]);
  const history = { ...settings, url: 'chrome-extension://fake/src/pages/manage.html#github-history' };
  assert.equal((await s.send({ type: 'github:history', accountId: '5' }, history)).ok, true);
  assert.deepEqual(checked, [1, 1, 1]);
  s.tabs.query = async () => [{ id: 1 }];
  s.chrome.scripting.executeScript = async () => { throw Error('private error'); };
  const denied = await s.send({ type: 'github:account' }, settings);
  assert.match(denied.error, /站点权限/);
  assert.doesNotMatch(denied.error, /private error/);
});

test('全部休眠只提示打开一个页面，唤醒后能重试，再唤醒不同账号就拒绝写许可', async () => {
  const s = extension();
  await s.configure(true);
  const settings = { ...s.source, url: 'chrome-extension://fake/src/pages/options.html' };
  const ask = () => s.send({ type: 'github:account' }, settings);
  const tabs = [{ id: 1, frozen: true }, { id: 2, frozen: true }];
  s.tabs.query = async () => tabs;
  const reads = [];
  s.chrome.scripting.executeScript = async ({ target }) => {
    reads.push(target.tabId);
    return [{ result: target.tabId === 1 ? { id: '5', name: 'demo' } : { id: '6', name: 'other' } }];
  };
  const sleeping = await ask();
  assert.equal(sleeping.ok, false);
  assert.match(sleeping.error, /休眠.*一个/);
  assert.deepEqual(reads, []);
  tabs[0].frozen = false;
  assert.equal((await ask()).account.id, '5');
  assert.deepEqual(reads, [1]);
  tabs[1].frozen = false;
  const save = await s.send({ type: 'github:consent', accountId: '5', consent: false, learning: false }, settings);
  assert.match(save.error, /账号不一致/);
  assert.equal(s.storage.baf_github_ai, undefined);
});

test('设置页检测并行读取同窗账号，排除已丢弃和非网页标签；账号冲突、未登录均禁止写许可', async () => {
  const s = extension();
  await s.configure(true);
  const settings = { ...s.source, url: 'chrome-extension://fake/src/pages/options.html' };
  const ask = () => s.send({ type: 'github:account' }, settings);
  s.tabs.query = async ({ windowId }) => {
    assert.equal(windowId, 2);
    return [{ id: 1 }, { id: 2 }, { id: 3, discarded: true }];
  };
  const read = [];
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  let other = { nonPage: true };
  s.chrome.scripting.executeScript = async ({ target }) => {
    read.push(target.tabId);
    if (target.tabId === 1) await slow;
    return [{ result: target.tabId === 1 ? { id: '5', name: 'demo' } : other }];
  };
  const detecting = ask();
  await new Promise(resolve => setImmediate(resolve));
  release();
  assert.deepEqual(read, [1, 2]);
  assert.equal((await detecting).account.id, '5');
  other = { id: '5', name: 'demo' };
  assert.equal((await ask()).ok, true);
  other = { id: '6', name: 'other' };
  assert.match((await ask()).error, /账号不一致/);
  other = { name: 'other' };
  assert.equal((await ask()).ok, false);
  other = null;
  assert.equal((await ask()).ok, false);
  const result = await s.send({ type: 'github:consent', accountId: '5', consent: false, learning: false }, settings);
  assert.equal(result.ok, false);
  assert.equal(s.storage.baf_github_ai, undefined);
  s.tabs.query = async () => [];
  assert.match((await ask()).error, /同一窗口/);
});

test('同窗标签无响应时后台限时停止，不能用先返回的账号代替', async () => {
  const s = extension();
  await s.configure(true);
  const settings = { ...s.source, url: 'chrome-extension://fake/src/pages/options.html' };
  let timeout;
  s.ctx.setTimeout = fn => { timeout = fn; };
  s.tabs.query = async () => [{ id: 1 }, { id: 2 }];
  s.chrome.scripting.executeScript = async ({ target }) => target.tabId === 1
    ? [{ result: { id: '5', name: 'demo' } }] : new Promise(() => {});
  const pending = s.send({ type: 'github:account' }, settings);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof timeout, 'function');
  timeout();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.match(result.error, /超时/);
});

test('只有同账号设置页能同意当前 AI 来源，历史页不接受跨账号请求', async () => {
  const s = extension();
  await s.configure(true);
  const settings = { ...s.source, url: 'chrome-extension://fake/src/pages/options.html#sec-platforms' };
  const manage = { ...s.source, url: 'chrome-extension://fake/src/pages/manage.html#github-history' };
  s.ctx.BAF.githubAI = { state: async () => ({ origin: 'https://service.test', configured: true }),
    configure: async () => ({ consent: true }) };
  const consent = { type: 'github:consent', accountId: '5', origin: 'https://service.test', consent: true, learning: false };
  assert.equal((await s.send(consent, settings)).consent, true);
  const noTab = { id: 'fake', url: settings.url };
  assert.equal((await s.send({ type: 'github:account' }, noTab)).account.id, '5');
  assert.equal((await s.send({ type: 'github:history', accountId: '5' }, { ...noTab, url: manage.url })).ok, true);
  assert.equal((await s.send(consent, { ...noTab, frameId: 1 })).ok, false);
  assert.equal((await s.send(consent)).ok, false);
  assert.equal((await s.send({ ...consent, origin: 'https://other.test' }, settings)).ok, false);
  assert.equal((await s.send({ type: 'github:history', accountId: '6' }, manage)).ok, false);
  s.sourceOK = false;
  assert.equal((await s.send(consent, settings)).ok, false);
});
test('只有登录名、没有稳定账号编号时仅展示，不写 GitHub 也不外发资料', async () => {
  const s = extension();
  await s.configure(true);
  s.actor = 'github:demo';
  const result = await s.prepare();
  assert.equal(result.snapshot.readOnly, true);
  assert.equal(result.snapshot.canRecommend, false);
  for (const type of ['github:recommend', 'github:save']) {
    const r = await s.send({ type, requestId: 'req', collectionId: '12' });
    assert.equal(r.code, 'identity_unknown');
  }
  assert.equal(s.opened.length, 1);
  assert.deepEqual(Object.keys(s.storage), ['platform:github']);
  assert.deepEqual(s.session, {});
});
function withForm(s, mode = 'ok') {
  const collections = [{ id: 'list-11', title: '原分类' }, { id: 'list-12', title: '开发工具' }];
  const initial = { collections, membershipIds: ['list-11'] };
  s.snapshotPatch = initial;
  const full = { ...initial, platform: 'github', complete: true, account: { id: '5', name: 'demo' },
    item: { id: '2', title: 'demo/project', kind: 'repository' }, details: { starred: true } };
  const steps = [];
  let members = initial.membershipIds;
  s.form = async (step, request) => {
    if (step === 'inspect') return mode === 'fast' ? { ...full, membershipIds: members } : null;
    steps.push(step);
    if (step === 'prepare') {
      assert.equal(request.accountId, '5');
      assert.equal(request.itemId, '2');
      return { ticket: 'local-only', fresh: { ...full, membershipIds: members } };
    }
    if (step === 'recheck') {
      assert.equal(s.storage['baf_github_operation:5'][0].status, 'pending');
      return { ...full, membershipIds: members };
    }
    if (step === 'commit') {
      const record = s.storage['baf_github_operation:5'].at(-1);
      assert.equal(record.status, 'pending');
      assert.equal(request.ticket, 'local-only');
      assert.equal(request.change.id, 'list-12');
      if (mode === 'lost') throw new Error('document gone');
      if (mode === 'declined') return { submitted: false };
      if (mode === 'expired') return { notSubmitted: true };
      members = request.change.type === 'add' ? ['list-11', 'list-12'] : ['list-11'];
      if (mode === 'lostAfterSave') throw new Error('document gone');
      if (mode === 'bodyLost') return { submitted: false };
      if (mode === 'emptyReceipt') return;
      return { submitted: true };
    }
    if (step === 'verify' && mode === 'conflict') return { stale: true };
    if (step === 'verify') return { ...full, membershipIds: mode === 'missing' ? ['list-12'] : members };
  };
  return steps;
}

test('首次 Star 并加入已有列表：首页跳登录时不依赖后台标签，只在星标与目标归属均核实时成功', async () => {
  for (const mode of ['ok', 'lost', 'onlyStar', 'onlyList', 'denied', 'changed', 'noForm', 'menuError']) {
    const s = extension();
    await s.configure(true);
    const repo = 'nicobailon/pi-subagents';
    s.source.url = 'https://github.com/' + repo;
    const before = { platform: 'github', complete: true, account: { id: '5', name: 'demo' },
      item: { id: '1129329465', title: repo, kind: 'repository' }, details: { starred: false },
      collections: [{ id: 'list-12', title: '开发工具' }], membershipIds: [] };
    const steps = [], preparedAsFirst = [], commits = [];
    const added = { ...before, details: { starred: true }, membershipIds: ['list-12'] };
    s.form = async (step, request) => {
      steps.push(step);
      if (step === 'inspect') return before;
      if (step === 'prepare') {
        preparedAsFirst.push(request.firstStar);
        if (mode === 'noForm' || mode === 'menuError') return null;
        if (mode === 'denied') return { stale: true };
        return { ticket: 'once', fresh: commits.length ? added : before };
      }
      if (step === 'recheck') {
        if (mode === 'changed') return { ...before, details: { starred: true } };
        return commits.length ? added : before;
      }
      if (step === 'commit') {
        assert.equal(s.storage['baf_github_operation:5'][0].status, 'pending');
        commits.push(request.change.type);
        assert.equal(request.change.id, 'list-12');
        return { submitted: mode !== 'lost' };
      }
      if (step === 'verify') return { ...before, details: { starred: mode !== 'onlyList' },
        membershipIds: mode === 'onlyStar' || commits.length === 2 ? [] : ['list-12'] };
    };
    const create = s.tabs.create;
    s.tabs.create = async options => {
      const tab = await create(options);
      if (mode === 'menuError') s.snapshotPatch = { readError: 'menu_not_ready' };
      else tab.url = 'https://github.com/login?return_to=' + encodeURIComponent(s.source.url);
      return tab;
    };
    assert.equal((await s.prepare(repo)).snapshot.details.starred, false);
    const save = { type: 'github:save', requestId: 'req', collectionId: 'list-12' };
    const result = await s.send(save);
    assert.deepEqual(preparedAsFirst, [true]);
    if (mode === 'noForm' || mode === 'menuError') {
      assert.match(result.error, mode === 'noForm' ? /登录页/ : /列表菜单/);
      assert.equal(s.opened.length, 1);
      assert.equal(s.storage['baf_github_operation:5'], undefined);
    } else {
      assert.equal(s.opened.length, 0, result.error || mode);
      if (mode === 'denied' || mode === 'changed') {
        assert.equal(result.code, 'stale');
        assert.ok(!steps.includes('commit'));
      } else {
        assert.deepEqual(steps, ['inspect', 'prepare', 'recheck', 'commit', 'verify']);
        assert.equal(result.record.status, ['ok', 'lost'].includes(mode) ? 'saved' : 'pending');
        assert.equal(result.record.canRemove, mode === 'ok');
        assert.deepEqual(commits, ['add']);
        if (mode === 'ok') {
          // 结果面板仍绑定首次加入前的未 Star 快照，移出要按成功记录核实已 Star。
          const removed = await s.send({ type: 'github:remove', operationId: result.record.id });
          assert.equal(removed.record.status, 'removed');
          assert.deepEqual(preparedAsFirst, [true, false]);
          assert.deepEqual(commits, ['add', 'remove']);
          assert.equal(s.opened.length, 0);
        }
      }
    }
    assert.deepEqual(s.calls, []);
    assert.equal((await s.send(save)).code, 'stale');
  }
});

test('手动首读及追加、结果移出均无需后台仓库页，未受理的旧快照不能写入', async () => {
  const s = extension();
  await s.configure(true);
  const steps = withForm(s, 'fast');
  const initial = await s.prepare();
  assert.equal(initial.snapshot.item.id, '2');
  assert.equal(initial.snapshot.collections.length, 2);
  const save = { type: 'github:save', requestId: 'req', collectionId: 'list-12' };
  const added = await s.send(save);
  assert.equal(added.record.status, 'saved');
  assert.equal((await s.send(save)).code, 'stale');
  const removed = await s.send({ type: 'github:remove', operationId: added.record.id });
  assert.equal(removed.record.status, 'removed');
  assert.equal(s.opened.length, 0);
  assert.equal(steps.filter(v => v === 'commit').length, 2);
});

test('精确搜索不允许身份冲突或过期文档降级为可提交的面板', async () => {
  for (const mode of ['stale', 'cancel', 'account']) {
    const s = extension();
    await s.configure(true);
    s.form = async step => {
      assert.equal(step, 'inspect');
      if (mode === 'cancel') await s.send({ type: 'platform:cancel', requestId: 'req' });
      if (mode === 'account') s.actor = '9';
      if (mode === 'stale') return { stale: true };
      return { platform: 'github', complete: true, item: { id: '2', title: 'demo/project', kind: 'repository' },
        account: { id: '5', name: 'demo' }, details: { starred: true }, collections: [], membershipIds: [] };
    };
    assert.equal((await s.prepare()).ok, false, mode);
    assert.equal(s.opened.length, 0, mode);
    assert.equal(s.session['baf_platform_job:1'], undefined);
  }
});

test('面板确认后才走网页表单，待核对先落盘，追加和定向移出均不额外开页', async () => {
  const s = extension();
  await s.configure(true);
  const steps = withForm(s);
  await s.prepare();
  assert.deepEqual(steps, []);
  const request = { type: 'github:save', requestId: 'req', collectionId: 'list-12' };
  const saved = await s.send(request);
  assert.equal(saved.record.status, 'saved');
  assert.equal((await s.send(request)).code, 'stale');
  const removed = await s.send({ type: 'github:remove', operationId: saved.record.id });
  assert.equal(removed.record.status, 'removed');
  const cycle = ['prepare', 'recheck', 'commit', 'verify'];
  assert.deepEqual(steps, [...cycle, ...cycle]);
  assert.equal(s.opened.length, 1);
  assert.deepEqual(s.calls, []);
  assert.doesNotMatch(JSON.stringify([s.storage, s.session]), /local-only/);
});

test('落盘后其他设备改变归属或无法复核时，不用旧表单覆盖，也不换菜单提交', async () => {
  for (const mode of ['changed', 'offline']) {
    const s = extension();
    await s.configure(true);
    const steps = withForm(s);
    await s.prepare();
    const run = s.form;
    s.form = async (...args) => {
      const result = await run(...args);
      if (args[0] !== 'recheck') return result;
      if (mode === 'offline') throw new Error('offline');
      return { ...result, membershipIds: [] };
    };
    const result = await s.send({ type: 'github:save', requestId: 'req', collectionId: 'list-12' });
    assert.equal(result.code, 'stale', mode);
    assert.equal(s.storage['baf_github_operation:5'][0].status, 'closed');
    assert.equal(s.opened.length, 1);
    assert.deepEqual(steps, ['prepare', 'recheck', 'discard']);
  }
});

test('待核对落盘后核对来源时停用，不能提交表单或留下假待核对', async () => {
  const s = extension();
  await s.configure(true);
  const steps = withForm(s);
  await s.prepare();
  s.checkingSource = async () => {
    if (s.storage['baf_github_operation:5']?.[0].status === 'pending') await s.configure(false);
  };
  const result = await s.send({ type: 'github:save', requestId: 'req', collectionId: 'list-12' });
  assert.equal(s.storage['platform:github'], false);
  assert.equal(steps.includes('commit'), false);
  assert.equal(result.code, 'stale');
  assert.equal(s.storage['baf_github_operation:5'][0].status, 'closed');
  assert.equal(s.opened.length, 1);
});

test('结果面板移出遇到目标列表改名，失效的历史移出权一并收回', async () => {
  for (const stage of ['prepare', 'recheck']) {
    const s = extension();
    await s.configure(true);
    const steps = withForm(s);
    await s.prepare();
    const saved = await s.send({ type: 'github:save', requestId: 'req', collectionId: 'list-12' });
    const run = s.form;
    s.form = async (...args) => {
      const response = structuredClone(await run(...args));
      if (args[0] === stage) (response.fresh || response).collections[1].title = '改过的名称';
      return response;
    };
    const result = await s.send({ type: 'github:remove', operationId: saved.record.id });
    assert.equal(result.code, 'stale');
    assert.equal(s.storage['baf_github_operation:5'][0].canRemove, false);
    assert.equal(steps.filter(step => step === 'commit').length, 1);
    assert.equal(s.storage['baf_github_operation:5'][0].status, 'saved');
  }
});

test('表单已经保存但回执异常，立即只读核对，不授予移出权或学习偏好', async () => {
  for (const mode of ['lostAfterSave', 'bodyLost', 'emptyReceipt']) {
    const s = extension();
    await s.configure(true);
    const steps = withForm(s, mode);
    await s.prepare();
    let learned = false;
    s.ctx.BAF.githubAI.recommend = async () => ({ ok: true, suggestions: [{ id: 'list-12' }] });
    s.ctx.BAF.githubAI.learn = async () => { learned = true; };
    assert.equal((await s.send({ type: 'github:recommend', requestId: 'req' })).ok, true);
    const save = { type: 'github:save', requestId: 'req', collectionId: 'list-12' };
    const result = await s.send(save);
    assert.equal(result.record.status, 'saved', mode);
    assert.equal(result.record.canRemove, false);
    assert.equal(learned, false);
    assert.equal((await s.send(save)).code, 'stale');
    assert.equal((await s.send({ type: 'github:remove', operationId: result.record.id })).code, 'stale');
    assert.deepEqual(steps, ['prepare', 'recheck', 'commit', 'verify']);
    assert.equal(s.opened.length, 1);
    assert.deepEqual(s.calls, []);
  }
});

test('定向移出已生效但回执丢失时按原归属确认移出，不重新提交', async () => {
  const s = extension();
  await s.configure(true);
  const steps = withForm(s, 'fast');
  await s.prepare();
  const added = await s.send({ type: 'github:save', requestId: 'req', collectionId: 'list-12' });
  const run = s.form;
  s.form = async (...args) => {
    const response = await run(...args);
    if (args[0] === 'commit') throw new Error('lost after removal');
    return response;
  };
  const remove = { type: 'github:remove', operationId: added.record.id };
  assert.equal((await s.send(remove)).record.status, 'removed');
  assert.equal((await s.send(remove)).code, 'stale');
  assert.deepEqual(steps.slice(4), ['prepare', 'recheck', 'commit', 'verify']);
  assert.equal(s.opened.length, 0);
});

test('表单写后仍是旧归属、其他归属丢失或证据冲突，保留待核对且不补写', async () => {
  for (const mode of ['lost', 'declined', 'missing', 'conflict']) {
    const s = extension();
    await s.configure(true);
    const steps = withForm(s, mode);
    await s.prepare();
    const request = { type: 'github:save', requestId: 'req', collectionId: 'list-12' };
    assert.equal((await s.send(request)).code, 'pending', mode);
    assert.equal(s.storage['baf_github_operation:5'][0].status, 'pending');
    assert.deepEqual(steps, ['prepare', 'recheck', 'commit', 'verify'], mode);
    assert.equal(s.opened.length, 1, '写后明确冲突不尝试切换路径');
    assert.equal((await s.send(request)).code, 'stale');
    await s.prepare();
    assert.equal((await s.send(request)).code, 'pending');
    assert.equal(steps.filter(step => step === 'commit').length, 1);
    assert.deepEqual(s.calls, []);
  }
});

test('表单明确未发送时撤回待核对，当前请求仍不能重放', async () => {
  const s = extension();
  await s.configure(true);
  const steps = withForm(s, 'expired');
  await s.prepare();
  const request = { type: 'github:save', requestId: 'req', collectionId: 'list-12' };
  assert.equal((await s.send(request)).code, 'stale');
  assert.equal(s.storage['baf_github_operation:5'][0].status, 'closed');
  assert.equal((await s.send(request)).code, 'stale');
  assert.deepEqual(steps, ['prepare', 'recheck', 'commit']);
});

test('端到端模拟授权、推荐、写前落盘、新文档核对、历史移出和防重', async () => {
  const s = extension();
  const options = { id: 'fake', url: 'chrome-extension://fake/src/pages/options.html' };
  const history = { id: 'fake', url: 'chrome-extension://fake/src/pages/manage.html#github-history' };
  s.storage.baf_settings = { baseUrl: 'https://ai.example.org/v1', apiKey: 'sample', model: 'sample' };
  s.ctx.BAF.ai = { async callModel(config, prompt) {
    s.calls.push('recommend');
    assert.match(prompt.user, /示例/);
    return { text: JSON.stringify({ summary: '测试', suggestions: [{ index: 1, reason: '同类' }] }) };
  } };
  await s.configure(true);
  assert.equal((await s.prepare()).snapshot.canRecommend, false);
  const consent = await s.send({ type: 'github:consent', accountId: '5', origin: 'https://ai.example.org',
    consent: true, learning: true }, options);
  assert.equal(consent.consent, true);
  assert.equal((await s.prepare()).snapshot.canRecommend, true);
  const recommendation = await s.send({ type: 'github:recommend', requestId: 'req' });
  assert.equal(recommendation.suggestions[0].id, '12');
  const request = { type: 'github:save', requestId: 'req', collectionId: '12' };
  const saved = await s.send(request);
  assert.equal(saved.record.status, 'saved');
  assert.equal((await s.send(request)).ok, false);
  const { records } = await s.send({ type: 'github:history', accountId: '5' }, history);
  assert.equal(records[0].id, saved.record.id);
  const result = await s.send({ type: 'github:remove', accountId: '5', operationId: records[0].id }, history);
  assert.equal(result.record.status, 'removed');
  assert.equal(s.version, 2);
  assert.equal(s.opened.length, 4);
  assert.deepEqual(s.calls, ['recommend', 'add', 'remove']);
  assert.deepEqual(s.progress, ['saving', 'verifying'].map(stage => ({
    id: 1, options: { documentId: 'source' },
    message: { type: 'github:saveProgress', requestId: 'req', repo: 'demo/project', accountId: '5', stage }
  })));
  assert.equal(s.opened.length, s.closed.length);
});
test('第三方平台只注册来源、入口和读取即可复用后台授权和分派', async () => {
  const s = extension();
  s.ctx.BAF.platforms.register({ id: 'other', origins: ['https://other.example'], capabilities: {},
    entryScripts: ['other.js'], readSnapshot: async () => ({ platform: 'other', complete: true,
      account: { id: '1', name: 'test' }, item: { kind: 'post', id: '7', title: '文章' },
      collections: [], membershipIds: [] }) });
  const options = { id: 'fake', url: 'chrome-extension://fake/src/pages/options.html' };
  await s.send({ type: 'platform:configure', platform: 'other', enabled: true }, options);
  const result = await s.send({ type: 'platform:prepare', requestId: 'test' }, { ...s.source, url: 'https://other.example/p/7' });
  assert.equal(result.snapshot.item.kind, 'post');
  assert.equal(s.opened.length, 0);
});


test('目录跨仓库、跨重启预览，先到原文档；预览阶段不能提交或推荐', async () => {
  let s = extension();
  await s.configure(true);
  await s.prepare();
  assert.equal(s.previews.length, 0);
  s = s.restart();
  s.duringRead = async () => {
    assert.deepEqual(s.previews, [{ id: 1, options: { documentId: 'source' }, message: {
      type: 'github:catalog', requestId: 'req', repo: 'demo/another', accountId: '5', at: 0,
      collections: [{ id: '12', title: '示例' }]
    } }]);
    for (const type of ['github:save', 'github:recommend']) {
      assert.equal((await s.send({ type, requestId: 'req', collectionId: '12' })).ok, false);
    }
  };
  const result = await s.prepare('demo/another');
  assert.equal(result.ok, true);
  assert.deepEqual(s.calls, []);
  assert.equal(s.opened.length, 1);
});

test('过期、换号和撤权不返回原目录，满七天按上次完整读取时间失效', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  s.actor = '8';
  await s.prepare();
  assert.equal(s.previews.length, 0);
  assert.ok(s.storage.baf_github_catalogs['8']);
  s.actor = '5';
  s.now += 7 * 86400000;
  await s.prepare();
  assert.equal(s.previews.length, 0);
  assert.equal(s.storage.baf_github_catalogs['8'], undefined);
  s.granted = false;
  s.permissions.onRemoved.fire({ permissions: ['scripting'] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.storage.baf_github_catalogs, undefined);
});

test('清除仅限设置页当前账号，清除前的在途读取不得重新写回目录', async () => {
  const s = extension();
  const settings = { id: 'fake', url: 'chrome-extension://fake/src/pages/options.html' };
  await s.configure(true);
  await s.prepare();
  s.actor = '6';
  await s.prepare();
  const msg = { type: 'github:clearCatalog', accountId: '6' };
  assert.equal((await s.send(msg)).ok, false);
  assert.equal((await s.send({ ...msg, accountId: '5' }, settings)).ok, false);
  s.duringRead = async () => { assert.equal((await s.send(msg, settings)).ok, true); };
  assert.equal((await s.prepare()).ok, true);
  assert.deepEqual(Object.keys(s.storage.baf_github_catalogs), ['5']);
  await s.configure(false);
  assert.equal(s.storage.baf_github_catalogs, undefined);
});

test('仓库标识不明、冲突和目标不符分别提示，不能继续预选或提交', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  for (const [readError, expected] of [
    ['repo_identity_missing', /缺少仓库标识/], ['repo_identity_conflict', /互相冲突/], ['repo_mismatch', /与所选仓库不一致/]
  ]) {
    s.snapshotPatch = { readError };
    const result = await s.prepare();
    assert.equal(result.ok, false);
    assert.match(result.error, expected);
    assert.equal(result.previewAccountId, null);
    assert.equal(s.session['baf_platform_job:1'], undefined);
  }
});

test('读取失败不覆盖目录，仅原账号仍可核实时允许保留目录并分类提示', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  s.now += 123;
  s.snapshotPatch = { readError: 'menu_not_ready' };
  const result = await s.prepare();
  assert.match(result.error, /菜单没有打开/);
  assert.equal(result.previewAccountId, '5');
  assert.equal(s.storage.baf_github_catalogs['5'].at, 0);
  assert.equal(s.session['baf_platform_job:1'], undefined);
  s.duringRead = () => { s.actor = '6'; };
  assert.ok(!(await s.prepare()).previewAccountId);
});

test('session 仅留可信写入快照和学习索引，排除仓库正文、密钥和模型原文', async () => {
  const s = extension();
  await s.configure(true);
  s.snapshotPatch = {
    details: { starred: true, readme: 'private-readme', about: 'private-about', apiKey: 'private-key' },
    collections: [{ id: '12', title: '示例', description: 'private-description' }]
  };
  assert.equal((await s.prepare()).ok, true);
  s.ctx.BAF.githubAI = {
    async recommend() {
      return { ok: true, category: '工具', suggestions: [{ id: '12', reason: 'private-reason' }],
        summary: 'private-summary', newTitle: { title: 'private-title' } };
    }
  };
  assert.equal((await s.send({ type: 'github:recommend', requestId: 'req' })).ok, true);
  assert.equal(s.accessLevel, 'TRUSTED_CONTEXTS');
  assert.deepEqual(Object.keys(s.session), ['baf_platform_job:1']);
  const saved = s.session['baf_platform_job:1'];
  assert.equal(saved.tabId, 1);
  assert.equal(saved.documentId, s.source.documentId);
  assert.equal(saved.url, s.source.url);
  assert.equal(saved.requestId, 'req');
  assert.deepEqual(saved.snapshot.details, { starred: true });
  assert.deepEqual(saved.recommendation, { category: '工具', suggestions: [{ id: '12' }] });
  assert.doesNotMatch(JSON.stringify(s.session), /private-/);
  assert.deepEqual(Object.keys(s.storage), ['platform:github', 'baf_github_catalogs']);
  assert.deepEqual(s.storage.baf_github_catalogs['5'], { at: s.now, collections: [{ id: '12', title: '示例' }] });
});

test('同文档久置超过五分钟仍保留原选择与提交权', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  s.now += 30 * 24 * 60 * 60 * 1000;
  const saved = await s.send({ type: 'github:save', requestId: 'req', collectionId: '12' });
  assert.equal(saved.record.status, 'saved');
  assert.deepEqual(s.calls, ['add']);
});

test('worker 重建后并发保存仅执行一次，再重建仍能按成功历史定向移出', async () => {
  let s = extension();
  await s.configure(true);
  await s.prepare();
  s = s.restart();
  const request = { type: 'github:save', requestId: 'req', collectionId: '12' };
  const results = await Promise.all(Array.from({ length: 6 }, () => s.send(request)));
  const successes = results.filter(result => result.ok);
  assert.equal(successes.length, 1);
  assert.deepEqual(s.calls, ['add']);
  const operationId = successes[0].record.id;
  assert.equal(s.session['baf_platform_job:1'].used, true);
  assert.equal(s.session['baf_platform_job:1'].operationId, operationId);
  s = s.restart();
  s.member = true;
  assert.equal((await s.send(request)).code, 'stale');
  assert.equal((await s.send({ type: 'github:remove', operationId: 'other' })).code, 'stale');
  const removed = await s.send({ type: 'github:remove', operationId });
  assert.equal(removed.record.status, 'removed');
  assert.deepEqual(s.calls, ['remove']);
});

test('消费凭据先落 session，写入结果丢失或后台中断后不能重放 save', async () => {
  let s = extension();
  await s.configure(true);
  await s.prepare();
  let started;
  const running = new Promise(resolve => { started = resolve; });
  s.ctx.BAF.githubOperations.run = async () => {
    assert.equal(s.session['baf_platform_job:1'].used, true);
    started();
    // 模拟 worker 在返回结果前终止，只保留浏览器 session。
    return new Promise(() => {});
  };
  const request = { type: 'github:save', requestId: 'req', collectionId: '12' };
  void s.send(request);
  await running;
  s = s.restart();
  s.ctx.BAF.githubOperations.run = () => assert.fail('已消费请求不得再次写入');
  assert.equal((await s.send(request)).code, 'stale');
});

test('恢复快照不会重发 AI，原推荐选择仍可提交并用于学习', async () => {
  let s = extension();
  await s.configure(true);
  await s.prepare();
  let recommendations = 0;
  s.ctx.BAF.githubAI.recommend = async () => {
    recommendations++;
    return { ok: true, category: '工具', suggestions: [{ id: '12' }] };
  };
  assert.equal((await s.send({ type: 'github:recommend', requestId: 'req' })).ok, true);
  assert.equal((await s.send({ type: 'github:recommend', requestId: 'req' })).ok, true);
  assert.equal(recommendations, 1);
  s = s.restart();
  s.ctx.BAF.githubAI.recommend = () => assert.fail('恢复不得重发 AI');
  let learned = false;
  s.ctx.BAF.githubAI.learn = async (snapshot, recommendation, id) => {
    assert.equal(snapshot.item.title, 'demo/project');
    assert.equal(recommendation.category, '工具');
    assert.equal(recommendation.suggestions[0].id, id);
    learned = true;
  };
  assert.equal((await s.send({ type: 'github:recommend', requestId: 'req' })).code, 'stale');
  assert.equal((await s.send({ type: 'github:save', requestId: 'req', collectionId: '12' })).ok, true);
  assert.equal(recommendations, 1);
  assert.equal(learned, true);
});

test('恢复后 tab、document、URL、requestId 和账号逐一核对', async () => {
  const save = { type: 'github:save', requestId: 'req', collectionId: '12' };
  for (const reason of ['tab', 'document', 'url', 'request', 'account-id', 'account-name']) {
    let s = extension();
    await s.configure(true);
    await s.prepare();
    s = s.restart();
    let from = s.source;
    let message = save;
    if (reason === 'tab') from = { ...from, tab: { ...from.tab, id: 9 } };
    if (reason === 'document') from = { ...from, documentId: 'new-document' };
    if (reason === 'url') from = { ...from, url: from.url + '&q=changed' };
    if (reason === 'request') message = { ...save, requestId: 'old-request' };
    if (reason === 'account-id') s.actor = '6';
    if (reason === 'account-name') s.login = 'other';
    assert.equal((await s.send(message, from)).code, 'stale', reason);
    assert.equal(s.calls.length, 0, reason);
    if (reason.startsWith('account-')) assert.equal(s.session['baf_platform_job:1'], undefined, reason);
  }
});

test('关闭面板、标签关闭、导航、停用与撤权都清理冷启动 session，重新启用不复活旧请求', async () => {
  for (const reason of ['cancel', 'close', 'navigate', 'disable', 'revoke']) {
    let s = extension();
    await s.configure(true);
    await s.prepare();
    s.session.unrelated = { keep: true };
    s = s.restart();
    if (reason === 'cancel') await s.send({ type: 'platform:cancel', requestId: 'req' });
    if (reason === 'close') s.tabs.onRemoved.fire(1);
    if (reason === 'navigate') s.tabs.onUpdated.fire(1, { status: 'loading' });
    if (reason === 'disable') await s.configure(false);
    if (reason === 'revoke') {
      s.granted = false;
      s.permissions.onRemoved.fire({ origins: ['https://github.com/*'] });
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(s.session['baf_platform_job:1'], undefined, reason);
    assert.deepEqual(s.session.unrelated, { keep: true }, reason);
    s.granted = true;
    await s.configure(true);
    s = s.restart();
    assert.equal((await s.send({ type: 'github:save', requestId: 'req', collectionId: '12' })).code, 'stale', reason);
  }
});

test('恢复读取与导航并发时，已清理的文档不能重新获得提交权', async () => {
  let s = extension();
  await s.configure(true);
  await s.prepare();
  s = s.restart();
  let reading;
  let resume;
  const entered = new Promise(resolve => { reading = resolve; });
  const paused = new Promise(resolve => { resume = resolve; });
  s.beforeSessionGet = async key => {
    if (key !== 'baf_platform_job:1') return;
    reading();
    await paused;
  };
  const pending = s.send({ type: 'github:save', requestId: 'req', collectionId: '12' });
  await entered;
  s.tabs.onUpdated.fire(1, { url: 'https://github.com/search?type=repositories&q=other' });
  resume();
  assert.equal((await pending).code, 'stale');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.session['baf_platform_job:1'], undefined);
  assert.deepEqual(s.calls, []);
});

test('新请求替代旧请求后，迟到的取消与 save 都不能使用旧凭据', async () => {
  let s = extension();
  await s.configure(true);
  await s.prepare();
  await s.send({ type: 'platform:prepare', repo: 'demo/project', login: 'demo', requestId: 'next' });
  s = s.restart();
  await s.send({ type: 'platform:cancel', requestId: 'req' });
  assert.equal(s.session['baf_platform_job:1'].requestId, 'next');
  assert.equal((await s.send({ type: 'github:save', requestId: 'req', collectionId: '12' })).code, 'stale');
  assert.equal((await s.send({ type: 'github:save', requestId: 'next', collectionId: '12' })).ok, true);
  assert.deepEqual(s.calls, ['add']);
});

test('恢复不替换原快照，原生写前 fresh 校验继续拒绝外部状态变化', async () => {
  const changes = [
    { details: { starred: false } },
    { collections: [{ id: '12', title: '已改名' }] },
    { membershipIds: ['12'] },
    { item: { id: '99', title: 'demo/project', kind: 'repository' } }
  ];
  for (const patch of changes) {
    let s = extension();
    await s.configure(true);
    await s.prepare();
    s = s.restart();
    s.snapshotPatch = patch;
    const response = await s.send({ type: 'github:save', requestId: 'req', collectionId: '12' });
    assert.equal(response.code, 'stale', JSON.stringify(patch));
    assert.deepEqual(s.calls, []);
    assert.equal(s.storage['baf_github_operation:5'], undefined);
  }
});

test('session 消费标记写入失败时不调用原生写入', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  s.beforeSessionSet = async () => { throw new Error('session unavailable'); };
  s.ctx.BAF.githubOperations.run = () => assert.fail('消费标记未落盘不得写入');
  assert.equal((await s.send({ type: 'github:save', requestId: 'req', collectionId: '12' })).ok, false);
  assert.deepEqual(s.calls, []);
});


test('写后补记操作号失败不覆盖已核实的结果，重启后不能再次写入', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  s.beforeSessionSet = async values => {
    if (values['baf_platform_job:1'].operationId) throw new Error('session full');
  };
  const request = { type: 'github:save', requestId: 'req', collectionId: '12' };
  const saved = await s.send(request);
  assert.equal(saved.record.status, 'saved');
  assert.equal(s.storage['baf_github_operation:5'].at(-1).id, saved.record.id);
  assert.equal(s.session['baf_platform_job:1'].used, true);
  assert.equal((await s.restart().send(request)).code, 'stale');
});

test('主动重新推荐和失败重试可显式发送，重复自动响应不重发 AI', async () => {
  const s = extension();
  await s.configure(true);
  await s.prepare();
  let calls = 0;
  let resume;
  s.ctx.BAF.githubAI.recommend = async () => {
    calls++;
    if (calls === 1) return { ok: false, code: 'failed', error: 'offline failure' };
    if (calls === 2) await new Promise(resolve => { resume = resolve; });
    return { ok: true, suggestions: [{ id: '12' }] };
  };
  const automatic = { type: 'github:recommend', requestId: 'req' };
  const explicit = { ...automatic, explicit: true };
  assert.equal((await s.send(automatic)).code, 'failed');
  assert.equal((await s.send(automatic)).code, 'stale');
  const retry = s.send(explicit);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await s.send(explicit)).code, 'stale');
  assert.equal(calls, 2);
  resume();
  assert.equal((await retry).ok, true);
  assert.equal((await s.send(automatic)).ok, true);
  assert.equal(calls, 2);
  assert.equal((await s.send(explicit)).ok, true);
  assert.equal(calls, 3);
  const restored = s.restart();
  restored.ctx.BAF.githubAI.recommend = () => assert.fail('恢复后缺少资料不得外发');
  const response = await restored.send(explicit);
  assert.equal(response.code, 'stale');
  assert.match(response.error, /重新读取仓库/);
});

test('session 或访问级别 API 不可用时其他后台入口正常，默认可信 session 可用', async () => {
  for (const options of [{ noSession: true }, { accessError: true }, { noAccessLevel: true }]) {
    const s = extension(options);
    const ping = await s.send({ type: 'baf:ping' }, { ...s.source, url: 'https://www.bilibili.com/video/BVfake' });
    assert.equal(ping.ok, true);
    s.ctx.BAF.platforms.register({ id: 'other', origins: ['https://other.example'], capabilities: {},
      entryScripts: ['other.js'], readSnapshot: async () => ({ platform: 'other', complete: true,
        account: { id: '1', name: 'test' }, item: { kind: 'post', id: '7', title: '文章' },
        collections: [], membershipIds: [] }) });
    const settings = { id: 'fake', url: 'chrome-extension://fake/src/pages/options.html' };
    assert.equal((await s.send({ type: 'platform:configure', platform: 'other', enabled: true }, settings)).ok, true);
    const result = await s.send({ type: 'platform:prepare', requestId: 'other' }, { ...s.source, url: 'https://other.example/p/7' });
    assert.equal(result.snapshot.item.kind, 'post');
    if (options.noAccessLevel) {
      assert.equal((await s.configure(true)).ok, true);
      assert.equal((await s.prepare()).ok, true);
      assert.equal(s.session['baf_platform_job:1'].snapshot.account.id, '5');
    } else {
      assert.equal((await s.configure(true)).ok, false);
      assert.equal((await s.send({ type: 'baf:ping' }, { ...s.source, url: 'https://www.bilibili.com/video/BVfake' })).ok, true);
    }
  }
});
