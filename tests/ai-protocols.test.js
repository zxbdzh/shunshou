import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/ai-protocols.js'), 'utf8');

function loadAi({ ok = true, status = 200, response = {}, responses = null } = {}) {
  const calls = [];
  let index = 0;
  const fetchMock = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    // responses 用于模拟连续多次响应（如先因工具报错再降级成功）
    if (responses) {
      const next = responses[Math.min(index++, responses.length - 1)];
      return {
        ok: next.ok !== false,
        status: next.status || 200,
        text: async () => JSON.stringify(next.response || {})
      };
    }
    return { ok, status, text: async () => JSON.stringify(response) };
  };
  const sandbox = { fetch: fetchMock, AbortSignal, Error, JSON, encodeURIComponent, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { ai: sandbox.BAF.ai, calls };
}

const base = { baseUrl: 'https://api.example.com/v1/', apiKey: 'sk-test', model: 'm1' };

test('Chat Completions 发送 system/user 消息并解析 choices', async () => {
  const { ai, calls } = loadAi({ response: { choices: [{ message: { content: '默认收藏夹' } }] } });
  const { text } = await ai.callModel({ ...base, protocol: 'chat' }, { system: 'S', user: 'U' });

  assert.equal(text, '默认收藏夹');
  assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.authorization, 'Bearer sk-test');
  assert.deepEqual(calls[0].body.messages[0], { role: 'system', content: 'S' });
});

test('Responses 使用 input_text 结构，并从 output 数组取文本', async () => {
  const { ai, calls } = loadAi({
    response: { output: [{ content: [{ type: 'output_text', text: 'A' }, { text: 'B' }] }] }
  });
  const { text } = await ai.callModel({ ...base, protocol: 'responses' }, { system: 'S', user: 'U' });

  assert.equal(text, 'AB');
  assert.equal(calls[0].url, 'https://api.example.com/v1/responses');
  assert.deepEqual(calls[0].body.input[1], { role: 'user', content: [{ type: 'input_text', text: 'U' }] });
});

test('Anthropic 把 system 放顶层并使用 x-api-key', async () => {
  const { ai, calls } = loadAi({ response: { content: [{ type: 'text', text: 'OK' }] } });
  const { text } = await ai.callModel({ ...base, protocol: 'anthropic' }, { system: 'S', user: 'U' });

  assert.equal(text, 'OK');
  assert.equal(calls[0].options.headers['x-api-key'], 'sk-test');
  assert.equal(calls[0].options.headers['anthropic-version'], '2023-06-01');
  assert.equal(calls[0].body.system, 'S');
  assert.equal(calls[0].body.messages.length, 1);
});

test('Gemini 把 Key 放在查询串并解析 candidates', async () => {
  const { ai, calls } = loadAi({ response: { candidates: [{ content: { parts: [{ text: 'G' }] } }] } });
  const { text } = await ai.callModel({ ...base, protocol: 'gemini' }, { system: 'S', user: 'U' });

  assert.equal(text, 'G');
  assert.match(calls[0].url, /models\/m1:generateContent\?key=sk-test$/);
  assert.equal(calls[0].body.contents[0].parts[0].text, 'U');
});

test('HTTP 失败抛 AIError 且错误信息不含 Key', async () => {
  const { ai } = loadAi({ ok: false, status: 401, response: { error: { message: 'invalid key' } } });
  await assert.rejects(
    () => ai.callModel({ ...base, protocol: 'chat' }, { system: 'S', user: 'U' }),
    err => {
      assert.equal(err.name, 'AIError');
      assert.equal(err.status, 401);
      assert.match(err.detail, /invalid key/);
      assert.ok(!err.message.includes('sk-test'));
      return true;
    }
  );
});

test('开启联网时按协议带上对应工具定义', async () => {
  const { ai, calls } = loadAi({ response: { choices: [{ message: { content: 'OK' } }] } });
  await ai.callModel({ ...base, protocol: 'chat' }, { system: 'S', user: 'U', webSearch: true });
  assert.deepEqual(calls[0].body.tools, [{ type: 'web_search' }]);

  const ant = loadAi({ response: { content: [{ type: 'text', text: 'OK' }] } });
  await ant.ai.callModel({ ...base, protocol: 'anthropic' }, { system: 'S', user: 'U', webSearch: true });
  assert.deepEqual(ant.calls[0].body.tools, [{ type: 'web_search_20250305', name: 'web_search' }]);

  const gem = loadAi({ response: { candidates: [{ content: { parts: [{ text: 'OK' }] } }] } });
  await gem.ai.callModel({ ...base, protocol: 'gemini' }, { system: 'S', user: 'U', webSearch: true });
  assert.deepEqual(gem.calls[0].body.tools, [{ google_search: {} }]);
});

test('服务商不支持联网工具时降级重试，第二次不带 tools', async () => {
  const { ai, calls } = loadAi({
    responses: [
      { ok: false, status: 400, response: { error: { message: 'unknown tool: web_search' } } },
      { response: { choices: [{ message: { content: '降级成功' } }] } }
    ]
  });
  const { text } = await ai.callModel({ ...base, protocol: 'chat' }, { system: 'S', user: 'U', webSearch: true });
  assert.equal(text, '降级成功');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].body.tools);
  assert.equal(calls[1].body.tools, undefined);
});

test('密钥错误不触发降级重试', async () => {
  const { ai, calls } = loadAi({
    responses: [{ ok: false, status: 401, response: { error: { message: 'invalid key' } } }]
  });
  await assert.rejects(
    () => ai.callModel({ ...base, protocol: 'chat' }, { system: 'S', user: 'U', webSearch: true })
  );
  assert.equal(calls.length, 1);
});
