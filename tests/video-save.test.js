import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/video-save.js'), 'utf8');

function fixture({ folders = [{ id: 1, title: '原夹', fav_state: 0 }, { id: 2, title: '目标夹', fav_state: 0 }],
  afterCreate = () => {}, beforeMoveSubmit = () => {}, moveError = null, historyError = null } = {}) {
  const state = { nav: { isLogin: true, mid: 42 }, folders: folders.map(folder => ({ ...folder })) };
  const calls = [];
  const entries = [];
  let nextId = 100;
  const api = {
    async getNav() { return state.nav; },
    async listFolders() { return state.folders.map(folder => ({ ...folder })); },
    async createFolder(payload) {
      await Promise.resolve();
      payload.beforeSubmit();
      calls.push({ type: 'create', title: payload.title, privacy: payload.privacy });
      const folder = { id: nextId++, title: payload.title, fav_state: 0 };
      state.folders.push(folder);
      afterCreate(state, folder);
      return { id: folder.id };
    },
    async moveResource(payload) {
      await Promise.resolve();
      beforeMoveSubmit();
      payload.beforeSubmit();
      calls.push({
        type: 'move',
        add: [...payload.addMediaIds],
        del: [...payload.delMediaIds]
      });
      if (moveError) throw moveError;
      for (const folder of state.folders) {
        if (payload.addMediaIds.some(id => String(id) === String(folder.id))) folder.fav_state = 1;
        if (payload.delMediaIds.some(id => String(id) === String(folder.id))) folder.fav_state = 0;
      }
    }
  };
  const history = {
    async add(entry) {
      if (historyError) throw historyError;
      const saved = { ...entry, id: `history-${entries.length + 1}` };
      entries.push(saved);
      return saved;
    }
  };
  const undoCalls = [];
  const transfer = {
    async undo(receivedApi, entry) {
      undoCalls.push({ receivedApi, entry });
      return { state: 'done' };
    }
  };
  const scope = vm.createContext({ BAF: { api, history, transfer }, setTimeout: fn => fn() });
  vm.runInContext(source, scope);
  return { videoSave: scope.BAF.videoSave, api, state, calls, entries, undoCalls };
}

function input(overrides = {}) {
  return {
    mid: 42,
    aid: 123,
    videoTitle: '测试视频',
    target: { folderId: 2, folderTitle: '目标夹', confidence: 0.9 },
    mode: 'add',
    active: () => true,
    onSubmit: () => {},
    ...overrides
  };
}

test('全新收藏只加目标夹，提交后核对并写入可撤销历史', async () => {
  const f = fixture();
  let submits = 0;
  const result = await f.videoSave.save(input({ onSubmit: () => { submits++; } }));
  assert.equal(result.state, 'done');
  assert.equal(result.folderTitle, '目标夹');
  assert.equal(result.entry.type, 'favorite');
  assert.equal(result.entry.folderId, 2);
  assert.equal(submits, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].add[0], 2);
  assert.equal(f.calls[0].del.length, 0);
  assert.equal(f.state.folders[1].fav_state, 1);
});

test('add 遇到任何既有收藏都停止，不自动扩展收藏位置', async () => {
  const f = fixture({ folders: [
    { id: 1, title: '原夹', fav_state: 1 },
    { id: 2, title: '目标夹', fav_state: 0 }
  ] });
  let submits = 0;
  const result = await f.videoSave.save(input({ onSubmit: () => { submits++; } }));
  assert.equal(result.state, 'exists');
  assert.equal(f.calls.length, 0);
  assert.equal(submits, 0);
});

test('copy 保留所有原位置，只添加未收藏的目标夹', async () => {
  const f = fixture({ folders: [
    { id: 1, title: '原夹', fav_state: 1 },
    { id: 2, title: '目标夹', fav_state: 0 },
    { id: 3, title: '另一个原夹', fav_state: 1 }
  ] });
  const result = await f.videoSave.save(input({ mode: 'copy' }));
  assert.equal(result.state, 'done');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].add[0], 2);
  assert.equal(f.calls[0].del.length, 0);
  assert.deepEqual(f.state.folders.map(folder => folder.fav_state), [1, 1, 1]);
});

test('等待写接口核验期间面板失效时不调用 onSubmit，也不发请求', async () => {
  let active = true;
  let submits = 0;
  const f = fixture({ beforeMoveSubmit: () => { active = false; } });
  const result = await f.videoSave.save(input({
    active: () => active,
    onSubmit: () => { submits++; }
  }));
  assert.equal(result.state, 'cancelled');
  assert.equal(submits, 0);
  assert.equal(f.calls.length, 0);
  assert.equal(f.state.folders[1].fav_state, 0);
});

test('移动成功但首次读到旧位置时，只补查，记一次可撤销历史', async () => {
  const f = fixture();
  f.state.folders[0].fav_state = 1;
  const read = f.api.listFolders;
  const before = await read();
  let stale = true;
  f.api.listFolders = () => {
    if (f.calls.length && stale) {
      stale = false;
      return before;
    }
    return read();
  };
  const result = await f.videoSave.save(input({ mode: 'move', from: { id: 1, title: '原夹' } }));
  assert.equal(result.state, 'done');
  assert.equal(f.calls.length, 1);
  assert.equal(f.entries.length, 1);
  assert.equal(result.entry.fromFolderId, 1);
});

test('move 只移出用户选中的一个原夹', async () => {
  const f = fixture({ folders: [
    { id: 1, title: '选中原夹', fav_state: 1 },
    { id: 2, title: '目标夹', fav_state: 0 },
    { id: 3, title: '保留原夹', fav_state: 1 }
  ] });
  const result = await f.videoSave.save(input({ mode: 'move', from: { id: 1, title: '选中原夹' } }));
  assert.equal(result.state, 'done');
  assert.equal(result.entry.type, 'move');
  assert.equal(result.entry.fromFolderId, 1);
  assert.equal(f.calls[0].del.length, 1);
  assert.equal(f.calls[0].del[0], 1);
  assert.deepEqual(f.state.folders.map(folder => folder.fav_state), [0, 1, 1]);
});

test('目标已有视频或选中的原位置变化时不写入', async () => {
  const alreadyThere = fixture({ folders: [
    { id: 1, title: '原夹', fav_state: 1 },
    { id: 2, title: '目标夹', fav_state: 1 }
  ] });
  const exists = await alreadyThere.videoSave.save(input({
    mode: 'move', from: { id: 1, title: '原夹' }
  }));
  assert.equal(exists.state, 'exists');
  assert.equal(alreadyThere.calls.length, 0);

  const movedAway = fixture({ folders: [
    { id: 1, title: '原夹', fav_state: 0 },
    { id: 2, title: '目标夹', fav_state: 0 }
  ] });
  const changed = await movedAway.videoSave.save(input({
    mode: 'move', from: { id: 1, title: '原夹' }
  }));
  assert.equal(changed.state, 'changed');
  assert.equal(movedAway.calls.length, 0);
});

test('创建新夹默认为私密；创建后面板失效后留空夹但不收藏', async () => {
  let active = true;
  const f = fixture({ afterCreate: () => { active = false; } });
  const result = await f.videoSave.save(input({
    target: { folderTitle: '新私密夹' },
    active: () => active
  }));
  assert.equal(result.state, 'cancelled');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].type, 'create');
  assert.equal(f.calls[0].privacy, 1);
  assert.equal(f.state.folders.some(folder => folder.title === '新私密夹'), true);
});

test('同名夹不能替代用户确认的新私密夹，选中已有夹后才能写入', async () => {
  const f = fixture({ folders: [{ id: 9, title: '已有同名夹', fav_state: 0 }] });
  const result = await f.videoSave.save(input({ target: { folderTitle: '已有同名夹' } }));
  assert.equal(result.state, 'changed');
  assert.equal(f.calls.length, 0);
  const selected = await f.videoSave.save(input({ target: { folderId: 9, folderTitle: '已有同名夹' } }));
  assert.equal(selected.state, 'done');
  assert.equal(f.calls[0].add[0], 9);
});

test('建夹丢回复时不能仅凭同名继续收藏', async () => {
  const f = fixture({ afterCreate() { throw new Error('network lost'); } });
  const result = await f.videoSave.save(input({ target: { folderTitle: '新夹' } }));
  assert.equal(result.state, 'unknown');
  assert.deepEqual(f.calls.map(call => call.type), ['create']);
});

test('创建期间原收藏关系变化时停止后续移动，不删除新夹', async () => {
  const f = fixture({
    folders: [
      { id: 1, title: '原夹', fav_state: 1 },
      { id: 2, title: '已有夹', fav_state: 0 }
    ],
    afterCreate: state => { state.folders[0].fav_state = 0; }
  });
  const result = await f.videoSave.save(input({
    mode: 'move',
    from: { id: 1, title: '原夹' },
    target: { folderTitle: '新夹' }
  }));
  assert.equal(result.state, 'changed');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].type, 'create');
  assert.equal(f.state.folders.some(folder => folder.title === '新夹'), true);
});

test('已确认收藏但历史保存失败仍返回 done 且 entry 为 null', async () => {
  const f = fixture({ historyError: new Error('storage unavailable') });
  const result = await f.videoSave.save(input());
  assert.equal(result.state, 'done');
  assert.equal(result.entry, null);
});

test('B 站返回正数业务错误码且收藏未变化，显示拒绝原因', async () => {
  const f = fixture({ moveError: Object.assign(new Error('收藏夹已满'), { name: 'BiliError', code: 11201 }) });
  const result = await f.videoSave.save(input());
  assert.equal(result.state, 'failed');
  assert.match(result.reason, /收藏夹已满/);
  assert.equal(f.calls.length, 1);
  assert.equal(f.entries.length, 0);
});

test('写入响应不明时只核对一次，不自动重发', async () => {
  const f = fixture({ moveError: new Error('network lost') });
  const result = await f.videoSave.save(input());
  assert.equal(result.state, 'unknown');
  assert.equal(f.calls.length, 1);
  assert.equal(f.state.folders[1].fav_state, 0);
});

test('undo 委托给现有 transfer.undo 保护收藏关系', async () => {
  const f = fixture();
  const entry = { id: 'history-1', type: 'favorite', mid: 42, aid: 123, folderId: 2 };
  const result = await f.videoSave.undo(entry);
  assert.equal(result.state, 'done');
  assert.equal(f.undoCalls.length, 1);
  assert.equal(f.undoCalls[0].receivedApi, f.api);
  assert.equal(f.undoCalls[0].entry, entry);
});

test('账号变更或目标名称变化都不会发出写请求', async () => {
  const account = fixture();
  account.state.nav = { isLogin: true, mid: 43 };
  assert.equal((await account.videoSave.save(input())).state, 'changed');
  assert.equal(account.calls.length, 0);

  const target = fixture();
  assert.equal((await target.videoSave.save(input({ target: { folderId: 2, folderTitle: '旧名称' } }))).state, 'changed');
  assert.equal(target.calls.length, 0);
});
