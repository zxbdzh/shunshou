import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sandbox = vm.createContext({});
const source = readFileSync(new URL('../src/lib/transfer.js', import.meta.url), 'utf8');
vm.runInContext(source, sandbox);
const { inspect, execute } = sandbox.BAF.transfer;
const op = { mid: '42', aid: 123, fromFolderId: '5', folderId: 9 };
const only = { ...op, removeOnly: true };
const folderStates = (from, to) => [{ id: 5, fav_state: from }, { id: '9', fav_state: to }];
const reads = ['账号', ['收藏夹', 42, op.aid]];
const move = { aid: op.aid, addMediaIds: [op.folderId], delMediaIds: [op.fromFolderId] };

function mockApi(folders = folderStates(1, 0)) {
  return {
    nav: { isLogin: true, mid: 42 },
    folders,
    calls: [],
    async getNav() {
      this.calls.push('账号');
      return this.nav;
    },
    async listFolders(mid, aid) {
      this.calls.push(['收藏夹', mid, aid]);
      return this.folders;
    },
    async moveResource(payload) {
      this.calls.push(structuredClone(payload));
      for (const folder of this.folders) {
        if (payload.addMediaIds.some(id => String(id) === String(folder.id))) folder.fav_state = 1;
        if (payload.delMediaIds.some(id => String(id) === String(folder.id))) folder.fav_state = 0;
      }
    }
  };
}

test('只读核对：正向、撤销及仅移出的全部收藏状态', async () => {
  for (const [from, to, forward, undo, removeOnly, undoRemoveOnly] of [
    [0, 0, 'changed', 'changed', 'changed', 'changed'],
    [0, 1, 'applied', 'ready', 'applied', 'ready'],
    [1, 0, 'ready', 'applied', 'changed', 'changed'],
    [1, 1, 'duplicate', 'changed', 'ready', 'applied']
  ]) {
    const api = mockApi(folderStates(from, to));
    assert.equal((await inspect(api, op)).state, forward);
    assert.equal((await inspect(api, op, true)).state, undo);
    assert.equal((await inspect(api, only)).state, removeOnly);
    assert.equal((await inspect(api, only, true)).state, undoRemoveOnly);
    assert.deepEqual(api.calls, [...reads, ...reads, ...reads, ...reads]);
  }
});

test('跨账号、退出登录、账号响应不明时不查收藏也不写入', async () => {
  for (const [nav, expected] of [
    [{ isLogin: true, mid: 43 }, 'changed'],
    [{ isLogin: false, mid: 42 }, 'changed'],
    [{ isLogin: true }, 'unknown'],
    [null, 'unknown']
  ]) {
    const api = mockApi();
    api.nav = nav;
    const result = await execute(api, op);
    assert.equal(result.state, expected);
    assert.match(result.reason, /账号/);
    assert.deepEqual(api.calls, ['账号']);
  }
  const api = mockApi();
  api.getNav = async () => { throw Object.assign(new Error('未登录'), { code: -101 }); };
  assert.equal((await execute(api, op)).state, 'changed');
  assert.deepEqual(api.calls, []);
});

test('操作无效、收藏夹缺失、读异常或收藏状态不明确时不写入', async () => {
  const api = mockApi();
  assert.equal((await execute(api, { ...op, folderId: 5 })).state, 'changed');
  assert.equal((await execute(api, { ...op, removeOnly: 'false' })).state, 'changed');
  assert.deepEqual(api.calls, []);

  for (const [folders, expected] of [
    [[{ id: 5, fav_state: 1 }], 'changed'],
    [null, 'unknown'],
    [folderStates(1, undefined), 'unknown'],
    [folderStates(null, 0), 'unknown'],
    [folderStates(1, '0'), 'unknown'],
    [[...folderStates(1, 0), { id: 9, fav_state: 0 }], 'unknown']
  ]) {
    const api = mockApi(folders);
    const result = await execute(api, op);
    assert.equal(result.state, expected);
    assert.ok(result.reason);
    assert.deepEqual(api.calls, reads);
  }
  api.listFolders = async () => { throw new Error('断网'); };
  assert.equal((await execute(api, op)).state, 'unknown');
  assert.deepEqual(api.calls, ['账号']);
});

test('重复、关系变化以及本次执行前已完成的条目都不写入', async () => {
  for (const [from, to, operation, undo, expected] of [
    [1, 1, op, false, 'duplicate'],
    [0, 1, op, false, 'changed'],
    [1, 0, only, false, 'changed'],
    [1, 1, op, true, 'changed'],
    [1, 0, op, true, 'changed'],
    [1, 1, only, true, 'changed']
  ]) {
    const api = mockApi(folderStates(from, to));
    assert.equal((await execute(api, operation, undo)).state, expected);
    assert.deepEqual(api.calls, reads);
  }
});

test('正常移动和撤销各只写一次，并核对原夹与目标夹', async () => {
  const api = mockApi();
  assert.equal((await execute(api, op)).state, 'done');
  assert.deepEqual(api.folders, folderStates(0, 1));
  assert.equal((await execute(api, op, true)).state, 'done');
  assert.deepEqual(api.folders, folderStates(1, 0));
  const reverse = { aid: op.aid, addMediaIds: move.delMediaIds, delMediaIds: move.addMediaIds };
  assert.deepEqual(api.calls, [...reads, move, ...reads, ...reads, reverse, ...reads]);
});

test('仅移出只删来源，撤销只加回来源且保留目标', async () => {
  const api = mockApi(folderStates(1, 1));
  assert.equal((await execute(api, only)).state, 'done');
  assert.deepEqual(api.folders, folderStates(0, 1));
  assert.equal((await execute(api, only, true)).state, 'done');
  assert.deepEqual(api.folders, folderStates(1, 1));
  const remove = { ...move, addMediaIds: [] };
  const restore = { aid: op.aid, addMediaIds: [op.fromFolderId], delMediaIds: [] };
  assert.deepEqual(api.calls, [...reads, remove, ...reads, ...reads, restore, ...reads]);
});

test('写响应丢失仍只核对一次，不补发，并按实际关系判定', async () => {
  for (const [after, expected] of [
    [folderStates(0, 1), 'done'],
    [folderStates(1, 0), 'failed'],
    [folderStates(1, 1), 'changed'],
    [folderStates(0, 0), 'changed'],
    [folderStates(0, undefined), 'unknown']
  ]) {
    const api = mockApi();
    api.moveResource = async payload => {
      api.calls.push(structuredClone(payload));
      api.folders = after;
      throw new Error('B 站页面没有响应');
    };
    const result = await execute(api, op);
    assert.equal(result.state, expected);
    if (expected !== 'done') assert.ok(result.reason);
    assert.deepEqual(api.calls, [...reads, move, ...reads]);
  }
});

test('写接口返回成功但未实际移动，不能报完成', async () => {
  const api = mockApi();
  api.moveResource = async payload => { api.calls.push(structuredClone(payload)); };
  assert.equal((await execute(api, op)).state, 'failed');
  assert.deepEqual(api.calls, [...reads, move, ...reads]);
});
