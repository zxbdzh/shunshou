import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/history.js'), 'utf8');

function loadHistory() {
  const store = {};
  const chrome = {
    storage: {
      local: {
        get(key, cb) {
          cb(store[key] ? { [key]: store[key] } : {});
        },
        set(obj, cb) {
          Object.assign(store, obj);
          if (cb) cb();
        }
      }
    }
  };
  const sandbox = { chrome, Promise, Object, Date, Math, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.BAF.history;
}

test('新增记录带 id、时间和未撤销标记', async () => {
  const history = loadHistory();
  const item = await history.add({ type: 'favorite', videoTitle: 'v1', folderTitle: 'f1' });
  assert.ok(item.id);
  assert.ok(item.at > 0);
  assert.equal(item.undone, false);
  assert.equal((await history.list()).length, 1);
});

test('最多保留 200 条，旧的被挤出', async () => {
  const history = loadHistory();
  for (let i = 0; i < 205; i++) {
    await history.add({ type: 'favorite', videoTitle: `v${i}`, folderTitle: 'f' });
  }
  const list = await history.list();
  assert.equal(list.length, 200);
  assert.equal(list.at(-1).videoTitle, 'v204');
});

test('待核对的撤销不因 200 条上限丢失，人工结束不记成功也不能重发', async () => {
  const history = loadHistory();
  const item = await history.add({ type: 'move', aid: 1, fromFolderId: 2, folderId: 3 });
  await history.setUndoState(item.id, 'pending');
  for (let i = 0; i < 201; i++) await history.add({ type: 'favorite', aid: i + 2, folderId: 3 });
  const list = await history.list();
  assert.equal(list.length, 201);
  assert.equal(list[0].id, item.id);
  assert.equal(list[0].undoPending, true);
  await assert.rejects(history.setUndoState(item.id, 'pending'));
  await history.setUndoState(item.id, 'closed');
  const closed = (await history.list())[0];
  assert.equal(closed.undone, false);
  assert.equal(history.canUndo(closed), false);
  await history.add({ type: 'favorite', aid: 999, folderId: 3 });
  await assert.rejects(history.setUndoState(item.id, 'pending'));
});

test('恢复中断时重复记录同一操作不会留下两条可撤销记录', async () => {
  const history = loadHistory();
  const op = { id: 'batch:123:1', type: 'move', aid: 1, folderId: 2, fromFolderId: 3 };
  await history.add(op);
  await history.markUndone(op.id);
  await history.add(op);
  const list = await history.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].undone, true);
});

test('标记撤销后该条 undone 为 true，其余不变', async () => {
  const history = loadHistory();
  const a = await history.add({ type: 'favorite', videoTitle: 'a' });
  await history.add({ type: 'favorite', videoTitle: 'b' });
  await history.markUndone(a.id);
  const list = await history.list();
  assert.equal(list.find(x => x.id === a.id).undone, true);
  assert.equal(list.find(x => x.videoTitle === 'b').undone, false);
});

test('收藏记录和带回原夹的移动记录可撤销', async () => {
  const history = loadHistory();
  assert.equal(history.canUndo({ type: 'favorite', aid: 1, folderId: 2, undone: false }), true);
  assert.equal(history.canUndo({ type: 'favorite', aid: 1, folderId: 2, undone: true }), false);
  assert.equal(history.canUndo({ type: 'favorite', aid: 1, undone: false }), false);
  assert.equal(history.canUndo({ type: 'move', aid: 1, folderId: 2, fromFolderId: 3, undone: false }), true);
  assert.equal(history.canUndo({ type: 'move', aid: 1, folderId: 2, undone: false }), false);
  assert.equal(history.canUndo(null), false);
});
