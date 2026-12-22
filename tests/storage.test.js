import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/storage.js'), 'utf8');

function loadStorage() {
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
  const sandbox = { chrome, Promise, Object, Date, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { storage: sandbox.BAF.storage, store, chrome };
}

test('未保存时返回默认配置，直接收藏默认关闭', async () => {
  const { storage } = loadStorage();
  const s = await storage.getSettings();
  assert.equal(s.autoFavorite, false);
  assert.equal(s.pauseOnFullscreenChoice, true);
  assert.equal(s.nativeFavorite, 'off');
  assert.equal(s.confidenceThreshold, 0.8);
});

test('旧用户升级保留设置，存储异常时不覆盖旧值或误报成功', async () => {
  const { storage, store, chrome } = loadStorage();
  store[storage.KEY] = { nativeFavorite: 'on', autoFavorite: true, model: 'm1' };
  await storage.saveSettings({ pauseOnFullscreenChoice: false });
  assert.equal(store[storage.KEY].autoFavorite, true);
  assert.equal(store[storage.KEY].nativeFavorite, 'on');
  assert.equal((await storage.getSettings()).pauseOnFullscreenChoice, false);
  chrome.runtime = { lastError: { message: 'read' } };
  await assert.rejects(storage.saveSettings({ model: 'm2' }), /读取/);
  chrome.runtime.lastError = null;
  chrome.storage.local.set = (_, cb) => { chrome.runtime.lastError = { message: 'write' }; cb(); };
  await assert.rejects(storage.saveSettings({ model: 'm3' }), /没有保存/);
  assert.equal(store[storage.KEY].model, 'm1');
});
test('保存只覆盖传入字段，其余保留', async () => {
  const { storage } = loadStorage();
  await storage.saveSettings({ model: 'm1' });
  const s = await storage.getSettings();
  assert.equal(s.model, 'm1');
  assert.equal(s.protocol, 'chat');
});

test('偏好按顺序追加，最多保留 500 条', async () => {
  const { storage } = loadStorage();
  for (let i = 0; i < 505; i++) {
    await storage.savePreference({ videoTitle: `v${i}`, folderTitle: 'f' });
  }
  const list = await storage.getPreferences();
  assert.equal(list.length, 500);
  assert.equal(list[499].videoTitle, 'v504');
  assert.ok(list[0].at > 0);
});

test('清空偏好后返回空列表', async () => {
  const { storage } = loadStorage();
  await storage.savePreference({ videoTitle: 'v', folderTitle: 'f' });
  await storage.clearPreferences();
  const list = await storage.getPreferences();
  // vm 沙箱里的数组原型与宿主不同，这里只断言长度和内容。
  assert.equal(list.length, 0);
});
