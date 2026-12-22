// 首装示例与 AI 服务引导的静态核对：页面必须引用脚本，示例不得出现任何真实调用。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(join(root, file), 'utf8');

function load(file) {
  const sandbox = { URL, Set, Object, Array, String, Number, Promise, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read(file), sandbox);
  return sandbox.BAF;
}

test('设置页按顺序加载服务引导、示例和主脚本', () => {
  const html = read('src/pages/options.html');
  const order = ['ai-services.js', 'demo.js', 'options.js'];
  const positions = order.map(name => html.indexOf(name));
  assert.ok(positions.every(p => p > 0), '三个脚本都要被引用');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, '主脚本必须最后加载');
});

test('示例视频是松饼，三选一里早餐是首选项', () => {
  const { demo } = load('src/pages/demo.js');
  assert.match(demo.VIDEO.title, /松饼/);
  assert.equal(demo.FOLDERS.length, 3);
  assert.equal(demo.FOLDERS[0].title, '早餐');
  assert.ok(demo.FOLDERS[0].confidence > demo.FOLDERS[1].confidence);
});

test('示例三个状态都写明是演示，且都能跳过', () => {
  const { demo } = load('src/pages/demo.js');
  for (const [state, picked] of [['intro', -1], ['pick', -1], ['done', 1]]) {
    const html = demo.render(state, picked);
    assert.match(html, /演示/);
    assert.match(html, /data-act="skip"/);
  }
  assert.match(demo.render('intro'), /data-act="start"/);
  assert.match(demo.render('done', 1), /已模拟收藏到「烘焙甜点」/);
  assert.match(demo.render('done', 1), /data-act="replay"/);
});

test('示例脚本不发起任何请求，也不读写存储', () => {
  const source = read('src/pages/demo.js');
  for (const forbidden of ['fetch(', 'chrome.', 'BAF.storage', 'XMLHttpRequest', 'callModel', 'BAF.api']) {
    assert.ok(!source.includes(forbidden), `示例里不应出现 ${forbidden}`);
  }
});

test('换服务时清空旧密钥，不把它带去新主机', () => {
  const { services } = load('src/pages/ai-services.js');
  const current = { protocol: 'chat', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-old', model: 'deepseek-chat' };
  assert.equal(services.detect(current), 'deepseek');
  // 自定义保持原样
  assert.deepEqual(services.applyProvider(current, 'custom'), current);

  const next = services.applyProvider(current, 'claude');
  assert.equal(next.protocol, 'anthropic');
  assert.equal(next.baseUrl, 'https://api.anthropic.com/v1');
  assert.equal(next.apiKey, '');
});

test('五种服务都给出获取密钥的说明，常见服务各有指引链接', () => {
  const { services } = load('src/pages/ai-services.js');
  assert.deepEqual(services.PROVIDERS.map(p => p.id), ['deepseek', 'openai', 'claude', 'gemini', 'custom']);
  for (const preset of services.PROVIDERS) assert.ok(preset.keyHint, `${preset.id} 缺少说明`);
  for (const id of ['deepseek', 'openai', 'claude', 'gemini']) {
    assert.match(services.byId(id).keyUrl, /^https:\/\//);
  }
});

test('模型列表按协议解析，密钥只进请求头', async () => {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }, { id: 'a' }] })
    };
  };
  const sandbox = { fetch: fetchMock, AbortSignal: { timeout: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('src/pages/ai-services.js'), sandbox);

  const list = await sandbox.BAF.services.listModels({
    protocol: 'chat',
    baseUrl: 'https://api.example.com/v1/',
    apiKey: 'k'
  });
  assert.deepEqual(list, ['a', 'b']);
  assert.equal(calls[0].url, 'https://api.example.com/v1/models');
  assert.equal(calls[0].options.headers.authorization, 'Bearer k');
});

test('模型列表读取失败时只报状态码，不回显密钥', async () => {
  const fetchMock = async () => ({
    ok: false,
    status: 401,
    text: async () => JSON.stringify({ error: { message: 'invalid key' } })
  });
  const sandbox = { fetch: fetchMock, AbortSignal: { timeout: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('src/pages/ai-services.js'), sandbox);

  await assert.rejects(
    sandbox.BAF.services.listModels({ protocol: 'chat', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-secret' }),
    error => /HTTP 401/.test(error.message) && !error.message.includes('sk-secret')
  );
});

test('Gemini 的模型名去掉 models/ 前缀，密钥走查询参数', async () => {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ models: [{ name: 'models/gemini-2.0-flash' }] })
    };
  };
  const sandbox = { fetch: fetchMock, AbortSignal: { timeout: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('src/pages/ai-services.js'), sandbox);

  const list = await sandbox.BAF.services.listModels({
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'k'
  });
  assert.deepEqual(list, ['gemini-2.0-flash']);
  assert.match(calls[0].url, /\/models\?key=k$/);
});

test('设置页写入了全屏暂停开关，弹窗去掉了首次问卷和联网快捷项', () => {
  const options = read('src/pages/options.html');
  assert.match(options, /id="pauseOnFullscreenChoice"/);
  assert.match(options, /id="testSave"/);
  assert.match(options, /id="saveOnly"/);
  assert.match(options, /id="loadModels"/);
  assert.match(options, /id="checkUpdate"/, '保留手工检查更新入口');

  const popup = read('src/pages/popup.html');
  for (const gone of ['askNative', 'askYes', 'askNo', 'id="webProvider"', 'select id=']) {
    assert.ok(!popup.includes(gone), `弹窗里不应再有 ${gone}`);
  }
  assert.match(popup, /AI 收藏/);
  assert.match(popup, /自动收藏/);
  assert.match(popup, /三连后提醒/);
  assert.match(popup, /去体验/);
  assert.match(popup, /去设置/);
  assert.match(popup, /manage\.html#sec-history/);
});

test('测试失败不保存，测试期间改过设置也不保存', () => {
  const source = read('src/pages/options.js');
  // 失败分支里不能出现保存调用
  const failBranch = source.slice(source.indexOf('连接失败，原来的设置没有改动'), source.indexOf('if (revision !== startRevision)'));
  assert.ok(!failBranch.includes('saveSettings'), '失败分支不能写设置');
  const staleBranch = source.slice(source.indexOf('if (revision !== startRevision)'), source.indexOf('连接成功：'));
  assert.ok(!staleBranch.includes('saveSettings'), '表单过期时不能写设置');
});

test('读取设置失败时不填默认值，也不允许保存', () => {
  const source = read('src/pages/options.js');
  const catchBlock = source.slice(source.indexOf('读取设置失败'), source.indexOf('fillForm(settings)'));
  assert.ok(!catchBlock.includes('fillForm'), '读失败不能拿默认值填表单');
  assert.match(catchBlock, /setBusy\(true\)/);
});

test('弹窗保存失败时回读真实设置，不留在假状态', () => {
  const source = read('src/pages/popup.js');
  const catchBlock = source.slice(source.indexOf('保存失败：'), source.indexOf('function openSettings'));
  assert.match(catchBlock, /await load\(\)/);
  assert.match(source, /读取设置失败/);
});
