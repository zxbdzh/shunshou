import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rateLimitSrc = readFileSync(join(root, 'src/lib/rate-limit.js'), 'utf8');
const batchSrc = readFileSync(join(root, 'src/lib/batch.js'), 'utf8');

function loadBatch() {
  const sandbox = { Promise, Object, Array, Date, Math, JSON, console, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(rateLimitSrc, sandbox);
  vm.runInContext(batchSrc, sandbox);
  return sandbox.BAF.batch;
}

const suggest = (folderId = 9) => [{ folderId, folderTitle: '目标夹', confidence: 0.9, reason: '相关' }];

test('有建议的行默认勾选并带上原收藏夹', async () => {
  const batch = loadBatch();
  const rows = await batch.buildReport(
    [{ id: 1, title: 'A' }, { id: 2, title: 'B' }],
    async () => suggest(),
    { folderId: 5, intervalMs: 0 }
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].selected, true);
  assert.equal(rows[0].suggestion.folderId, 9);
  assert.equal(rows[0].fromFolderId, 5);
});

test('分类失败的行记录错误且不勾选', async () => {
  const batch = loadBatch();
  const rows = await batch.buildReport(
    [{ id: 1, title: 'A' }],
    async () => {
      throw new Error('模型超时');
    },
    { folderId: 5, intervalMs: 0 }
  );
  assert.equal(rows[0].selected, false);
  assert.equal(rows[0].error, '模型超时');
  assert.equal(rows[0].suggestion, null);
});

test('模型建议留在原夹只是待判断，不写成用户选择', async () => {
  const batch = loadBatch();
  const rows = await batch.buildReport([{ id: 1, title: 'A' }], async () => suggest(5), {
    folderId: 5,
    intervalMs: 0
  });
  assert.equal(rows[0].selected, false);
  assert.equal(rows[0].kept, undefined);
  assert.equal(rows[0].target, null);
  assert.equal(rows[0].error, '');
  assert.equal(rows[0].suggestion.folderId, 5);
});

test('独立门槛只预选达标的去向，不把请求失败送去归组', async () => {
  let calls = 0;
  const rows = await loadBatch().buildReport([{id: 1}, {id: 2}, {id: 3}], async () => {
    const n = calls++;
    if (n === 2) throw new Error('服务不可用');
    return n ? [] : suggest();
  }, { folderId: 5, threshold: 0.95, intervalMs: 0 });
  assert.equal(rows[0].selected, false);
  assert.equal(rows[0].target.folderId, 9);
  assert.equal(rows[1].unmatched, true);
  assert.equal(rows[2].unmatched, undefined);
});

test('shouldStop 为真时提前结束', async () => {
  const batch = loadBatch();
  let called = 0;
  const rows = await batch.buildReport(
    [{ id: 1 }, { id: 2 }, { id: 3 }],
    async () => {
      called++;
      return suggest();
    },
    { folderId: 5, intervalMs: 0, shouldStop: () => called >= 1 }
  );
  assert.equal(called, 1);
  assert.equal(rows.length, 1);
});

test('排入限速队列后立即暂停，不请求模型也不消耗进度', async () => {
  let stop = false, calls = 0;
  const pending = loadBatch().buildReport([{ id: 1 }], async () => {
    calls++;
    return suggest();
  }, { shouldStop: () => stop });
  stop = true;
  assert.equal((await pending).length, 0);
  assert.equal(calls, 0);
});

test('限速器保证相邻任务之间至少等待指定间隔', async () => {
  const batch = loadBatch();
  const sandbox = { Promise, Object, Date, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(rateLimitSrc, sandbox);
  const limit = sandbox.BAF.rateLimit.createLimiter(60);
  const stamps = [];
  await limit(() => stamps.push(Date.now()));
  await limit(() => stamps.push(Date.now()));
  assert.ok(stamps[1] - stamps[0] >= 45, `实际间隔 ${stamps[1] - stamps[0]}ms`);
});
