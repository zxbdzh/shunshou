import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/lib/websearch.js'), 'utf8');

function loadSearch({ ok = true, status = 200, response = {}, rejectWith = null } = {}) {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    if (rejectWith) throw rejectWith;
    return { ok, status, text: async () => JSON.stringify(response) };
  };
  const sandbox = {
    fetch: fetchMock,
    Error,
    JSON,
    AbortController,
    setTimeout,
    clearTimeout,
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { search: sandbox.BAF.websearch, calls };
}

test('搜索词只拼公开的视频信息', () => {
  const { search } = loadSearch();
  const query = search.buildQuery({
    title: '曼波：快速排序',
    upName: '某某UP',
    tags: ['算法', '排序'],
    desc: '用曼波讲解快排'
  });
  assert.match(query, /曼波：快速排序/);
  assert.match(query, /某某UP/);
  assert.match(query, /算法/);
  assert.match(query, /用曼波讲解快排/);
  // 不含账号相关字段
  assert.ok(!/mid|cookie|aid/i.test(query));
});

test('Tavily 解析 results 并带 Bearer Key', async () => {
  const { search, calls } = loadSearch({
    response: { results: [{ title: 'T1', url: 'https://a', content: 'S1' }] }
  });
  const results = await search.search('tavily', 'tv-key', 'q');
  // vm 上下文里的数组原型不同，转成本域对象再比较
  assert.deepEqual(JSON.parse(JSON.stringify(results)), [{ title: 'T1', url: 'https://a', snippet: 'S1' }]);
  assert.equal(calls[0].url, 'https://api.tavily.com/search');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.authorization, 'Bearer tv-key');
  assert.equal(calls[0].body.max_results, 5);
});

test('AnySearch 解析 data.results，snippet 缺失时用 content', async () => {
  const { search, calls } = loadSearch({
    response: { data: { results: [{ title: 'A1', url: 'https://b', content: '长正文' }] } }
  });
  const results = await search.search('anysearch', 'as-key', 'q');
  assert.deepEqual(JSON.parse(JSON.stringify(results)), [{ title: 'A1', url: 'https://b', snippet: '长正文' }]);
  assert.equal(calls[0].url, 'https://api.anysearch.com/v1/search');
});

test('搜索服务报错时抛出带状态码的错误', async () => {
  const { search } = loadSearch({ ok: false, status: 429, response: { message: 'rate limited' } });
  await assert.rejects(
    () => search.search('tavily', 'k', 'q'),
    err => {
      assert.equal(err.status, 429);
      return true;
    }
  );
});

test('超时被归一成「搜索超时」', async () => {
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
  const { search } = loadSearch({ rejectWith: abort });
  await assert.rejects(() => search.search('tavily', 'k', 'q'), /搜索超时/);
});

test('未知 provider 直接报错', async () => {
  const { search } = loadSearch();
  await assert.rejects(() => search.search('bing', '', 'q'), /没有可用的搜索服务/);
});

test('toPromptLines 截断条数与摘要长度', () => {
  const { search } = loadSearch();
  const lines = search.toPromptLines(
    Array.from({ length: 8 }, (_, i) => ({ title: `T${i}`, snippet: 'x'.repeat(500) })),
    5,
    180
  ).split('\n');
  assert.equal(lines.length, 5);
  assert.ok(lines[0].length < 220);
});
