// GitHub 历史：只显示当前账号的本机记录。移出只从列表移出，不取消 Star，也不删除列表。
// 记录和可移出对象都由后台按账号核对，这里只提交操作号。
(function () {
  const $ = id => document.getElementById(id);
  const section = $('sec-github-history');
  if (!section) return;

  const statusEl = $('github-history-status');
  const loginHint = $('github-history-login');
  const listEl = $('github-history-list');
  const emptyEl = $('github-history-empty');
  const refreshBtn = $('github-history-refresh');
  const navButton = $('nav-github');

  let accountId = '';
  let records = [];
  let listed = false; // 只有成功读到记录才显示空状态；账号不明或读取失败时不能让人以为没有记录。
  let busy = false;
  // 操作号 -> { confirm: 'remove' | 'dismiss', verified }；关闭记录必须先核对过仍待定。
  const flags = new Map();

  const send = message => chrome.runtime.sendMessage(message).catch(() => null);

  function setStatus(text, kind = '') {
    statusEl.textContent = text;
    statusEl.className = `status${kind ? ' ' + kind : ''}`;
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, click, style = '') {
    const node = element('button', label, 'btn ' + style);
    node.type = 'button';
    node.disabled = busy;
    node.addEventListener('click', click);
    return node;
  }

  function fmtTime(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function describe(record) {
    const title = String(record.title || '');
    switch (record.status) {
      case 'saved': return `已加入「${title}」`;
      case 'partial': return `已 Star，未加入「${title}」，请重新读取`;
      case 'pending': return '结果待核对，请勿重复提交';
      case 'removed': return `已从「${title}」移出`;
      case 'failed': return 'GitHub 没有完成这次写入';
      default: return '已关闭核对';
    }
  }

  function flagOf(id) {
    if (!flags.has(id)) flags.set(id, {});
    return flags.get(id);
  }

  function setFlag(id, patch) {
    Object.assign(flagOf(id), patch);
    render();
  }

  function row(record) {
    const flag = flagOf(record.id);
    const li = element('li');
    const meta = element('div', '', 'meta');
    meta.append(element('div', record.repo, 'title'),
      element('div', `${fmtTime(record.at)} · ${describe(record)}`, 'sub'));
    if (flag.confirm === 'remove') {
      meta.append(element('div', `确认从「${record.title}」移出？移出不会取消 Star，也不会删除列表。`, 'sub'));
    } else if (flag.confirm === 'dismiss') {
      meta.append(element('div', '确认关闭这条记录？关闭不写 GitHub，也不算成功，下次须从新的读取开始。', 'sub'));
    }
    li.append(meta);

    // 操作按钮收成一组，窄屏整组换到第二行，不挤长列表名和确认文案。
    const actions = element('div', '', 'hist-actions');
    if (flag.confirm === 'remove') {
      actions.append(button('确认移出', () => operate('remove', record), 'danger-text'),
        button('取消', () => setFlag(record.id, { confirm: '' })));
    } else if (flag.confirm === 'dismiss') {
      actions.append(button('确认关闭', () => operate('dismiss', record), 'danger-text'),
        button('取消', () => setFlag(record.id, { confirm: '' })));
    } else if (record.status === 'saved' && record.canRemove === true) {
      actions.append(button('从此列表移出', () => setFlag(record.id, { confirm: 'remove' }), 'danger-text'));
    } else if (record.status === 'pending') {
      actions.append(button('核对', () => operate('verify', record), 'primary'));
      // 只有核对后仍待定才给关闭入口，避免把没查清的记录直接关掉。
      if (flag.verified) actions.append(button('关闭这条记录', () => setFlag(record.id, { confirm: 'dismiss' }), 'danger-text'));
    } else if (record.status === 'partial') {
      actions.append(button('核对', () => operate('verify', record), 'primary'));
    }
    if (actions.children.length) li.append(actions);
    return li;
  }

  function render() {
    listEl.replaceChildren(...records.map(row));
    listEl.hidden = !records.length;
    emptyEl.hidden = !!records.length || !listed;
    refreshBtn.disabled = busy;
  }

  async function load(notice) {
    if (busy) return;
    busy = true;
    records = []; // 等待核对账号时不保留上一账号的列表名称。
    listed = false;
    render();
    setStatus('正在确认当前 GitHub 账号…');
    const account = await send({ type: 'github:account' });
    if (!account?.ok || !account.account?.id) {
      // 账号不明时不展示任何记录，避免把别人的记录当成自己的。
      accountId = '';
      records = [];
      flags.clear();
      loginHint.hidden = false;
      setStatus(account?.error || '没能确认当前 GitHub 账号。', 'err');
    } else {
      loginHint.hidden = true;
      if (accountId !== account.account.id) flags.clear();
      accountId = account.account.id;
      const result = await send({ type: 'github:history', accountId });
      if (!result?.ok || !Array.isArray(result.records)) {
        records = [];
        setStatus(result?.error || '没能读取 GitHub 操作记录。', 'err');
      } else {
        records = result.records;
        listed = true;
        setStatus(notice || '当前账号：' + account.account.name, notice ? 'err' : '');
      }
    }
    busy = false;
    render();
  }

  async function operate(type, record) {
    if (busy || !accountId) return;
    busy = true;
    flagOf(record.id).confirm = '';
    render();
    setStatus(type === 'remove' ? '正在移出…' : type === 'verify' ? '正在核对…' : '正在关闭记录…');
    const response = await send({ type: 'github:' + type, accountId, operationId: record.id });
    if (response?.ok && response.record) {
      records = records.map(item => item.id === record.id ? response.record : item);
      if (type === 'verify' && response.record.status === 'pending') flagOf(record.id).verified = true;
      busy = false;
      setStatus(type === 'remove' ? '已移出，Star 保留。' : type === 'verify' ? '已核对当前状态。' : '已关闭这条记录。', 'ok');
      render();
      return;
    }
    if (type === 'verify' && response?.code === 'pending') flagOf(record.id).verified = true;
    // 失败或账号变化时重新读一遍账号和记录，不凭旧列表继续操作。
    busy = false;
    await load(response?.error || '这次操作没有完成，请重新读取。');
  }

  refreshBtn.addEventListener('click', () => load());
  // 用户从 GitHub 切回历史页时可能已换号，不沿用上次看到的列表和确认状态。
  document.addEventListener?.('visibilitychange', () => {
    if (section.hidden) return;
    if (document.hidden) {
      flags.clear();
      records = [];
      listed = false;
      render();
      setStatus('');
    } else if (!busy) load();
  });

  if (location.hash === '#github-history') {
    // GitHub 入口只展示 GitHub 历史，不触发 B 站登录。
    for (const id of ['sec-batch', 'sec-history']) $(id).hidden = true;
    for (const id of ['nav-batch', 'nav-history']) $(id).remove();
    $('topbar-title').textContent = 'GitHub 历史';
    $('topbar-sub').textContent = '只显示当前 GitHub 账号的记录；移出不取消 Star。';
    section.querySelector?.('.sec-head')?.setAttribute('hidden', '');
    section.hidden = false;
    if (navButton) navButton.classList.add('active');
    load();
  } else if (navButton) {
    // 从 B 站整理页切过来时只展开本区，不影响已载入的 B 站数据。
    navButton.addEventListener('click', () => {
      section.hidden = false;
      load();
    });
  }
})();
