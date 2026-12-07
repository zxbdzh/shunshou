// 更新公告弹窗：B 站页面与设置页共用同一份实现。
// 只依赖传入的条目数据，不直接读写存储，调用方决定什么时候关闭算已读。
(function () {
  const HOST_ID = 'baf-whatsnew-host';

  const GROUPS = [
    { key: 'feature', label: '新功能', dot: 'baf-wn-dot--feature' },
    { key: 'improve', label: '改进', dot: 'baf-wn-dot--improve' },
    { key: 'fix', label: '修复', dot: 'baf-wn-dot--fix' }
  ];

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  // B 站深色模式用的是 body/html 上的 class，不完全跟随系统，两个都看
  function isDark() {
    const d = document.documentElement;
    const b = document.body;
    if ((d && d.classList.contains('dark')) || (b && b.classList.contains('dark'))) return true;
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  // 把多个版本的条目按分类归并；单版/多版由调用方决定是否标版本号
  function buildSections(entries) {
    const sections = [];
    for (const g of GROUPS) {
      const items = [];
      for (const e of entries) {
        const list = (e.groups && e.groups[g.key]) || [];
        for (const text of list) items.push({ text, version: e.version });
      }
      if (items.length) sections.push({ label: g.label, dot: g.dot, items });
    }
    return sections;
  }

  function open(options) {
    if (document.getElementById(HOST_ID)) return Promise.resolve('dismissed');

    const entries = (options && options.entries) || [];
    if (!entries.length) return Promise.resolve('dismissed');
    const single = entries.length === 1;
    const current = entries[0].version;
    const oldest = entries[entries.length - 1].version;

    const host = el('div');
    host.id = HOST_ID;

    const overlay = el('div', 'baf-wn-overlay' + (isDark() ? ' is-dark' : ''));
    overlay.setAttribute('role', 'presentation');

    const dialog = el('div', 'baf-wn-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'baf-wn-title');

    const head = el('div', 'baf-wn-head');
    const title = el('h2', 'baf-wn-title', `顺手收了 ${current} 有哪些新变化`);
    title.id = 'baf-wn-title';
    head.append(title);
    if (!single) {
      head.append(el('div', 'baf-wn-range', `${entries.length} 个版本 · v${oldest} – v${current}`));
    }

    const body = el('div', 'baf-wn-body');
    for (const sec of buildSections(entries)) {
      const group = el('section', 'baf-wn-group');
      const h = el('h3', 'baf-wn-group-h');
      h.append(el('span', null, sec.label), el('span', 'baf-wn-n', String(sec.items.length)));
      const ul = el('ul');
      for (const it of sec.items) {
        const li = el('li');
        li.append(el('i', 'baf-wn-dot ' + sec.dot), el('span', 'baf-wn-text', it.text));
        if (!single) li.append(el('span', 'baf-wn-v', 'v' + it.version));
        ul.append(li);
      }
      group.append(h, ul);
      body.append(group);
    }

    const foot = el('div', 'baf-wn-foot');
    let quietBox = null;
    if (options.showQuiet) {
      const label = el('label', 'baf-wn-quiet');
      quietBox = document.createElement('input');
      quietBox.type = 'checkbox';
      quietBox.checked = !!options.quietChecked;
      if (options.onQuietChange) {
        quietBox.addEventListener('change', () => options.onQuietChange(quietBox.checked));
      }
      label.append(quietBox, el('span', null, '今天不再显示'));
      foot.append(label);
    }
    foot.append(el('span', 'baf-wn-grow'));

    const link = el('a', 'baf-wn-link', '在 GitHub 查看完整发布说明');
    link.href = options.releaseUrl || 'https://github.com/zxbdzh/shunshou/releases';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    foot.append(link);

    const ok = el('button', 'baf-wn-ok', '知道了');
    ok.type = 'button';
    foot.append(ok);

    dialog.append(head, body, foot);
    overlay.append(dialog);
    host.append(overlay);
    document.body.append(host);

    const prevFocus = document.activeElement;

    return new Promise(resolve => {
      let done = false;

      function close(result) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        host.remove();
        if (prevFocus && prevFocus.focus) {
          try { prevFocus.focus(); } catch (e) { /* 焦点元素可能已经不在 */ }
        }
        resolve(result); // 'seen' 只有点「知道了」才返回
      }

      function onKey(e) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close('dismissed');
        }
      }

      ok.addEventListener('click', () => close('seen'));
      overlay.addEventListener('click', e => {
        if (e.target === overlay) close('dismissed');
      });
      document.addEventListener('keydown', onKey, true);

      // 先落一帧再开过渡，避免弹窗直接出现
      void overlay.offsetWidth;
      overlay.classList.add('is-open');
      ok.focus();
    });
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.whatsnewDialog = { open, buildSections };
})();
