// GitHub 适配器离线模拟：标签、脚本注入和页面回读均为本地桩，不访问网络或真实账号。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/platforms/github/adapter.js', import.meta.url), 'utf8');
const REPO = 'octocat/hello-world';
const LOGIN = 'octocat';

function snapshot({ id = '5', login = LOGIN, repo = REPO, starred = false,
  collections = [{ id: '11', title: '下载工具' }], membershipIds = [] } = {}) {
  return {
    platform: 'github',
    account: { id, name: login },
    item: { id: '1296269', title: repo, kind: 'repository' },
    collections,
    membershipIds,
    complete: true,
    details: { starred, about: '', topics: [], language: '', readme: '' }
  };
}

function harness(options = {}) {
  let pollScheduled;
  const pollWaiting = new Promise(resolve => { pollScheduled = resolve; });
  const state = {
    source: {
      id: 'fake',
      url: options.sourceUrl ?? `https://github.com/${REPO}`,
      tab: { id: 1, windowId: 2 },
      frameId: 0,
      documentId: 'source'
    },
    account: options.account ?? '5',
    active: true,
    allowWrite: options.allowWrite !== false,
    tab: null,
    reloaded: false,
    documentId: null,
    documentSeq: 0,
    opened: [],
    removed: [],
    reads: [...(options.reads || [snapshot()])],
    injections: [],
    readDocuments: [],
    writeDocuments: [],
    writes: [],
    writesLive: [],
    delays: [],
    readArgs: [],
    reloads: 0,
    sourceCalls: 0,
    took: false,
    closed: false
  };
  const event = () => {
    const listeners = new Set();
    return {
      addListener: listener => listeners.add(listener),
      removeListener: listener => listeners.delete(listener),
      fire: (...args) => [...listeners].forEach(listener => listener(...args))
    };
  };
  const tabs = {
    onActivated: event(),
    onRemoved: event(),
    onUpdated: event(),
    async create(createOptions) {
      state.opened.push(createOptions);
      state.closed = false;
      state.documentId = null;
      state.tab = { id: 10, windowId: createOptions.windowId,
        url: options.pending ? 'about:blank' : createOptions.url,
        pendingUrl: options.pending ? createOptions.url : undefined,
        status: options.pending || options.loading ? 'loading' : 'complete', active: false };
      return state.tab;
    },
    async get() {
      if (state.closed) throw new Error('标签已关闭');
      return state.tab;
    },
    async reload() {
      state.reloads++;
      if (state.closed) throw new Error('标签已关闭');
      state.reloaded = !options.delayedReload;
      if (options.delayedReload) state.tab.status = 'loading';
    },
    async remove(id) {
      state.removed.push(id);
      state.closed = true;
    }
  };
  const scripting = {
    async executeScript({ target, files, func, args, injectImmediately }) {
      if (files) {
        if (state.closed) throw new Error('标签已关闭');
        if (!state.documentId || state.reloaded) {
          state.reloaded = false;
          state.documentId = 'doc-' + (++state.documentSeq);
        }
        state.injections.push({ documentId: state.documentId, status: state.tab.status, injectImmediately });
        return [{ documentId: state.documentId }];
      }
      if (target.tabId === 1) {
        if (func?.name === 'listFormStep') {
          assert.deepEqual([...target.documentIds], ['source']);
          return [{ result: await options.form?.(...args) }];
        }
        state.sourceCalls++;
        return [{ result: options.sourceOK === false ? null : state.account }];
      }
      if (state.took) return [{ result: false }];
      if (!args) return [{ result: target.documentIds[0] === state.documentId }];
      if (args[0]?.headerOnly) {
        assert.equal(injectImmediately, true);
        assert.equal(target.documentIds[0], state.documentId);
        state.readArgs.push(args[0]);
        return [{ result: options.header(state) }];
      }
      assert.equal(state.tab.status, 'complete');
      if (func?.name === 'writeInPage') {
        state.writesLive.push(args[0]);
        state.writeDocuments.push(target.documentIds[0]);
        if (options.onWrite) options.onWrite(state, tabs);
        if (options.writeFails) throw new Error('原生写入失败');
        return [{ result: { submitted: true, starWaitMs: options.starWaitMs } }];
      }
      state.readDocuments.push(target.documentIds[0]);
      state.readArgs.push(args[0]);
      const next = state.reads.shift();
      if (!next) throw new Error('测试没有准备下一次页面回读');
      return [{ result: options.onRead ? options.onRead(next, state) : next }];
    }
  };
  const chrome = { tabs, scripting };
  const registered = [];
  const context = vm.createContext({
    chrome,
    BAF: { platforms: { register: adapter => registered.push(adapter) } },
    URL,
    AbortController,
    setTimeout(callback, ms) {
      if (options.captureDelay) {
        state.delays.push(ms);
        return setTimeout(callback, 0);
      }
      if (ms === 200 && options.holdPoll) {
        pollScheduled();
        return 'held-tab-poll';
      }
      return setTimeout(callback, ms);
    },
    clearTimeout,
    console
  });
  context.globalThis = context;
  vm.runInContext(source, context);

  const readers = new Set();
  const abort = new AbortController();
  state.adapter = registered[0];
  state.readers = readers;
  state.signal = abort.signal;
  state.abort = () => abort.abort();
  state.activateTab = () => tabs.onActivated.fire({ tabId: 10 });
  state.pollWaiting = pollWaiting;
  state.commitTab = () => {
    state.tab.url = state.tab.pendingUrl;
    delete state.tab.pendingUrl;
    tabs.onUpdated.fire(10, { url: state.tab.url });
  };
  state.finishLoad = () => {
    state.tab.status = 'complete';
    tabs.onUpdated.fire(10, { status: 'complete' });
  };
  state.commitReload = () => {
    state.reloaded = true;
    state.finishLoad();
  };
  state.context = () => ({
    sender: state.source,
    message: { repo: REPO, login: LOGIN },
    readers,
    active: () => state.active,
    signal: abort.signal,
    ensureEnabled: async () => state.allowWrite
  });
  return state;
}

async function mutate(instance, before, action, beforeWrite) {
  return instance.adapter.mutate(instance.context(), before, action, beforeWrite);
}

test('GitHub 来源读取使用独立隐藏标签并核对来源账号', async () => {
  const h = harness();
  assert.deepEqual([...h.adapter.entryScripts], ['src/ui/motion.js', 'src/ui/snapshot-panel.js',
    'src/platforms/github/panel.js', 'src/platforms/github/details.js', 'src/platforms/github/list-form.js',
    'src/platforms/github/entry.js']);
  assert.equal(h.adapter.capabilities.readOnly, undefined);
  assert.equal(h.adapter.capabilities.remove, true);
  const result = await h.adapter.readSnapshot(h.context());
  assert.deepEqual(JSON.parse(JSON.stringify(result.collections)), [{ id: '11', title: '下载工具' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.opened)), [
    { url: `https://github.com/${REPO}`, active: false, windowId: 2 }
  ]);
  assert.equal(h.sourceCalls, 2);
  assert.deepEqual(h.removed, [10]);
  assert.equal(h.readers.size, 0);
});

test('首次 Star 已等过的时间抵扣保存缓冲，仍在新文档回读且不重复收集 README', async () => {
  for (const [starWaitMs, expectedDelay] of [[350, [450]], [1100, []], [undefined, [800]]]) {
    const h = harness({ captureDelay: true, starWaitMs,
      reads: [snapshot({ starred: false }), snapshot({ starred: true, membershipIds: ['11'] })] });
    const stages = [];
    const context = { ...h.context(), report: stage => stages.push(stage) };
    await h.adapter.mutate(context, snapshot({ starred: false }), { type: 'add', id: '11' }, async () => {});
    assert.deepEqual(h.delays, expectedDelay);
    assert.deepEqual(h.readDocuments, ['doc-1', 'doc-2']);
    assert.equal(h.writesLive.length, 1);
    assert.equal(h.reloads, 1);
    assert.deepEqual(h.readArgs.map(arg => arg.stateOnly), [true, true]);
    assert.deepEqual(stages, ['saving', 'verifying']);
  }
});

test('仅地址提交时不注入，加载完成事件立即唤醒读取', async () => {
  const h = harness({ pending: true, holdPoll: true });
  const reading = h.adapter.readSnapshot(h.context());
  await h.pollWaiting;
  assert.equal(h.injections.length, 0);
  h.commitTab();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.injections.length, 0);
  h.finishLoad();
  assert.equal((await reading).complete, true);
  assert.deepEqual(h.injections, [{ documentId: 'doc-1', status: 'complete', injectImmediately: true }]);
});

test('扩展页来源不注入原页，使用消息里的仓库和登录名读取', async () => {
  const h = harness({ sourceUrl: 'chrome-extension://fake/src/pages/history.html' });
  h.source.tab = { id: 5, windowId: 3 };
  const result = await h.adapter.readSnapshot(h.context());
  assert.equal(result.item.title, REPO);
  assert.equal(h.sourceCalls, 0);
  assert.equal(h.opened[0].windowId, 3);
  assert.deepEqual(h.removed, [10]);
});

test('加入列表：核对同账号、仓库、Star 和全部归属后持久化，再写入并回读新文档', async () => {
  const h = harness({ reads: [snapshot(), snapshot({ membershipIds: ['11'] })] });
  const order = [];
  const before = snapshot();
  const result = await mutate(h, before, { type: 'add', id: '11' }, async () => {
    order.push('persist');
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result.membershipIds)), ['11']);
  assert.deepEqual(order, ['persist']);
  assert.equal(h.writesLive.length, 1);
  const request = h.writesLive[0];
  assert.deepEqual(JSON.parse(JSON.stringify(request.action)), { type: 'add', id: '11' });
  assert.deepEqual(JSON.parse(JSON.stringify(request.expected.membershipIds)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(request.expected.collections)), [{ id: '11', title: '下载工具' }]);
  assert.equal(request.expected.itemId, '1296269');
  assert.equal(request.expected.starred, false);
  assert.equal(h.reloads, 1);
  assert.deepEqual(h.readDocuments, ['doc-1', 'doc-2']);
  assert.deepEqual(h.writeDocuments, ['doc-1']);
  assert.ok(h.injections.every(input => input.status === 'complete'));
  assert.equal(h.reads.length, 0);
  assert.deepEqual(h.removed, [10]);
});

test('快照不一致时按 stale 拒绝，不保存也不写入', async () => {
  const h = harness({ reads: [snapshot({ membershipIds: ['22'] })] });
  let persisted = false;
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => { persisted = true; }),
    error => error.code === 'stale'
  );
  assert.equal(persisted, false);
  assert.equal(h.writesLive.length, 0);
  assert.equal(h.reloads, 0);
  assert.deepEqual(h.removed, [10]);
});

test('首次 Star 缺少表单时回退，新建列表和独立历史页仍走原生菜单', async () => {
  const collections = [{ id: 'list-11', title: '工具' }];
  for (const kind of ['first', 'create', 'history']) {
    const before = snapshot({ collections, starred: kind !== 'first',
      membershipIds: kind === 'history' ? ['list-11'] : [] });
    const after = snapshot({ collections, starred: true, membershipIds: kind === 'history' ? [] : ['list-11'] });
    const steps = [];
    const h = harness({ captureDelay: true, reads: [before, after],
      sourceUrl: kind === 'history' ? 'chrome-extension://fake/src/pages/manage.html#github-history' : undefined,
      form: async step => { steps.push(step); } });
    if (kind === 'history') h.source.tab.id = 5;
    const action = kind === 'create' ? { type: 'create', title: '新列表', isPrivate: true }
      : { type: kind === 'history' ? 'remove' : 'add', id: 'list-11' };
    await mutate(h, before, action, async () => {});
    assert.deepEqual(steps, kind === 'first' ? ['prepare'] : [], kind);
    assert.equal(h.writesLive.length, 1);
    assert.equal(h.reloads, 1);
  }
});

test('只补仓库信息：追加和结果面板移出复用本轮列表，写前写后各用新文档，不点菜单', async () => {
  const collections = [{ id: 'list-11', title: '原分类' }, { id: 'list-12', title: '目标' }];
  const original = snapshot({ starred: true, collections, membershipIds: ['list-11'] });
  for (const type of ['add', 'remove']) {
    const remove = type === 'remove';
    const before = remove ? { ...original, membershipIds: ['list-11', 'list-12'] } : original;
    const finalIds = remove ? ['list-11'] : ['list-11', 'list-12'];
    const partial = membershipIds => ({ needsHeader: true, collections, membershipIds });
    const stages = [];
    const h = harness({ loading: true, header: state => {
      stages.push(state.documentId);
      return { account: before.account, item: before.item, details: { starred: true } };
    }, form: async (step, payload) => {
      stages.push(step);
      if (step === 'prepare') return { ticket: 'once', fresh: partial(before.membershipIds) };
      if (step === 'recheck') return before;
      if (step === 'commit') {
        assert.deepEqual({ ...payload.header }, { accountId: '5', itemId: original.item.id, starred: true });
        return { submitted: true };
      }
      if (step === 'verify') return partial(finalIds);
    } });
    let validations = 0;
    const check = remove ? fresh => { assert.deepEqual([...fresh.membershipIds], before.membershipIds); validations++; } : undefined;
    const result = await h.adapter.mutate({ ...h.context(), panelSnapshot: original }, remove ? null : before,
      { type, id: 'list-12' }, async () => { stages.push('persist'); }, check);
    assert.equal(validations, remove ? 2 : 0);
    assert.deepEqual(stages, ['prepare', 'doc-1', 'persist', 'recheck', 'commit', 'verify', 'doc-2']);
    assert.deepEqual([...result.membershipIds], finalIds);
    assert.equal(result.complete, true);
    assert.equal(h.readArgs.every(x => x.headerOnly && x.itemId === before.item.id && x.accountId === '5'), true);
    assert.deepEqual(h.injections.map(x => x.status), ['loading', 'loading']);
    assert.equal(h.writesLive.length + h.reloads + h.readers.size, 0);
    assert.equal(h.removed.length, 2);
  }
});

test('只补仓库信息失败时不接受旧证据，不补写也不关闭被接管的标签', async () => {
  const collections = [{ id: 'list-11', title: '目标' }];
  const before = snapshot({ starred: true, collections });
  const partial = { needsHeader: true, collections, membershipIds: [] };
  for (const mode of ['account', 'repo', 'star', 'taken', 'replaced', 'aborted', 'revoked', 'after']) {
    const steps = [];
    const h = harness({ header: state => {
      if (mode === 'taken') state.activateTab();
      if (mode === 'replaced') state.documentId = 'another-document';
      if (mode === 'aborted') state.abort();
      if (mode === 'revoked') state.allowWrite = false;
      return { account: { ...before.account, id: mode === 'account' ? '6' : '5' },
        item: { ...before.item, id: mode === 'repo' ? '55' : before.item.id },
        details: { starred: !['star', 'after'].includes(mode) } };
    }, form: async step => {
      steps.push(step);
      if (step === 'prepare') return { ticket: 'once', fresh: mode === 'after' ? before : partial };
      if (step === 'recheck') return before;
      if (step === 'commit') return { submitted: true };
      if (step === 'verify') return { ...partial, membershipIds: ['list-11'] };
    } });
    await assert.rejects(mutate(h, before, { type: 'add', id: 'list-11' }, async () => { steps.push('persist'); }));
    assert.equal(h.opened.length, 1, mode);
    assert.equal(h.writesLive.length + h.reloads + h.readers.size, 0, mode);
    assert.equal(steps.filter(x => x === 'commit').length, mode === 'after' ? 1 : 0, mode);
    if (mode !== 'after') assert.deepEqual(steps, ['prepare', 'discard'], mode);
    if (mode === 'taken' || mode === 'replaced') assert.equal(h.removed.length, 0);
  }
});

test('落盘后只有复查缺少 Star 证据时，必须由全新仓库文档补齐才能提交', async () => {
  const collections = [{ id: 'list-11', title: '目标' }];
  const before = snapshot({ starred: true, collections });
  for (const starred of [false, true]) {
    const steps = [];
    const h = harness({ header: () => {
      steps.push('header');
      return { account: before.account, item: before.item, details: { starred } };
    }, form: async (step, payload) => {
      steps.push(step);
      if (step === 'prepare') return { ticket: 'once', fresh: before };
      if (step === 'recheck') return { needsHeader: true, collections, membershipIds: [] };
      if (step === 'commit') {
        assert.deepEqual({ ...payload.header }, { accountId: '5', itemId: before.item.id, starred: true });
        return { submitted: true };
      }
      if (step === 'verify') return { ...before, membershipIds: ['list-11'] };
    } });
    const writing = mutate(h, before, { type: 'add', id: 'list-11' }, async () => { steps.push('persist'); });
    if (starred) assert.deepEqual([...(await writing).membershipIds], ['list-11']);
    else await assert.rejects(writing, e => e.code === 'not_submitted');
    assert.deepEqual(steps, ['prepare', 'persist', 'recheck', 'header', ...(starred ? ['commit', 'verify'] : ['discard'])]);
    assert.equal(h.writesLive.length, 0);
  }
});

test('表单不可用只在写前回到自有页；写后核验不可用仅补读一次', async () => {
  const collections = [{ id: 'list-11', title: '工具' }];
  const before = snapshot({ collections, starred: true });
  const after = snapshot({ collections, starred: true, membershipIds: ['list-11'] });
  for (const mode of ['noForm', 'readError', 'noVerify']) {
    const steps = [];
    const h = harness({ captureDelay: true, reads: mode === 'noVerify' ? [after] : [before, after],
      form: async step => {
        steps.push(step);
        if (mode === 'readError') throw new Error('unavailable');
        if (mode === 'noForm') return null;
        if (step === 'prepare') return { ticket: 'once', fresh: before };
        if (step === 'recheck') return before;
        if (step === 'commit') return { submitted: true };
        return null;
      } });
    let persisted = 0;
    const result = await mutate(h, before, { type: 'add', id: 'list-11' }, async () => { persisted++; });
    assert.equal(persisted, 1);
    assert.deepEqual([...result.membershipIds], after.membershipIds);
    assert.equal(h.opened.length, 1);
    assert.equal(h.writesLive.length, mode === 'noVerify' ? 0 : 1);
    assert.deepEqual(steps, mode === 'noVerify' ? ['prepare', 'recheck', 'commit', 'verify'] : ['prepare']);
  }
});

test('表单准备后若目录、账号或权限变化，不提交也不换路径', async () => {
  const before = snapshot({ starred: true, collections: [{ id: 'list-11', title: '工具' }] });
  for (const mode of ['changed', 'joinedAfterPersist', 'starLost', 'account', 'revoked', 'cancel', 'stale']) {
    const steps = [];
    const h = harness({ form: async step => {
      steps.push(step);
      if (mode === 'stale') return { stale: true };
      if (mode === 'cancel') h.abort();
      if (step === 'recheck') {
        if (mode === 'joinedAfterPersist') return { ...before, membershipIds: ['list-11'] };
        if (mode === 'starLost') return { ...before, details: { starred: false } };
        return before;
      }
      return { ticket: 'once', fresh: mode === 'changed' ? { ...before, membershipIds: ['list-11'] } : before };
    } });
    await assert.rejects(mutate(h, before, { type: 'add', id: 'list-11' }, async () => {
      steps.push('persist');
      if (mode === 'account') h.account = '9';
      if (mode === 'revoked') h.allowWrite = false;
    }), e => ['stale', 'not_submitted', 'aborted'].includes(e.code));
    assert.equal(h.opened.length, 0);
    assert.equal(steps.includes('commit'), false);
    if (mode !== 'stale') assert.equal(steps.at(-1), 'discard');
    if (mode === 'joinedAfterPersist' || mode === 'starLost') {
      assert.deepEqual(steps, ['prepare', 'persist', 'recheck', 'discard']);
      assert.equal(h.writesLive.length, 0);
    }
  }
});

test('来源账号与读取时不一致时拒绝写入', async () => {
  const h = harness({ account: '9' });
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => {}),
    error => error.code === 'stale'
  );
  assert.equal(h.opened.length, 0);
  assert.equal(h.writesLive.length, 0);
});


test('旧快照仓库路径不符或仓库编号无效时不开临时页', async () => {
  const h = harness();
  const missingId = snapshot();
  missingId.item.id = 'unknown';
  for (const before of [snapshot({ repo: 'octocat/other' }), missingId]) {
    await assert.rejects(mutate(h, before, { type: 'add', id: '11' }, async () => {}),
      error => error.code === 'bad_input');
  }
  assert.equal(h.opened.length, 0);
});
test('beforeWrite 失败时不执行原生写入', async () => {
  const h = harness();
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => { throw new Error('记录保存失败'); }),
    /记录保存失败/
  );
  assert.equal(h.writesLive.length, 0);
  assert.deepEqual(h.removed, [10]);
});

test('落盘后来源失效时报告未提交，不点击原生写入', async () => {
  const h = harness();
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => { h.active = false; }),
    error => error.code === 'not_submitted'
  );
  assert.equal(h.writesLive.length, 0);
  assert.equal(h.reloads, 0);
  assert.deepEqual(h.removed, [10]);
});

test('落盘后后台启用权限失效时报告未提交', async () => {
  const h = harness();
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => { h.allowWrite = false; }),
    error => error.code === 'not_submitted'
  );
  assert.equal(h.writesLive.length, 0);
  assert.equal(h.reloads, 0);
  assert.deepEqual(h.removed, [10]);
});

test('落盘后临时页被接管时报告未提交且不关页', async () => {
  const h = harness();
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => {
      h.activateTab();
    }),
    error => error.code === 'not_submitted'
  );
  assert.equal(h.writesLive.length, 0);
  assert.equal(h.reloads, 0);
  assert.deepEqual(h.removed, []);
});

test('原生提交后来源关闭仍独立回读', async () => {
  const h = harness({ reads: [snapshot(), snapshot({ membershipIds: ['11'] })],
    onWrite: state => { state.active = false; state.allowWrite = false; } });
  const result = await mutate(h, snapshot(), { type: 'add', id: '11' }, async () => {});
  assert.deepEqual(JSON.parse(JSON.stringify(result.membershipIds)), ['11']);
  assert.equal(h.writesLive.length, 1);
  assert.equal(h.reloads, 1);
  assert.deepEqual(h.removed, [10]);
});

test('回读前临时页被接管时不关页并抛出不确定结果', async () => {
  const h = harness({ onWrite: (state, tabs) => {
    state.took = true;
    tabs.onActivated.fire({ tabId: 10 });
  } });
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => {}),
    error => error.code === 'uncertain'
  );
  assert.equal(h.writesLive.length, 1);
  assert.equal(h.reloads, 0);
  assert.deepEqual(h.removed, []);
  assert.equal(h.readers.size, 0);
});

test('回读出现其他账号时按不确定处理，不返回被替换的快照', async () => {
  const h = harness({ reads: [snapshot(), snapshot({ id: '9', membershipIds: ['11'] })] });
  await assert.rejects(
    mutate(h, snapshot(), { type: 'add', id: '11' }, async () => {}),
    error => error.code === 'uncertain'
  );
  assert.equal(h.reloads, 1);
  assert.deepEqual(h.removed, [10]);
});

test('常规移出仍接受旧快照，比较 fresh 后才提交', async () => {
  const before = snapshot({ starred: true, membershipIds: ['11'] });
  const h = harness({ reads: [before, snapshot({ starred: true })] });
  const result = await mutate(h, before, { type: 'remove', id: '11' }, async () => {});
  assert.deepEqual([...result.membershipIds], []);
  assert.equal(h.opened.length, 1);
  assert.deepEqual(h.writeDocuments, ['doc-1']);
});
test('历史移出只开一个标签，校验与写入共用原文档，回读跳过旧文档', async () => {
  const h = harness({ sourceUrl: 'chrome-extension://fake/src/pages/history.html', delayedReload: true, holdPoll: true,
    reads: [snapshot({ starred: true, membershipIds: ['11'] }), snapshot({ starred: true })] });
  h.source.tab = { id: 5, windowId: 3 };
  const order = [];
  const writing = h.adapter.mutate(h.context(), null, { type: 'remove', id: '11' }, async () => {
    assert.equal(h.writesLive.length, 0);
    order.push('persist');
  }, fresh => {
    assert.deepEqual([...fresh.membershipIds], ['11']);
    order.push('validate');
  });
  await h.pollWaiting;
  assert.deepEqual(h.readDocuments, ['doc-1']);
  assert.deepEqual(h.injections.map(input => input.documentId), ['doc-1']);
  h.commitReload();
  const result = await writing;
  assert.deepEqual([...result.membershipIds], []);
  assert.equal(h.sourceCalls, 0);
  assert.equal(h.opened.length, 1);
  assert.equal(h.opened[0].windowId, 3);
  assert.deepEqual(order, ['validate', 'persist']);
  assert.deepEqual(h.writeDocuments, ['doc-1']);
  assert.deepEqual(h.readDocuments, ['doc-1', 'doc-2']);
  assert.equal(h.reloads, 1);
  assert.deepEqual(h.removed, [10]);
});

test('历史凭据校验拒绝时不开第二个标签，不落盘也不提交', async () => {
  const h = harness({ reads: [snapshot({ starred: true, membershipIds: ['11'] })] });
  await assert.rejects(h.adapter.mutate(h.context(), null, { type: 'remove', id: '11' }, async () => {
    assert.fail('凭据不符时不得落盘');
  }, () => { throw new Error('凭据不符'); }), /凭据不符/);
  assert.equal(h.opened.length, 1);
  assert.equal(h.writesLive.length, 0);
  assert.equal(h.reloads, 0);
});

test('缺少后台启用检查时拒绝写入', async () => {
  const h = harness();
  await assert.rejects(
    h.adapter.mutate({ ...h.context(), ensureEnabled: undefined }, snapshot(),
      { type: 'add', id: '11' }, async () => {}),
    error => error.code === 'bad_input'
  );
  assert.equal(h.opened.length, 0);
  assert.equal(h.writesLive.length, 0);
});
