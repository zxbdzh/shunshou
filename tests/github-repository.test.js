// GitHub 仓库页只读脚本的离线模拟：不连接真实浏览器、账号或网络。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = ['details.js', 'repository.js'].map(file =>
  readFileSync(new URL('../src/platforms/github/' + file, import.meta.url), 'utf8')).join('\n');

const REPO = 'octocat/hello-world';
const LOGIN = 'octocat';
const SELECT = {
  toggle: 'button[data-testid="star-dropdown-button"][aria-haspopup="dialog"]',
  star: 'button[data-testid="star-button"]',
  dialog: '[role="dialog"]',
  listbox: 'ul[role="listbox"][aria-multiselectable="true"]',
  option: 'li[role="option"]',
  filter: 'input:not([type="hidden"]):not([hidden]):not([aria-hidden="true"]), textarea:not([hidden]):not([aria-hidden="true"])',
  busy: '[role="progressbar"], [aria-busy="true"], [data-loading="true"]',
  alert: '[role="alert"], [role="alertdialog"]'
};

function element(tagName, attributes = {}, children = [], clicked = null) {
  const node = {
    tagName: tagName.toUpperCase(),
    attributes: { ...attributes },
    children,
    textContent: '',
    _value: '',
    checked: attributes.checked === true,
    indeterminate: false,
    disabled: attributes.disabled === true,
    labels: attributes.labels || null,
    parentElement: null,
    isConnected: true,
    getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; },
    querySelector(selector) { return select(this, selector)[0] || null; },
    querySelectorAll(selector) { return select(this, selector); },
    closest(selector) {
      for (let current = this; current; current = current.parentElement) {
        if (selector === '[role="dialog"]' && current.getAttribute('role') === 'dialog') return current;
      }
      return null;
    },
    dispatchEvent(event) { if (this.onEvent) this.onEvent(event); },
    click() { if (clicked) clicked.push(this); if (this.onClick) this.onClick(); }
  };
  for (const child of children) child.parentElement = node;
  Object.defineProperty(node, 'value', {
    get() { return this._value || ''; },
    set(value) { this._value = String(value); }
  });
  Object.defineProperty(node, 'childElementCount', { get() { return this.children.length; } });
  return node;
}
function select(root, selector) {
  const softHidden = node => node.getAttribute('hidden') === null && node.getAttribute('aria-hidden') !== 'true';
  if (selector === '[role="dialog"] input[type="checkbox"]') {
    const inDialog = node => {
      for (let current = node.parentElement; current; current = current.parentElement) {
        if (current.getAttribute('role') === 'dialog') return true;
      }
      return false;
    };
    return collect(root, node => node.tagName === 'INPUT' && node.getAttribute('type') === 'checkbox' && inDialog(node));
  }
  const matches = {
    [SELECT.option]: node => node.tagName === 'LI' && node.getAttribute('role') === 'option',
    [SELECT.filter]: node => (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') &&
      node.getAttribute('type') !== 'hidden' && softHidden(node),
    [SELECT.busy]: node => node.getAttribute('role') === 'progressbar' ||
      node.getAttribute('aria-busy') === 'true' || node.getAttribute('data-loading') === 'true',
    [SELECT.alert]: node => node.getAttribute('role') === 'alert' || node.getAttribute('role') === 'alertdialog',
    [SELECT.dialog]: node => node.getAttribute('role') === 'dialog',
    [SELECT.listbox]: node => node.tagName === 'UL' && node.getAttribute('role') === 'listbox' &&
      node.getAttribute('aria-multiselectable') === 'true',
    'svg.octicon-star, svg.octicon-star-fill': node => node.tagName === 'SVG' &&
      (node.getAttribute('class') || '').split(/\s+/).some(c => c === 'octicon-star' || c === 'octicon-star-fill'),
    '*': () => true,
    button: node => node.tagName === 'BUTTON',
    'input[type="text"]': node => node.tagName === 'INPUT' && node.getAttribute('type') === 'text',
    textarea: node => node.tagName === 'TEXTAREA'
  }[selector];
  if (!matches) throw new Error(`测试未实现的选择器：${selector}`);
  return collect(root, matches);
}

function collect(root, matches) {
  const found = [];
  const walk = node => {
    for (const child of node.children) {
      if (matches(child)) found.push(child);
      walk(child);
    }
  };
  walk(root);
  return found;
}

function createClock() {
  let now = 0;
  let nextId = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { at: now + (Number(delay) || 0), callback });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        let earliest = null;
        for (const [id, timer] of timers) {
          if (timer.at > target) continue;
          if (!earliest || timer.at < earliest.timer.at) earliest = { id, timer };
        }
        if (!earliest) break;
        timers.delete(earliest.id);
        now = earliest.timer.at;
        earliest.timer.callback();
        await null;
      }
      now = target;
    }
  };
}

function setup(config = {}) {
  const repo = config.repo ?? REPO;
  const login = config.login ?? LOGIN;
  const starred = config.starred ?? false;
  const visibility = { hidden: config.hidden ?? true, focused: config.focused ?? false };
  const listeners = new Map();
  const observers = new Set();
  const dispatch = type => { for (const listener of listeners.get(type) || []) listener(); };
  const notify = () => { for (const callback of observers) callback(); };
  const metas = [];
  const ids = new Map();
  const dialogs = [];
  const clicked = [];
  let dialog = null;

  function putMeta(name, content) {
    metas.push(element('meta', { name, content: String(content) }));
  }
  putMeta('user-login', config.userLogin ?? login);
  if (config.actor !== null) putMeta('octolytics-actor-id', config.actor ?? '7');
  if (config.duplicateUserLogin) putMeta('user-login', config.userLogin ?? login);
  if (config.nwo !== null) putMeta('octolytics-dimension-repository_nwo', config.nwo ?? repo);
  if (config.isPublic !== null) putMeta('octolytics-dimension-repository_public', config.isPublic ?? 'true');
  if (config.repoId !== null) putMeta('octolytics-dimension-repository_id', config.repoId ?? '1296269');
  for (const name of config.extraNames || []) putMeta('octolytics-dimension-repository_nwo', name);
  for (const id of config.extraIds || []) putMeta('octolytics-dimension-repository_id', id);
  for (const flag of config.extraPublic || []) putMeta('octolytics-dimension-repository_public', flag);

  const toggle = element('button', { 'data-testid': 'star-dropdown-button', 'aria-haspopup': 'dialog' }, [], clicked);
  if (config.loading !== null) toggle.attributes['data-loading'] = config.loading ?? 'false';
  const extraToggle = config.extraToggle
    ? element('button', { 'data-testid': 'star-dropdown-button', 'aria-haspopup': 'dialog' }, [], clicked)
    : null;

  const star = element('button', {
    'data-testid': 'star-button',
    'aria-label': config.starLabel ?? `${starred ? 'Unstar' : 'Star'} ${repo}`
  }, [], clicked);
  if (config.starIcon) {
    star.attributes['data-telemetry-action'] = config.telemetry ?? 'repo.header.toggle_star';
    for (const icon of [config.starIcon].flat()) star.children.push(element('svg', { class: icon }));
  }
  if (config.pressed !== undefined) star.attributes['aria-pressed'] = config.pressed;
  const aboutNode = element('div', { 'data-testid': 'repo-description' });
  aboutNode.textContent = config.about ?? '';
  const topicNodes = (config.topics || []).map(name => {
    const node = element('a', { class: 'topic-tag' });
    node.textContent = name;
    return node;
  });
  const languageNode = element('span', { itemprop: 'programmingLanguage' });
  languageNode.textContent = config.language ?? '';
  const readmeNode = element('article', { class: 'markdown-body' });
  for (const part of config.readme || []) {
    const node = element(part.tag || 'p');
    node.textContent = part.text || '';
    node.parentElement = readmeNode;
    readmeNode.children.push(node);
  }

  let host = null;
  if (config.controls) {
    host = element('div', { id: 'star-lists' }, []);
    ids.set('star-lists', host);
    toggle.attributes['aria-controls'] = 'star-lists';
  }

  function nameNode(id, text) {
    const node = element('span', { id });
    node.textContent = text;
    ids.set(id, node);
    return node;
  }

  function listOption(item) {
    const attributes = { role: 'option' };
    if (item.dataId !== null) attributes['data-id'] = item.dataId ?? item.id;
    if (item.selected !== undefined) attributes['aria-selected'] = String(item.selected);
    if (item.setsize !== undefined) attributes['aria-setsize'] = String(item.setsize);
    if (item.posinset !== undefined) attributes['aria-posinset'] = String(item.posinset);
    if (item.hidden) attributes.hidden = '';
    if (item.ariaHidden) attributes['aria-hidden'] = 'true';
    const refs = item.refs ?? [`list-${item.id}`];
    if (item.mode === 'label') attributes['aria-label'] = item.name;
    else if (item.mode !== 'no-name') attributes['aria-labelledby'] = refs.join(' ');
    const children = [];
    if (item.mode !== 'label' && item.mode !== 'no-name' && item.mode !== 'missing-ref') {
      children.push(...refs.map((ref, index) => nameNode(ref, item.names ? item.names[index] : item.name)));
    }
    const node = element('li', attributes, children, clicked);
    node.onClick = () => {
      const selected = node.getAttribute('aria-selected');
      if (selected === 'true' || selected === 'false') {
        node.attributes['aria-selected'] = selected === 'true' ? 'false' : 'true';
      }
    };
    // 模拟原生保存：选项收到 Escape 后关闭菜单并落库。
    node.onEvent = event => {
      if (event.type !== 'keydown' || event.key !== 'Escape') return;
      if (dialog) dialog.isConnected = false;
      dialog = null;
      toggle.attributes['aria-expanded'] = 'false';
      if (config.afterSave) config.afterSave(node);
      if (config.starAfterSave) star.attributes['aria-label'] = `Unstar ${repo}`;
    };
    return node;
  }

  // 允许按控件模拟部分汉化，列表名和表单值仍按原文核对。
  function createEntry() {
    const entry = element('button', {}, [], clicked);
    entry.textContent = config.createForm.entry ?? 'Create list';
    entry.onClick = () => {
      const box = element('input', { type: 'checkbox', labels: [{ textContent: config.createForm.visibility ?? 'Private' }] });
      box.checked = config.createForm.isPrivate === true;
      box.onClick = () => { box.checked = !box.checked; };
      box.parentElement = dialog;
      dialog.children.push(box);
      const field = element('input', { type: 'text', labels: [{ textContent: config.createForm.name ?? 'Name' }] });
      field.parentElement = dialog;
      dialog.children.push(field);
      const submit = element('button', {}, [], clicked);
      submit.textContent = config.createForm.submit ?? 'Create';
      submit.disabled = true;
      submit.onClick = () => {
        if (submit.disabled) return;
        config.createForm.submitted = { title: field.value, isPrivate: box.checked };
        field.isConnected = false;
        box.isConnected = false;
      };
      field.onEvent = event => {
        if (event.type === 'input') submit.disabled = field.value === '';
      };
      submit.parentElement = dialog;
      dialog.children.push(submit);
    };
    return entry;
  }

  function showMenu() {
    if (dialog) return;
    const children = [];
    if (config.filter !== undefined) {
      const input = element('input', { type: 'search' }, []);
      input.value = config.filter;
      children.push(input);
    }
    if (config.hiddenField) {
      const hidden = element('input', { type: 'hidden', value: 'csrf', 'aria-hidden': 'true' });
      children.push(hidden);
    }
    const options = (config.lists || []).map(listOption);
    if (config.flatMenu) {
      children.push(...options);
    } else {
      const listbox = element('ul', { role: 'listbox', 'aria-multiselectable': 'true' }, options);
      if (config.loadMore) {
        const more = element('li', { role: 'presentation' }, []);
        more.parentElement = listbox;
        listbox.children.push(more);
      }
      children.push(listbox);
      if (config.extraListbox) {
        children.push(element('ul', { role: 'listbox', 'aria-multiselectable': 'true' },
          [listOption({ id: '999', name: '第二组', selected: false })]));
      }
    }
    if (config.moreLabel) children.push(element('button', { 'aria-label': config.moreLabel }));
    if (config.optionOutside) children.push(listOption({ id: '998', name: '外部', selected: false }));
    if (config.emptyState) {
      const status = element('div', { role: 'status' });
      status.textContent = config.emptyState;
      children.push(status);
    }
    if (config.emptyStatus) children.push(element('div', { role: 'status' }, []));
    if (config.skeleton) children.push(element('div', { 'data-testid': 'skeleton-row' }, []));
    if (config.alert) children.push(element('div', { role: 'alert' }, []));
    // 新建入口在列表容器外，与 GitHub 仓库页的原生菜单结构一致。
    if (config.createForm) children.push(createEntry());
    if (config.spinner) {
      const glyph = element('svg', { class: 'prc-Spinner-SpinnerAnimation', 'aria-hidden': 'true' });
      glyph.style = { visibility: config.spinner };
      children.push(element('div', { class: 'prc-components-SpinnerVisible' }, [
        element('span', { class: 'prc-Spinner-Box' }, [glyph])
      ]));
    }
    dialog = element('div', { role: 'dialog' }, children);
    if (config.anchored) {
      dialog.attributes['data-component'] = 'AnchoredOverlay';
      dialog.attributes['data-visibility-visible'] = '';
    }
    dialogs.push(dialog);
    if (host) host.children.push(dialog);
    if (!config.anchored) toggle.attributes['aria-expanded'] = 'true';
    notify();
  }

  if (config.extraDialog) dialogs.push(element('div', { role: 'dialog' }, [element('div', {})]));
  if (config.autoMenu !== false) toggle.onClick = showMenu;

  const document = {
    get hidden() { return visibility.hidden; },
    get visibilityState() { return visibility.hidden ? 'hidden' : 'visible'; },
    readyState: config.readyState ?? 'complete',
    hasFocus() { return visibility.focused; },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    getElementById(id) { return ids.get(id) || null; },
    querySelector(selector) { return document.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      const meta = /^meta\[name="(.+)"\]$/.exec(selector);
      if (meta) return metas.filter(node => node.getAttribute('name') === meta[1]);
      if (selector === 'meta[property="og:url"]') return (config.shareUrls || []).map(content => element('meta', { content }));
      if (selector.includes('repo-visibility-label')) return config.label ? [{ textContent: config.label }] : [];
      if (selector === SELECT.toggle) return config.toggle === false ? [] : extraToggle ? [toggle, extraToggle] : [toggle];
      if (selector === SELECT.star) return config.star === false ? [] : config.extraStar ? [star, star] : [star];
      if (selector === SELECT.dialog) return dialogs;
      if (selector === SELECT.option) return dialog ? select(dialog, SELECT.option) : [];
      if (selector === '[data-testid="repo-description"]') return [aboutNode];
      if (selector === 'a.topic-tag') return topicNodes;
      if (selector === '[itemprop="programmingLanguage"]') return [languageNode];
      if (selector === '#readme article, article.markdown-body') return [readmeNode];
      if (selector === '[role="dialog"] input[type="checkbox"]') return dialog ? select(dialog, selector) : [];
      throw new Error(`测试未实现的查询：${selector}`);
    }
  };

  const clock = createClock();
  class FakeInput {}
  Object.defineProperty(FakeInput.prototype, 'value', {
    get() { return this._value || ''; },
    set(value) { this._value = String(value); }
  });
  class Event {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    }
  }
  class KeyboardEvent extends Event {}
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe() { observers.add(this.callback); }
    disconnect() { observers.delete(this.callback); }
  }
  const sandbox = {
    document,
    location: { href: config.href ?? `https://github.com/${repo}` },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    Date: { now: clock.now },
    performance: { now: clock.now },
    Event,
    KeyboardEvent,
    MutationObserver,
    HTMLInputElement: FakeInput,
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  return {
    toggle, star, clicked,
    showMenu,
    clock,
    setVisible() {
      visibility.hidden = false;
      visibility.focused = true;
      dispatch('visibilitychange');
    },
    setReadyState(state) {
      document.readyState = state;
      dispatch('readystatechange');
    },
    notify,
    read: request => sandbox.BAF.githubRepository.read(request),
    write: request => sandbox.BAF.githubRepository.write(request),
    option: id => dialog ? select(dialog, SELECT.option).find(option => option.getAttribute('data-id') === id) : null
  };
}

async function settle(page, promise) {
  const outcome = { done: false };
  // 等待处理过异常的分支，避免负向用例在断言错误码前再次抛出。
  const handled = promise.then(
    value => { outcome.value = value; outcome.done = true; },
    error => { outcome.error = error; outcome.done = true; }
  );
  for (let i = 0; i < 500 && !outcome.done; i++) {
    await page.clock.advance(200);
    await null;
  }
  assert.ok(outcome.done, '读取未在测试预算内结束');
  await handled;
  return outcome;
}

async function run(page, request) {
  return settle(page, page.read(request));
}

async function runWrite(page, request) {
  return settle(page, page.write(request));
}

async function rejected(config, request, code) {
  const page = setup(config);
  const outcome = await run(page, request);
  assert.ok(outcome.error, '预期读取被拒绝');
  assert.equal(outcome.error.code, code);
  return { page, error: outcome.error };
}

test('QuickPane：仓库标识重复但值一致，或名称缺失且分享地址可核对时能读取', async () => {
  const repo = 'zxbdzh/QuickPane';
  const repoId = '1350115135';
  for (const patch of [
    { extraNames: [repo], extraIds: [repoId] },
    { extraNames: [repo], extraIds: [repoId], isPublic: 'true', extraPublic: ['true'] },
    { nwo: null, shareUrls: [`https://github.com/${repo}`] }
  ]) {
    const page = setup({ repo, repoId, isPublic: null, label: '公共', ...patch,
      lists: [{ id: '11', name: '工具', selected: false }] });
    const { value, error } = await run(page, { repo, login: LOGIN });
    assert.equal(error?.code, undefined);
    assert.equal(value.item.id, repoId);
    assert.equal(value.item.title, repo);
    assert.deepEqual(page.clicked, [page.toggle]);
  }
});

test('仓库名称缺失、编号冲突或分享地址不可信时不能点菜单', async () => {
  const url = `https://github.com/${REPO}`;
  for (const [patch, code] of [
    [{ nwo: null }, 'repo_identity_missing'],
    [{ nwo: null, shareUrls: [url + '-other'] }, 'repo_mismatch'],
    [{ nwo: null, shareUrls: [url, 'https://example.com/'] }, 'repo_identity_conflict'],
    [{ nwo: null, shareUrls: [url], repoId: null }, 'identity_unknown'],
    [{ nwo: null, shareUrls: [url], isPublic: 'false' }, 'not_public'],
    [{ nwo: 'other/repo', shareUrls: [url] }, 'repo_mismatch'],
    [{ extraNames: ['other/repo'], shareUrls: [url] }, 'repo_identity_conflict'],
    [{ extraIds: ['42'] }, 'repo_identity_conflict'],
    [{ label: '公共', extraPublic: ['false'] }, 'not_public'],
    [{ label: '公共', extraPublic: [''] }, 'not_public'],
    [{ label: '专用', extraPublic: ['true'] }, 'not_public']
  ]) {
    const { page } = await rejected(patch, { repo: REPO, login: LOGIN }, code);
    assert.equal(page.clicked.length, 0);
  }
});

test('读取公开仓库的列表、归属和 Star 状态，只展开一次菜单', async () => {
  const page = setup({ lists: [
    { id: '11', name: '下载工具', selected: false },
    { id: '22', name: 'AI 研究', selected: true }
  ] });
  const { value, error } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(error, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(value)), {
    platform: 'github',
    account: { id: '7', name: 'octocat' },
    item: { id: '1296269', title: REPO, kind: 'repository' },
    collections: [{ id: '11', title: '下载工具' }, { id: '22', title: 'AI 研究' }],
    membershipIds: ['22'],
    complete: true,
    details: { starred: false, about: '', topics: [], language: '', readme: '' }
  });
  assert.equal(page.clicked.length, 1);
  assert.equal(page.clicked[0], page.toggle);
});

test('搜索入口的后台页接受「公共」，拒绝专用标签和冲突的私库标记', async () => {
  const request = { repo: REPO, login: LOGIN };
  const page = setup({ isPublic: null, label: '公共', lists: [{ id: '11', name: '工具', selected: false }] });
  const { value, error } = await run(page, request);
  assert.equal(error, undefined);
  assert.equal(value.complete, true);
  assert.deepEqual(page.clicked, [page.toggle]);
  for (const config of [{ isPublic: null, label: '专用' }, { isPublic: 'false', label: '公共' }]) {
    const result = await rejected(config, request, 'not_public');
    assert.equal(result.page.clicked.length, 0);
  }
});

test('实际仓库页通过标题公开标记识别，保留 list- 前缀', async () => {
  const page = setup({ isPublic: null, label: 'Public', lists: [{ id: 'list-12', name: '示例', selected: true }] });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(value.membershipIds[0], 'list-12');
  await rejected({ label: 'Private' }, { repo: REPO, login: LOGIN }, 'not_public');
});
test('已 Star 按 Unstar 名称识别，并按 aria-labelledby 组合名称', async () => {
  const page = setup({ starred: true, lists: [
    { id: '11', name: 'AI 研究', selected: false, mode: 'label' },
    { id: '22', name: '工具', selected: true, refs: ['list-22a', 'list-22b'], names: ['下载', '工具'] }
  ] });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.deepEqual(JSON.parse(JSON.stringify(value.collections)), [
    { id: '11', title: 'AI 研究' },
    { id: '22', title: '下载 工具' }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(value.membershipIds)), ['22']);
  assert.equal(value.details.starred, true);
});

test('英文名称与 aria-pressed 一致时正常读取', async () => {
  const page = setup({ pressed: 'false', lists: [{ id: '11', name: '下载工具', selected: false }] });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(value.details.starred, false);
});

test('名称被本地化但 aria-pressed 明确时仍可读取', async () => {
  const page = setup({ starred: true, starLabel: '星标 octocat/hello-world', pressed: 'true', lists: [
    { id: '11', name: '下载工具', selected: true }
  ] });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(value.details.starred, true);
});

test('汉化插件的标星和取消标星必须匹配当前仓库，状态矛盾时拒绝', async () => {
  const request = { repo: REPO, login: LOGIN };
  for (const [action, starred] of [['标星', false], ['取消标星', true]]) {
    const page = setup({ label: '公共', isPublic: null, starLabel: action + ' ' + REPO,
      lists: [{ id: '11', name: '工具', selected: starred }] });
    const { value, error } = await run(page, request);
    assert.equal(error, undefined);
    assert.equal(value.details.starred, starred);
  }
  await rejected({ starLabel: '标星 other/repo' }, request, 'star_state_unknown');
  await rejected({ starLabel: '取消标星 ' + REPO, pressed: 'false' }, request, 'star_state_unknown');
});

test('「星标」文案模糊时只接受原生按钮的明确图标，仓库名和状态不能冲突', async () => {
  const request = { repo: REPO, login: LOGIN };
  for (const [starIcon, starLabel, starred] of [
    ['octicon octicon-star', '星标 0', false],
    ['octicon octicon-star', '星标 ' + REPO, false],
    ['octicon octicon-star', '', false],
    ['octicon octicon-star-fill starredIcon', '已加星标 1', true],
    ['octicon octicon-star-fill', '星标 ' + REPO, true]
  ]) {
    const page = setup({ starIcon, starLabel,
      lists: [{ id: '11', name: '工具', selected: starred }] });
    const { value, error } = await run(page, request);
    assert.equal(error, undefined);
    assert.equal(value.details.starred, starred);
  }
  await rejected({ starIcon: 'octicon-star', starLabel: '星标 other/repo' }, request, 'star_state_unknown');
  await rejected({ starIcon: 'octicon-star', starLabel: '星标 ' + REPO, pressed: 'true' }, request, 'star_state_unknown');
});

test('图标不能覆盖仓库冲突、矛盾状态或不确定的原生控件', async () => {
  const request = { repo: REPO, login: LOGIN };
  for (const patch of [
    { starLabel: 'Star other/repo' },
    { starLabel: '为 other/repo 加星' },
    { starLabel: 'Unstar ' + REPO },
    { starIcon: 'octicon-star-fill octicon-star' },
    { starIcon: ['octicon-star-fill', 'octicon-star'] },
    { telemetry: 'other.action' }
  ]) {
    const { page } = await rejected({ starLabel: '星标 0', starIcon: 'octicon-star', ...patch },
      request, 'star_state_unknown');
    assert.equal(page.clicked.length, 0);
  }
});

test('名称被本地化且没有机器可读状态时拒绝', async () => {
  await rejected({ starLabel: '星标 octocat/hello-world' }, { repo: REPO, login: LOGIN }, 'star_state_unknown');
});

test('名称与 aria-pressed 矛盾时拒绝', async () => {
  await rejected({ starred: true, pressed: 'false' }, { repo: REPO, login: LOGIN }, 'star_state_unknown');
});

test('下拉菜单通过 aria-controls 指向时也能定位', async () => {
  const page = setup({ controls: true, lists: [{ id: '11', name: '下载工具', selected: true }] });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.deepEqual(JSON.parse(JSON.stringify(value.membershipIds)), ['11']);
  assert.equal(page.clicked.length, 1);
});

test('零选项的菜单不能当作空账号', async () => {
  const { page } = await rejected({ lists: [] }, { repo: REPO, login: LOGIN }, 'menu_unknown');
  assert.equal(page.clicked.length, 1);
});

test('菜单里出现错误提示时不当作完整目录', async () => {
  await rejected({ lists: [{ id: '11', name: 'A', selected: false }], alert: true },
    { repo: REPO, login: LOGIN }, 'menu_unknown');
});

test('隐藏表单字段有值不影响筛选判断', async () => {
  const page = setup({ hiddenField: true, lists: [{ id: '11', name: '下载工具', selected: false }] });
  const { value, error } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(error, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(value.collections)), [{ id: '11', title: '下载工具' }]);
});

test('菜单处于筛选状态时不当作完整列表', async () => {
  await rejected(
    { filter: '下载', lists: [{ id: '11', name: '下载工具', selected: false }] },
    { repo: REPO, login: LOGIN },
    'menu_unknown'
  );
});

test('aria-setsize 与渲染数量一致时读取', async () => {
  const page = setup({ lists: [
    { id: '11', name: 'A', selected: false, setsize: 2, posinset: 1 },
    { id: '22', name: 'B', selected: true, setsize: 2, posinset: 2 }
  ] });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.deepEqual(JSON.parse(JSON.stringify(value.membershipIds)), ['22']);
});

test('总数标记多于渲染数量说明截断，拒绝读取', async () => {
  await rejected({ lists: [
    { id: '11', name: 'A', selected: false, setsize: 3, posinset: 1 },
    { id: '22', name: 'B', selected: false, setsize: 3, posinset: 2 }
  ] }, { repo: REPO, login: LOGIN }, 'list_unknown');
});

test('只有部分选项带总数标记时拒绝', async () => {
  await rejected({ lists: [
    { id: '11', name: 'A', selected: false, setsize: 2, posinset: 1 },
    { id: '22', name: 'B', selected: false }
  ] }, { repo: REPO, login: LOGIN }, 'list_unknown');
});

test('位置标记重复或越界时拒绝', async () => {
  await rejected({ lists: [
    { id: '11', name: 'A', selected: false, setsize: 2, posinset: 1 },
    { id: '22', name: 'B', selected: false, setsize: 2, posinset: 1 }
  ] }, { repo: REPO, login: LOGIN }, 'list_unknown');
});

test('菜单内容变化满 600ms 即继续，不再等下一个轮询周期', async () => {
  const page = setup({ lists: [{ id: '11', name: '示例', selected: false }] });
  let completedAt;
  const read = page.read({ repo: REPO, login: LOGIN }).then(value => {
    completedAt = page.clock.now();
    return value;
  });
  const advance = async ms => {
    await page.clock.advance(ms);
    for (let i = 0; i < 12; i++) await null;
  };
  await advance(0);
  await advance(120);
  page.option('11').attributes['aria-selected'] = 'true';
  page.notify();
  await advance(599);
  assert.equal(completedAt, undefined);
  await advance(1);
  await advance(480);
  assert.equal(completedAt, 720);
  assert.deepEqual([...(await read).membershipIds], ['11']);
  assert.equal(page.clicked.length, 1);
});

test('菜单延迟出现时按 DOM 变化事件等到加载完成再读', async () => {
  const page = setup({ autoMenu: false, lists: [{ id: '11', name: '下载工具', selected: true }] });
  page.clock.setTimeout(() => page.showMenu(), 3000);
  const { value, error } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(error, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(value.membershipIds)), ['11']);
  assert.equal(page.clicked.length, 1);
});

test('菜单未打开时超时，且只点一次下拉按钮', async () => {
  const { page } = await rejected({ autoMenu: false }, { repo: REPO, login: LOGIN }, 'menu_not_ready');
  assert.equal(page.clicked.length, 1);
});

test('操作区未就绪时超时，不点击任何按钮', async () => {
  const { page } = await rejected({ toggle: false }, { repo: REPO, login: LOGIN }, 'page_not_ready');
  assert.equal(page.clicked.length, 0);
});

test('data-loading 未变成 false 时不点击', async () => {
  for (const loading of ['true', null]) {
    const { page } = await rejected({ loading }, { repo: REPO, login: LOGIN }, 'page_not_ready');
    assert.equal(page.clicked.length, 0);
  }
});

test('只补仓库信息时解析完成即可读取，不开菜单、不提取正文、不建立写入会话', async () => {
  const page = setup({ readyState: 'loading', starred: true, autoMenu: false, loading: 'true' });
  const request = { repo: REPO, login: LOGIN, headerOnly: true, itemId: '1296269', accountId: '7' };
  const reading = page.read(request);
  await page.clock.advance(50);
  page.setReadyState('interactive');
  const { value, error } = await settle(page, reading);
  assert.equal(error, undefined);
  assert.equal(value.account.id, '7');
  assert.equal(value.item.id, request.itemId);
  assert.deepEqual({ ...value.details }, { starred: true });
  assert.notEqual(value.complete, true);
  assert.equal(value.collections, undefined);
  assert.deepEqual(page.clicked, []);
  const write = await runWrite(page, { ...request, action: { type: 'add', id: 'list-1' },
    expected: { starred: true, collections: [{ id: 'list-1', title: '目标' }], membershipIds: [] } });
  assert.equal(write.error?.code, 'page_changed');
  assert.deepEqual(page.clicked, []);
});

test('只补仓库信息同样拒绝换号、错仓、非公开与中途接管', async () => {
  const request = { repo: REPO, login: LOGIN, headerOnly: true, itemId: '1296269', accountId: '7' };
  for (const config of [{ actor: '8' }, { repoId: '456' }, { isPublic: 'false' }, { hidden: false }]) {
    const page = setup({ ...config, starred: true, readyState: 'interactive' });
    const { error } = await run(page, request);
    assert.ok(['page_changed', 'not_public', 'not_hidden'].includes(error?.code), JSON.stringify(config));
    assert.deepEqual(page.clicked, []);
  }
  const page = setup({ starred: true, readyState: 'loading' });
  const reading = page.read(request);
  page.setVisible();
  assert.equal((await settle(page, reading)).error?.code, 'not_hidden');
});

test('服务端 HTML 提前给出 data-loading=false 时，加载完成前不能消耗下拉点击', async () => {
  const page = setup({ readyState: 'interactive', loading: 'false',
    lists: [{ id: '11', name: '工具', selected: false }] });
  const read = page.read({ repo: REPO, login: LOGIN });
  await page.clock.advance(300);
  assert.equal(page.clicked.length, 0);
  page.setReadyState('complete');
  const { value, error } = await settle(page, read);
  assert.equal(error, undefined);
  assert.equal(value.complete, true);
  assert.deepEqual(page.clicked, [page.toggle]);
});

test('HTML 尚未解析完成时不提前点击', async () => {
  await rejected({ readyState: 'loading' }, { repo: REPO, login: LOGIN }, 'page_not_ready');
});

test('页面加载完成后仍等 data-loading=false，按钮就绪后立即响应', async () => {
  const page = setup({ readyState: 'loading', loading: 'true',
    lists: [{ id: '11', name: '工具', selected: false }] });
  const read = page.read({ repo: REPO, login: LOGIN });
  page.setReadyState('complete');
  assert.equal(page.clicked.length, 0);
  page.clock.setTimeout(() => {
    page.toggle.attributes['data-loading'] = 'false';
    page.notify();
  }, 37);
  await page.clock.advance(37);
  for (let i = 0; i < 12; i++) await null;
  assert.deepEqual(page.clicked, [page.toggle]);
  const { value, error } = await settle(page, read);
  assert.equal(error, undefined);
  assert.equal(value.complete, true);
});

test('账号、仓库、路径、可见性或身份不符时拒绝', async () => {
  const cases = [
    [{ hidden: false }, 'not_hidden'],
    [{ focused: true }, 'not_hidden'],
    [{ href: 'https://github.com/octocat/other' }, 'page_changed'],
    [{ userLogin: 'someone' }, 'account_mismatch'],
    [{ duplicateUserLogin: true }, 'account_mismatch'],
    [{ nwo: 'octocat/other' }, 'repo_mismatch'],
    [{ isPublic: 'false' }, 'not_public'],
    [{ isPublic: null }, 'not_public'],
    [{ repoId: null }, 'identity_unknown'],
    [{ extraToggle: true }, 'action_unknown'],
    [{ extraStar: true }, 'action_unknown']
  ];
  for (const [config, code] of cases) {
    const { page, error } = await rejected(config, { repo: REPO, login: LOGIN }, code);
    assert.equal(page.clicked.length, 0, `${code} 不应点击页面`);
    assert.doesNotMatch(error.message, /octocat|hello-world|下载/, `${code} 不应回显账号或仓库`);
  }
});

test('拒绝非规范 repo 和 login，不开始读取', async () => {
  const requests = [
    null,
    {},
    { repo: 'octocat', login: LOGIN },
    { repo: '../etc/passwd', login: LOGIN },
    { repo: 'octocat/hello/world', login: LOGIN },
    { repo: 'octocat/%2e%2e', login: LOGIN },
    { repo: REPO, login: '' }
  ];
  for (const request of requests) {
    const page = setup({});
    const outcome = await run(page, request);
    assert.ok(outcome.error);
    assert.equal(outcome.error.code, 'bad_input');
    assert.equal(page.clicked.length, 0);
  }
});

test('列表缺少稳定编号、名称或选中状态时拒绝', async () => {
  const cases = [
    [{ id: '11', name: 'A', dataId: null }],
    [{ id: '11', name: 'A' }, { id: '11', name: 'B' }],
    [{ id: '11', name: 'A', selected: 'mixed' }],
    [{ id: '11', name: 'A', mode: 'no-name' }],
    [{ id: '11', name: 'A', mode: 'missing-ref' }]
  ];
  for (const lists of cases) {
    const { page } = await rejected({ lists }, { repo: REPO, login: LOGIN }, 'list_unknown');
    assert.equal(page.clicked.length, 1);
  }
});

test('存在其他对话框时不猜测列表来源', async () => {
  const { page } = await rejected({ extraDialog: true }, { repo: REPO, login: LOGIN }, 'menu_unknown');
  assert.equal(page.clicked.length, 0);
});

test('读取中被切到前台后立即停止', async () => {
  const page = setup({ autoMenu: false });
  page.clock.setTimeout(() => page.showMenu(), 600);
  page.clock.setTimeout(() => page.setVisible(), 900);
  const outcome = await run(page, { repo: REPO, login: LOGIN });
  assert.ok(outcome.error);
  assert.equal(outcome.error.code, 'not_hidden');
  assert.equal(page.clicked.length, 1);
});

test('详情带 About、Topics、语言和 800 字以内的 README 纯文字', async () => {
  const page = setup({
    lists: [{ id: '11', name: '工具', selected: false }],
    about: '下载与管理视频',
    topics: ['下载', 'AI', '下载'],
    language: 'JavaScript',
    readme: [
      { tag: 'p', text: '这是一个下载工具。' },
      { tag: 'pre', text: 'npm install secret' },
      { tag: 'img', text: '徽章' },
      { tag: 'p', text: '后续'.repeat(500) }
    ]
  });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(value.details.about, '下载与管理视频');
  assert.deepEqual(JSON.parse(JSON.stringify(value.details.topics)), ['下载', 'AI']);
  assert.equal(value.details.language, 'JavaScript');
  assert.ok(value.details.readme.startsWith('这是一个下载工具。'));
  assert.ok(!value.details.readme.includes('npm install'));
  assert.ok(!value.details.readme.includes('徽章'));
  assert.equal(value.details.readme.length, 800);
});

test('加载完保留隐藏 Spinner，菜单用 AnchoredOverlay 标明展开时能读取和追加', async () => {
  const lists = [{ id: 'list-11', name: '示例', selected: false }];
  const page = setup({ lists, spinner: 'hidden', anchored: true, starred: true });
  const { value, error } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(error, undefined);
  const change = await runWrite(page, { repo: REPO, login: LOGIN, action: { type: 'add', id: 'list-11' },
    expected: { itemId: value.item.id, starred: true, collections: value.collections, membershipIds: [] } });
  assert.equal(change.error, undefined);
  assert.equal(page.clicked.filter(e => e.tagName === 'LI').length, 1);
  await rejected({ lists, spinner: 'visible' }, { repo: REPO, login: LOGIN }, 'list_unknown');
});
test('加入列表前核对完整快照，只点一次目标选项，保存后 Star 更新', async () => {
  const page = setup({ lists: [{ id: '11', name: '下载工具', selected: false }], starAfterSave: true });
  const read = await run(page, { repo: REPO, login: LOGIN });
  const option = page.option('11');
  const outcome = await runWrite(page, {
    repo: REPO,
    login: LOGIN,
    action: { type: 'add', id: '11' },
    expected: { itemId: read.value.item.id, starred: false,
      collections: read.value.collections, membershipIds: read.value.membershipIds }
  });
  assert.equal(outcome.error, undefined);
  assert.equal(outcome.value.submitted, true);
  assert.equal(option.getAttribute('aria-selected'), 'true');
  assert.equal(page.clicked.filter(node => node.tagName === 'LI').length, 1);
  assert.equal(page.star.getAttribute('aria-label'), `Unstar ${REPO}`);
  const again = await runWrite(page, {
    repo: REPO,
    login: LOGIN,
    action: { type: 'add', id: '11' },
    expected: { itemId: read.value.item.id, starred: false,
      collections: read.value.collections, membershipIds: read.value.membershipIds }
  });
  assert.equal(again.error.code, 'page_changed');
  assert.equal(page.clicked.filter(node => node.tagName === 'LI').length, 1);
});

test('首次收藏和已 Star 追加都会在原生选中与 Star 事件后推进，不等下一次轮询', async () => {
  for (const starred of [false, true]) {
    let savedAt;
    const page = setup({ readyState: 'complete', starred, lists: [{ id: '11', name: '工具', selected: false }],
      afterSave() {
        savedAt = page.clock.now();
        if (!starred) page.clock.setTimeout(() => {
          page.star.attributes['aria-label'] = `Unstar ${REPO}`;
          page.notify();
        }, 41);
      } });
    const { value } = await run(page, { repo: REPO, login: LOGIN });
    const option = page.option('11');
    const selectOption = option.onClick;
    option.onClick = () => page.clock.setTimeout(() => { selectOption(); page.notify(); }, 31);
    const startedAt = page.clock.now();
    let submitted = false;
    const writing = page.write({ repo: REPO, login: LOGIN, action: { type: 'add', id: '11' },
      expected: { itemId: value.item.id, starred, collections: value.collections, membershipIds: [] } });
    writing.then(result => { submitted = result.submitted; }, () => {});
    assert.equal(option.getAttribute('aria-selected'), 'false');
    await page.clock.advance(31);
    for (let i = 0; i < 12; i++) await null;
    assert.equal(savedAt, startedAt + 31);
    assert.equal(submitted, starred);
    await page.clock.advance(41);
    for (let i = 0; i < 12; i++) await null;
    assert.equal(submitted, true);
    assert.equal(page.clicked.filter(node => node.tagName === 'LI').length, 1);
    assert.equal((await writing).starWaitMs, starred ? 0 : 41);
  }
});

test('移出列表只点一次目标选项并保留 Star', async () => {
  const page = setup({ starred: true, lists: [{ id: '22', name: 'AI 研究', selected: true }] });
  const read = await run(page, { repo: REPO, login: LOGIN });
  const option = page.option('22');
  const outcome = await runWrite(page, {
    repo: REPO,
    login: LOGIN,
    action: { type: 'remove', id: '22' },
    expected: { itemId: read.value.item.id, starred: true,
      collections: read.value.collections, membershipIds: read.value.membershipIds }
  });
  assert.equal(outcome.error, undefined);
  assert.equal(option.getAttribute('aria-selected'), 'false');
  assert.equal(page.clicked.filter(node => node.tagName === 'LI').length, 1);
  assert.equal(page.star.getAttribute('aria-label'), `Unstar ${REPO}`);
});

test('写入前发现归属变化则拒绝，不点击列表项', async () => {
  const page = setup({ lists: [{ id: '11', name: '下载工具', selected: false }] });
  const read = await run(page, { repo: REPO, login: LOGIN });
  page.option('11').attributes['aria-selected'] = 'true';
  const outcome = await runWrite(page, {
    repo: REPO,
    login: LOGIN,
    action: { type: 'add', id: '11' },
    expected: { itemId: read.value.item.id, starred: false,
      collections: read.value.collections, membershipIds: [] }
  });
  assert.equal(outcome.error.code, 'stale');
  assert.equal(page.clicked.filter(node => node.tagName === 'LI').length, 0);
});

test('写入前发现 Star 状态变化则拒绝', async () => {
  const page = setup({ lists: [{ id: '11', name: '下载工具', selected: false }] });
  const read = await run(page, { repo: REPO, login: LOGIN });
  page.star.attributes['aria-label'] = `Unstar ${REPO}`;
  const outcome = await runWrite(page, {
    repo: REPO,
    login: LOGIN,
    action: { type: 'add', id: '11' },
    expected: { itemId: read.value.item.id, starred: false,
      collections: read.value.collections, membershipIds: [] }
  });
  assert.equal(outcome.error.code, 'stale');
  assert.equal(page.clicked.filter(node => node.tagName === 'LI').length, 0);
});

test('汉化的新建清单表单只接受明确的私有选项，不能误勾其他复选框', async () => {
  for (const visibility of ['私有', '专用', '公开']) {
    const createForm = { entry: '创建清单', visibility, name: '名称', submit: '创建' };
    const page = setup({ label: '公共', isPublic: null, lists: [], emptyState: '您尚无任何清单。', createForm });
    const { value, error } = await run(page, { repo: REPO, login: LOGIN });
    assert.equal(error, undefined);
    const outcome = await runWrite(page, {
      repo: REPO, login: LOGIN, action: { type: 'create', title: '工具', isPrivate: true },
      expected: { itemId: value.item.id, starred: false, collections: [], membershipIds: [] }
    });
    if (visibility === '公开') {
      assert.equal(outcome.error.code, 'menu_unknown');
      assert.equal(createForm.submitted, undefined);
    } else {
      assert.equal(outcome.error, undefined);
      assert.deepEqual(createForm.submitted, { title: '工具', isPrivate: true });
      assert.equal(page.clicked.filter(node => node.textContent === '创建').length, 1);
    }
  }
});

test('新建列表按用户选择设置可见性并只提交一次', async () => {
  const createForm = { isPrivate: false };
  const page = setup({ lists: [{ id: '11', name: '工具', selected: false }], createForm });
  const read = await run(page, { repo: REPO, login: LOGIN });
  const outcome = await runWrite(page, {
    repo: REPO,
    login: LOGIN,
    action: { type: 'create', title: '下载工具', isPrivate: true },
    expected: { itemId: read.value.item.id, starred: false,
      collections: read.value.collections, membershipIds: [] }
  });
  assert.equal(outcome.error, undefined);
  assert.equal(page.clicked.filter(node => node.textContent === 'Create list').length, 1);
  assert.equal(page.clicked.filter(node => node.textContent === 'Create').length, 1);
  assert.deepEqual(createForm.submitted, { title: '下载工具', isPrivate: true });
});

test('缺少稳定账号编号只能读取，不能操作原生选项', async () => {
  const page = setup({ actor: null, lists: [{ id: '11', name: '工具', selected: false }] });
  const { value } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(value.account.id, 'github:octocat');
  const { error } = await runWrite(page, { repo: REPO, login: LOGIN, action: { type: 'add', id: '11' },
    expected: { itemId: value.item.id, starred: false, collections: value.collections, membershipIds: [] } });
  assert.equal(error.code, 'identity_unknown');
  assert.equal(page.clicked.length, 1);
});
test('同名新建、无效目标或未读取就写入都被拒绝', async () => {
  const page = setup({ lists: [{ id: '11', name: '工具', selected: false }] });
  const read = await run(page, { repo: REPO, login: LOGIN });
  const base = { repo: REPO, login: LOGIN,
    expected: { itemId: read.value.item.id, starred: false,
      collections: read.value.collections, membershipIds: [] } };
  const duplicate = await runWrite(page, { ...base, action: { type: 'create', title: '工具', isPrivate: true } });
  assert.equal(duplicate.error.code, 'stale');
  const missing = await runWrite(page, { ...base, action: { type: 'add', id: '99' } });
  assert.equal(missing.error.code, 'stale');
  const invalid = await runWrite(page, { ...base, action: { type: 'add' } });
  assert.equal(invalid.error.code, 'bad_input');
  const beforeRead = setup({ lists: [{ id: '11', name: '工具', selected: false }] });
  const outcome = await runWrite(beforeRead, { ...base, action: { type: 'add', id: '11' } });
  assert.equal(outcome.error.code, 'page_changed');
});

test('真实 listbox 结构没有 aria-setsize 时读取全部直属选项', async () => {
  const page = setup({ lists: [
    { id: 'list-11', name: '下载工具', selected: false },
    { id: 'list-22', name: 'AI 研究', selected: true }
  ] });
  const { value, error } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(error, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(value.collections)), [
    { id: 'list-11', title: '下载工具' },
    { id: 'list-22', title: 'AI 研究' }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(value.membershipIds)), ['list-22']);
});

test('缺少完整 listbox 的宽松结构不再放行', async () => {
  await rejected({ flatMenu: true, lists: [{ id: '11', name: 'A', selected: false }] },
    { repo: REPO, login: LOGIN }, 'list_unknown');
});

test('容器额外行、第二容器、外部选项、分页、骨架或隐藏行都视为不完整', async () => {
  const cases = [
    { lists: [{ id: '11', name: 'A', selected: false }], loadMore: true },
    { lists: [{ id: '11', name: 'A', selected: false }], moreLabel: '载入更多…' },
    { lists: [{ id: '11', name: 'A', selected: false }], extraListbox: true },
    { lists: [{ id: '11', name: 'A', selected: false }], optionOutside: true },
    { lists: [{ id: '11', name: 'A', selected: false }], skeleton: true },
    { lists: [{ id: '11', name: 'A', selected: false, ariaHidden: true }] },
    { lists: [{ id: '11', name: 'A', selected: false }, { id: '22', name: 'B', selected: false, posinset: 2 }] }
  ];
  for (const config of cases) {
    const { page } = await rejected(config, { repo: REPO, login: LOGIN }, 'list_unknown');
    assert.equal(page.clicked.length, 1, '只应展开一次菜单');
  }
});

test('空目录必须有完整空 listbox 和明确空态', async () => {
  await rejected({ lists: [], emptyStatus: true }, { repo: REPO, login: LOGIN }, 'menu_unknown');
  await rejected({ lists: [], emptyState: '正在读取…' }, { repo: REPO, login: LOGIN }, 'menu_unknown');
  const page = setup({ lists: [], emptyState: '还没有列表' });
  const { value, error } = await run(page, { repo: REPO, login: LOGIN });
  assert.equal(error, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(value.collections)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(value.membershipIds)), []);
  assert.equal(value.complete, true);
  await rejected({ lists: [], emptyState: '还没有列表', skeleton: true },
    { repo: REPO, login: LOGIN }, 'list_unknown');
});
