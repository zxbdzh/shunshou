import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/lib/changelog.js';

const C = globalThis.BAF.changelog;

// 假 storage：模拟 chrome.storage.local 的回调接口
function fakeStorage(initial) {
  const data = Object.assign({}, initial);
  return {
    get(key, cb) { cb({ [key]: data[key] }); },
    set(obj, cb) { Object.assign(data, obj); if (cb) cb(); },
    _data: data
  };
}

test('版本逐段按数字比较', () => {
  assert.equal(C.compareVersions('0.1.10', '0.1.9'), 1);
  assert.equal(C.compareVersions('0.1.2', '0.1.2'), 0);
  assert.equal(C.compareVersions('0.1.2', '0.1.3'), -1);
  assert.equal(C.compareVersions('1.0', '0.9.9'), 1);
});

test('只返回上次看过之后的版本，新的在前', () => {
  const list = [
    { version: '0.1.1', groups: {} },
    { version: '0.1.3', groups: {} },
    { version: '0.1.2', groups: {} }
  ];
  assert.deepEqual(C.entriesSince('0.1.1', '0.1.3', list).map(e => e.version), ['0.1.3', '0.1.2']);
  assert.deepEqual(C.entriesSince('0.1.2', '0.1.3', list).map(e => e.version), ['0.1.3']);
  assert.deepEqual(C.entriesSince('0.1.3', '0.1.3', list), []);
});

test('跨多版时返回多条，单版只返回一条', () => {
  const list = [
    { version: '0.1.1', groups: {} },
    { version: '0.1.2', groups: {} },
    { version: '0.1.3', groups: {} }
  ];
  assert.equal(C.entriesSince('0.1.1', '0.1.3', list).length, 2);
  assert.equal(C.entriesSince('0.1.2', '0.1.3', list).length, 1);
});

test('已读状态写入后合并保留其他字段', async () => {
  const s = fakeStorage({});
  await C.setState({ lastSeen: '0.1.2' }, s);
  await C.setState({ quietDay: '2026-12-07' }, s);
  const st = await C.getState(s);
  assert.equal(st.lastSeen, '0.1.2');
  assert.equal(st.quietDay, '2026-12-07');
});

test('没有存储时返回空状态，不抛错', async () => {
  const st = await C.getState(null);
  assert.equal(st.lastSeen, '');
  assert.equal(st.quietDay, '');
});
