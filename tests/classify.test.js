import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function load(...files) {
  const sandbox = { JSON, String, Number, Math, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of files) {
    vm.runInContext(readFileSync(join(root, file), 'utf8'), sandbox);
  }
  return sandbox.BAF;
}

const folders = [
  { id: 1, title: '默认收藏夹', media_count: 40 },
  { id: 2, title: '编程', media_count: 12 }
];

test('提示词包含视频信息和收藏夹列表', () => {
  const { classify } = load('src/lib/prompts.js', 'src/lib/classify.js');
  const prompt = classify.buildPrompt(
    { title: 'React 入门', upName: '某 UP', tags: ['前端'], zone: '科技' },
    folders,
    [{ videoTitle: 'Vue 教程', folderTitle: '编程' }]
  );
  assert.match(prompt, /React 入门/);
  assert.match(prompt, /编程（12 个视频）/);
  assert.match(prompt, /Vue 教程/);
});

test('解析带代码块的模型输出并匹配收藏夹', () => {
  const { classify } = load('src/lib/classify.js');
  const text = '```json\n{"folder":"编程","confidence":0.86,"reason":"前端教程"}\n```';
  const s = classify.parseSuggestion(text, folders);
  assert.equal(s.folderId, 2);
  assert.equal(s.confidence, 0.86);
  assert.equal(s.reason, '前端教程');
});

test('收藏夹不存在时返回 null', () => {
  const { classify } = load('src/lib/classify.js');
  assert.equal(classify.parseSuggestion('{"folder":"不存在","confidence":0.9}', folders), null);
  assert.equal(classify.parseSuggestion('{"folder":"默认","confidence":1}', folders), null);
  assert.equal(classify.parseSuggestion('{"folder":"编程","confidence":1}', [...folders, { id: 3, title: '编程' }]), null);
});

test('置信度被限制在 0 到 1', () => {
  const { classify } = load('src/lib/classify.js');
  assert.equal(classify.parseSuggestion('{"folder":"编程","confidence":1.7}', folders).confidence, 1);
  assert.equal(classify.parseSuggestion('{"folder":"编程","confidence":-1}', folders).confidence, 0);
});

test('是否确认取决于开关和门槛', () => {
  const { decision } = load('src/lib/decision.js');
  const s = { confidence: 0.9 };
  assert.equal(decision.needsConfirm(s, { autoFavorite: false, confidenceThreshold: 0.8 }), true);
  assert.equal(decision.needsConfirm(s, { autoFavorite: true, confidenceThreshold: 0.8 }), false);
  assert.equal(decision.needsConfirm({ confidence: 0.5 }, { autoFavorite: true, confidenceThreshold: 0.8 }), true);
});

test('多候选按把握排序并去掉重复收藏夹', () => {
  const { classify } = load('src/lib/classify.js');
  const text = JSON.stringify({
    suggestions: [
      { folder: '默认收藏夹', confidence: 0.4, reason: 'a' },
      { folder: '编程', confidence: 0.9, reason: 'b' },
      { folder: '编程', confidence: 0.7, reason: '重复' }
    ]
  });
  const list = classify.parseSuggestions(text, folders);
  assert.equal(list.length, 2);
  assert.equal(list[0].folderTitle, '编程');
  assert.equal(list[0].confidence, 0.9);
});

test('有匹配建议时不采用新建建议', () => {
  const { classify } = load('src/lib/classify.js');
  const plan = classify.parsePlan(
    JSON.stringify({
      suggestions: [{ folder: '编程', confidence: 0.8, reason: 'x' }],
      newFolder: { title: '新夹', reason: 'y' }
    }),
    folders
  );
  assert.equal(plan.suggestions.length, 1);
  assert.equal(plan.newFolder, null);
});

test('没有匹配建议时给出新建建议', () => {
  const { classify } = load('src/lib/classify.js');
  const plan = classify.parsePlan(
    JSON.stringify({ suggestions: [], newFolder: { title: '机器学习', reason: '没有合适的' } }),
    folders
  );
  assert.equal(plan.suggestions.length, 0);
  assert.equal(plan.newFolder.title, '机器学习');
  assert.equal(plan.newFolder.reason, '没有合适的');
});

test('新建建议与现有收藏夹重名或标题为空时忽略', () => {
  const { classify } = load('src/lib/classify.js');
  const dup = classify.parsePlan(
    JSON.stringify({ suggestions: [], newFolder: { title: '编程', reason: 'x' } }),
    folders
  );
  assert.equal(dup.newFolder, null);
  const empty = classify.parsePlan(JSON.stringify({ suggestions: [], newFolder: { title: '  ' } }), folders);
  assert.equal(empty.newFolder, null);
});

test('评论摘要只保留前几条并截断', () => {
  const { prompts } = load('src/lib/prompts.js');
  const replies = Array.from({ length: 8 }, (_, i) => ({
    content: { message: `第${i}条评论 `.repeat(20) }
  }));
  const text = prompts.summarizeComments(replies);
  assert.equal(text.split(' / ').length, 5);
  assert.ok(text.split(' / ')[0].length <= 80);
});

test('联网搜索结果拼进提示词并标注仅供参考', () => {
  const { classify } = load('src/lib/prompts.js', 'src/lib/classify.js');
  const prompt = classify.buildPrompt(
    { title: '曼波：快速排序', tags: ['算法'], desc: '' },
    folders,
    [],
    '1. 快速排序 - 维基百科：一种分治排序算法'
  );
  assert.match(prompt, /联网搜索结果/);
  assert.match(prompt, /仅供参考/);
  assert.match(prompt, /快速排序 - 维基百科/);
});

test('没有搜索结果时不出现联网段落', () => {
  const { classify } = load('src/lib/prompts.js', 'src/lib/classify.js');
  const prompt = classify.buildPrompt({ title: 'T', tags: [], desc: '' }, folders, []);
  assert.ok(!/联网搜索结果/.test(prompt));
});
