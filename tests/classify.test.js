import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function load(file) {
  const sandbox = { JSON, String, Number, Math, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(join(root, file), 'utf8'), sandbox);
  return sandbox.BAF;
}

const folders = [
  { id: 1, title: '默认收藏夹', media_count: 40 },
  { id: 2, title: '编程', media_count: 12 }
];

test('提示词包含视频信息和收藏夹列表', () => {
  const { classify } = load('src/lib/classify.js');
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
