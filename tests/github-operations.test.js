// GitHub 写入受理的离线用例：不连接浏览器、GitHub 或 AI，适配器由测试替身提供。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sources = ['core/platforms', 'background/github-operations'].map(name =>
  readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8'));

const REPO = 'octocat/hello-world';
const LOGIN = 'octocat';
const KEY = 'baf_github_operation:1';
const TOOL = { id: 'list-1', title: '工具' };

function snapshot({ starred = false, collections = [TOOL], membershipIds = [], account = '1',
  itemId = '42', login = LOGIN, repo = REPO } = {}) {
  return { platform: 'github', complete: true, account: { id: account, name: login },
    item: { id: itemId, title: repo, kind: 'repository' }, collections, membershipIds,
    details: { starred } };
}

function setup() {
  const state = { storage: {}, reads: [], mutations: [], sourceOpen: true, allowWrite: true,
    after: null, writeAfter: null, failAfterCommit: false, rejectAfterCommit: false, failStore: false,
    touch: null, stall: null, activeAfterWrite: null, writes: 0 };
  const local = {
    async get(key) { return { [key]: structuredClone(state.storage[key]) }; },
    async set(values) {
      if (state.failStore) throw new Error('storage');
      const stall = state.stall;
      if (stall) {
        state.stall = null;
        await stall();
      }
      Object.assign(state.storage, structuredClone(values));
    }
  };
  const ctx = vm.createContext({ chrome: { storage: { local } }, URL, AbortController });
  sources.forEach(source => vm.runInContext(source, ctx));
  ctx.BAF.platforms.register({
    id: 'github', origins: ['https://github.com'], capabilities: {},
    async readSnapshot(context) {
      state.reads.push(structuredClone(context.message));
      return state.after;
    },
    async mutate(context, before, action, beforeWrite, validateFresh) {
      const mutation = { action: structuredClone(action), message: structuredClone(context.message) };
      state.mutations.push(mutation);
      if (validateFresh) {
        assert.equal(before, null);
        mutation.historyRead = structuredClone(context.message);
        validateFresh(state.after);
      }
      await beforeWrite();
      // 记录必须在第一次原生写入之前就已落盘。
      state.mutations.at(-1).pendingAtWrite = structuredClone(state.storage[KEY] || []);
      state.writes += 1;
      if (state.touch) state.touch();
      state.activeAfterWrite = context.active();
      if (state.rejectAfterCommit) {
        const error = new Error('server rejected');
        error.code = 'rejected';
        throw error;
      }
      if (state.failAfterCommit) throw new Error('page_changed');
      return state.writeAfter || state.after;
    }
  });
  // 来源页自报的仓库和账号故意写成别的值，后台必须只按快照和历史推导。
  const context = () => {
    const controller = new AbortController();
    return { sender: { tab: { id: 9 } }, message: { requestId: 'r', repo: 'other/repo', login: 'someone' },
      active: () => state.sourceOpen, ensureEnabled: async () => state.allowWrite,
      readers: new Set(), signal: controller.signal };
  };
  return { state, context, operations: ctx.BAF.githubOperations };
}

test('新增先落盘待核对记录，回读只多出目标列表才报成功', async () => {
  const s = setup();
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const before = snapshot({ starred: false, membershipIds: [] });
  s.state.touch = () => { s.state.sourceOpen = false; };
  const result = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(result.ok, true);
  assert.equal(result.record.status, 'saved');
  assert.equal(result.record.repo, REPO);
  assert.equal(result.record.title, '工具');
  assert.equal(result.record.collectionId, 'list-1');
  assert.equal(result.record.canRemove, true);
  assert.equal(result.record.isPrivate, false);
  const [mutation] = s.state.mutations;
  assert.deepEqual(mutation.message, { repo: REPO, login: LOGIN });
  assert.equal(mutation.pendingAtWrite.length, 1);
  assert.equal(mutation.pendingAtWrite[0].status, 'pending');
  // 来源页在写入后关闭，不取消这次已提交操作的回读。
  assert.equal(s.state.activeAfterWrite, true);
  const records = structuredClone(await s.operations.list('1'));
  assert.deepEqual(Object.keys(records[0]).sort(),
    ['at', 'canRemove', 'collectionId', 'id', 'isPrivate', 'repo', 'status', 'title']);
  assert.deepEqual(structuredClone(await s.operations.list('2')), []);
});

test('回读出现意外归属只记待核对，待核对按稳定仓库编号互斥', async () => {
  const s = setup();
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1', 'list-2'],
    collections: [TOOL, { id: 'list-2', title: '剪辑' }] });
  const before = snapshot({ starred: true });
  const first = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(first.ok, false);
  assert.equal(first.code, 'pending');
  assert.equal(first.record.status, 'pending');
  const stored = structuredClone(s.state.storage[KEY]);
  assert.equal(stored[0].status, 'pending');
  assert.equal(stored[0].canRemove, false);
  const second = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(second.code, 'pending');
  // 仓库路径变了但稳定编号相同，仍然算同一个仓库，不能再写。
  const renamed = snapshot({ starred: true, repo: 'octocat/Hello-World' });
  const third = structuredClone(await s.operations.run(s.context(), renamed, { type: 'add', id: 'list-1' }));
  assert.equal(third.code, 'pending');
  assert.equal(s.state.mutations.length, 1);
});

test('新建只认唯一新增编号和预期名称，记录可见性选择', async () => {
  const s = setup();
  const before = snapshot({ starred: true });
  s.state.after = snapshot({ starred: true, membershipIds: ['list-9'],
    collections: [TOOL, { id: 'list-9', title: '下载' }] });
  let catalog;
  const context = { ...s.context(), rememberCatalog: fresh => { catalog = fresh.collections; } };
  const created = structuredClone(await s.operations.run(context, before,
    { type: 'create', title: '下载', isPrivate: false }));
  assert.equal(created.ok, true);
  assert.deepEqual(catalog, s.state.after.collections);
  assert.equal(created.record.status, 'saved');
  assert.equal(created.record.collectionId, 'list-9');
  assert.equal(created.record.title, '下载');
  assert.equal(created.record.isPrivate, false);

  const unchanged = setup();
  unchanged.state.after = snapshot({ starred: true });
  const pending = structuredClone(await unchanged.operations.run(unchanged.context(),
    snapshot({ starred: true }), { type: 'create', title: '下载', isPrivate: true }));
  assert.equal(pending.ok, false);
  assert.equal(pending.code, 'pending');
  assert.equal(pending.record.isPrivate, true);
  assert.equal(structuredClone(unchanged.state.storage[KEY])[0].status, 'pending');

  const renamed = setup();
  renamed.state.after = snapshot({ starred: true, membershipIds: ['list-9'],
    collections: [TOOL, { id: 'list-9', title: '另一个名字' }] });
  const mismatch = structuredClone(await renamed.operations.run(renamed.context(),
    snapshot({ starred: true }), { type: 'create', title: '下载', isPrivate: false }));
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'pending');
});

test('写前落盘失败不执行写入，中断保留待核对，只有明确拒绝才记失败', async () => {
  const s = setup();
  const before = snapshot({ starred: true });
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  s.state.failStore = true;
  const notStarted = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(notStarted.ok, false);
  assert.equal(notStarted.error, '这次操作没能开始，请重新读取后再试。');
  assert.equal(s.state.storage[KEY], undefined);

  s.state.failStore = false;
  s.state.failAfterCommit = true;
  const lost = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(lost.ok, false);
  assert.equal(lost.code, 'pending');
  assert.equal(lost.record.status, 'pending');
  assert.equal(structuredClone(s.state.storage[KEY])[0].status, 'pending');

  const refused = setup();
  refused.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  refused.state.rejectAfterCommit = true;
  const rejected = structuredClone(await refused.operations.run(refused.context(), before,
    { type: 'add', id: 'list-1' }));
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'failed');
  assert.equal(rejected.record.status, 'failed');
  assert.equal(rejected.record.canRemove, false);
});

test('落盘期间停用后不再触碰原生操作，并撤回未提交记录', async () => {
  const s = setup();
  const before = snapshot({ starred: true });
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  s.state.stall = async () => { s.state.allowWrite = false; };
  const result = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale');
  assert.equal(s.state.writes, 0);
  assert.equal(structuredClone(s.state.storage[KEY])[0].status, 'closed');

  // 移出同样要在落盘后复核；未提交就还原原来的成功记录。
  const restore = setup();
  restore.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const saved = structuredClone(await restore.operations.run(restore.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' }));
  restore.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  restore.state.stall = async () => { restore.state.allowWrite = false; };
  const cancelled = structuredClone(await restore.operations.handle(restore.context(),
    { id: '1', name: LOGIN }, saved.record.id, 'remove'));
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, 'stale');
  assert.equal(restore.state.writes, 1);
  const kept = structuredClone(restore.state.storage[KEY])[0];
  assert.equal(kept.status, 'saved');
  assert.equal(kept.canRemove, true);
});

test('移出 pending 不恢复成功状态，避免旧回读触发重复移出', async () => {
  const s = setup();
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const saved = structuredClone(await s.operations.run(s.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' }));
  s.state.failAfterCommit = true;
  const lost = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    saved.record.id, 'remove'));
  assert.equal(lost.ok, false);
  assert.equal(lost.code, 'pending');
  assert.equal(lost.record.status, 'pending');
  assert.equal(lost.record.canRemove, false);
  assert.equal(structuredClone(s.state.storage[KEY])[0].canRemove, true);

  s.state.failAfterCommit = false;
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const verified = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    saved.record.id, 'verify'));
  assert.equal(verified.ok, false);
  assert.equal(verified.code, 'pending');
  assert.equal(verified.record.status, 'pending');
  assert.equal(verified.record.canRemove, false);

  const again = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    saved.record.id, 'remove'));
  assert.equal(again.code, 'stale');
  assert.equal(s.state.mutations.length, 2);

  const closed = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    saved.record.id, 'dismiss'));
  assert.equal(closed.ok, true);
  assert.equal(closed.record.status, 'closed');
});

test('移出成功后关闭入口，复核仍是移出前归属时按 removed 处理', async () => {
  const s = setup();
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const saved = structuredClone(await s.operations.run(s.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' }));
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  s.state.writeAfter = snapshot({ starred: true });
  const removed = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    saved.record.id, 'remove'));
  assert.equal(removed.ok, true);
  assert.equal(removed.record.status, 'removed');
  assert.equal(removed.record.canRemove, false);
  // 移出只通过写入会话读取一次；verify 仍保留单独的只读入口。
  assert.equal(s.state.reads.length, 0);
  assert.deepEqual(s.state.mutations[1].historyRead, { repo: REPO, login: LOGIN });
  assert.equal(s.state.mutations[1].pendingAtWrite[0].status, 'pending');
  assert.equal(s.state.writes, 2);
  // 移出后再核对，仍是移出前的归属就保持 removed。
  s.state.after = snapshot({ starred: true });
  const recheck = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    saved.record.id, 'verify'));
  assert.equal(recheck.ok, true);
  assert.equal(recheck.record.status, 'removed');
  assert.deepEqual(s.state.reads, [{ repo: REPO, login: LOGIN }]);
  const again = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    saved.record.id, 'remove'));
  assert.equal(again.code, 'stale');
});

test('移出前核对仓库编号和列表名称，同编号但改名不会放行', async () => {
  const renamed = setup();
  renamed.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const first = structuredClone(await renamed.operations.run(renamed.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' }));
  renamed.state.after = snapshot({ starred: true, membershipIds: ['list-1'],
    collections: [{ id: 'list-1', title: '工具箱' }] });
  const staleName = structuredClone(await renamed.operations.handle(renamed.context(),
    { id: '1', name: LOGIN }, first.record.id, 'remove'));
  assert.equal(staleName.code, 'stale');
  assert.equal(structuredClone(renamed.state.storage[KEY])[0].canRemove, false);

  const moved = setup();
  moved.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const second = structuredClone(await moved.operations.run(moved.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' }));
  moved.state.after = snapshot({ starred: true, membershipIds: ['list-1'], itemId: '43' });
  const staleRepo = structuredClone(await moved.operations.handle(moved.context(),
    { id: '1', name: LOGIN }, second.record.id, 'remove'));
  assert.equal(staleRepo.code, 'stale');

  const otherAccount = setup();
  otherAccount.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const saved = await otherAccount.operations.run(otherAccount.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' });
  otherAccount.state.after = snapshot({ starred: true, membershipIds: ['list-1'], account: '2' });
  const mismatched = await otherAccount.operations.handle(otherAccount.context(), { id: '1', name: LOGIN },
    saved.record.id, 'remove');
  assert.equal(mismatched.ok, false);
  assert.equal(otherAccount.state.writes, 1);
  assert.equal(otherAccount.state.storage[KEY][0].canRemove, true);

  otherAccount.state.after = snapshot({ starred: true, membershipIds: ['list-1', 'list-2'],
    collections: [TOOL, { id: 'list-2', title: '剪辑' }] });
  const staleMembership = await otherAccount.operations.handle(otherAccount.context(), { id: '1', name: LOGIN },
    saved.record.id, 'remove');
  assert.equal(staleMembership.code, 'stale');
  assert.equal(otherAccount.state.writes, 1);
  assert.equal(otherAccount.state.storage[KEY][0].canRemove, false);

  // 同一稳定编号的待核对记录，即使页面路径写法不同也要挡住历史移出。
  const locked = setup();
  locked.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const keep = structuredClone(await locked.operations.run(locked.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' }));
  const other = snapshot({ starred: true, repo: 'octocat/Hello-World' });
  locked.state.after = other;
  const waiting = structuredClone(await locked.operations.run(locked.context(), other,
    { type: 'add', id: 'list-1' }));
  assert.equal(waiting.code, 'pending');
  locked.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const blocked = structuredClone(await locked.operations.handle(locked.context(),
    { id: '1', name: LOGIN }, keep.record.id, 'remove'));
  assert.equal(blocked.code, 'pending');
  assert.equal(locked.state.mutations.length, 2);
  assert.equal(locked.state.reads.length, 0);
});

test('待核对先核对再关闭，核对成功也不补发移出权', async () => {
  const s = setup();
  const before = snapshot({ starred: true });
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  s.state.failAfterCommit = true;
  const lost = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(lost.code, 'pending');
  const id = lost.record.id;
  const early = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN }, id, 'dismiss'));
  assert.equal(early.code, 'stale');

  s.state.failAfterCommit = false;
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const verified = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    id, 'verify'));
  assert.equal(verified.ok, true);
  assert.equal(verified.record.status, 'saved');
  assert.equal(verified.record.canRemove, false);
  const notPending = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    id, 'dismiss'));
  assert.equal(notPending.code, 'stale');

  const uncertain = setup();
  uncertain.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  uncertain.state.failAfterCommit = true;
  const waiting = structuredClone(await uncertain.operations.run(uncertain.context(), before,
    { type: 'add', id: 'list-1' }));
  uncertain.state.failAfterCommit = false;
  uncertain.state.after = snapshot({ starred: true, membershipIds: ['list-1', 'list-2'],
    collections: [TOOL, { id: 'list-2', title: '剪辑' }] });
  const still = structuredClone(await uncertain.operations.handle(uncertain.context(),
    { id: '1', name: LOGIN }, waiting.record.id, 'verify'));
  assert.equal(still.ok, false);
  assert.equal(still.code, 'pending');
  const closed = structuredClone(await uncertain.operations.handle(uncertain.context(),
    { id: '1', name: LOGIN }, waiting.record.id, 'dismiss'));
  assert.equal(closed.ok, true);
  assert.equal(closed.record.status, 'closed');
  const gone = structuredClone(await uncertain.operations.handle(uncertain.context(),
    { id: '1', name: LOGIN }, waiting.record.id, 'dismiss'));
  assert.equal(gone.code, 'stale');
});

test('列表改名后复核刷新名称，按编号重提不会重复写入', async () => {
  const s = setup();
  const before = snapshot({ starred: true });
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  s.state.failAfterCommit = true;
  const lost = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  s.state.failAfterCommit = false;
  const renamed = snapshot({ starred: true, membershipIds: ['list-1'],
    collections: [{ id: 'list-1', title: '工具箱' }] });
  s.state.after = renamed;
  const verified = structuredClone(await s.operations.handle(s.context(), { id: '1', name: LOGIN },
    lost.record.id, 'verify'));
  assert.equal(verified.ok, true);
  assert.equal(verified.record.status, 'saved');
  assert.equal(verified.record.title, '工具箱');
  assert.equal(verified.record.canRemove, false);
  const retry = structuredClone(await s.operations.run(s.context(), renamed, { type: 'add', id: 'list-1' }));
  assert.equal(retry.ok, false);
  assert.equal(s.state.mutations.length, 1);
});

test('停用后不落盘，回读身份不符只记待核对', async () => {
  const s = setup();
  const before = snapshot({ starred: true });
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  s.state.allowWrite = false;
  const disabled = structuredClone(await s.operations.run(s.context(), before, { type: 'add', id: 'list-1' }));
  assert.equal(disabled.ok, false);
  assert.equal(disabled.code, 'stale');
  assert.equal(s.state.writes, 0);
  assert.equal(s.state.storage[KEY], undefined);

  const other = setup();
  other.state.after = snapshot({ starred: true, membershipIds: ['list-1'], account: '2' });
  const mismatched = structuredClone(await other.operations.run(other.context(), before,
    { type: 'add', id: 'list-1' }));
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.code, 'pending');
});

test('目标只从已读快照推导，历史按账号隔离且上限不挤掉待核对记录', async () => {
  const s = setup();
  const before = snapshot({ starred: true, membershipIds: ['list-1'] });
  for (const action of [{ type: 'add', id: 'list-1' }, { type: 'add', id: 'unknown' },
    { type: 'create', title: '工具', isPrivate: false }, { type: 'create', title: ' ', isPrivate: false },
    { type: 'move', id: 'list-1' }]) {
    const result = structuredClone(await s.operations.run(s.context(), before, action));
    assert.equal(result.ok, false);
  }
  assert.equal(s.state.mutations.length, 0);

  const base = { repo: 'old/repo', title: '', at: 1, canRemove: false, collectionId: '', itemId: '1',
    collectionIds: [], membershipIds: [], starred: false, action: 'add' };
  const records = [{ ...base, id: 'keep', status: 'pending' }];
  for (let index = 0; index < 205; index++) {
    records.push({ ...base, id: 'r' + index, repo: 'old/repo' + index, status: 'saved' });
  }
  s.state.storage[KEY] = records;
  s.state.after = snapshot({ starred: true, membershipIds: ['list-1'] });
  const result = structuredClone(await s.operations.run(s.context(), snapshot({ starred: true }),
    { type: 'add', id: 'list-1' }));
  assert.equal(result.ok, true);
  const kept = structuredClone(s.state.storage[KEY]);
  assert.equal(kept.length, 201);
  assert.ok(kept.some(record => record.id === 'keep'));
  assert.equal((await s.operations.list('1')).length, 201);
  assert.deepEqual(structuredClone(await s.operations.list('9')), []);
});
