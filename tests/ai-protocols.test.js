import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/ai-protocols.js'), 'utf8');

function loadAi({ ok = true, status = 200, response = {} } = {}) {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return { ok, status, text: async () => JSON.stringify(response) };
  };
  const sandbox = { fetch: fetchMock, Error, JSON, encodeURIComponent, console };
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
