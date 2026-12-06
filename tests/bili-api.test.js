import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/bili-api.js'), 'utf8');

function loadApi({ cookie = 'bili_jct=tok123', response = { code: 0, data: {} } } = {}) {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push({ url, options });
    return { json: async () => response };
  };
  const sandbox = { fetch: fetchMock, document: { cookie }, URLSearchParams, Error, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { api: sandbox.BAF.api, calls };
}

test('从 cookie 读取 bili_jct 作为 csrf', () => {
  const { api } = loadApi({ cookie: 'SESSDATA=x; bili_jct=abc%2F1; DedeUserID=1' });
  assert.equal(api.csrfToken(), 'abc/1');
});

test('收藏夹列表按 mid 查询', async () => {
  const { api, calls } = loadApi({ response: { code: 0, data: { list: [{ id: 1, title: '默认收藏夹' }] } } });
  const list = await api.listFolders(42);
  assert.equal(list[0].title, '默认收藏夹');
  assert.match(calls[0].url, /up_mid=42/);
});

test('移动收藏使用 POST 并带 csrf 与目标/原收藏夹', async () => {
  const { api, calls } = loadApi();
  await api.moveResource({ aid: 123, addMediaIds: [10], delMediaIds: [20] });

  const { url, options } = calls[0];
  assert.match(url, /medialist\/gateway\/coll\/resource\/deal$/);
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'include');
  const body = options.body;
  assert.equal(body.get('rid'), '123');
  assert.equal(body.get('type'), '2');
  assert.equal(body.get('add_media_ids'), '10');
  assert.equal(body.get('del_media_ids'), '20');
  assert.equal(body.get('csrf'), 'tok123');
});

test('新建收藏夹默认私密并带 csrf', async () => {
  const { api, calls } = loadApi();
  await api.createFolder({ title: 'AI 推荐' });

  const body = calls[0].options.body;
  assert.equal(body.get('title'), 'AI 推荐');
  assert.equal(body.get('privacy'), '1');
  assert.equal(body.get('csrf'), 'tok123');
});

test('接口返回非 0 code 时抛出带 code 的错误', async () => {
  const { api } = loadApi({ response: { code: -101, message: '账号未登录' } });
  await assert.rejects(() => api.getNav(), err => {
    assert.equal(err.name, 'BiliError');
    assert.equal(err.code, -101);
    return true;
  });
});
