import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sources = ['src/lib/storage.js', 'src/background/github-ai.js']
  .map(file => readFileSync(join(root, file), 'utf8'));

const settings = { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'key', model: 'deepseek-chat' };

function snapshot() {
  return {
    platform: 'github',
    account: { id: '78591', name: 'demo' },
    item: { id: '42', title: 'demo/project', kind: 'repository' },
    collections: [
      { id: '12', title: '下载工具' },
      { id: '13', title: '视频创作' },
      { id: '14', title: '待读' }
    ],
    membershipIds: ['13'],
    complete: true,
    details: {
      starred: true,
      about: '下载视频的小工具',
      topics: ['pytorch', 'download'],
      language: 'TypeScript',
      readme: '# Demo\n[![badge](https://img.shields.io/x.svg)](https://example.com)\n```js\nconst secret = 1;\n```\n把视频保存到本地的命令行工具'
    }
  };
}

function background({ aiSettings = settings, reply = '{}' } = {}) {
  const store = { baf_settings: aiSettings };
  const calls = [];
  const chrome = {
    runtime: {},
    storage: {
      local: {
        get(key, cb) { cb(store[key] === undefined ? {} : { [key]: store[key] }); },
        set(values, cb) { Object.assign(store, values); if (cb) cb(); }
      }
    }
  };
  const sandbox = { chrome, URL, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const code of sources) vm.runInContext(code, sandbox);
  sandbox.BAF.ai = {
    async callModel(config, messages) {
      calls.push({ config, system: messages.system, user: messages.user });
      if (reply instanceof Error) throw reply;
      return { text: reply };
    }
  };
  return { ai: sandbox.BAF.githubAI, store, calls };
}

const demo = { id: '78591', name: 'demo' };

// vm 里创建的对象属于另一个 realm，原型不同，先转成普通数据再比较
const plain = value => JSON.parse(JSON.stringify(value));

test('同意按账号和服务来源绑定，换来源或换账号后失效', async () => {
  const bg = background();
  assert.deepEqual(plain(await bg.ai.state(demo)), {
    consent: false, origin: 'https://api.deepseek.com', configured: true, learning: false
  });

  const bound = await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com', learning: true });
  assert.equal(bound.consent, true);
  assert.equal(bound.learning, true);
  // 同一浏览器里的另一个账号不能继承这次同意
  assert.equal((await bg.ai.state({ id: '78592', name: 'other' })).consent, false);

  const revoked = await bg.ai.configure(demo, { consent: false });
  assert.equal(revoked.consent, false);
  assert.equal(revoked.learning, false);

  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com', learning: true });
  // 换 AI 服务地址后旧同意不能继续用于新请求
  bg.store.baf_settings = { ...settings, baseUrl: 'https://api.openai.com/v1' };
  assert.equal((await bg.ai.state(demo)).consent, false);
});

test('缺少账号或服务地址时不写同意', async () => {
  const fallback = background();
  await assert.rejects(fallback.ai.configure({ id: 'github:demo', name: 'demo' },
    { consent: true, origin: 'https://api.deepseek.com' }), /账号/);
  assert.equal(fallback.store.baf_github_ai, undefined);
  const bg = background();
  await assert.rejects(bg.ai.configure({ name: 'demo' }, { consent: true, origin: 'https://api.deepseek.com' }), /账号/);
  await assert.rejects(bg.ai.configure(demo, { consent: true, origin: 'api.deepseek.com' }), /地址/);
  assert.equal(bg.store.baf_github_ai, undefined);
});

test('未配置、未同意或列表不完整时不向 AI 发请求', async () => {
  const snap = snapshot();
  const unconfigured = background({ aiSettings: { apiKey: '', model: '' } });
  assert.equal((await unconfigured.ai.recommend(snap)).code, 'unconfigured');

  const bg = background();
  assert.equal((await bg.ai.recommend(snap)).code, 'consent');
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });
  const partial = await bg.ai.recommend({ ...snap, complete: false });
  assert.equal(partial.ok, false);
  assert.equal(partial.code, 'failed');
  assert.equal(bg.calls.length, 0);
});

test('推荐只发编号与脱敏资料，越界和重复序号被丢弃', async () => {
  const reply = '```json\n{"summary":"<b>下载工具</b>类","category":"下载工具",' +
    '"suggestions":[{"index":1,"reason":"<i>工具</i>"},{"index":9,"reason":"越界"},' +
    '{"index":1,"reason":"重复"},{"index":2,"reason":"创作"},{"index":3,"reason":"读"}]}\n```';
  const bg = background({ reply });
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });

  const result = await bg.ai.recommend(snapshot());
  assert.equal(result.ok, true);
  assert.equal(result.summary, '下载工具类');
  assert.equal(result.category, '下载工具');
  assert.deepEqual(plain(result.suggestions), [
    { id: '12', reason: '工具' },
    { id: '13', reason: '创作' },
    { id: '14', reason: '读' }
  ]);

  const { user, config } = bg.calls[0];
  assert.equal(config.apiKey, 'key');
  assert.match(user, /1\. 下载工具/);
  assert.match(user, /把视频保存到本地的命令行工具/);
  // 真实列表 ID、账号 ID、徽章链接和代码块都不发
  assert.doesNotMatch(user, /\b1[234]\b/);
  assert.doesNotMatch(user, /78591/);
  assert.doesNotMatch(user, /shields\.io|const secret|example\.com/);
});

test('推荐提示词按项目类型区分扩展和独立框架，无对应类型列表时再看用途', async () => {
  const bg = background();
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });
  const agents = { id: '31', title: '智能体协作与流程编排' };
  const plugins = { id: '32', title: '技能包与协议扩展' };
  const extension = 'Pi extension for async subagent delegation with truncation, artifacts, and session sharing';
  const cases = [
    ['nicobailon/pi-subagents', extension, [agents, plugins]],
    ['demo/framework', 'Standalone multi-agent framework with plugin and MCP support', [plugins, agents]],
    ['nicobailon/pi-subagents', extension, [agents]]
  ];

  // 检查实际请求，避免用预设的模型回答验证排名。
  for (const [title, about, collections] of cases) {
    const snap = snapshot();
    await bg.ai.recommend({ ...snap, item: { ...snap.item, title }, details: { about }, collections, membershipIds: [] });
  }
  assert.equal(bg.calls.length, cases.length);
  const { system } = bg.calls[0];
  assert.match(system, /先.*项目.*类型.*再.*用途/);
  assert.match(system, /Skill.*MCP Server.*插件.*扩展.*优先.*扩展/);
  assert.match(system, /独立.*Agent 框架.*自动化平台.*优先.*自动化/);
  assert.match(system, /没有匹配的类型列表.*用途/);
  assert.doesNotMatch(system, /pi-subagents|智能体协作与流程编排|技能包与协议扩展/);
  cases.forEach(([title, about, lists], i) => {
    const call = bg.calls[i];
    assert.equal(call.system, system);
    assert.ok(call.user.includes(`仓库：${title}`));
    assert.ok(call.user.includes(`About：${about}`));
    const numbered = lists.map((list, index) => `${index + 1}. ${list.title}`);
    assert.deepEqual(call.user.split('\n').filter(line => /^\d+\. /.test(line)), numbered);
  });
});

test('无合适列表时给可改名建议，重名和无效输出不采纳', async () => {
  const rename = background({ reply: '{"summary":"待归类","category":"其他","suggestions":[],"newTitle":{"title":"新工具","reason":"没找到合适的"}}' });
  await rename.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });
  assert.deepEqual(plain((await rename.ai.recommend(snapshot())).newTitle), { title: '新工具', reason: '没找到合适的' });

  const duplicate = background({ reply: '{"suggestions":[],"newTitle":{"title":"下载工具"}}' });
  await duplicate.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });
  assert.equal((await duplicate.ai.recommend(snapshot())).newTitle, undefined);

  const broken = background({ reply: '我建议加到你喜欢的列表里' });
  await broken.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });
  const invalid = await broken.ai.recommend(snapshot());
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'failed');
});

test('AI 失败只给通用提示，不转发服务端原文', async () => {
  const bg = background({ reply: new Error('401 invalid key sk-secret 私密列表') });
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });
  const result = await bg.ai.recommend(snapshot());
  assert.deepEqual(Object.keys(result).sort(), ['code', 'error', 'ok']);
  assert.equal(result.code, 'failed');
  assert.doesNotMatch(result.error, /sk-secret|私密列表|401/);
});

test('学习只记分类关键词，统计里不带仓库名或列表名', async () => {
  const reply = '{"summary":"下载工具","category":"下载工具","suggestions":[{"index":1,"reason":"工具"}]}';
  const bg = background({ reply });
  const snap = snapshot();
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com', learning: true });
  const recommendation = await bg.ai.recommend(snap);

  // 选中推荐首位不算改选；没有有效推荐、分类不是固定关键词都不学
  assert.deepEqual(plain(await bg.ai.learn(snap, recommendation, '12')), { ok: true, learned: false });
  assert.deepEqual(plain(await bg.ai.learn(snap, { category: '下载工具', suggestions: [] }, '13')), { ok: true, learned: false });
  assert.deepEqual(plain(await bg.ai.learn(snap, { category: 'demo/project', suggestions: [{ id: '12' }] }, '13')),
    { ok: true, learned: false });
  assert.equal(bg.store.baf_github_learning, undefined);

  assert.deepEqual(plain(await bg.ai.learn(snap, recommendation, '13')), { ok: true, learned: true });
  // 本机只记用途与归属 ID，已删除列表的历史不会进入新请求。
  assert.deepEqual(plain(await bg.ai.learn(
    { ...snap, collections: snap.collections.concat([{ id: '15', title: '旧私密名' }]) }, recommendation, '15')),
    { ok: true, learned: true });
  assert.deepEqual(plain(bg.store.baf_github_learning['78591']), [
    { category: '下载工具', collectionId: '13' }, { category: '下载工具', collectionId: '15' }
  ]);

  await bg.ai.recommend(snap);
  const { user } = bg.calls[bg.calls.length - 1];
  const learned = user.slice(user.indexOf('本账号改选习惯'));
  assert.match(learned, /下载工具类用途改选第 2 项 1 次/);
  assert.doesNotMatch(learned, /13|15/);
  assert.doesNotMatch(learned, /「|视频创作|旧私密名/);

  // 关闭学习后不再记录，也不再发送改选统计
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com', learning: false });
  assert.deepEqual(plain(await bg.ai.learn(snap, recommendation, '14')), { ok: true, learned: false });
  await bg.ai.recommend(snap);
  assert.doesNotMatch(bg.calls[bg.calls.length - 1].user, /改选/);
});

test('clear 只清改选偏好，不撤销同意，也不动其他账号', async () => {
  const bg = background();
  const snap = snapshot();
  const other = { id: '78592', name: 'other' };
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com', learning: true });
  await bg.ai.configure(other, { consent: true, origin: 'https://api.deepseek.com', learning: true });
  const recommendation = { category: '下载工具', suggestions: [{ id: '12' }] };
  await bg.ai.learn(snap, recommendation, '13');
  await bg.ai.learn({ ...snap, account: other, collections: snap.collections.concat([{ id: '21', title: '别人的列表' }]) },
    recommendation, '21');

  const cleared = await bg.ai.clear(demo);
  assert.equal(cleared.consent, true);
  assert.equal(cleared.learning, true);
  assert.equal(bg.store.baf_github_ai['78591'].consent, true);
  assert.equal(bg.store.baf_github_learning['78591'], undefined);
  assert.deepEqual(plain(bg.store.baf_github_learning['78592']), [{ category: '下载工具', collectionId: '21' }]);

  await bg.ai.recommend(snap);
  assert.doesNotMatch(bg.calls[bg.calls.length - 1].user, /改选/);
});

test('configure 不接受等待期间已改掉的旧服务地址', async () => {
  const bg = background();
  // 调用方拿着旧来源来同意，但设置里已经换成另一家服务
  bg.store.baf_settings = { ...settings, baseUrl: 'https://api.openai.com/v1' };
  await assert.rejects(bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' }), /刚刚改过/);
  assert.equal(bg.store.baf_github_ai, undefined);
  assert.equal((await bg.ai.configure(demo, { consent: false })).consent, false);
});

test('推荐发送前复核面板、账号和服务设置，过期就不发', async () => {
  const bg = background();
  const snap = snapshot();
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com' });

  // 面板已关闭或账号已切走 → 不发
  const stale = await bg.ai.recommend(snap, async () => false);
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'failed');
  assert.equal(bg.calls.length, 0);

  // 等待期间换了 AI 服务来源 → 旧同意和旧地址都不能发
  const moved = await bg.ai.recommend(snap, async () => {
    bg.store.baf_settings = { ...settings, baseUrl: 'https://api.openai.com/v1' };
    return true;
  });
  assert.equal(moved.code, 'consent');
  assert.equal(bg.calls.length, 0);

  // 同一来源换了密钥 → 不能拿旧密钥发
  bg.store.baf_settings = settings;
  const rotated = await bg.ai.recommend(snap, async () => {
    bg.store.baf_settings = { ...settings, apiKey: 'new-key' };
    return true;
  });
  assert.equal(rotated.code, 'failed');
  assert.equal(bg.calls.length, 0);

  let checks = 0;
  const closed = await bg.ai.recommend(snap, async () => ++checks === 1);
  assert.equal(closed.ok, false);
  assert.equal(bg.calls.length, 0);
  // 面板仍有效、设置没变 → 正常发
  assert.equal((await bg.ai.recommend(snap, async () => true)).ok, true);
  assert.equal(bg.calls.length, 1);
});

test('本账号最多保留最近 500 条改选', async () => {
  const bg = background();
  const snap = snapshot();
  await bg.ai.configure(demo, { consent: true, origin: 'https://api.deepseek.com', learning: true });
  const counts = Array.from({ length: 500 }, (_, i) => ({ category: '旧类' + i, collectionId: '12' }));
  bg.store.baf_github_learning = { '78591': counts };

  await bg.ai.learn(snap, { category: '下载工具', suggestions: [{ id: '12' }] }, '13');
  const kept = plain(bg.store.baf_github_learning['78591']);
  assert.equal(kept.length, 500);
  assert.equal(kept[0].category, '旧类1');
  assert.equal(kept.at(-1).collectionId, '13');
});
