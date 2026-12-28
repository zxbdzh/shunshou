import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sources = ['core/platforms', 'platforms/bilibili/adapter', 'lib/classify', 'lib/decision', 'content/video-flow'].map(name =>
  readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8'));

function session({ saved = [], auto = false, answer, pause = true } = {}) {
  const state = { active: true, writes: [], calls: 0, choosing: false };
  const folders = ['默认收藏夹', '早餐', '烘焙'].map((title, i) =>
    ({ title, id: i + 1, fav_state: Number(saved.includes(i + 1)) }));
  const settings = { baseUrl: 'https://example.invalid', model: 'demo', nativeFavorite: 'on',
    autoFavorite: auto, confidenceThreshold: 0.8, pauseOnFullscreenChoice: pause };
  const panel = {
    progress() {}, success() {}, error(text) { state.error = text; },
    alreadySaved(title, more) { state.existing = { title, more }; },
    recommend(options) { state.cards = options; }, picker(options) { state.picker = options; },
    reminder(title, open) { state.open = open; },
    chooseMode(target, originals, save) { state.decision = { target, originals, save }; }
  };
  const BAF = {
    storage: { getSettings: async () => settings, getPreferences: async () => [] },
    api: { getNav: async () => ({ isLogin: true, mid: 5 }), listFolders: async () => folders },
    videoSave: { async save(op) { state.writes.push(op); return { state: 'done', folderTitle: op.target.folderTitle }; } },
    preferences: { async recordCorrection() {} }
  };
  const runtime = { async sendMessage() {
    state.calls++;
    if (answer) return answer(state);
    return { ok: true, text: '{"suggestions":[{"folder":"早餐","confidence":0.94},{"folder":"烘焙","confidence":0.61}]}' };
  } };
  const context = vm.createContext({ BAF, chrome: { runtime }, URL, location: { href: 'https://www.bilibili.com/video/BV1xx?p=1' } });
  sources.forEach(source => vm.runInContext(source, context));
  state.run = triple => BAF.videoFlow.run({ triple, active: () => state.active, video: { title: '松饼' },
    resolveAid: async () => '88', show: () => panel, close() { state.active = false; },
    choose(enabled) { state.choosing = enabled; }, finish() { state.choosing = false; } });
  state.read = () => BAF.videoFlow.readLocations(async () => '88', () => state.active);
  return state;
}

test('默认先推荐，只有主动开启自动收藏且有把握才跳过选择', async () => {
  const manual = session();
  await manual.run();
  assert.ok(manual.choosing);
  assert.equal(manual.writes.length, 0);
  await manual.cards.select(manual.cards.suggestions[0]);
  assert.equal(manual.writes[0].mode, 'add');
  const auto = session({ auto: true });
  await auto.run();
  assert.equal(auto.writes[0].target.folderId, 2);
  assert.equal(auto.choosing, false);
});

test('已经收藏时即使开了自动收藏也要问，移动只动指定的一个原位置', async () => {
  const s = session({ saved: [1, 3], auto: true });
  await s.run();
  s.cards.select(s.cards.suggestions[0]);
  assert.equal(s.writes.length, 0);
  assert.equal(s.decision.originals.length, 2);
  await s.decision.save('move', s.decision.originals[1]);
  assert.equal(s.writes[0].from.id, 3);
  const found = session({ saved: [2, 3], auto: true });
  await found.run();
  assert.equal(found.error, undefined);
  assert.equal(found.existing.title, '早餐');
  assert.equal(found.choosing, false);
  found.existing.more();
  assert.equal(found.choosing, true);
  assert.equal(found.picker.folders.length, 3);
  assert.equal(found.writes.length, 0);
});

test('等待建议时关闭或换视频，迟到的自动收藏结果不能写入', async () => {
  const s = session({ auto: true, answer(state) {
    state.active = false;
    return { ok: true, text: '{"folder":"早餐","confidence":1}' };
  } });
  await s.run();
  assert.equal(s.calls, 1);
  assert.equal(s.writes.length, 0);
  assert.equal(s.cards, undefined);
});

test('AI 连接失败可直接手选和重试，主动搜索才按全屏开关暂停', async () => {
  for (const pause of [true, false]) {
    const s = session({ answer: () => ({ ok: false }), pause });
    await s.run();
    assert.equal(s.choosing, false);
    assert.equal(s.picker.folders.length, 3);
    s.picker.onPick();
    assert.equal(s.choosing, pause);
    await s.picker.retry();
    assert.equal(s.calls, 2);
    assert.equal(s.choosing, false);
    s.picker.select({ folderId: 3, folderTitle: '烘焙' });
    assert.equal(s.writes[0].target.folderId, 3);
  }
});

test('三连只提醒同账号同视频新增加的收藏，点开才询问再存一份或移动', async () => {
  const before = { mid: 5, aid: 88, originals: [{ id: 3 }] };
  for (const [saved, change] of [[[3], {}], [[], {}], [[1], { mid: 6 }], [[1], { aid: 89 }]]) {
    const s = session({ saved });
    await s.run({ ...before, ...change });
    assert.equal(s.calls, 0);
    assert.equal(s.open, undefined);
  }
  const s = session({ saved: [1, 3], auto: true });
  await s.run(before);
  assert.equal(s.choosing, false);
  s.open();
  assert.equal(s.choosing, true);
  assert.equal(s.writes.length, 0);
  await s.decision.save('copy');
  assert.equal(s.writes[0].mode, 'copy');
  assert.equal(s.writes[0].from, undefined);
});

test('读回收藏位置沿用适配器读到的原始 mid 和 aid 类型', async () => {
  const s = session({ saved: [1, 3] });
  const before = await s.read();
  assert.equal(before.mid, 5);
  assert.equal(before.aid, '88');
  assert.deepEqual(before.originals.map(f => f.id), [1, 3]);
  assert.equal(before.folders[2].fav_state, 1);
});
