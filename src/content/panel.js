// 视频页建议面板：轻量浮层，挂在收藏按钮下方。
(function () {
  let current = null;
  let timer = null;

  // 成功后留给用户点「撤销」的时间，到点自动关。
  const AUTO_CLOSE_MS = 8000;

  // 模型输出和页面文字都可能含 HTML，插入前统一转义。
  const esc = s =>
    String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 系统开了「减少动态效果」时不做关闭动画，直接移除
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 关闭：先播完缩回动画再移除。current 立刻置空，这 160ms 里再打开的面板不受影响。
  function close() {
    clearTimeout(timer);
    if (!current) return;
    document.removeEventListener('keydown', onKey, true);
    const el = current;
    current = null;
    if (reducedMotion()) {
      el.remove();
      return;
    }
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 160);
  }

  function onKey(event) {
    if (event.key !== 'Escape') return;
    // 更新公告开着时 Esc 归它，面板不抢
    if (document.getElementById('baf-whatsnew-host')) return;
    event.stopPropagation();
    close();
  }

  // 朝下展开；按钮下方放不下整块面板时朝上。方向在打开时定死，之后内容变高不会换边。
  function position(el, anchor) {
    const rect = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left + window.scrollX, window.innerWidth - 332));
    const up = el.dataset.side === 'up';
    const top = up
      ? rect.top + window.scrollY - el.offsetHeight - 8
      : rect.bottom + window.scrollY + 8;
    el.style.top = `${Math.max(8, top)}px`;
    el.style.left = `${left}px`;
    // 长出动画的起点落在按钮上：朝下贴按钮右沿，朝上贴按钮左沿
    const ax = (up ? rect.left : rect.right) + window.scrollX - left;
    el.style.setProperty('--baf-origin', `${Math.max(0, Math.min(320, ax))}px ${up ? el.offsetHeight + 8 : -8}px`);
  }

  // focus：用户点「顺手收了」打开时把焦点交给面板，键盘能直接 Tab 进来；
  // 三连后自动弹出时不抢焦点，免得播放器的空格、方向键失效。
  function open(anchor, { focus = false } = {}) {
    close();
    const el = document.createElement('div');
    el.className = 'baf-panel';
    el.tabIndex = -1;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '顺手收了');
    // 候选列表出现后面板约 350px 高；按这个高度留位，下半截才不会掉出视口要滚动页面
    el.dataset.side = window.innerHeight - anchor.getBoundingClientRect().bottom > 360 ? 'down' : 'up';
    el.innerHTML = `
      <div class="baf-panel-head">
        <span>顺手收了</span>
        <button type="button" class="baf-panel-close" aria-label="关闭">×</button>
      </div>
      <div class="baf-progress" hidden><i></i></div>
      <ol class="baf-steps" hidden></ol>
      <div class="baf-panel-body" role="status" aria-live="polite"></div>
      <div class="baf-panel-foot"></div>
    `;
    document.body.appendChild(el);
    position(el, anchor);
    // 指针高光：只写两个 CSS 变量，亮块的位置交给样式里的径向渐变
    el.addEventListener('pointermove', event => {
      const box = el.getBoundingClientRect();
      el.style.setProperty('--baf-gx', `${event.clientX - box.left}px`);
      el.style.setProperty('--baf-gy', `${event.clientY - box.top}px`);
    });
    el.querySelector('.baf-panel-close').addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);
    current = el;
    if (focus) el.focus({ preventScroll: true });

    const body = el.querySelector('.baf-panel-body');
    const foot = el.querySelector('.baf-panel-foot');
    const stepsEl = el.querySelector('.baf-steps');
    const barEl = el.querySelector('.baf-progress');
    const barFill = barEl.querySelector('i');
    const place = () => position(el, anchor);
    let stepList = null;

    function button(label, className, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = className;
      btn.textContent = label;
      btn.addEventListener('click', onClick);
      return btn;
    }

    function renderActions(actions) {
      foot.textContent = '';
      for (const action of actions) {
        foot.appendChild(button(action.label, action.primary ? 'baf-btn primary' : 'baf-btn', action.onClick));
      }
    }

    // 结果出来后收起过程信息，面板只留结果；之后失败也不再显示步骤。
    function showResult() {
      clearTimeout(timer);
      stepsEl.hidden = true;
      barEl.hidden = true;
      stepList = null;
    }

    // 过程面板：外层步骤清单 + 顶部细进度条，当前步高亮，完成的打勾。
    function progress(list, currentIndex, note = '') {
      if (Array.isArray(list) && list !== stepList) {
        stepList = list;
        stepsEl.innerHTML = list.map(s => `<li>${esc(s)}</li>`).join('');
        stepsEl.hidden = false;
        barEl.hidden = false;
      }
      if (!stepList) return;
      const total = stepList.length;
      barFill.style.transform = `scaleX(${total ? Math.min(currentIndex, total) / total : 0})`;
      stepsEl.querySelectorAll('li').forEach((li, i) => {
        li.className = i < currentIndex ? 'done' : i === currentIndex ? 'active' : '';
      });
      // 备注只占一行，避免过程信息把面板撑高
      body.innerHTML = note ? `<div class="baf-panel-note">${esc(note)}</div>` : '';
      foot.textContent = '';
      place();
    }

    // 失败：说明 + 对应动作。过程阶段失败时把当前步标成叉，用户能看到卡在哪一步。
    function error(text, actions = []) {
      body.innerHTML = `<div class="baf-panel-error">${esc(text)}</div>`;
      renderActions(actions);
      const active = stepsEl.querySelector('li.active');
      if (active) active.className = 'failed';
      place();
    }

    // 成功：文字和「撤销」并排，8 秒后自动关。onUndo 失败时按钮变「重试」。
    function success(text, onUndo) {
      showResult();
      body.innerHTML = `<div class="baf-done"><span class="baf-done-text">✓ ${esc(text)}</span></div>`;
      foot.textContent = '';
      if (onUndo) {
        const done = body.querySelector('.baf-done');
        const textEl = done.querySelector('.baf-done-text');
        const btn = button('撤销', 'baf-btn', async () => {
          clearTimeout(timer);
          btn.disabled = true;
          btn.textContent = '撤销中…';
          try {
            await onUndo();
            body.innerHTML = '<div class="baf-panel-note">已撤销</div>';
            timer = setTimeout(close, 1500);
          } catch (err) {
            textEl.textContent = `撤销失败：${err.message}`;
            done.classList.add('is-error');
            btn.disabled = false;
            btn.textContent = '重试';
          }
        });
        done.appendChild(btn);
      }
      place();
      timer = setTimeout(close, AUTO_CLOSE_MS);
    }

    // labels 用来改按钮和成功文案：普通收藏是「收藏到这里」，
    // 三连后提示改夹是「改到这里」，同一个面板两种语义。
    async function confirm(item, handlers, btn, labels = {}) {
      btn.disabled = true;
      btn.textContent = '收藏中…';
      try {
        const entry = await handlers.confirm(item);
        const undo = entry && handlers.undo ? () => handlers.undo(item, entry) : null;
        success(labels.ok || `已收藏到「${item.folderTitle}」`, undo);
      } catch (err) {
        error(`收藏失败：${err.message}`, [
          { label: '重试', primary: true, onClick: () => confirm(item, handlers, btn, labels) }
        ]);
      }
    }

    function candidateHtml(item, { best = false } = {}) {
      const pct = Math.round(item.confidence * 100);
      const count = Number.isFinite(item.mediaCount)
        ? `<span class="baf-cand-count"> · ${item.mediaCount} 个视频</span>`
        : '';
      return `
        <span class="baf-cand-top">
          <span class="baf-cand-title">${esc(item.folderTitle)}${count}</span>
          ${best ? '<span class="baf-cand-badge">最合适</span>' : ''}
          <span class="baf-cand-pct">${pct}%</span>
        </span>
        <span class="baf-meter" aria-hidden="true"><i style="width:${pct}%"></i></span>
        <span class="baf-cand-reason">${esc(item.reason || '')}</span>`;
    }

    return {
      progress,
      error,
      success,
      loading(text = '正在判断…') {
        body.innerHTML = `<div class="baf-panel-loading">${esc(text)}</div>`;
        foot.textContent = '';
        place();
      },
      // 多个候选：点哪一行就收藏到哪，不需要额外确认按钮。
      candidates(list, handlers) {
        showResult();
        body.innerHTML =
          list
            .map(
              (item, i) =>
                `<button type="button" class="baf-cand${i === 0 ? ' best' : ''}" data-i="${i}">${candidateHtml(item, { best: i === 0 })}</button>`
            )
            .join('') + '<p class="baf-panel-hint">点一条，直接收藏到那个收藏夹</p>';
        foot.textContent = '';
        body.querySelectorAll('.baf-cand').forEach(node => {
          node.addEventListener('click', () => confirm(list[Number(node.dataset.i)], handlers, node));
        });
        place();
      },
      // 三连后提示改夹：只给一个建议，点按钮才改。
      suggestion(item, handlers, labels = {}) {
        showResult();
        const from = labels.from ? `<p class="baf-panel-note">现在在「${esc(labels.from)}」，AI 觉得这里更合适：</p>` : '';
        body.innerHTML = `${from}<div class="baf-cand best">${candidateHtml(item, { best: true })}</div>`;
        foot.textContent = '';
        const btn = button(labels.confirm || '收藏到这里', 'baf-btn primary', () =>
          confirm(item, handlers, btn, labels)
        );
        foot.appendChild(btn);
        place();
      },
      // 新建建议：先显示名称和当前收藏夹数量，用户确认后才真正创建。
      newFolderPlan(plan, handlers) {
        showResult();
        body.innerHTML = `
          <div class="baf-panel-target">新建「${esc(plan.title)}」</div>
          <div class="baf-panel-note">${esc(plan.note || '')}</div>
          <div class="baf-panel-reason">${esc(plan.reason || '')}</div>
        `;
        const run = async () => {
          ok.disabled = true;
          ok.textContent = '创建中…';
          try {
            const entry = await handlers.confirm();
            const undo = entry && handlers.undo ? () => handlers.undo(entry) : null;
            success(`已创建「${plan.title}」并收藏`, undo);
          } catch (err) {
            error(`创建失败：${err.message}`, [{ label: '重试', primary: true, onClick: run }]);
          }
        };
        const ok = button('创建并收藏', 'baf-btn primary', run);
        foot.replaceChildren(ok, button('取消', 'baf-btn', close));
        place();
      },
      close
    };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.panel = { open, close };
})();
