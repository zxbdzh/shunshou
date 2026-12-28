// 各平台共用的只读快照面板：只渲染入口传入的展示字段，不识别平台语义。
// 注入顺序：先本文件，再平台入口；入口负责把快照映射成 label/title/fields/items。
(function () {
  if (!globalThis.document) return;
  if (globalThis.BAF && globalThis.BAF.snapshotPanel) return;

  const STYLE = `
:host { position: fixed; z-index: 2147483000; display: block; text-align: left; outline: none; }
.baf-snap {
  --paper: var(--bgColor-overlay, var(--bgColor-default, #fff));
  --ink: var(--fgColor-default, #1f2328);
  --muted: var(--fgColor-muted, #59636e);
  --line: var(--borderColor-muted, #d8dee4);
  --accent: var(--fgColor-accent, #0969da);
  --soft: var(--bgColor-accent-muted, #ddf4ff);
  --hover: var(--bgColor-muted, #f6f8fa);
  --danger: var(--fgColor-danger, #b42318);
  --gold: var(--fgColor-attention, #9a6700);
  box-sizing: border-box;
  width: min(352px, calc(100vw - 16px));
  max-height: min(480px, calc(100dvh - 16px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--paper);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: var(--shadow-floating-small, 0 2px 6px #1f232810, 0 12px 36px #1f23281c);
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
  overflow-wrap: anywhere;
}
@media (prefers-color-scheme: dark) {
  .baf-snap {
    --paper: var(--bgColor-overlay, var(--bgColor-default, #161b22));
    --ink: var(--fgColor-default, #f0f6fc);
    --muted: var(--fgColor-muted, #a2aab5);
    --line: var(--borderColor-muted, #30363d);
    --accent: var(--fgColor-accent, #58a6ff);
    --soft: var(--bgColor-accent-muted, #183253);
    --hover: var(--bgColor-muted, #212830);
    --danger: var(--fgColor-danger, #ff7b72);
    --gold: var(--fgColor-attention, #e3b341);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .baf-snap-fields, .baf-snap-label { animation: reveal 150ms ease-out; }
  @keyframes reveal { from { opacity: 0; transform: translateY(6px); } }
}
.baf-snap svg { display: block; flex: none; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.55; stroke-linecap: round; stroke-linejoin: round; }
.baf-snap-head { display: flex; align-items: center; gap: 9px; padding: 13px 12px 0 17px; }
/* 标题按词换行，不再拦腰断字，也不再自带滚动条（正文已有唯一滚动区）。 */
.baf-snap-title { flex: 1; min-width: 0; font-size: 16px; line-height: 22px; letter-spacing: -.2px; overflow-wrap: break-word; }
.baf-snap-head > svg { color: var(--accent); width: 19px; height: 19px; }
.baf-snap-close {
  width: 28px; height: 28px; flex: none; display: grid; place-items: center;
  padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--muted); cursor: pointer;
}
.baf-snap-close:hover { background: var(--hover); color: var(--ink); }
.baf-snap-body { min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 0 9px 10px; }
.baf-snap-body::-webkit-scrollbar { width: 10px; height: 10px; }
.baf-snap-body::-webkit-scrollbar-track, .baf-snap-body::-webkit-scrollbar-corner { background: transparent; }
.baf-snap-body::-webkit-scrollbar-thumb {
  border: 3px solid transparent; border-radius: 999px;
  background: color-mix(in srgb, var(--muted) 52%, transparent) padding-box;
}
.baf-snap-body::-webkit-scrollbar-thumb:hover { background-color: var(--muted); }
/* 固定底栏：在正文滚动区之外，主操作永远可达且不遮挡列表。 */
.baf-snap-dock { flex: none; padding: 8px 9px 6px; border-top: 1px solid var(--line); background: var(--paper); }
.baf-snap-fields { display: flex; align-items: center; gap: 14px; margin: 2px 8px 12px 36px; color: var(--muted); font-size: 12px; flex-wrap: wrap; }
.baf-snap-fields > span, .baf-snap-badge, .baf-snap-note { display: flex; align-items: center; gap: 5px; }
.baf-snap-fields > span { min-width: 0; }
.baf-snap-fields svg, .baf-snap-note svg { width: 14px; height: 14px; }
.baf-snap-fields .marked svg { color: var(--gold); fill: currentColor; }
.baf-snap-label { display: flex; align-items: baseline; justify-content: space-between; margin: 0 9px 7px; font-size: 12px; font-weight: 600; }
.baf-snap-label span { font-variant-numeric: tabular-nums; color: var(--muted); font-weight: 400; }
.baf-snap-list { list-style: none; margin: 0; padding: 0; }
.baf-snap-row { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 0 10px; border-radius: 7px; }
.baf-snap-row > svg { color: var(--muted); }
.baf-snap-name { min-width: 0; flex: 1; padding: 7px 0; }
.baf-snap-row.joined { background: var(--soft); color: var(--accent); font-weight: 600; margin-bottom: 3px; }
.baf-snap-row.joined > svg { color: inherit; }
.baf-snap-badge { flex: none; font-size: 12px; font-weight: 500; }
.baf-snap-message, .baf-snap-empty { margin: 14px 9px 8px; color: var(--muted); }
.baf-snap-message:not(.is-error) { display: flex; align-items: center; gap: 9px; }
.baf-snap-message:not(.is-error)::before {
  content: ""; width: 12px; height: 12px; border: 2px solid var(--line);
  border-top-color: var(--accent); border-radius: 50%;
}
@media (prefers-reduced-motion: no-preference) {
  .baf-snap-message::before { animation: read-list .8s linear infinite; }
  @keyframes read-list { to { transform: rotate(360deg); } }
}
.baf-snap-message.is-error { color: var(--danger); }
.baf-snap-note { gap: 7px; padding: 10px 18px; color: var(--muted); background: var(--hover); font-size: 12px; }
.baf-snap [hidden] { display: none !important; }
.baf-snap :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

  let current = null;
  let leaving = null;
  // 动效统一走 BAF.motion；未加载时按无动画处理，不能因此打不开面板。
  const motion = (globalThis.BAF && globalThis.BAF.motion) || null;

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  // 只渲染内置图标，仓库、账号与列表名始终走 textContent。
  const paths = {
    bookmark: 'M4 2.5A1.5 1.5 0 0 1 5.5 1h5A1.5 1.5 0 0 1 12 2.5v12L8 12l-4 2.5z M6.5 5H9.5',
    account: 'M10.8 5a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 1 1 5.6 0ZM2.8 14a5.2 4.5 0 0 1 10.4 0',
    star: 'm8 1.4 2.1 4.2 4.6.7-3.35 3.2.8 4.6L8 12l-4.15 2.1.8-4.6L1.3 6.3l4.6-.7z',
    folder: 'M1.5 4a1.5 1.5 0 0 1 1.5-1.5h3L8 4.6h5a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12Z M2 6.6h12',
    check: 'm3 8 3.3 3.4L13 4.7',
    eye: 'M1 8q7-11 14 0Q8 19 1 8ZM10.2 8a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 1 1 4.4 0'
  };
  function icon(name) {
    if (!Object.hasOwn(paths, name)) throw new TypeError('未知面板图标');
    const wrapper = node('i');
    wrapper.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + paths[name] + '"/></svg>';
    return wrapper.firstElementChild || wrapper;
  }
  function styleInto(root, extra = '') {
    const css = STYLE + '\n' + extra;
    if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in root) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      return;
    }
    const style = document.createElement('style');
    style.textContent = css;
    root.appendChild(style);
  }

  function open(options = {}) {
    if (current) current.close({ restoreFocus: false });
    leaving?.remove();

    const model = Object.assign({ label: '详情', fields: [], items: [] }, options);
    // 列表名等内容只进 closed shadow，宿主页脚本读不到。
    const host = node('section', 'baf-snap-host');
    host.tabIndex = -1;
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-label', [model.label || '收藏详情', model.subtitle].filter(Boolean).join(' '));
    const shadow = host.attachShadow({ mode: 'closed' });
    // 仅接收扩展自带的静态样式，合并注入，避免宿主限制内联样式。
    styleInto(shadow, model.extraCSS);
    const panel = node('div', 'baf-snap');
    const head = node('div', 'baf-snap-head');
    const title = node('strong', 'baf-snap-title', model.label);
    const exit = node('button', 'baf-snap-close');
    exit.type = 'button';
    exit.setAttribute('aria-label', '关闭');
    exit.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>';
    exit.addEventListener('click', () => close());
    head.append(icon('bookmark'), title, exit);

    const body = node('div', 'baf-snap-body');
    body.setAttribute('aria-live', 'polite');
    const dock = node('div', 'baf-snap-dock');
    const foot = node('div', 'baf-snap-note');
    panel.append(head, body, dock, foot);
    shadow.appendChild(panel);

    const events = new AbortController();
    let closed = false;
    let above;
    let onClose = typeof model.onClose === 'function' ? model.onClose : null;

    function place() {
      if (closed) return;
      const anchor = model.anchor;
      const rect = anchor && typeof anchor.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : null;
      const width = host.offsetWidth || 352;
      const height = panel.offsetHeight || 0;
      const vw = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth || 0;
      const vh = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
      const left = rect ? Math.max(8, Math.min(rect.right - width, vw - width - 8)) : Math.max(8, (vw - width) / 2);
      // 为结果预留方向，避免加载完毕后突然从按钮下方跳到上方。
      const below = rect ? vh - rect.bottom - 16 : vh;
      if (above == null) above = !!rect && below < 480 && rect.top - 16 > below;
      const top = rect ? (above ? rect.top - height - 8 : rect.bottom + 8) : 8;
      const pivot = (above ? 'right bottom' : 'right top');
      panel.style.transformOrigin = host.style.transformOrigin = pivot;
      host.style.left = `${left}px`;
      host.style.top = Math.max(8, Math.min(top, vh - height - 8)) + 'px';
    }

    function render() {
      title.textContent = model.subtitle || model.label || '详情';
      body.replaceChildren();
      dock.replaceChildren();
      dock.hidden = true;
      if (typeof model.renderContent === 'function') {
        // 扩展自带正文与底栏：都只委托它渲染，不再绘制内置的 message/fields/items。
        model.renderContent(body, model, api, dock);
      } else {
        renderBuiltin();
      }
      foot.replaceChildren(icon('eye'), node('span', '', model.note || ''));
      foot.hidden = !model.note;
      if (motion) motion.stagger(body);
      place();
    }

    function renderBuiltin() {
      if (model.message) {
        const message = node('p', 'baf-snap-message', String(model.message));
        if (model.status === 'error') message.className += ' is-error';
        body.appendChild(message);
      }
      const fields = Array.isArray(model.fields) ? model.fields : [];
      const list = node('div', 'baf-snap-fields');
      for (const field of fields) {
        if (!field || field.value == null || field.value === '') continue;
        const value = node('span', field.marked ? 'marked' : '');
        if (Object.hasOwn(paths, field.icon)) {
          value.appendChild(icon(field.icon));
          if (field.label) value.setAttribute('aria-label', field.label + '：' + field.value);
        }
        else if (field.label) value.appendChild(node('span', '', field.label));
        value.appendChild(node('span', '', String(field.value)));
        list.appendChild(value);
      }
      if (list.children.length) body.appendChild(list);
      const items = Array.isArray(model.items) ? model.items : [];
      if (items.length) {
        const heading = node('div', 'baf-snap-label', model.listTitle || '收藏位置');
        if (model.summary) heading.appendChild(node('span', '', model.summary));
        body.appendChild(heading);
        const rows = node('ul', 'baf-snap-list');
        for (const item of items) {
          if (!item) continue;
          const row = node('li', item.badge ? 'baf-snap-row joined' : 'baf-snap-row');
          row.appendChild(icon('folder'));
          row.appendChild(node('span', 'baf-snap-name', String(item.text == null ? '' : item.text)));
          if (item.badge) {
            const badge = node('span', 'baf-snap-badge');
            badge.append(icon('check'), node('span', '', item.badge));
            row.appendChild(badge);
          }
          rows.appendChild(row);
        }
        body.appendChild(rows);
      } else if (model.emptyText) {
        body.appendChild(node('p', 'baf-snap-empty', String(model.emptyText)));
      }
    }

    function close(settings = {}) {
      if (closed) return;
      closed = true;
      events.abort();
      // 立即撤销交互、请求与焦点占用，退场只保留短暂的视觉层。
      if (settings.restoreFocus !== false && motion) {
        leaving = host;
        motion.leave(host, () => { if (leaving === host) leaving = null; });
      } else host.remove();
      if (current === api) current = null;
      if (settings.restoreFocus !== false && model.anchor && model.anchor.isConnected) {
        model.anchor.focus({ preventScroll: true });
      }
      const done = onClose;
      onClose = null;
      if (done) done();
    }

    function update(next) {
      if (closed) return;
      const height = panel.offsetHeight;
      const top = host.offsetTop;
      motion?.stop(panel, body);
      Object.assign(model, next || {});
      render();
      if (!motion) return;
      // 高度和锚点同步过渡；结束后恢复自然高度，不锁死窗口缩放或长列表滚动。
      motion.resize(panel, body, { height, top }, { height: panel.offsetHeight, top: host.offsetTop }, place);
    }

    const api = { update, close, element: host };
    current = api;
    render();
    document.body.appendChild(host);
    place();
    if (motion) motion.arrive(panel);
    if (model.focus !== false) host.focus({ preventScroll: true });

    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.stopPropagation();
      close();
    }, { capture: true, signal: events.signal });
    window.addEventListener('resize', place, { signal: events.signal });
    window.addEventListener('scroll', place, { capture: true, signal: events.signal });
    // 面板里的按键和点击不能被 GitHub 的全局快捷键或卡片链接接走。
    for (const name of ['click', 'dblclick', 'keydown', 'keyup', 'pointerdown', 'mousedown']) {
      host.addEventListener(name, event => event.stopPropagation());
    }
    return api;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.snapshotPanel = {
    open, icon,
    close(settings) {
      if (settings?.restoreFocus === false) leaving?.remove();
      if (current) current.close(settings);
    }
  };
})();
