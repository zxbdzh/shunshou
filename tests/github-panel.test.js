// GitHub 面板离线用例：不启动服务、不访问网络、不碰真实账号和 AI。
// 共用面板用替身，只验证消息契约、按钮文案和「只有真实点击才提交」。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const PANEL_SOURCE = readFileSync(new URL('../src/platforms/github/panel.js', import.meta.url), 'utf8');

class Node {
  constructor(tag) {
    this.tagName = String(tag || '').toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.attrs = Object.create(null);
    this.listeners = Object.create(null);
    this.className = '';
    this.textContent = '';
    this.classList = { add: name => { this.className = (this.className + ' ' + name).trim(); } };
    this.disabled = false;
    this.hidden = false;
    this.value = '';
    this.checked = false;
    this.tabIndex = -1;
    this.style = {};
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
  set innerHTML(value) {
    // 面板只允许内联内置图标，这里只保留一个 svg 占位节点。
    this.children = value.includes('<svg') ? [new Node('svg')] : [];
    for (const child of this.children) child.parentElement = this;
  }
  get firstElementChild() { return this.children[0] || null; }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }
  addEventListener(type, handler) { (this.listeners[type] = this.listeners[type] || []).push(handler); }
  dispatch(type, event = {}) {
    const payload = Object.assign({
      type,
      isTrusted: event.isTrusted === true,
      preventDefault() {},
      stopPropagation() {}
    }, event);
    for (const handler of [...(this.listeners[type] || [])]) handler(payload);
  }
  focus() { this.focused = true; }
  querySelectorAll() { return []; }
  getRootNode() { return null; }
}

function walk(root, visit) {
  for (const child of root.children) {
    visit(child);
    walk(child, visit);
  }
}

function textOf(root) {
  let text = root.textContent || '';
  for (const child of root.children) text += ' ' + textOf(child);
  return text;
}

function findAll(root, predicate) {
  const found = [];
  walk(root, node => { if (predicate(node)) found.push(node); });
  return found;
}

function buttonByText(root, text) {
  return findAll(root, node => node.tagName === 'BUTTON' && !node.hidden && textOf(node).includes(text))[0] || null;
}
// 面板分正文与底栏两棵树：任何一侧的节点都要能找到。
function buttonAnywhere(ctx, text) {
  return buttonByText(ctx.body(), text) || buttonByText(ctx.dock(), text);
}
function inputAnywhere(ctx, label) {
  const match = node => node.tagName === 'INPUT' && node.getAttribute('aria-label') === label;
  return findAll(ctx.body(), match)[0] || findAll(ctx.dock(), match)[0] || null;
}

function snapshot({ starred = false } = {}) {
  return {
    platform: 'github',
    complete: true,
    account: { id: 'u-1', name: 'alice' },
    item: { id: 'R-1', title: 'octo/demo', kind: 'repository' },
    collections: [{ id: 'L1', title: '下载工具' }, { id: 'L2', title: '开发工具' }],
    membershipIds: ['L1'],
    details: { starred }
  };
}

function setup(responses = {}) {
  const sent = [];
  const calls = { update: 0, close: 0, reread: 0 };
  let body = null;
  let dock = null;
  let onClose = null;
  const runtime = {
    sendMessage(message) {
      sent.push(structuredClone(message));
      const handler = responses[message.type];
      return Promise.resolve(typeof handler === 'function' ? handler(message) : (handler || { ok: true }));
    }
  };
  const document = {
    createElement: tag => new Node(tag),
    body: { appendChild() {} }
  };
  const sandbox = { document, chrome: { runtime }, console, Promise, setTimeout };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  sandbox.BAF = {
    snapshotPanel: {
      icon: () => new Node('svg'),
      open(options) {
        body = new Node('div');
        dock = new Node('div');
        onClose = options.onClose;
        const api = {
          update() { calls.update++; options.renderContent(body, options, api, dock); },
          close() { calls.close++; }
        };
        options.renderContent(body, options, api, dock);
        return api;
      }
    }
  };
  vm.runInContext(PANEL_SOURCE, sandbox);
  return {
    sent,
    calls,
    body: () => body,
    dock: () => dock,
    text: () => textOf(body) + ' ' + textOf(dock),
    panel: sandbox.BAF.githubPanel.open({
      requestId: 'req-1',
      subtitle: 'octo/demo',
      onReread: () => { calls.reread++; }
    }),
    close() { if (onClose) onClose(); }
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

test('读取后展示已有位置优先、已加入计数和明确的提交文案', async () => {
  const ctx = setup();
  ctx.panel.show(snapshot({ starred: false }));
  await flush();
  const text = ctx.text();
  assert.match(text, /已加入 1 \/ 2/);
  assert.ok(text.indexOf('下载工具') < text.indexOf('开发工具'), '已加入的位置排最前');
  assert.match(text, /未 Star/);
  assert.equal(buttonAnywhere(ctx, '请选择列表或填写新名称'), null, '未选目标时不显示禁用提交');
  assert.ok(buttonAnywhere(ctx, '新建列表'), '首屏底栏只留新建入口');
  const rows = findAll(ctx.body(), node => node.tagName === 'LI');
  assert.equal(rows.length, 2);
  assert.ok(rows[0].className.includes('joined'), '已加入行带高亮');
  assert.ok(rows[0].getAttribute('aria-disabled') === 'true', '已加入行不可选');
  assert.equal(rows[1].getAttribute('aria-selected'), 'false');

  rows[1].dispatch('click', { isTrusted: true });
  assert.match(ctx.text(), /Star 并加入「开发工具」/);
  rows[1].dispatch('click', { isTrusted: true });
  assert.equal(buttonAnywhere(ctx, 'Star 并加入「开发工具」'), null, '再点一次取消选择');
});

test('新建默认公开、可改私密，文字写清是否 Star', async () => {
  const ctx = setup();
  ctx.panel.show(snapshot({ starred: true }));
  await flush();
  buttonAnywhere(ctx, '新建列表').dispatch('click', { isTrusted: true });
  const input = inputAnywhere(ctx, '新建列表名称');
  const box = findAll(ctx.dock(), node => node.tagName === 'INPUT' && node.type === 'checkbox')[0];
  assert.ok(input && box, '展开后底栏出现新建输入框与私密开关');
  input.value = '新列表';
  input.dispatch('input');
  assert.match(ctx.text(), /新建公开列表「新列表」并加入（已 Star）/);
  box.checked = true;
  box.dispatch('change');
  assert.match(ctx.text(), /新建私密列表「新列表」并加入（已 Star）/);
});

test('不可信点击不提交，真实点击只发一次 github:save', async () => {
  const ctx = setup({ 'github:save': { ok: true, record: { id: 'op-1', repo: 'octo/demo', title: '开发工具', at: 1, status: 'saved', canRemove: true } } });
  ctx.panel.show(snapshot());
  await flush();
  const rows = findAll(ctx.body(), node => node.tagName === 'LI');
  rows[1].dispatch('click', { isTrusted: true });
  const submit = buttonByText(ctx.dock(), 'Star 并加入「开发工具」');
  assert.ok(submit);
  submit.dispatch('click', { isTrusted: false });
  await flush();
  assert.equal(ctx.sent.filter(m => m.type === 'github:save').length, 0);

  submit.dispatch('click', { isTrusted: true });
  submit.dispatch('click', { isTrusted: true });
  await flush();
  const saves = ctx.sent.filter(m => m.type === 'github:save');
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0], { type: 'github:save', requestId: 'req-1', collectionId: 'L2' });
  assert.match(ctx.text(), /已加入「开发工具」/);
  assert.ok(ctx.calls.update > 0, '状态变化经过共用面板 update');
});

test('AI 提议的新列表只预填草稿，用户改名并确认私密后才发新建请求', async () => {
  const ctx = setup({ 'github:recommend': { ok: true, suggestions: [], newTitle: '开源工具' } });
  ctx.panel.show({ ...snapshot({ starred: true }), canRecommend: true });
  await flush();
  buttonByText(ctx.body(), '用「开源工具」新建').dispatch('click', { isTrusted: true });
  const input = inputAnywhere(ctx, '新建列表名称');
  assert.equal(input.value, '开源工具');
  assert.equal(ctx.sent.length, 1);
  input.value = '开源资料';
  input.dispatch('input');
  const box = findAll(ctx.dock(), n => n.tagName === 'INPUT' && n.type === 'checkbox')[0];
  assert.equal(box.checked, false);
  box.checked = true;
  box.dispatch('change');
  assert.equal(ctx.sent.some(m => m.type === 'github:save'), false);
  buttonByText(ctx.dock(), '新建私密列表「开源资料」').dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(ctx.sent.filter(m => m.type === 'github:save'), [
    { type: 'github:save', requestId: 'req-1', create: { title: '开源资料', isPrivate: true } }
  ]);
});

test('新建提交带 create 载荷，默认公开', async () => {
  const ctx = setup({ 'github:save': { ok: false, error: 'GitHub 没有完成这次写入。', code: 'failed' } });
  ctx.panel.show(snapshot());
  await flush();
  buttonByText(ctx.dock(), '新建列表').dispatch('click', { isTrusted: true });
  const input = inputAnywhere(ctx, '新建列表名称');
  input.value = '新列表';
  input.dispatch('input');
  buttonByText(ctx.dock(), '新建公开列表').dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(ctx.sent.find(m => m.type === 'github:save'),
    { type: 'github:save', requestId: 'req-1', create: { title: '新列表', isPrivate: false } });
  assert.match(ctx.text(), /没有完成这次写入/);
  assert.equal(buttonByText(ctx.body(), '重试'), null, '消费过的请求不得重放');
  assert.ok(buttonByText(ctx.body(), '重新读取'));
});

test('保存时底栏展示真实阶段，迟到进度不回退、不能重发或盖过结果', async () => {
  let respond;
  const ctx = setup({ 'github:save': () => new Promise(resolve => { respond = resolve; }) });
  ctx.panel.show(snapshot());
  findAll(ctx.body(), node => node.tagName === 'LI')[1].dispatch('click', { isTrusted: true });
  const submit = buttonByText(ctx.dock(), 'Star 并加入');
  submit.dispatch('click', { isTrusted: true });
  await flush();
  assert.match(textOf(ctx.dock()), /1\/3.*核对收藏位置/);
  const updates = ctx.calls.update;
  ctx.panel.progress('saving');
  assert.match(textOf(ctx.dock()), /2\/3.*保存到 GitHub/);
  ctx.panel.progress('verifying');
  ctx.panel.progress('saving');
  submit.dispatch('click', { isTrusted: true });
  assert.match(textOf(ctx.dock()), /3\/3.*核对保存结果/);
  assert.equal(ctx.calls.update, updates);
  assert.equal(ctx.sent.length, 1);
  respond({ ok: true, record: { id: 'op', title: '开发工具', status: 'saved' } });
  await flush();
  ctx.panel.progress('saving');
  assert.match(ctx.text(), /已加入「开发工具」/);
  assert.match(ctx.text(), /已 Star/);
  assert.doesNotMatch(ctx.text(), /正在保存|未 Star/);
});

test('待核对只能核对，不提供重试写入', async () => {
  const ctx = setup({ 'github:save': { ok: false, code: 'pending', error: '结果待核对', record: { id: 'op-2', repo: 'octo/demo', title: '开发工具', at: 1, status: 'pending', canRemove: false } } });
  ctx.panel.show(snapshot());
  await flush();
  findAll(ctx.body(), node => node.tagName === 'LI')[1].dispatch('click', { isTrusted: true });
  buttonByText(ctx.dock(), 'Star 并加入').dispatch('click', { isTrusted: true });
  await flush();
  assert.match(ctx.text(), /结果待核对/);
  assert.equal(buttonByText(ctx.body(), '重试'), null, '待核对不重放写入');
  const verify = buttonByText(ctx.body(), '核对');
  assert.ok(verify);
  verify.dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(ctx.sent.find(m => m.type === 'github:verify'), { type: 'github:verify', operationId: 'op-2' });
});

test('只有 saved 且 canRemove 才能进入移出确认，确认后才发 github:remove', async () => {
  const ctx = setup({ 'github:save': { ok: true, record: { id: 'op-3', repo: 'octo/demo', title: '开发工具', at: 1, status: 'saved', canRemove: true } } });
  ctx.panel.show(snapshot());
  await flush();
  findAll(ctx.body(), node => node.tagName === 'LI')[1].dispatch('click', { isTrusted: true });
  buttonByText(ctx.dock(), 'Star 并加入').dispatch('click', { isTrusted: true });
  await flush();
  assert.equal(ctx.sent.filter(m => m.type === 'github:remove').length, 0, '未确认不发移出');
  buttonByText(ctx.body(), '移出').dispatch('click', { isTrusted: true });
  assert.match(ctx.text(), /确认从「开发工具」移出/);
  assert.equal(ctx.sent.filter(m => m.type === 'github:remove').length, 0);
  buttonByText(ctx.body(), '确认移出').dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(ctx.sent.find(m => m.type === 'github:remove'), { type: 'github:remove', operationId: 'op-3' });
});

test('saved 但不可移出的记录没有移出入口，部分成功只能重新读取', async () => {
  const noRemove = setup({ 'github:save': { ok: true, record: { id: 'op-4', repo: 'octo/demo', title: '开发工具', at: 1, status: 'saved', canRemove: false } } });
  noRemove.panel.show(snapshot());
  await flush();
  findAll(noRemove.body(), node => node.tagName === 'LI')[1].dispatch('click', { isTrusted: true });
  buttonByText(noRemove.dock(), 'Star 并加入').dispatch('click', { isTrusted: true });
  await flush();
  assert.equal(buttonByText(noRemove.body(), '移出'), null);

  const partial = setup({ 'github:save': { ok: true, record: { id: 'op-5', repo: 'octo/demo', title: '开发工具', at: 1, status: 'partial', canRemove: false } } });
  partial.panel.show(snapshot());
  await flush();
  findAll(partial.body(), node => node.tagName === 'LI')[1].dispatch('click', { isTrusted: true });
  buttonByText(partial.dock(), 'Star 并加入').dispatch('click', { isTrusted: true });
  await flush();
  assert.match(partial.text(), /只完成了一部分/);
  assert.equal(buttonByText(partial.body(), '重试'), null);
  assert.equal(buttonByText(partial.body(), '移出'), null);
  assert.ok(buttonByText(partial.body(), '重新读取'));
});

test('推荐是独立消息：手选不等待，失败可重试，未同意引导去设置，越界建议被丢弃', async () => {
  const ctx = setup({
    'github:recommend': { ok: true, summary: '命令行工具', suggestions: [{ id: 'L2', reason: '同类' }, { id: 'X', reason: '不存在' }], newTitle: '' }
  });
  ctx.panel.show(snapshot());
  await flush();
  findAll(ctx.body(), node => node.tagName === 'LI')[1].dispatch('click', { isTrusted: true });
  buttonByText(ctx.body(), 'AI 推荐').dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(ctx.sent.find(m => m.type === 'github:recommend'), { type: 'github:recommend', requestId: 'req-1', explicit: true });
  assert.match(ctx.text(), /命令行工具/);
  assert.match(ctx.text(), /同类/);
  assert.ok(!ctx.text().includes('不存在'), '不在目录里的建议不展示');
  assert.match(ctx.text(), /推荐/);

  const denied = setup({ 'github:recommend': { ok: false, code: 'consent', error: '这个账号还没有同意。' } });
  denied.panel.show(snapshot());
  await flush();
  buttonByText(denied.body(), 'AI 推荐').dispatch('click', { isTrusted: true });
  await flush();
  assert.match(denied.text(), /还没有同意/);
  assert.equal(buttonByText(denied.body(), '重试推荐'), null);
  buttonByText(denied.body(), '打开设置').dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(denied.sent.find(m => m.type === 'github:open'),
    { type: 'github:open', page: 'settings' });

  const failed = setup({ 'github:recommend': { ok: false, code: 'failed', error: 'AI 暂时用不了。' } });
  failed.panel.show(snapshot());
  await flush();
  buttonByText(failed.body(), 'AI 推荐').dispatch('click', { isTrusted: true });
  await flush();
  assert.ok(buttonByText(failed.body(), '重试推荐'));
});

test('唤醒后无法再推荐时保留已选目标，重新读取不重放旧请求', async () => {
  const ctx = setup({ 'github:recommend': { ok: false, code: 'stale', error: '请先重新读取仓库。' } });
  ctx.panel.show(snapshot());
  findAll(ctx.body(), node => node.tagName === 'LI')[1].dispatch('click', { isTrusted: true });
  buttonByText(ctx.body(), 'AI 推荐').dispatch('click', { isTrusted: true });
  await flush();
  assert.ok(buttonByText(ctx.dock(), 'Star 并加入「开发工具」'));
  assert.equal(buttonByText(ctx.body(), '重试推荐'), null);
  buttonByText(ctx.body(), '重新读取仓库').dispatch('click', { isTrusted: true });
  assert.equal(ctx.calls.reread, 1);
  assert.deepEqual(ctx.sent.map(m => m.type), ['github:recommend']);
});

test('授权后的推荐首选可一次确认；未点击时不提交，未授权时不自动请求', async () => {
  const ctx = setup({ 'github:recommend': { ok: true, summary: '工具', suggestions: [{id:'L2', reason:'用途匹配'}] } });
  ctx.panel.show({ ...snapshot(), canRecommend: true });
  await flush();
  assert.deepEqual(ctx.sent.map(m => m.type), ['github:recommend']);
  const quick = buttonByText(ctx.body(), 'Star 并加入「开发工具」');
  quick.dispatch('click', { isTrusted: false });
  quick.dispatch('click', { isTrusted: true });
  quick.dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(ctx.sent.map(m => m.type), ['github:recommend', 'github:save']);
  const manual = setup();
  manual.panel.show(snapshot());
  await flush();
  assert.equal(manual.sent.length, 0);
});
function preselect(ctx) {
  ctx.panel.preview({ accountId: 'u-1', collections: snapshot().collections }, 'alice');
  assert.ok(!ctx.dock().hidden);
  assert.equal(buttonAnywhere(ctx, 'AI 推荐'), null);
  assert.equal(buttonAnywhere(ctx, '新建列表'), null);
  const search = inputAnywhere(ctx, '搜索已有列表');
  search.value = '开发';
  search.dispatch('input');
  const row = findAll(ctx.body(), n => n.tagName === 'LI')[0];
  row.dispatch('click', { isTrusted: true });
  assert.match(ctx.text(), /已预选/);
  assert.equal(buttonAnywhere(ctx, 'Star 并加入'), null);
}

test('预选不提交，核对后按编号保留改名目标和搜索，不自动推荐', async () => {
  const ctx = setup();
  preselect(ctx);
  const fresh = snapshot();
  fresh.collections[1].title = '工程';
  ctx.panel.show({ ...fresh, canRecommend: true });
  await flush();
  assert.deepEqual(ctx.sent, []);
  assert.equal(inputAnywhere(ctx, '搜索已有列表').value, '开发');
  assert.match(ctx.text(), /开发工具」已改名为「工程/);
  assert.ok(buttonByText(ctx.dock(), 'Star 并加入「工程」'));
  buttonByText(ctx.body(), 'AI 推荐').dispatch('click', { isTrusted: true });
  await flush();
  assert.equal(ctx.sent[0].explicit, true);
});

test('原编号消失即使同名也不能提交，已加入时也不重复提交', async () => {
  for (const joined of [true, false]) {
    const ctx = setup();
    preselect(ctx);
    const fresh = snapshot();
    if (joined) fresh.membershipIds.push('L2');
    else fresh.collections[1].id = 'different';
    ctx.panel.show({ ...fresh, canRecommend: true });
    await flush();
    assert.match(ctx.text(), joined ? /无需重复提交/ : /请重新选择/);
    assert.equal(buttonAnywhere(ctx, 'Star 并加入'), null);
    assert.deepEqual(ctx.sent, []);
  }
});

test('失败只保留经核实的同账号预选，重新读取绑定新请求，未核实则隐藏', async () => {
  const ctx = setup();
  preselect(ctx);
  ctx.panel.fail('菜单未打开', 'u-1');
  assert.match(ctx.text(), /目录未更新/);
  assert.equal(buttonAnywhere(ctx, 'AI 推荐'), null);
  buttonAnywhere(ctx, '重新读取').dispatch('click', { isTrusted: true });
  assert.equal(ctx.calls.reread, 1);
  ctx.panel.retry('req-2');
  ctx.panel.show(snapshot());
  buttonByText(ctx.dock(), 'Star 并加入').dispatch('click', { isTrusted: true });
  await flush();
  assert.deepEqual(ctx.sent, [{ type: 'github:save', requestId: 'req-2', collectionId: 'L2' }]);
  const other = setup();
  preselect(other);
  other.panel.fail('账号已变化', 'u-2');
  assert.doesNotMatch(other.text(), /开发工具/);
});

test('预选末行后失败增高底栏仍贴底，清除预览后不残留目录和搜索词', () => {
  const ctx = setup();
  preselect(ctx);
  const body = ctx.body();
  Object.assign(body, { scrollHeight: 1000, clientHeight: 400, scrollTop: 590 });
  ctx.panel.fail('网络中断', 'u-1');
  // 模拟节点不做浏览器的最大值裁剪，赋为 scrollHeight 即表示滚到末尾。
  assert.equal(body.scrollTop, body.scrollHeight);
  ctx.panel.clearPreview();
  assert.doesNotMatch(ctx.text(), /开发工具|已预选/);
  assert.match(ctx.text(), /目录缓存已清除/);
  assert.deepEqual(ctx.sent, []);
});

test('读取失败只显示错误，不发任何写入或 AI 消息', async () => {
  const ctx = setup();
  ctx.panel.fail('列表没有读全，请重新打开。');
  await flush();
  assert.match(ctx.text(), /没有读全/);
  assert.deepEqual(ctx.sent, []);
});
