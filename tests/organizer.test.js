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

test('分页按原始类型和 id 核对，重复或条数对不上就中止本轮', async () => {
  const org = load();
  const audio = { id: 5, type: 12 };
  const video = { id: 5, type: 2 };
  // 非视频也占列表总数，同 id 不同类型算两条收藏。
  const items = await org.snapshot(async () => ({ items: [video, audio], total: 2, hasMore: false }), () => {}, () => false);
  assert.deepEqual(Array.from(items, v => v.id), [5]);
  // 跨页重复挤掉了别的视频，总数却没变。
  const pages = { 1: [{ id: 3, type: 2 }, { id: 2, type: 2 }], 2: [{ id: 2, type: 2 }, { id: 1, type: 2 }] };
  await assert.rejects(
    org.snapshot(async page => ({ items: pages[page], total: 3, hasMore: page < 2 }), () => {}, () => false),
    /重新开始/
  );
  // 末页条数比总数少。
  await assert.rejects(
    org.snapshot(async () => ({ items: [{ id: 1, type: 2 }], total: 2, hasMore: false }), () => {}, () => false),
    /重新开始/
  );
});

test('多页返回前按原顺序复核，同总数重排也中止，单页不重复请求', async () => {
  const org = load();
  const pages = [[{id: 4}, {id: 3}], [{id: 2}, {id: 1}]];
  const read = async page => ({ items: pages[page - 1], total: 4, hasMore: page < 2 });
  const calls = [];
  const progress = [];
  const items = await org.snapshot(page => (calls.push(page), read(page)), (...args) => progress.push(args), () => false);
  assert.deepEqual(Array.from(items, v => v.id), [4, 3, 2, 1]);
  assert.deepEqual(calls, [1, 2, 1, 2]);
  assert.deepEqual(progress.map(args => [...args]), [[2, 4], [4, 4], [2, 4, true], [4, 4, true]]);
  // 单页没有第二遍。
  let single = 0;
  await org.snapshot(async () => {
    single++;
    return { items: [{id: 1}], total: 1, hasMore: false };
  }, () => {}, () => false);
  assert.equal(single, 1);
  // 两遍都是同样 4 条、总数不变，只是页内顺序变了，照样中止。
  let pass = 0;
  const reordered = async page => {
    pass++;
    const items = page === 1 ? [{id: 4}, {id: 3}] : pass > 2 ? [{id: 1}, {id: 2}] : [{id: 2}, {id: 1}];
    return { items, total: 4, hasMore: page < 2 };
  };
  await assert.rejects(org.snapshot(reordered, () => {}, () => false), /重新开始/);
  // 即使两遍拼接结果一致，也不接受核对时分页边界改变。
  let callsWithShift = 0;
  await assert.rejects(org.snapshot(async page => {
    if (++callsWithShift <= 2) return read(page);
    return { items: page === 1 ? [{id: 4}] : [{id: 3}, {id: 2}, {id: 1}], total: 4, hasMore: page < 2 };
  }, () => {}, () => false), /重新开始/);
});

test('核对清单时暂停返回 null，不返回半轮清单', async () => {
  const org = load();
  const pages = [[{id: 2}, {id: 1}], [{id: 4}, {id: 3}]];
  let reads = 0;
  let stop = false;
  let verifying = 0;
  const items = await org.snapshot(async page => {
    reads++;
    return { items: pages[page - 1], total: 4, hasMore: page < 2 };
  }, (count, total, verify) => {
    if (verify) {
      verifying++;
      stop = true;
    }
  }, () => stop);
  assert.equal(items, null);
  assert.equal(verifying, 1);
  assert.equal(reads, 3); // 第一遍读两页，核对第一页后暂停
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

test('整轮统计跨批保留，按目标夹去重；只移出和已撤销不计为新移入', async () => {
  const org = load();
  const draft = org.start(42, 1, [{id: 3}, {id: 2}, {id: 1}], 0.8, 2);
  draft.rows = [{done: true, historyId: 'a'}, {done: true, historyId: 'b'}];
  Object.assign(draft.completed, {a: 7, b: null});
  assert.equal(org.advance(draft, 2), 'scan');
  await org.save(draft, true);
  const resumed = await org.restore(42, 1);
  resumed.rows = [{done: true, historyId: 'c'}];
  resumed.completed.c = '7';
  assert.deepEqual({...org.summary(resumed.completed)}, {moved: 2, folders: 1, removed: 1});
  assert.equal(org.reconcileUndo(resumed, new Set(['a', 'b', 'unrelated'])), true);
  assert.equal(org.reconcileUndo(resumed, new Set(['a', 'b'])), false);
  assert.deepEqual({...org.summary(resumed.completed)}, {moved: 1, folders: 1, removed: 0});
  assert.equal(org.reconcileUndo(resumed, new Set(['c'])), true);
  assert.equal(resumed.rows[0].done, false);
  assert.deepEqual({...org.summary(resumed.completed)}, {moved: 0, folders: 0, removed: 0});
});

test('已选择或结果不明时不得跳到下一批', () => {
  const org = load();
  const draft = org.start(1, 2, [{id: 9}], 0.8, 20);
  draft.rows.push({aid: 9, selected: true, target: {folderId: 3}});
  assert.throws(() => org.advance(draft, 20));
  draft.rows[0] = {aid: 9, unknown: true};
  assert.throws(() => org.advance(draft, 20));
});

test('只有模型建议留在原夹的行没有决定，进入最后复审', () => {
  const org = load();
  const draft = org.start(1, 7, [{ id: 8 }], 0.8, 20);
  draft.rows.push({ aid: 8, suggestion: { folderId: 7, confidence: 0.9 }, selected: false, target: null });
  assert.equal(org.advance(draft, 20), 'review');
  assert.equal(draft.rows[0].aid, 8);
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
