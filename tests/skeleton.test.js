import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

test('使用 Manifest V3 且不申请全站权限', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab']);
});

test('视频页内容脚本存在且按依赖顺序注入', () => {
  const script = manifest.content_scripts[0];
  assert.match(script.matches[0], /bilibili\.com\/video/);
  assert.deepEqual(script.js, ['src/lib/storage.js', 'src/content/content.js']);
  for (const file of script.js) {
    assert.ok(existsSync(join(root, file)), `缺少 ${file}`);
  }
});

test('设置页、管理页和后台入口文件都存在', () => {
  const files = [
    'src/pages/settings.html',
    'src/pages/settings.js',
    'src/pages/manage.html',
    'src/pages/manage.js',
    'src/background/service-worker.js'
  ];
  for (const file of files) {
    assert.ok(existsSync(join(root, file)), `缺少 ${file}`);
  }
});
