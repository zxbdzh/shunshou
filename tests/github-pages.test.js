// 扩展页 GitHub 界面的离线用例：设置页许可与管理页历史。不启动服务、不访问网络、不碰真实账号或 AI。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const SETTINGS = read('src/pages/platform-settings.js');
const HISTORY = read('src/pages/github-history.js');

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.listeners = {};
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.removed = false;
    this.classList = { add: name => { this.className = (this.className + ' ' + name).trim(); } };
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  addEventListener(type, handler) {
    (this.listeners[type] = this.listeners[type] || []).push(handler);
  }
  dispatch(type, event = {}) {
    for (const handler of [...(this.listeners[type] || [])]) handler(event);
  }
  click() {
    this.dispatch('click', { target: this });
  }
  remove() {
    this.removed = true;
    if (!this.parentElement) return;
    const index = this.parentElement.children.indexOf(this);
    if (index >= 0) this.parentElement.children.splice(index, 1);
    this.parentElement = null;
  }
  text() {
    return this.textContent + this.children.map(child => child.text()).join('');
  }
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children) walk(child, visit);
}

function buttons(host) {
  const found = [];
  walk(host, node => { if (node.tagName === 'BUTTON') found.push(node); });
  return found;
}

const label = (host, text) => buttons(host).find(node => node.textContent === text);
const labels = host => buttons(host).map(node => node.textContent);

async function flush() {
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
}

function ids(names) {
  const map = {};
  for (const name of names) map[name] = new El('div');
  return map;
}

const SETTINGS_IDS = ['githubEnabled', 'githubDisconnect', 'githubDisconnectHint', 'githubStatus', 'githubLoginHint', 'githubAI', 'githubAccount', 'githubAIState',
  'githubConsentAi', 'githubConsentManual', 'githubLearning', 'githubSave', 'githubClear', 'githubAIStatus',
  'githubCatalogStatus', 'githubClearCatalog', 'githubRetry'];

function settingsPage(state = {}) {
  const els = ids(SETTINGS_IDS);
  const sent = [];
  const defaults = {
    enabled: true,
    account: { id: '1', name: 'demo' },
    consent: false, origin: 'https://api.test', configured: true, learning: false,
    accountError: null
  };
  const current = { ...defaults, ...state };
  const timers = new Set();
  const setTimeout = (fn, ms) => { const timer = { fn, ms }; timers.add(timer); return timer; };
  const clearTimeout = timer => timers.delete(timer);
  const chrome = {
    runtime: {
      async sendMessage(message) {
        sent.push(structuredClone(message));
        if (message.type === 'platform:status') return { ok: true, enabled: current.enabled };
        if (message.type === 'platform:configure') { current.enabled = message.enabled; return { ok: true }; }
        if (message.type === 'github:account') {
          if (current.detect) return current.detect();
          if (current.accountError) return { ok: false, error: current.accountError };
          return { ok: true, account: current.account, consent: current.consent,
            origin: current.origin, configured: current.configured, learning: current.learning, catalogAt: current.catalogAt };
        }
        if (message.type === 'github:consent') {
          current.consent = message.consent;
          current.learning = message.learning;
          return { ok: true, account: current.account, consent: current.consent,
            origin: current.origin, configured: current.configured, learning: current.learning };
        }
        if (message.type === 'github:clearCatalog') {
          current.catalogAt = null;
          return { ok: true, account: current.account, catalogAt: null };
        }
        if (message.type === 'github:clear') {
          return { ok: true, account: current.account, consent: current.consent,
            origin: current.origin, configured: current.configured, learning: current.learning };
        }
        return { ok: false, error: '未知消息' };
      }
    },
    permissions: { async request() { return true; },
      async remove(grants) { current.removed = structuredClone(grants); return true; },
      async getAll() { return { origins: ['https://ai.test/*'], permissions: ['storage'] }; }
    },
    storage: { onChanged: { addListener(fn) { current.storageChanged = fn; } } }
  };
  const document = { getElementById: id => els[id] || null };
  const BAF = { storage: { getSettings: async () => ({ baseUrl: current.origin }) } };
  vm.runInNewContext(SETTINGS, { document, chrome, console, URL, BAF, setTimeout, clearTimeout });
  return { els, sent, current, timers, types: () => sent.map(message => message.type) };
}

const HISTORY_IDS = ['sec-github-history', 'github-history-status', 'github-history-login', 'github-history-list',
  'github-history-empty', 'github-history-refresh', 'nav-github', 'sec-batch', 'sec-history', 'nav-batch',
  'nav-history', 'topbar-title', 'topbar-sub'];

function historyPage({ records = [], account = { id: '1', name: 'demo' }, accountError = null, hash = '#github-history', reply, historyReply } = {}) {
  const els = ids(HISTORY_IDS);
  const sent = [];
  const chrome = {
    runtime: {
      async sendMessage(message) {
        sent.push(structuredClone(message));
        if (message.type === 'github:account') {
          return accountError ? { ok: false, error: accountError } : { ok: true, account, consent: false, origin: '', configured: true, learning: false };
        }
        if (message.type === 'github:history') return historyReply ? historyReply() : { ok: true, records: structuredClone(records) };
        return reply ? reply(message) : { ok: false, error: '未知消息' };
      }
    }
  };
  const document = { getElementById: id => els[id] || null, createElement: tag => new El(tag) };
  const location = { hash };
  vm.runInNewContext(HISTORY, { document, chrome, location, console });
  return { els, sent, types: () => sent.map(message => message.type) };
}

const record = (patch) => ({ id: 'op', repo: 'octo/repo', title: '下载工具', at: 1767000000000, status: 'saved', canRemove: false, ...patch });

test('设置页写明私密列表名现在和将来都会发送，清除习惯保留同意', () => {
  const html = read('src/pages/options.html');
  assert.match(html, /现在的私密列表和今后新建的列表/);
  assert.match(html, /id="githubConsentAi"/);
  assert.match(html, /id="githubConsentManual"/);
  assert.match(html, /id="githubLearning"/);
  assert.match(html, /清除这个账号的改选习惯（保留同意）/);
  assert.match(html, /platform-settings\.js/);
  // 平台控制位不算 AI 表单的未保存改动
  assert.match(read('src/pages/options.js'), /closest\?\.\('#sec-platforms'\)/);
});

test('账号检测卡住可见进度，五秒可重试，旧回复不能覆盖新账号', async () => {
  let release;
  const page = settingsPage({ detect: () => new Promise(resolve => { release = resolve; }) });
  const { els, current, timers } = page;
  await flush();
  assert.match(els.githubStatus.textContent, /正在检测/);
  assert.equal(els.githubAI.hidden, true);
  assert.equal(els.githubDisconnect.disabled, true);
  assert.equal(timers.size, 1);
  const [timer] = timers;
  assert.equal(timer.ms, 5000);
  timer.fn();
  await flush();
  assert.match(els.githubStatus.textContent, /超时/);
  assert.equal(els.githubLoginHint.hidden, false);
  assert.equal(els.githubRetry.disabled, false);
  current.detect = null;
  els.githubRetry.click();
  els.githubRetry.click();
  await flush();
  release({ ok: true, account: { id: '2', name: 'late' } });
  await flush();
  assert.equal(page.types().filter(v => v === 'github:account').length, 2);
  assert.equal(els.githubLoginHint.hidden, true);
  assert.equal(els.githubAI.hidden, false);
  assert.equal(els.githubDisconnect.disabled, false);
  assert.match(els.githubAccount.textContent, /demo/);
  assert.equal(timers.size, 0);
  assert.ok(page.types().every(v => ['platform:status', 'github:account'].includes(v)));
});

test('检测期间在其他页面关掉平台，迟到的账号不能恢复许可区', async () => {
  let release;
  const page = settingsPage({ detect: () => new Promise(resolve => { release = resolve; }) });
  await flush();
  page.current.enabled = false;
  page.current.storageChanged({ 'platform:github': { newValue: false } }, 'local');
  await flush();
  release({ ok: true, account: { id: '1', name: 'demo' } });
  await flush();
  assert.equal(page.els.githubAI.hidden, true);
  assert.equal(page.els.githubEnabled.checked, false);
  assert.equal(page.els.githubLoginHint.hidden, true);
});

test('账号冲突或保存前复查超时时，错误在可见区域，重新检测不重放保存', async () => {
  const page = settingsPage({ accountError: '同一窗口内有多个 GitHub 账号。' });
  const { els, current } = page;
  await flush();
  assert.match(els.githubStatus.textContent, /多个 GitHub 账号/);
  assert.equal(els.githubLoginHint.hidden, false);
  current.accountError = null;
  els.githubRetry.click();
  await flush();
  current.detect = () => new Promise(() => {});
  els.githubSave.click();
  await flush();
  const [timer] = page.timers;
  timer.fn();
  await flush();
  assert.match(els.githubStatus.textContent, /超时/);
  assert.equal(els.githubAI.hidden, true);
  assert.equal(els.githubLoginHint.hidden, false);
  current.detect = null;
  els.githubRetry.click();
  await flush();
  assert.equal(els.githubAI.hidden, false);
  assert.equal(page.types().includes('github:consent'), false);
});

test('撤权复核发现换号时不撤旧许可，显示新账号并保留下一次确认入口', async () => {
  const page = settingsPage({ consent: true });
  await flush();
  page.current.account = { id: '2', name: 'other' };
  page.els.githubDisconnect.click();
  await flush();
  assert.equal(page.current.removed, undefined);
  assert.equal(page.current.consent, true);
  assert.equal(page.els.githubDisconnect.disabled, false);
  assert.match(page.els.githubAccount.textContent, /other/);
  assert.match(page.els.githubAIStatus.textContent, /账号已变化/);
});

test('断开 GitHub 只撤本站权限和当前账号的 AI 许可，不清空历史或习惯', async () => {
  for (const shared of [true, false]) {
    const page = settingsPage({ consent: true, origin: shared ? 'https://github.com' : 'https://ai.test' });
    await flush();
    page.els.githubDisconnect.click();
    await flush();
    assert.equal(page.current.enabled, false);
    assert.equal(page.current.consent, false);
    assert.equal(page.types().includes('github:clear'), false);
    assert.deepEqual(page.current.removed, { permissions: ['scripting'], origins: shared ? [] : ['https://github.com/*'] });
  }
});
test('保存许可带账号和服务来源，账号或来源变化时先要求重新确认', async () => {
  const page = settingsPage();
  await flush();
  assert.equal(page.els.githubAI.hidden, false);
  assert.match(page.els.githubAccount.textContent, /demo/);

  page.els.githubConsentAi.checked = true;
  page.els.githubLearning.checked = true;
  page.els.githubConsentAi.dispatch('change', { target: page.els.githubConsentAi });
  page.els.githubSave.click();
  await flush();
  const consent = page.sent.find(message => message.type === 'github:consent');
  assert.deepEqual(consent, { type: 'github:consent', accountId: '1', origin: 'https://api.test', consent: true, learning: true });

  page.current.account = { id: '2', name: 'other' };
  page.els.githubSave.click();
  await flush();
  assert.equal(page.sent.filter(message => message.type === 'github:consent').length, 1, '换账号后不能沿用旧许可');
  assert.match(page.els.githubAIStatus.textContent, /账号已变化/);

  // 保持刚核对过的新账号不变，单独覆盖切换 AI 服务的情形。
  page.current.origin = 'https://other.test';
  page.els.githubSave.click();
  await flush();
  assert.equal(page.sent.filter(message => message.type === 'github:consent').length, 1, '换服务来源后不能沿用旧许可');
  assert.match(page.els.githubAIStatus.textContent, /服务来源已变化/);
});

test('独立清理列表目录，保留许可和改选习惯，不碰 GitHub', async () => {
  const page = settingsPage({ catalogAt: Date.now(), consent: true, learning: true });
  await flush();
  assert.match(page.els.githubCatalogStatus.textContent, /上次更新/);
  page.els.githubClearCatalog.click();
  await flush();
  assert.deepEqual(page.sent.at(-1), { type: 'github:clearCatalog', accountId: '1' });
  assert.equal(page.els.githubClearCatalog.disabled, true);
  assert.equal(page.current.consent && page.current.learning, true);
  assert.ok(!page.types().includes('github:clear'));
});

test('清除改选习惯要点两次才执行，且不改动同意', async () => {
  const page = settingsPage({ consent: true, learning: true });
  await flush();
  page.els.githubClear.click();
  await flush();
  assert.ok(!page.types().includes('github:clear'));
  assert.match(page.els.githubClear.textContent, /再点一次/);
  page.els.githubClear.click();
  await flush();
  assert.equal(page.sent.filter(message => message.type === 'github:clear').length, 1);
  assert.equal(page.current.consent, true);
  assert.match(page.els.githubAIStatus.textContent, /许可保持不变/);
});

test('未配置 AI 服务时不能选同意 AI，仍可选仅手动', async () => {
  const page = settingsPage({ configured: false });
  await flush();
  assert.equal(page.els.githubConsentAi.disabled, true);
  assert.equal(page.els.githubConsentManual.checked, true);
});

test('GitHub 历史入口不经过 B 站登录，账号不明时不展示记录', async () => {
  assert.match(read('src/pages/manage.js'), /location\.hash === '#github-history'\) return;/);
  const html = read('src/pages/manage.html');
  assert.ok(html.indexOf('manage.js') < html.indexOf('github-history.js'));

  const page = historyPage({ records: [record({})] });
  await flush();
  assert.equal(page.els['sec-batch'].hidden, true);
  assert.equal(page.els['nav-batch'].removed, true);
  assert.equal(page.els['sec-github-history'].hidden, false);
  assert.deepEqual(page.types(), ['github:account', 'github:history']);

  const unknown = historyPage({ records: [record({})], accountError: '请在同一窗口打开已登录的 GitHub 页面。' });
  await flush();
  assert.equal(unknown.els['github-history-list'].hidden, true);
  assert.equal(unknown.els['github-history-login'].hidden, false);
  assert.ok(!unknown.types().includes('github:history'));
  assert.match(unknown.els['github-history-status'].textContent, /GitHub/);
});

test('只有 saved 且可移出的记录要二次确认才发移出，移出不取消 Star', async () => {
  const page = historyPage({
    records: [record({ id: 'op1', status: 'saved', canRemove: true })],
    reply: () => ({ ok: true, record: record({ id: 'op1', status: 'removed', canRemove: false }) })
  });
  await flush();
  const list = page.els['github-history-list'];
  label(list, '从此列表移出').click();
  assert.ok(!page.types().includes('github:remove'), '第一次点击只展开确认');
  assert.match(list.text(), /移出不会取消 Star/);
  label(list, '确认移出').click();
  await flush();
  assert.deepEqual(page.sent.at(-1), { type: 'github:remove', accountId: '1', operationId: 'op1' });
  assert.equal(label(list, '从此列表移出'), undefined);
  assert.match(page.els['github-history-status'].textContent, /Star 保留/);
});

test('pending 只能核对，核对后仍待定才允许确认关闭', async () => {
  const page = historyPage({
    records: [record({ id: 'op2', status: 'pending' })],
    reply: message => message.type === 'github:verify'
      ? { ok: false, error: '结果待核对，请稍后重新核对。', code: 'pending' }
      : { ok: true, record: record({ id: 'op2', status: 'closed' }) }
  });
  await flush();
  const list = page.els['github-history-list'];
  assert.deepEqual(labels(list), ['核对']);
  label(list, '核对').click();
  await flush();
  assert.ok(page.types().includes('github:verify'));
  assert.ok(!page.types().includes('github:remove'));
  assert.ok(label(list, '关闭这条记录'), '核对后仍待定才出现关闭入口');
  label(list, '关闭这条记录').click();
  assert.ok(!page.types().includes('github:dismiss'), '关闭也要二次确认');
  label(list, '确认关闭').click();
  await flush();
  assert.deepEqual(page.sent.at(-1), { type: 'github:dismiss', accountId: '1', operationId: 'op2' });
});

test('partial 只给核对，不重放写入，也不给移出或关闭', async () => {
  const page = historyPage({ records: [record({ id: 'op3', status: 'partial', canRemove: true })] });
  await flush();
  assert.deepEqual(labels(page.els['github-history-list']), ['核对']);
  assert.ok(!page.types().some(type => ['github:save', 'github:remove', 'github:dismiss'].includes(type)));
});

test('未启用时不出现撤权入口，撤权和清除习惯排在日常保存之后', async () => {
  const html = read('src/pages/options.html');
  const save = html.indexOf('id="githubAIStatus"');
  assert.ok(save > 0);
  for (const id of ['githubClear', 'githubDisconnect']) {
    assert.ok(html.indexOf(`id="${id}"`) > save, `${id} 不应和保存许可排在同一排`);
  }
  assert.match(html, /class="platform-withdraw"/);
  assert.match(html, /id="githubDisconnect" type="button" class="btn danger-text"/);

  const page = settingsPage({ enabled: false });
  await flush();
  assert.equal(page.els.githubDisconnect.hidden, true);
  assert.equal(page.els.githubDisconnectHint.hidden, true);
  assert.equal(page.els.githubAI.hidden, true);
});

test('只有成功读到记录才显示空状态，账号不明或读取失败时都不显示', async () => {
  const empty = historyPage({ records: [] });
  await flush();
  assert.equal(empty.els['github-history-empty'].hidden, false);
  assert.equal(empty.els['github-history-list'].hidden, true);

  const unknown = historyPage({ accountError: '请在同一窗口打开已登录的 GitHub 页面。' });
  await flush();
  assert.equal(unknown.els['github-history-empty'].hidden, true);

  const failed = historyPage({ historyReply: () => ({ ok: false, error: '没能读取 GitHub 操作记录。' }) });
  await flush();
  assert.equal(failed.els['github-history-empty'].hidden, true);
  assert.match(failed.els['github-history-status'].textContent, /没能读取/);
});

test('记录的操作按钮收成一组，移出确认时文案和按钮同属一条', async () => {
  const page = historyPage({ records: [record({ id: 'op4', status: 'saved', canRemove: true })] });
  await flush();
  const li = page.els['github-history-list'].children[0];
  assert.deepEqual(li.children.map(node => node.className), ['meta', 'hist-actions']);
  assert.deepEqual(labels(li), ['从此列表移出']);

  label(li, '从此列表移出').click();
  // 点击后整行重绘，要取重绘后的那一行再核对。
  const confirmed = page.els['github-history-list'].children[0];
  assert.deepEqual(labels(confirmed), ['确认移出', '取消']);
  assert.match(confirmed.text(), /移出不会取消 Star/);
});

test('工具栏弹窗的 GitHub 状态和其他行同一种排版', () => {
  const html = read('src/pages/popup.html');
  assert.match(html, /<div id="github" class="row" hidden>/);
  assert.match(html, /<small id="githubHint">/);
  assert.ok(!html.includes('gh-account'));
});
