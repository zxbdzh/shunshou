import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sources = ['core/platforms', 'platforms/bilibili/adapter'].map(name =>
  readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8'));

function load({ nav = { isLogin: true, mid: 5, uname: '阿蓝' }, aid = '88', active = true,
  folders = [{ id: 1, title: '默认收藏夹', fav_state: 0 }, { id: 2, title: '早餐', fav_state: 1 }] } = {}) {
  const state = { active, aid, calls: [] };
  const BAF = {
    api: {
      async getNav() { state.calls.push('nav'); return nav; },
      async listFolders() { state.calls.push('folders'); return folders.map(folder => ({ ...folder })); }
    }
  };
  const context = vm.createContext({
    BAF,
    URL,
    location: { href: 'https://www.bilibili.com/video/BV1xx?p=1' }
  });
  sources.forEach(source => vm.runInContext(source, context));
  state.read = (options = {}) => BAF.platforms.readSnapshot('bilibili', {
    resolveAid: async () => { state.calls.push('aid'); return state.aid; },
    active: () => state.active,
    video: { title: '松饼' },
    ...options
  });
  return { state, platforms: BAF.platforms };
}

function thirdSnapshot(platform = 'third') {
  return {
    platform,
    account: { id: 'u1', name: 'octo' },
    item: { id: 'i1', title: 'demo', kind: 'post' },
    collections: [{ id: 'c1', title: '收藏' }],
    membershipIds: ['c1'],
    complete: true
  };
}

test('B 站适配器沿用原读取顺序并保留原字段', async () => {
  const { platforms, state } = load();
  // VM 和测试进程的对象原型不同，按浏览器消息经过结构化克隆后的值比较。
  const snapshot = structuredClone(await state.read());
  assert.deepEqual(state.calls, ['aid', 'nav', 'folders']);
  assert.equal(snapshot.platform, 'bilibili');
  assert.equal(snapshot.complete, true);
  assert.deepEqual(snapshot.account, { id: '5', name: '阿蓝' });
  assert.deepEqual(snapshot.item, { id: '88', title: '松饼', kind: 'video' });
  assert.deepEqual(snapshot.collections, [
    { id: '1', title: '默认收藏夹' },
    { id: '2', title: '早餐' }
  ]);
  assert.deepEqual(snapshot.membershipIds, ['2']);
  assert.deepEqual(snapshot.details.folders, [
    { id: 1, title: '默认收藏夹', fav_state: 0 },
    { id: 2, title: '早餐', fav_state: 1 }
  ]);
  assert.deepEqual(snapshot.details.originals, [{ id: 2, title: '早餐', fav_state: 1 }]);
  assert.equal(snapshot.details.mid, 5);
  assert.equal(snapshot.details.aid, '88');
  assert.deepEqual([...platforms.get('bilibili').origins], ['https://www.bilibili.com']);
  assert.equal(typeof platforms.get('bilibili').capabilities, 'object');
});

test('B 站读取保持取消语义和原有登录、列表错误', async () => {
  const cancelled = load({ active: false });
  assert.equal(await cancelled.state.read(), undefined);
  assert.deepEqual(cancelled.state.calls, []);

  const midway = load();
  let activeCalls = 0;
  assert.equal(await midway.state.read({ active: () => ++activeCalls < 2 }), undefined);
  assert.deepEqual(midway.state.calls, ['aid']);

  const anonymous = load({ nav: { isLogin: false, mid: 0 } });
  await assert.rejects(anonymous.state.read(), error => error.code === -101);

  const broken = load({ folders: [{ id: 1, title: '默认收藏夹', fav_state: 0 }, { id: 2, title: '早餐' }] });
  await assert.rejects(broken.state.read(), /完整的收藏状态/);
});

test('第三方平台共用注册表，按来源匹配且允许额外字段', async () => {
  const { platforms } = load();
  platforms.register({
    id: 'github',
    origins: ['https://github.com'],
    capabilities: { favorite: true },
    async readSnapshot() {
      return { ...thirdSnapshot('github'), item: { id: 'r1', title: 'demo', kind: 'repo', stars: 3 } };
    }
  });
  assert.equal(platforms.match('https://github.com/a/b?tab=readme'), 'github');
  assert.equal(platforms.match('https://www.bilibili.com/video/BV1xx'), 'bilibili');
  assert.equal(platforms.match('https://example.com/'), undefined);
  assert.equal(platforms.match('not a url'), undefined);
  assert.equal(platforms.get('missing'), undefined);
  assert.deepEqual(Array.from(platforms.list(), adapter => adapter.id), ['bilibili', 'github']);
  const snapshot = await platforms.readSnapshot('github', {});
  assert.equal(snapshot.item.stars, 3);
  assert.equal(snapshot.complete, true);
});

test('重复注册和缺少必要字段的适配器会被拒绝', () => {
  const { platforms } = load();
  const adapter = {
    id: 'x', origins: ['https://x.test'], capabilities: {},
    async readSnapshot() { return thirdSnapshot('x'); }
  };
  platforms.register(adapter);
  assert.throws(() => platforms.register(adapter), /已注册/);
  assert.throws(() => platforms.register({
    id: 'overlap', origins: ['https://x.test'], capabilities: {},
    async readSnapshot() { return thirdSnapshot('overlap'); }
  }), /来源重叠/);
  assert.throws(() => platforms.register({ origins: ['https://a.test'], capabilities: {}, readSnapshot() {} }), /缺少 id/);
  assert.throws(() => platforms.register({ id: 'b', origins: [], capabilities: {}, readSnapshot() {} }), /缺少 origins/);
  assert.throws(() => platforms.register({ id: 'c', origins: ['https://c.test'], readSnapshot() {} }), /缺少 capabilities/);
  assert.throws(() => platforms.register({ id: 'd', origins: ['https://d.test'], capabilities: {} }), /缺少 readSnapshot/);
});

test('不完整或归属不一致的快照会被拒绝，调用方拿不到', async () => {
  const { platforms } = load();
  let next;
  platforms.register({
    id: 'mock', origins: ['https://mock.test'], capabilities: {},
    async readSnapshot() { return next; }
  });
  const read = () => platforms.readSnapshot('mock', {});
  next = { ...thirdSnapshot('mock'), item: { id: 'i1', title: 'demo', kind: 'post', stars: 1 } };
  assert.equal((await read()).item.stars, 1);

  next = null;
  await assert.rejects(read());
  const invalid = [
    { ...thirdSnapshot('other') },
    { ...thirdSnapshot('mock'), complete: false },
    { ...thirdSnapshot('mock'), account: { id: '', name: '' } },
    { ...thirdSnapshot('mock'), item: { id: '', title: '', kind: 'post' } },
    { ...thirdSnapshot('mock'), collections: [{ id: 'c1', title: 'A' }, { id: 'c1', title: 'B' }] },
    { ...thirdSnapshot('mock'), membershipIds: ['c2'] },
    { ...thirdSnapshot('mock'), membershipIds: ['c1', 'c1'] },
    { ...thirdSnapshot('mock'), collections: undefined }
  ];
  for (const snapshot of invalid) {
    next = snapshot;
    await assert.rejects(read(), /完整|重复|不一致|其他平台/);
  }
  await assert.rejects(platforms.readSnapshot('missing', {}), /不支持/);
});

test('读取期间的失效请求返回 undefined，迟到快照不交给调用方', async () => {
  const { platforms } = load();
  let release;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  platforms.register({
    id: 'third', origins: ['https://third.test'], capabilities: {},
    async readSnapshot() {
      entered();
      await new Promise(resolve => { release = resolve; });
      return thirdSnapshot();
    }
  });
  assert.equal(await platforms.readSnapshot('third', { active: () => false }), undefined);
  assert.equal(await platforms.readSnapshot('third', { active: () => { throw new Error('gone'); } }), undefined);

  let alive = true;
  const pending = platforms.readSnapshot('third', { active: () => alive });
  await started;
  alive = false;
  release();
  assert.equal(await pending, undefined);
});
