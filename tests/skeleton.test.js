import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

test('使用 Manifest V3 且不申请全站权限', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.deepEqual(manifest.optional_permissions, ['scripting']);
  assert.ok(!manifest.host_permissions.some(origin => origin.includes('github.com')));
  assert.ok(!manifest.content_scripts.some(rule => rule.matches.some(origin => origin.includes('github.com'))));
});

test('仅首次安装打开示例，更新时不唤起页面或注入公告', () => {
  let installed;
  let opens = 0;
  const runtime = {
    onInstalled: { addListener(fn) { installed = fn; } },
    openOptionsPage() { opens++; },
    onMessage: { addListener() {} }
  };
  const source = readFileSync(join(root, manifest.background.service_worker), 'utf8');
  vm.runInNewContext(source, { chrome: { runtime }, importScripts() {} });
  for (const reason of ['update', 'chrome_update', 'shared_module_update']) installed({ reason });
  assert.equal(opens, 0);
  installed({ reason: 'install' });
  assert.equal(opens, 1);
  assert.ok(!manifest.content_scripts.some(script => script.js.includes('src/content/whatsnew.js')));
});

test('后台不把服务回显的敏感信息发给视频页或整理草稿', async () => {
  let receive;
  const runtime = {
    onInstalled: { addListener() {} },
    onMessage: { addListener(fn) { receive = fn; } }
  };
  const fail = async () => { throw Object.assign(new Error('private response'), { detail: 'private detail', status: 401 }); };
  const BAF = { ai: { callModel: fail }, websearch: { search: fail } };
  const source = readFileSync(join(root, manifest.background.service_worker), 'utf8');
  vm.runInNewContext(source, { chrome: { runtime }, importScripts() {}, BAF });
  for (const type of ['baf:classify', 'baf:search']) {
    const response = await new Promise(resolve => receive({ type }, {}, resolve));
    assert.equal(response.ok, false);
    assert.ok(response.error);
    assert.doesNotMatch(JSON.stringify(response), /private/);
  }
});
test('全站 bridge 先注入，视频页入口依赖它提供的 BAF.api', () => {
  // 全站条目负责给管理页当接口宿主；必须排在视频页条目之前，保证 BAF.api 已就绪。
  const bridge = manifest.content_scripts[0];
  assert.match(bridge.matches[0], /bilibili\.com\/\*/);
  assert.deepEqual(bridge.js, ['src/lib/bili-api.js', 'src/content/bridge.js']);

  const script = manifest.content_scripts[1];
  assert.match(script.matches[0], /bilibili\.com\/video/);
  // storage 必须最先加载，入口脚本必须最后，其余顺序不锁死。
  assert.equal(script.js[0], 'src/lib/storage.js');
  assert.equal(script.js.at(-1), 'src/content/content.js');
  const registry = script.js.indexOf('src/core/platforms.js');
  const adapter = script.js.indexOf('src/platforms/bilibili/adapter.js');
  assert.ok(registry >= 0 && registry < adapter && adapter < script.js.indexOf('src/content/video-flow.js'));
  for (const file of [...bridge.js, ...script.js]) {
    assert.ok(existsSync(join(root, file)), `缺少 ${file}`);
  }
});

test('设置页、管理页和后台入口文件都存在', () => {
  const files = [
    'src/pages/options.html',
    'src/pages/options.js',
    'src/pages/popup.html',
    'src/pages/popup.js',
    'src/pages/manage.html',
    'src/pages/manage.js',
    'src/background/service-worker.js'
  ];
  for (const file of files) {
    assert.ok(existsSync(join(root, file)), `缺少 ${file}`);
  }
});
