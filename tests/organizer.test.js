import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load() {
  const data = {};
  const local = {
    async set(patch) { Object.assign(data, structuredClone(patch)); },
    async get(keys) { return structuredClone(Object.fromEntries(keys.map(k => [k, data[k]]))); },
    async remove(keys) { for (const k of keys) delete data[k]; }
  };
  const scope = vm.createContext({ chrome: { storage: { local } } });
  for (const name of ['classify', 'organizer']) {
    vm.runInContext(readFileSync(new URL(`../src/lib/${name}.js`, import.meta.url), 'utf8'), scope);
  }
  return scope.BAF.organizer;
}

test('覆盖 400 条以外的旧收藏，暂停不会把半个清单当成一轮', async () => {
  const org = load();
  const read = async page => ({ items: Array.from({length: 20}, (_, i) => ({id: page * 20 - i})), total: 420, hasMore: page < 21 });
  let seen = 0;
  assert.equal(await org.snapshot(read, n => seen = n, () => seen >= 40), null);
  const items = await org.snapshot(read, () => {}, () => false);
  assert.equal(items.length, 420);
  assert.equal(items.at(-1).id, 401);
  await assert.rejects(org.snapshot(() => read(1), () => {}, () => false), /重新开始/);
});

test('同账号同夹恢复未扫完的批次，忽略后加的视频，完成清理不影响另一夹', async () => {
  const org = load();
  const original = [{id: 4}, {id: 3}, {id: 2}, {id: 1}];
  const draft = org.start(1, 7, original, 0.8, 2);
  await org.save(draft, true);
  await org.save(org.start(1, 8, original, 0.8, 2), true);
  draft.rows.push({ aid: 4, manual: true, selected: false, target: {folderId: 11}, suggestion: {confidence: 0.9} });
  await org.save(draft);
  original.unshift({id: 5});
  assert.equal(await org.restore(2, 7), null);
  const resumed = await org.restore(1, 7);
  assert.deepEqual(Array.from(org.remaining(resumed), v => v.id), [3]);
  resumed.rows.push({ aid: 3, done: true });
  org.setThreshold(resumed, 0.6);
  assert.equal(resumed.rows[0].selected, false);
  assert.equal(org.advance(resumed, 2), 'scan');
  assert.deepEqual(Array.from(org.remaining(resumed), v => v.id), [2, 1]);
  resumed.rows.push({aid: 2, kept: true}, {aid: 1, done: true});
  assert.equal(org.advance(resumed, 2), 'review');
  assert.equal(resumed.rows[0].aid, 4);
  assert.equal(org.remaining(resumed).length, 0);
  resumed.rows[0].kept = true;
  assert.equal(org.advance(resumed, 2), 'finished');
  await org.discard(resumed);
  assert.equal(await org.restore(1, 7), null);
  assert.equal((await org.restore(1, 8)).items.length, 4);
});

test('已选择或结果不明时不得跳到下一批', () => {
  const org = load();
  const draft = org.start(1, 2, [{id: 9}], 0.8, 20);
  draft.rows.push({aid: 9, selected: true, target: {folderId: 3}});
  assert.throws(() => org.advance(draft, 20));
  draft.rows[0] = {aid: 9, unknown: true};
  assert.throws(() => org.advance(draft, 20));
});

test('归组拒绝重复、越界、已匹配项及重名，允许多个独立新夹', () => {
  const org = load();
  const rows = Array.from({length: 7}, (_, i) => ({aid: 100+i, unmatched: i < 6}));
  const groups = org.groupsFrom(JSON.stringify({ groups: [
    {title:'已有', indexes:[1,2,3]}, {title:'不足', indexes:[1,1,2,0,7,8]},
    {title:'烘焙', indexes:[1,2,3]}, {title:'吉他', indexes:[3,4,5,6]}
  ]}), rows, [{title:'已有'}]);
  assert.deepEqual(JSON.parse(JSON.stringify(groups)), [{title:'烘焙',ids:[100,101,102]}, {title:'吉他',ids:[103,104,105]}]);
});
