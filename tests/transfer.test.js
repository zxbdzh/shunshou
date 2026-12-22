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
const move = { mid: op.mid, aid: op.aid, addMediaIds: [op.folderId], delMediaIds: [op.fromFolderId] };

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
  const reverse = { mid: op.mid, aid: op.aid, addMediaIds: move.delMediaIds, delMediaIds: move.addMediaIds };
  assert.deepEqual(api.calls, [...reads, move, ...reads, ...reads, reverse, ...reads]);
});

test('仅移出只删来源，撤销只加回来源且保留目标', async () => {
  const api = mockApi(folderStates(1, 1));
  assert.equal((await execute(api, only)).state, 'done');
  assert.deepEqual(api.folders, folderStates(0, 1));
  assert.equal((await execute(api, only, true)).state, 'done');
  assert.deepEqual(api.folders, folderStates(1, 1));
  const remove = { ...move, addMediaIds: [] };
  const restore = { mid: op.mid, aid: op.aid, addMediaIds: [op.fromFolderId], delMediaIds: [] };
  assert.deepEqual(api.calls, [...reads, remove, ...reads, ...reads, restore, ...reads]);
});

test('写响应丢失仍只核对一次，不补发，并按实际关系判定', async () => {
  for (const [after, expected] of [
    [folderStates(0, 1), 'done'],
    [folderStates(1, 0), 'unknown'],
    [folderStates(1, 1), 'unknown'],
    [folderStates(0, 0), 'unknown'],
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

test('核对通过后才写在途标记，保存失败不动收藏', async () => {
  let marks = 0;
  const save = async () => { marks++; throw new Error('草稿未保存'); };
  const api = mockApi(folderStates(0, 1));
  assert.equal((await execute(api, op, false, save)).state, 'changed');
  assert.equal(marks, 0);
  api.folders = folderStates(1, 0);
  await assert.rejects(execute(api, op, false, save), /草稿未保存/);
  assert.equal(marks, 1);
  assert.deepEqual(api.calls, [...reads, ...reads]);
});

test('单条收藏的撤销只移出目标夹，不影响其他夹', async () => {
  const api = mockApi(folderStates(1, 1));
  const entry = { type: 'favorite', mid: 42, aid: 123, folderId: 9 };
  assert.equal((await execute(api, entry, true)).state, 'done');
  assert.deepEqual(api.folders, folderStates(1, 0));
  assert.deepEqual(api.calls[2], { mid: 42, aid: 123, addMediaIds: [], delMediaIds: [9] });
  assert.equal((await execute(api, entry, true)).state, 'changed');
});

test('未勾选不动，写后断网重开只核对，不重发、不触碰下一条', async () => {
  const saved = [], history = [];
  const scope = vm.createContext({ BAF: {
    organizer: { pending: r => r.selected, save: async draft => saved.push(structuredClone(draft)) },
    history: { add: async item => { history.push(item); return item; } }
  } });
  vm.runInContext(source, scope);
  const api = mockApi();
  const row = { aid: op.aid, target: {folderId: 9}, selected: false };
  const draft = { mid: op.mid, folderId: op.fromFolderId, completed: {}, rows: [row, {aid: 456, selected: true}] };
  const entry = { ...op, id: 'batch:123' };
  const { move, recover } = scope.BAF.transfer;
  await assert.rejects(move(api, draft, row, entry));
  assert.deepEqual(api.calls, []);
  row.selected = true;
  const write = api.moveResource.bind(api);
  api.moveResource = async payload => {
    assert.equal(saved[0].pending.id, entry.id);
    await write(payload);
    api.nav = {mid: 99, isLogin: true};
  };
  const interrupted = await move(api, draft, row, entry);
  assert.equal(interrupted.state, 'unknown');
  assert.equal(interrupted.canClose, false);
  assert.equal(history.length, 0);
  const reopened = saved.at(-1);
  assert.deepEqual(reopened.completed, {});
  api.nav = {mid: 42};
  api.folders = [{ id: 5, fav_state: 1 }];
  const missing = await recover(api, reopened);
  assert.equal(missing.state, 'unknown');
  assert.equal(missing.canClose, true);
  assert.equal(missing.unchanged, false);
  assert.equal(reopened.pending.id, entry.id);
  assert.equal(history.length, 0);
  api.folders = folderStates(1, 0);
  assert.equal((await recover(api, reopened)).state, 'unknown');
  assert.equal(reopened.pending.id, entry.id);
  api.folders = folderStates(0, 1);
  assert.equal((await recover(api, reopened)).state, 'done');
  assert.equal(reopened.pending, undefined);
  assert.equal(reopened.rows[0].done, true);
  assert.deepEqual(saved.at(-1).completed, { [entry.id]: op.folderId });
  assert.equal(reopened.rows[1].selected, true);
  assert.equal(api.calls.filter(c => c.aid).length, 1);
  assert.equal(history[0].id, entry.id);
});

test('两边已有时只记移出原夹，不把已有收藏算作新去向', async () => {
  const scope = vm.createContext({ BAF: {
    organizer: { pending: r => r.selected, save: async () => {} },
    history: { add: async item => item }
  } });
  vm.runInContext(source, scope);
  const row = { aid: op.aid, target: { folderId: op.folderId }, selected: true };
  const draft = { mid: op.mid, folderId: op.fromFolderId, completed: {}, rows: [row] };
  const entry = { ...only, id: 'batch:123' };
  await scope.BAF.transfer.move(mockApi(folderStates(1, 1)), draft, row, entry);
  assert.equal(row.done, true);
  assert.equal(row.removeOnly, true);
  assert.deepEqual(draft.completed, { [entry.id]: null });
});

test('在途标记未能保存时，页面不锁死，也不发送移动', async () => {
  const scope = vm.createContext({ BAF: { organizer: {
    pending: r => r.selected, save: async () => { throw new Error('空间不足'); }
  } } });
  vm.runInContext(source, scope);
  const api = mockApi();
  const row = { aid: op.aid, target: { folderId: 9 }, selected: true };
  const draft = { mid: op.mid, folderId: op.fromFolderId, rows: [row] };
  await assert.rejects(scope.BAF.transfer.move(api, draft, row, op), /空间不足/);
  assert.equal(draft.pending, undefined);
  assert.equal(row.selected, true);
  assert.deepEqual(api.calls, reads);
});

test('旧页面撤销前发现已在原夹，不重置已撤销的记录', async () => {
  const states = [];
  const scope = vm.createContext({ BAF: { history: { setUndoState: (_, state) => states.push(state) } } });
  vm.runInContext(source, scope);
  const api = mockApi();
  assert.equal((await scope.BAF.transfer.undo(api, { ...op, id: 'old' })).state, 'changed');
  assert.deepEqual(api.calls, reads);
  assert.deepEqual(states, []);
});

test('上次撤销已生效时只补记状态，不再操作收藏', async () => {
  const states = [];
  const scope = vm.createContext({BAF: { history: {setUndoState: (...args) => states.push(args)} }});
  vm.runInContext(source, scope);
  const api = mockApi(folderStates(1, 1));
  await scope.BAF.transfer.undo(api, { ...only, id: 'duplicate', undoPending: true });
  assert.deepEqual(api.calls, reads);
  assert.deepEqual(states, [['duplicate', 'done']]);
});

test('写接口返回成功但未实际移动，不能报完成', async () => {
  const api = mockApi();
  api.moveResource = async payload => { api.calls.push(structuredClone(payload)); };
  assert.equal((await execute(api, op)).state, 'unknown');
  assert.deepEqual(api.calls, [...reads, move, ...reads]);
});

test('撤销丢回复后遇到切号或旧值，保留待核对标记，不二次发送', async () => {
  const states = [];
  const scope = vm.createContext({ BAF: { history: { setUndoState: (_, state) => states.push(state) } } });
  vm.runInContext(source, scope);
  const api = mockApi(folderStates(0, 1));
  const item = { ...op, id: 'interrupted' };
  api.moveResource = async payload => {
    api.calls.push(structuredClone(payload));
    api.nav = {isLogin: false};
    throw Object.assign(new Error('timeout'), { code: 23 });
  };
  const { undo } = scope.BAF.transfer;
  assert.equal((await undo(api, item)).state, 'unknown');
  item.undoPending = true;
  api.nav = {mid: 42};
  assert.equal((await undo(api, item)).unchanged, true);
  assert.deepEqual(states, ['pending']);
  api.folders = folderStates(1, 0);
  assert.equal((await undo(api, item)).state, 'done');
  assert.deepEqual(states, ['pending', 'done']);
  assert.equal(api.calls.filter(c => c.aid).length, 1);
});

test('写入被明确拒绝，不把其他操作造成的变化记为本次成功', async () => {
  const api = mockApi();
  api.moveResource = async () => {
    api.folders = folderStates(0, 1);
    throw Object.assign(new Error('登录已变'), {code: -101});
  };
  assert.equal((await execute(api, op)).state, 'failed');
});
