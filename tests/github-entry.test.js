// GitHub 只读入口离线测试：不启动服务、不访问网络，也不操作真实浏览器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const MOTION_SOURCE = readFileSync(new URL('../src/ui/motion.js', import.meta.url), 'utf8');
const GITHUB_PANEL = readFileSync(new URL('../src/platforms/github/panel.js', import.meta.url), 'utf8');
const PANEL_SOURCE = readFileSync(new URL('../src/ui/snapshot-panel.js', import.meta.url), 'utf8');
const ENTRY_SOURCE = readFileSync(new URL('../src/platforms/github/entry.js', import.meta.url), 'utf8');

let activeDocument = null;

class Node {
  constructor(tag) {
    this.tagName = String(tag || '').toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.attrs = Object.create(null);
    this.listeners = Object.create(null);
    this.style = {};
    this.className = '';
    this.classList = { add: name => {
      this.className = [...new Set([...this.className.split(/\s+/), name])].join(' ').trim();
    } };
    this.id = '';
    this.hidden = false;
    this.isConnected = false;
    this.textContent = '';
    this.shadowRoot = null;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'id') this.id = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    setConnected(child, this.isConnected);
    return child;
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }
  replaceChildren(...nodes) {
    for (const child of this.children) setConnected(child, false);
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentElement) return;
    const list = this.parentElement.children;
    const index = list.indexOf(this);
    if (index >= 0) list.splice(index, 1);
    this.parentElement = null;
    setConnected(this, false);
  }
  insertAdjacentElement(position, element) {
    if (position !== 'afterend' || !this.parentElement) return null;
    const list = this.parentElement.children;
    list.splice(list.indexOf(this) + 1, 0, element);
    element.parentElement = this.parentElement;
    setConnected(element, this.parentElement.isConnected);
    return element;
  }
  attachShadow() {
    const root = new Node('shadow-root');
    root.isConnected = this.isConnected;
    this.shadowRoot = null;
    this.__shadow = root;
    return root;
  }
  addEventListener(type, handler, options) {
    (this.listeners[type] = this.listeners[type] || []).push(handler);
    if (options && options.signal) {
      options.signal.addEventListener('abort', () => this.removeEventListener(type, handler));
    }
  }
  removeEventListener(type, handler) {
    const list = this.listeners[type];
    if (!list) return;
    const index = list.indexOf(handler);
    if (index >= 0) list.splice(index, 1);
  }
  dispatch(type, event = {}) {
    const payload = Object.assign({
      type,
      isTrusted: event.isTrusted === true,
      preventDefault() {},
      stopPropagation() {}
    }, event);
    for (const handler of [...(this.listeners[type] || [])]) handler(payload);
  }
  focus() {
    if (activeDocument) activeDocument.activeElement = this;
    this.focused = true;
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.tagName === 'FORM' && selector === 'form') return node;
      if (selector === '[data-testid="results-list"]' && node.attrs['data-testid'] === 'results-list') return node;
      if (selector === 'article' && node.tagName === 'ARTICLE') return node;
      if (selector === '.Box-row' && node.className.includes('Box-row')) return node;
      node = node.parentElement;
    }
    return null;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  querySelectorAll(selector) {
    const stars = selector.includes('star-button') || selector.includes('aria-label');
    const headings = selector.includes('h1 a[href]') || selector.includes('h2 a[href]') ||
      selector.includes('h3 a[href]') || selector.includes('h4 a[href]');
    const privateIcon = selector.includes('octicon-lock') || selector.includes('private-repo');
    const found = [];
    walk(this, node => {
      if (stars && node.__star) found.push(node);
      if (headings && node.__headingLink) found.push(node);
      if (privateIcon && node.__privateIcon) found.push(node);
      if (!stars && !headings && !privateIcon && matches(node, selector)) found.push(node);
    });
    return found;
  }
  contains(node) {
    if (node === this) return true;
    return this.children.some(child => child.contains(node));
  }
  getBoundingClientRect() {
    return { left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30 };
  }
}

function walk(root, visit) {
  for (const child of root.children) {
    visit(child);
    walk(child, visit);
  }
}

function setConnected(node, value) {
  node.isConnected = value;
  for (const child of node.children) setConnected(child, value);
  if (node.__shadow) setConnected(node.__shadow, value);
}

function createMeta(values) {
  return {
    getAttribute(name) {
      return name === 'content' ? values.content : null;
    }
  };
}

function matches(node, selector) {
  return selector.split(',').some(part => {
    const value = part.trim();
    if (!value) return false;
    // 测试用选择器只支持简单选择器；后代选择器交给调用处的专用分支。
    if (/\s/.test(value.replace(/"[^"]*"/g, '""'))) return false;
    const tag = /^([a-z0-9-]+)/i.exec(value);
    if (tag && node.tagName !== tag[1].toUpperCase()) return false;
    for (const token of value.matchAll(/\.([\w-]+)/g)) {
      if (!node.className.split(/\s+/).includes(token[1])) return false;
    }
    for (const attr of value.matchAll(/\[([\w-]+)(?:([*^$])?="([^"]*)")?\]/g)) {
      const actual = node.getAttribute(attr[1]);
      if (actual == null) return false;
      if (attr[3] != null) {
        if (attr[2] === '$' && !actual.endsWith(attr[3])) return false;
        if (attr[2] === '^' && !actual.startsWith(attr[3])) return false;
        if (attr[2] === '*' && !actual.includes(attr[3])) return false;
        if (!attr[2] && actual !== attr[3]) return false;
      }
    }
    return true;
  });
}

function createDocument({ metas = {}, cards = [], repoStar = null } = {}) {
  const html = new Node('html');
  const head = new Node('head');
  const body = new Node('body');
  html.append(head, body);
  html.isConnected = true;
  setConnected(html, true);
  html.clientWidth = 1024;
  html.clientHeight = 768;
  head.isConnected = true;
  body.isConnected = true;

  const doc = {
    metas,
    documentElement: html,
    head,
    body,
    activeElement: null,
    createElement: tag => new Node(tag),
    querySelector(selector) {
      if (selector === '#repo-title-component [data-testid="repo-visibility-label"]') return doc.visibilityLabel || null;
      const meta = /^meta\[name="([^"]+)"\]$/.exec(selector);
      if (meta) {
        const values = doc.metas[meta[1]];
        return values == null ? null : createMeta({ content: String(values) });
      }
      return doc.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      if (selector.includes('[data-testid="results-list"]')) {
        return cards.filter(card => card.row.closest('[data-testid="results-list"]')).map(card => card.row);
      }
      if (selector === 'h1 a[href], h2 a[href], h3 a[href], h4 a[href]') {
        const links = [];
        walk(body, node => { if (node.__headingLink) links.push(node); });
        return links;
      }
      if (selector.includes('star-button')) {
        const stars = [];
        if (repoStar) stars.push(repoStar);
        walk(body, node => { if (node.__star) stars.push(node); });
        return stars;
      }
      const found = [];
      walk(body, node => { if (matches(node, selector)) found.push(node); });
      return found;
    },
    addEventListener(type, handler, options) {
      (doc.listeners[type] = doc.listeners[type] || []).push(handler);
      if (options && options.signal) options.signal.addEventListener('abort', () => doc.removeEventListener(type, handler));
    },
    removeEventListener(type, handler) {
      const list = doc.listeners[type];
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, event = {}) {
      for (const handler of [...(doc.listeners[type] || [])]) handler(Object.assign({ type }, event));
    },
    listeners: Object.create(null)
  };
  activeDocument = doc;
  return doc;
}

function createWindow() {
  const listeners = Object.create(null);
  return {
    dispatch(type) { for (const handler of [...(listeners[type] || [])]) handler(); },
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener(type, handler, options) {
      (listeners[type] = listeners[type] || []).push(handler);
      if (options && options.signal) options.signal.addEventListener('abort', () => this.removeEventListener(type, handler));
    },
    removeEventListener(type, handler) {
      const list = listeners[type];
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    }
  };
}

function createRuntime({ status = { ok: true, enabled: true } } = {}) {
  const sent = [];
  const listeners = [];
  const state = { status, prepare: null };
  return {
    sent,
    listeners,
    state,
    sendMessage(message) {
      sent.push(message);
      if (message.type === 'platform:status') return Promise.resolve(state.status);
      if (message.type === 'platform:prepare') {
        return state.prepare ? state.prepare(message) : Promise.resolve({ ok: false, error: '测试未设置响应' });
      }
      return Promise.resolve({ ok: true });
    },
    onMessage: {
      addListener(handler) { listeners.push(handler); },
      removeListener(handler) {
        const index = listeners.indexOf(handler);
        if (index >= 0) listeners.splice(index, 1);
      }
    }
  };
}

function createEnvironment({ pathname = '/', search = '', metas = {}, cards = [], repoStar = null } = {}) {
  const document = createDocument({ metas, cards, repoStar });
  return {
    document,
    window: createWindow(),
    location: { origin: 'https://github.com', pathname, search },
    chrome: createRuntime()
  };
}

function createRow(repo, { privateRepo = false, visibility = null, href = null } = {}) {
  const row = new Node('div');
  row.className = 'search-row';
  const heading = new Node('h3');
  const link = new Node('a');
  link.__headingLink = true;
  link.setAttribute('href', href == null ? `/${repo}` : href);
  heading.appendChild(link);
  const star = new Node('button');
  star.__star = true;
  star.setAttribute('aria-label', `Star ${repo}`);
  const state = visibility || (privateRepo ? 'private' : 'public');
  row.appendChild(heading);
  if (state === 'public') {
    const badge = new Node('span');
    badge.className = 'Label Label--secondary';
    badge.textContent = 'Public';
    row.appendChild(badge);
  }
  row.appendChild(star);
  if (state === 'private') {
    const lock = new Node('svg');
    lock.className = 'octicon-lock';
    lock.__privateIcon = true;
    row.appendChild(lock);
  }
  return { row, heading, link, star, repo };
}

function createResultsList(document) {
  const list = new Node('div');
  list.setAttribute('data-testid', 'results-list');
  document.body.appendChild(list);
  return list;
}

function addRow(list, options) {
  const card = createRow(options.repo, options);
  list.appendChild(card.row);
  return card;
}

function createRepoPage({ publicRepo = true, repo = 'octo/demo' } = {}) {
  const env = createEnvironment({
    pathname: `/${repo}`,
    metas: {
      'user-login': 'alice',
      'octolytics-dimension-repository_nwo': repo,
      'octolytics-dimension-repository_public': publicRepo ? 'true' : 'false'
    }
  });
  const toolbar = new Node('div');
  const star = new Node('form');
  const starButton = new Node('button');
  starButton.__star = true;
  starButton.setAttribute('aria-label', `Star ${repo}`);
  star.appendChild(starButton);
  toolbar.appendChild(star);
  env.document.body.appendChild(toolbar);
  env.document.__repoStar = starButton;
  return { env, toolbar, star, starButton };
}

function load(environment, { panel = true, entry = true } = {}) {
  const sandbox = {
    document: environment.document,
    window: environment.window,
    location: environment.location,
    chrome: { runtime: environment.chrome },
    AbortController,
    URL,
    URLSearchParams,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout,
    clearTimeout,
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  if (panel) for (const script of [MOTION_SOURCE, PANEL_SOURCE, GITHUB_PANEL]) vm.runInContext(script, sandbox);
  if (entry) vm.runInContext(ENTRY_SOURCE, sandbox);
  return sandbox;
}

function flush() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function findEntry(root) {
  return root.children.find(child => child.className.includes('baf-gh-entry')) || null;
}

function findEntryDeep(root) {
  return findEntry(root) || root.children.map(findEntryDeep).find(Boolean) || null;
}

function findPanel(document) {
  return document.body.children.find(child => child.className === 'baf-snap-host') || null;
}

function textOf(node) {
  if (!node) return '';
  let text = node.textContent || '';
  for (const child of node.children) text += ` ${textOf(child)}`;
  return text;
}

function snapshot(repo, { login = 'alice', collections, membershipIds, starred = false, complete = true } = {}) {
  return {
    platform: 'github',
    account: { id: 'u-1', name: login },
    item: { id: `R-${repo}`, title: repo, kind: 'repository' },
    collections: collections || [{ id: 'L1', title: '下载工具' }],
    membershipIds: membershipIds || ['L1'],
    complete,
    details: { starred }
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('退出动画不延迟取消、归还焦点或挡住新面板，减少动态效果时立即移除', () => {
  const { env, toolbar } = createRepoPage();
  const { BAF } = load(env, { entry: false });
  const panel = BAF.snapshotPanel;
  let reduced = false;
  env.window.matchMedia = () => ({ matches: !reduced });
  let cancelled = 0;
  const first = panel.open({ anchor: toolbar, onClose: () => cancelled++ });
  const motion = {};
  first.element.animate = () => motion;
  first.close();
  assert.equal(cancelled, 1);
  assert.equal(first.element.inert, true);
  assert.equal(env.document.activeElement, toolbar);
  first.update({ message: '迟到的旧数据' });
  assert.doesNotMatch(textOf(first.element.__shadow), /迟到的旧数据/);
  const second = panel.open();
  assert.equal(first.element.isConnected, false);
  motion.onfinish();
  assert.equal(findPanel(env.document), second.element);
  reduced = true;
  second.element.animate = () => assert.fail('减少动态效果时不播放退场');
  second.close();
  assert.equal(findPanel(env.document), null);
});
test('仓库标题汉化成「公共」仍挂载入口，专用、未知或元数据冲突时移除', async () => {
  const { env, toolbar } = createRepoPage();
  const key = 'octolytics-dimension-repository_public';
  delete env.document.metas[key];
  env.document.visibilityLabel = { textContent: '公共' };
  const sandbox = load(env);
  await flush();
  assert.ok(findEntry(toolbar));
  for (const label of ['专用', '未知', '非公共']) {
    env.document.visibilityLabel.textContent = label;
    sandbox.BAF.githubEntry.sync();
    assert.equal(findEntry(toolbar), null);
  }
  env.document.visibilityLabel.textContent = '公共';
  env.document.metas[key] = 'false';
  sandbox.BAF.githubEntry.sync();
  assert.equal(findEntry(toolbar), null);
});

test('仓库详情页只读展示快照，关闭发送 cancel，列表名不进入公共 DOM', async () => {
  const { env, toolbar } = createRepoPage();
  const sandbox = load(env);
  await flush();

  const entry = findEntry(toolbar);
  assert.ok(entry, '应挂载入口');
  assert.equal(entry.getAttribute('aria-expanded'), 'false');

  const ready = deferred();
  env.chrome.state.prepare = message => {
    assert.equal(message.type, 'platform:prepare');
    assert.equal(message.repo, 'octo/demo');
    assert.equal(message.login, 'alice');
    assert.match(message.requestId, /^baf-gh-/);
    return ready.promise;
  };
  entry.dispatch('click', { isTrusted: true });
  await flush();
  assert.equal(findEntry(toolbar).getAttribute('aria-expanded'), 'true');
  assert.match(textOf(findPanel(env.document).__shadow), /正在读取列表/);

  ready.resolve({ ok: true, snapshot: snapshot('octo/demo', { starred: true,
    collections: [{ id: 'L2', title: '开发工具' }, { id: 'L1', title: '下载工具' }] }) });
  await flush();

  const panel = findPanel(env.document);
  assert.ok(panel);
  assert.equal(panel.shadowRoot, null, '面板使用 closed shadow');
  const text = textOf(panel.__shadow);
  assert.match(text, /octo\/demo/);
  assert.match(text, /下载工具/);
  assert.match(text, /已加入/);
  assert.match(text, /已加入 1 \/ 2/);
  assert.ok(text.indexOf('下载工具') < text.indexOf('开发工具'), '已加入的列表应排在最前面');
  assert.match(text, /已 Star/);
  assert.match(text, /确认后才写入 GitHub/);
  assert.ok(!textOf(env.document.body).includes('下载工具'), '公共 DOM 读不到列表名');

  sandbox.BAF.snapshotPanel.close();
  const cancel = env.chrome.sent.find(message => message.type === 'platform:cancel');
  assert.ok(cancel);
  assert.equal(cancel.requestId, env.chrome.sent.find(message => message.type === 'platform:prepare').requestId);
  assert.equal(findPanel(env.document), null);
  assert.equal(entry.getAttribute('aria-expanded'), 'false');
});

test('搜索结果同容器两行各自挂载，最后点击优先且旧结果被丢弃', async () => {
  const env = createEnvironment({
    pathname: '/search',
    search: '?type=repositories&q=cli',
    metas: { 'user-login': 'alice' }
  });
  const list = createResultsList(env.document);
  const alpha = addRow(list, { repo: 'octo/alpha' });
  const beta = addRow(list, { repo: 'octo/beta' });
  load(env);
  await flush();

  const entryAlpha = findEntry(alpha.row);
  const entryBeta = findEntry(beta.row);
  assert.ok(entryAlpha && entryBeta, '两行各有一个入口');

  const reads = new Map();
  env.chrome.state.prepare = message => {
    const pending = deferred();
    reads.set(message.requestId, pending);
    return pending.promise;
  };
  entryAlpha.dispatch('click', { isTrusted: true });
  await flush();
  entryBeta.dispatch('click', { isTrusted: true });
  await flush();

  const prepares = env.chrome.sent.filter(message => message.type === 'platform:prepare');
  assert.deepEqual(prepares.map(message => message.repo), ['octo/alpha', 'octo/beta']);
  const cancels = env.chrome.sent.filter(message => message.type === 'platform:cancel');
  assert.equal(cancels.length, 1);
  assert.equal(cancels[0].requestId, prepares[0].requestId);

  reads.get(prepares[1].requestId).resolve({
    ok: true,
    snapshot: snapshot('octo/beta', {
      collections: [{ id: 'L2', title: 'beta 私密列表' }],
      membershipIds: []
    })
  });
  await flush();
  reads.get(prepares[0].requestId).resolve({
    ok: true,
    snapshot: snapshot('octo/alpha', {
      collections: [{ id: 'L9', title: 'alpha 私密列表' }],
      membershipIds: ['L9']
    })
  });
  await flush();

  const text = textOf(findPanel(env.document).__shadow);
  assert.match(text, /beta 私密列表/);
  assert.ok(!text.includes('alpha 私密列表'));
  assert.ok(!textOf(env.document.body).includes('alpha 私密列表'));
});

test('发现页的 Star 和 Unstar 双表单只挂载一个仓库入口，跳过话题', async () => {
  const env = createEnvironment({ pathname: '/explore', metas: { 'user-login': 'alice' } });
  for (const path of ['/octo/project', '/topics/rust']) {
    const group = new Node('div');
    group.className = 'starring-container';
    for (const action of ['star', 'unstar']) {
      const form = new Node('form');
      form.setAttribute('action', path + '/' + action);
      group.appendChild(form);
    }
    env.document.body.appendChild(group);
  }
  load(env);
  await flush();
  assert.equal(walkCount(env.document.body, node => node.className.includes('baf-gh-entry')), 1);
  findEntry(env.document.body).dispatch('click', { isTrusted: true });
  assert.equal(env.chrome.sent.find(m => m.type === 'platform:prepare').repo, 'octo/project');
});
test('五类入口定位正确，排除非仓库搜索、私库、协议相对外站和普通路由', async () => {
  const cases = [
    { pathname: '/octo/demo', metas: { 'user-login': 'alice', 'octolytics-dimension-repository_nwo': 'octo/demo', 'octolytics-dimension-repository_public': 'true' }, repo: true, expected: 1 },
    { pathname: '/octo/demo/issues/1', metas: { 'user-login': 'alice', 'octolytics-dimension-repository_nwo': 'octo/demo', 'octolytics-dimension-repository_public': 'true' }, repo: true, expected: 1 },
    { pathname: '/search', search: '?type=repositories', cards: 1, expected: 1 },
    { pathname: '/feed', cards: 1, expected: 1 },
    { pathname: '/feed', cards: 1, visibility: 'unknown', expected: 1 },
    { pathname: '/explore', cards: 1, expected: 1 },
    { pathname: '/trending', cards: 1, expected: 1 },
    { pathname: '/search', search: '?type=code', cards: 1, expected: 0 },
    { pathname: '/search', cards: 1, expected: 0 },
    { pathname: '/search', search: '?type=repositories', cards: 1, private: true, expected: 0 },
    { pathname: '/topics/nodejs', cards: 1, expected: 0 },
    { pathname: '/collections/foo', cards: 1, expected: 0 },
    { pathname: '/octo/demo', metas: { 'user-login': 'alice', 'octolytics-dimension-repository_nwo': 'octo/demo', 'octolytics-dimension-repository_public': 'false' }, repo: true, expected: 0 }
  ];
  for (const item of cases) {
    const env = createEnvironment({
      pathname: item.pathname,
      search: item.search || '',
      metas: item.metas || { 'user-login': 'alice' }
    });
    let container = env.document.body;
    if (item.repo) {
      const toolbar = new Node('div');
      const star = new Node('button');
      star.__star = true;
      toolbar.appendChild(star);
      env.document.body.appendChild(toolbar);
      env.document.__repoStar = star;
      container = toolbar;
    } else if (item.cards) {
      const list = createResultsList(env.document);
      addRow(list, { repo: 'octo/alpha', privateRepo: item.private, visibility: item.visibility });
      container = list;
    }
    load(env);
    await flush();
    const count = walkCount(env.document.body, node => node.className.includes('baf-gh-entry'));
    assert.equal(count, item.expected, `${item.pathname}${item.search || ''}`);
    if (item.expected) assert.ok(findEntryDeep(env.document.body));
  }

  const external = createEnvironment({ pathname: '/search', search: '?type=repositories', metas: { 'user-login': 'alice' } });
  const externalList = createResultsList(external.document);
  addRow(externalList, { repo: 'octo/alpha', href: '//evil.example/octo/alpha' });
  load(external);
  await flush();
  assert.equal(walkCount(external.document.body, node => node.className.includes('baf-gh-entry')), 0);

  const unknownVisibility = createEnvironment({
    pathname: '/octo/demo',
    metas: { 'user-login': 'alice', 'octolytics-dimension-repository_nwo': 'octo/demo' }
  });
  const toolbar = new Node('div');
  const star = new Node('button');
  star.__star = true;
  toolbar.appendChild(star);
  unknownVisibility.document.body.appendChild(toolbar);
  unknownVisibility.document.__repoStar = star;
  load(unknownVisibility);
  await flush();
  assert.equal(walkCount(unknownVisibility.document.body, node => node.className.includes('baf-gh-entry')), 0);
});

function walkCount(root, predicate) {
  let count = predicate(root) ? 1 : 0;
  for (const child of root.children) count += walkCount(child, predicate);
  return count;
}

test('禁用状态不挂载，禁用后再次注入可恢复，重复注入只注册一次', async () => {
  const disabled = createRepoPage();
  disabled.env.chrome.state.status = { ok: true, enabled: false };
  const firstSandbox = load(disabled.env);
  await flush();
  assert.equal(findEntry(disabled.toolbar), null);
  assert.equal(firstSandbox.__bafGithubEntry, undefined);

  disabled.env.chrome.state.status = { ok: true, enabled: true };
  load(disabled.env);
  await flush();
  assert.ok(findEntry(disabled.toolbar));

  const { env } = createRepoPage();
  const sandbox = load(env);
  vm.runInContext(ENTRY_SOURCE, sandbox);
  await flush();
  const statuses = env.chrome.sent.filter(message => message.type === 'platform:status');
  assert.equal(statuses.length, 1);
  assert.equal(walkCount(env.document.body, node => node.className.includes('baf-gh-entry')), 1);
});

test('不可信点击被忽略，不完整快照不展示列表', async () => {
  const { env, toolbar } = createRepoPage();
  load(env);
  await flush();
  const entry = findEntry(toolbar);

  entry.dispatch('click', { isTrusted: false });
  await flush();
  assert.equal(env.chrome.sent.filter(message => message.type === 'platform:prepare').length, 0);

  env.chrome.state.prepare = () => Promise.resolve({ ok: true, snapshot: snapshot('octo/demo', { complete: false }) });
  entry.dispatch('click', { isTrusted: true });
  await flush();
  const text = textOf(findPanel(env.document).__shadow);
  assert.match(text, /没有读全/);
  assert.ok(!text.includes('下载工具'));
});

test('禁用消息卸载入口并允许重新注入，未完成请求被取消', async () => {
  const { env, toolbar } = createRepoPage();
  const sandbox = load(env);
  await flush();
  const entry = findEntry(toolbar);
  env.chrome.state.prepare = () => new Promise(() => {});
  entry.dispatch('click', { isTrusted: true });
  await flush();

  env.chrome.listeners[0]({ type: 'platform:disable' });
  await flush();
  assert.equal(findEntry(toolbar), null);
  assert.equal(findPanel(env.document), null);
  assert.equal(sandbox.__bafGithubEntry, undefined);
  assert.ok(env.chrome.sent.some(message => message.type === 'platform:cancel'));

  env.chrome.state.status = { ok: true, enabled: true };
  vm.runInContext(ENTRY_SOURCE, sandbox);
  await flush();
  assert.ok(findEntry(toolbar));
  assert.equal(env.chrome.listeners.length, 1);
});

test('fork 详情不跟随上游链接，切到上游后迟到的目录和快照不能覆盖新仓库', async () => {
  const fork = 'octo/demo', parent = 'upstream/demo';
  const { env, toolbar, starButton } = createRepoPage({ repo: fork });
  const meta = env.document.metas;
  meta['octolytics-actor-id'] = '5';
  meta['octolytics-dimension-repository_parent_nwo'] = parent;
  const link = new Node('a');
  link.setAttribute('href', '/' + parent);
  toolbar.appendChild(link);
  const old = deferred();
  env.chrome.state.prepare = m => m.repo === fork ? old.promise : Promise.resolve({
    ok: true, snapshot: snapshot(parent, { starred: true })
  });
  const sandbox = load(env);
  await flush();
  findEntry(toolbar).dispatch('click', { isTrusted: true });
  const first = env.chrome.sent.find(m => m.type === 'platform:prepare');
  assert.equal(first.repo, fork);
  const preview = { type: 'github:catalog', requestId: first.requestId, repo: fork, accountId: '5',
    collections: [{ id: 'L1', title: '旧目录' }] };
  env.chrome.listeners[0](preview);
  assert.match(textOf(findPanel(env.document).__shadow), /上次读取/);

  env.location.pathname = '/' + parent;
  meta['octolytics-dimension-repository_nwo'] = parent;
  delete meta['octolytics-dimension-repository_parent_nwo'];
  starButton.setAttribute('aria-label', 'Unstar ' + parent);
  sandbox.BAF.githubEntry.sync();
  assert.ok(env.chrome.sent.some(m => m.type === 'platform:cancel' && m.requestId === first.requestId));
  findEntry(toolbar).dispatch('click', { isTrusted: true });
  await flush();
  env.chrome.listeners[0](preview);
  old.resolve({ ok: true, snapshot: snapshot(fork, { membershipIds: [] }) });
  await flush();
  const text = textOf(findPanel(env.document).__shadow);
  assert.ok(text.includes(parent));
  assert.ok(text.includes('已加入 1 / 1'));
  assert.doesNotMatch(text, /旧目录|未 Star|上次读取/);
  assert.ok(!env.chrome.sent.some(m => m.type === 'github:save'));
});

test('目录预览只接受同一账号、请求号和仓库，数字账号变更即移除面板', async () => {
  const { env, toolbar } = createRepoPage();
  env.document.metas['octolytics-actor-id'] = '5';
  env.chrome.state.prepare = () => new Promise(() => {});
  const sandbox = load(env);
  await flush();
  findEntry(toolbar).dispatch('click', { isTrusted: true });
  const requestId = env.chrome.sent.find(m => m.type === 'platform:prepare').requestId;
  const catalog = { type: 'github:catalog', requestId, repo: 'octo/demo', accountId: '5',
    collections: [{ id: '1', title: '目录测试' }] };
  for (const patch of [{ accountId: '6' }, { repo: 'octo/other' }, { requestId: 'old' }]) {
    env.chrome.listeners[0]({ ...catalog, ...patch });
    assert.doesNotMatch(textOf(findPanel(env.document).__shadow), /目录测试/);
  }
  env.chrome.listeners[0](catalog);
  assert.match(textOf(findPanel(env.document).__shadow), /目录测试/);
  env.document.metas['octolytics-actor-id'] = '6';
  sandbox.BAF.githubEntry.sync();
  assert.equal(findPanel(env.document), null);
});

test('久置与切换标签不取消面板，离开文档时清理一次且迟到数据不复活', async () => {
  const { env, toolbar } = createRepoPage();
  const ready = deferred();
  env.chrome.state.prepare = () => ready.promise;
  load(env);
  await flush();
  const entry = findEntry(toolbar);
  entry.dispatch('click', { isTrusted: true });
  env.document.dispatch('visibilitychange');
  assert.ok(findPanel(env.document));
  assert.equal(env.chrome.sent.filter(m => m.type === 'platform:cancel').length, 0);
  env.window.dispatch('pagehide');
  ready.resolve({ ok: true, snapshot: snapshot('octo/demo') });
  await flush();
  assert.equal(findPanel(env.document), null);
  assert.equal(entry.getAttribute('aria-expanded'), 'false');
  assert.equal(env.chrome.sent.filter(m => m.type === 'platform:cancel').length, 1);
});
test('账号 meta 变化会取消当前读取并关闭面板', async () => {
  const env = createEnvironment({
    pathname: '/octo/demo',
    metas: {
      'user-login': 'alice',
      'octolytics-dimension-repository_nwo': 'octo/demo',
      'octolytics-dimension-repository_public': 'true'
    }
  });
  const toolbar = new Node('div');
  const star = new Node('button');
  star.__star = true;
  toolbar.appendChild(star);
  env.document.body.appendChild(toolbar);
  env.document.__repoStar = star;
  const sandbox = load(env);
  await flush();
  const entry = findEntry(toolbar);
  env.chrome.state.prepare = () => new Promise(() => {});
  entry.dispatch('click', { isTrusted: true });
  await flush();
  assert.ok(findPanel(env.document));

  env.document.metas['user-login'] = 'bob';
  sandbox.BAF.githubEntry.sync();

  assert.equal(findPanel(env.document), null);
  const cancels = env.chrome.sent.filter(message => message.type === 'platform:cancel');
  assert.equal(cancels.length, 1);
});
