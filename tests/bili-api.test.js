import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/bili-api.js'), 'utf8');

function loadApi({ cookie = 'bili_jct=tok123', response = { code: 0, data: {} }, responses = null } = {}) {
  const calls = [];
  let index = 0;
  const fetchMock = async (url, options) => {
    calls.push({ url, options });
    // responses 用于模拟连续多次响应（如先 412 再成功）
    if (responses) return responses[Math.min(index++, responses.length - 1)];
    return { json: async () => response };
  };
  const sandbox = {
    fetch: fetchMock,
    AbortSignal,
    document: { cookie },
    URLSearchParams,
    Error,
    console,
    // 退避等待在测试里立即执行，避免真实等待
    setTimeout: fn => { fn(); return 0; }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { api: sandbox.BAF.api, calls, document: sandbox.document };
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

test('传 rid 时带上 fav_state 查询参数', async () => {
  const { api, calls } = loadApi({ response: { code: 0, data: { list: [] } } });
  await api.listFolders(42, 836407270);
  // 带 rid 接口才会返回每项的 fav_state，三连后靠它判断视频在哪个夹
  assert.match(calls[0].url, /rid=836407270/);
  assert.match(calls[0].url, /type=2/);
});

test('接口返回 412 时退避重试，重试成功则正常返回', async () => {
  const html = () => ({ status: 412, json: async () => { throw new SyntaxError('Unexpected token <'); } });
  const { api, calls } = loadApi({
    responses: [
      html(),
      { status: 200, json: async () => ({ code: 0, data: { list: [{ id: 1, title: '默认收藏夹' }] } }) }
    ]
  });
  const list = await api.listFolders(42);
  assert.equal(list[0].title, '默认收藏夹');
  assert.equal(calls.length, 2); // 第一次 412，第二次成功
});

test('412 一直不解除时最终报错，不会无限重试', async () => {
  const html = () => ({ status: 412, json: async () => { throw new SyntaxError('Unexpected token <'); } });
  const { api, calls } = loadApi({
    responses: [html()]
  });
  await assert.rejects(() => api.listFolders(42), /非 JSON/);
  assert.equal(calls.length, 3); // 首次 + 两次退避重试
});

test('写操作遇到 412 不重发，交给调用方核对结果', async () => {
  const { api, calls } = loadApi({responses: [
    {json: async () => ({code: 0, data: {isLogin: true, mid: 42}})},
    {status: 412, json: async () => ({code: -412})}
  ]});
  await assert.rejects(api.createFolder({mid: 42, title: '旅行'}), err => err.code === -412);
  assert.deepEqual(calls.map(c => c.options.method), ['GET', 'POST']);
});

test('建夹或移动前账号不符、未登录、验证期间切换会话都不发 POST', async () => {
  for (const nav of [{mid: 7, isLogin: true}, {mid: 42, isLogin: false}, {mid: 42, isLogin: true}]) {
    const { api, calls, document } = loadApi({response: {code: 0, data: nav}});
    const pending = nav.mid === 7 ? api.createFolder({ mid: 42, title: '旅行' }) : api.moveResource({mid: 42, aid: 123});
    if (nav.mid === 42 && nav.isLogin) document.cookie = 'bili_jct=other';
    await assert.rejects(pending, /登录状态已变化/);
    assert.deepEqual(calls.map(c => c.options.method), ['GET']);
  }
});
test('移动收藏使用 POST 并带 csrf 与目标/原收藏夹', async () => {
  const { api, calls } = loadApi({response: {code: 0, data: {mid: 42, isLogin: true}}});
  await api.moveResource({ mid: 42, aid: 123, addMediaIds: [10], delMediaIds: [20] });

  const { url, options } = calls[1];
  assert.match(url, /x\/v3\/fav\/resource\/deal$/);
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
  const { api, calls } = loadApi({response: {code: 0, data: {mid: 42, isLogin: true}}});
  await api.createFolder({ mid: 42, title: 'AI 推荐' });

  const body = calls[1].options.body;
  assert.equal(body.get('title'), 'AI 推荐');
  assert.equal(body.get('privacy'), '1');
  assert.equal(body.get('csrf'), 'tok123');
});

test('写保护钩子在账号核验后、POST 前同步执行，抛错时不发送 POST', async () => {
  const { api, calls } = loadApi({ response: { code: 0, data: { mid: 42, isLogin: true } } });
  let hookCalls = 0;
  await api.moveResource({
    mid: 42,
    aid: 123,
    addMediaIds: [10],
    beforeSubmit() {
      hookCalls++;
      assert.deepEqual(calls.map(call => call.options.method), ['GET']);
    }
  });
  assert.equal(hookCalls, 1);
  assert.deepEqual(calls.map(call => call.options.method), ['GET', 'POST']);

  const blocked = loadApi({ response: { code: 0, data: { mid: 42, isLogin: true } } });
  await assert.rejects(blocked.api.createFolder({
    mid: 42,
    title: '不创建',
    beforeSubmit() { throw new Error('面板失效'); }
  }), /面板失效/);
  assert.deepEqual(blocked.calls.map(call => call.options.method), ['GET']);
});

test('接口返回非 0 code 时抛出带 code 的错误', async () => {
  const { api } = loadApi({ response: { code: -101, message: '账号未登录' } });
  await assert.rejects(() => api.getNav(), err => {
    assert.equal(err.name, 'BiliError');
    assert.equal(err.code, -101);
    return true;
  });
});
