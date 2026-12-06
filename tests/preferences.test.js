import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/preferences.js'), 'utf8');

function loadPreferences(savePreference = async () => []) {
  const sandbox = { Map, Object, Array, String, Number, console };
  sandbox.globalThis = sandbox;
  sandbox.BAF = { storage: { savePreference } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.BAF.preferences;
}

test('同一收藏夹的改选合并计数并按次数排序', () => {
  const prefs = loadPreferences();
  const list = prefs.aggregate([
    { folderId: 2, folderTitle: '编程', videoTitle: 'a' },
    { folderId: 1, folderTitle: '默认', videoTitle: 'b' },
    { folderId: 2, folderTitle: '编程', videoTitle: 'c' },
    { folderId: 2, folderTitle: '编程', videoTitle: 'd' }
  ]);
  assert.equal(list.length, 2);
  assert.equal(list[0].folderTitle, '编程');
  assert.equal(list[0].count, 3);
  assert.equal(list[1].count, 1);
});

test('每个收藏夹最多保留 3 个样例视频', () => {
  const prefs = loadPreferences();
  const list = prefs.aggregate(
    ['a', 'b', 'c', 'd', 'e'].map(videoTitle => ({ folderId: 2, folderTitle: '编程', videoTitle }))
  );
  assert.equal(list[0].count, 5);
  assert.equal(list[0].samples.length, 3);
});

test('提示词摘要包含次数和样例', () => {
  const prefs = loadPreferences();
  const lines = prefs.toPromptLines([
    { folderId: 2, folderTitle: '编程', videoTitle: 'React 入门' },
    { folderId: 2, folderTitle: '编程', videoTitle: 'Vue 教程' }
  ]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /「编程」被手动改选 2 次/);
  assert.match(lines[0], /React 入门/);
});

test('空列表不产生摘要', () => {
  const prefs = loadPreferences();
  assert.equal(prefs.aggregate([]).length, 0);
  assert.equal(prefs.toPromptLines(undefined).length, 0);
});

test('记录纠正时带上视频、目标夹和原建议', async () => {
  let saved = null;
  const prefs = loadPreferences(async entry => {
    saved = entry;
    return [entry];
  });
  await prefs.recordCorrection({
    video: { title: 'React 入门' },
    folder: { folderId: 2, folderTitle: '编程' },
    suggested: { folderId: 1, folderTitle: '默认收藏夹' }
  });
  assert.equal(saved.videoTitle, 'React 入门');
  assert.equal(saved.folderId, 2);
  assert.equal(saved.folderTitle, '编程');
  assert.equal(saved.suggestedFolderTitle, '默认收藏夹');
});
