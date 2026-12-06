// 视频页建议面板：轻量浮层，挂在收藏按钮下方。
(function () {
  let current = null;

  // 模型输出和页面文字都可能含 HTML，插入前统一转义。
  const esc = s =>
    String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function close() {
    if (current) {
      current.remove();
      current = null;
    }
  }

  function position(el, anchor) {
    const rect = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left + window.scrollX, window.innerWidth - 332));
    // 按钮在页面底部时面板向上展开，否则会被视口裁掉
    const spaceBelow = window.innerHeight - rect.bottom;
    const height = el.offsetHeight || 220;
    const top = spaceBelow > height + 16
      ? rect.bottom + window.scrollY + 8
      : rect.top + window.scrollY - height - 8;
    el.style.top = `${Math.max(8, top)}px`;
    el.style.left = `${left}px`;
  }

  function open(anchor) {
    close();
    const el = document.createElement('div');
    el.className = 'baf-panel';
    el.innerHTML = `
      <div class="baf-panel-head">
        <span>AI 收藏</span>
        <button type="button" class="baf-panel-close" aria-label="关闭">×</button>
      </div>
      <div class="baf-progress" hidden><i></i></div>
      <ol class="baf-steps" hidden></ol>
      <div class="baf-panel-body"></div>
      <div class="baf-panel-foot"></div>
    `;
    document.body.appendChild(el);
    position(el, anchor);
    el.querySelector('.baf-panel-close').addEventListener('click', close);
    current = el;

    const body = el.querySelector('.baf-panel-body');
    const foot = el.querySelector('.baf-panel-foot');
    const stepsEl = el.querySelector('.baf-steps');
    const barEl = el.querySelector('.baf-progress');
    const barFill = barEl.querySelector('i');
    let stepList = null;

    // 过程面板：外层步骤清单 + 顶部细进度条，当前步高亮，完成的打勾。
    function progress(list, currentIndex, note = '') {
      if (Array.isArray(list) && list !== stepList) {
        stepList = list;
        stepsEl.innerHTML = list.map((s, i) => `<li data-i="${i}">${esc(s)}</li>`).join('');
        stepsEl.hidden = false;
        barEl.hidden = false;
      }
      if (!stepList) return;
      const total = stepList.length;
      const done = Math.min(currentIndex, total);
      barFill.style.width = `${total ? (done / total) * 100 : 0}%`;
      stepsEl.querySelectorAll('li').forEach((li, i) => {
        li.className = i < currentIndex ? 'done' : i === currentIndex ? 'active' : '';
      });
      // 备注只占一行，避免过程信息把面板撑高
      body.innerHTML = note ? `<div class="baf-step-note">${esc(note)}</div>` : '';
      foot.innerHTML = '';
    }

    function finishSteps() {
      if (!stepList) return;
      barFill.style.width = '100%';
      stepsEl.querySelectorAll('li').forEach(li => (li.className = 'done'));
    }

    // labels 用来改按钮和成功文案：普通收藏是「收藏到这里」，
    // 三连后提示改夹是「改到这里」，同一个面板两种语义。
    async function confirm(item, onConfirm, btn, labels = {}) {
      btn.disabled = true;
      btn.textContent = '收藏中…';
      finishSteps();
      try {
        await onConfirm(item);
        body.innerHTML = `<div class="baf-panel-ok">${esc(labels.ok || `已收藏到「${item.folderTitle}」`)}</div>`;
        foot.innerHTML = '';
        setTimeout(close, 2000);
      } catch (error) {
        body.innerHTML = `<div class="baf-panel-error">收藏失败：${esc(error.message)}</div>`;
        btn.disabled = false;
        btn.textContent = '重试';
      }
    }

    return {
      progress,
      loading(text = '正在判断…') {
        body.innerHTML = `<div class="baf-panel-loading">${esc(text)}</div>`;
        foot.innerHTML = '';
      },
      error(text) {
        body.innerHTML = `<div class="baf-panel-error">${esc(text)}</div>`;
        foot.innerHTML = '';
      },
      // 多个候选：点哪一行就收藏到哪，不需要额外确认按钮。
      candidates(list, onConfirm) {
        body.innerHTML = list
          .map(
            (item, i) => `
            <button type="button" class="baf-cand" data-i="${i}">
              <span class="baf-cand-title">${esc(item.folderTitle)}</span>
              <span class="baf-cand-meta">${Math.round(item.confidence * 100)}%</span>
              <span class="baf-cand-reason">${esc(item.reason || '')}</span>
            </button>`
          )
          .join('');
        foot.innerHTML = '';
        body.querySelectorAll('.baf-cand').forEach(node => {
          node.addEventListener('click', () => confirm(list[Number(node.dataset.i)], onConfirm, node));
        });
      },
      suggestion(item, onConfirm, labels = {}) {
        body.innerHTML = `
          <div class="baf-panel-target">${esc(item.folderTitle)}</div>
          <div class="baf-panel-meta">把握 ${Math.round(item.confidence * 100)}%</div>
          <div class="baf-panel-reason">${esc(item.reason || '')}</div>
        `;
        foot.innerHTML = '';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'baf-panel-confirm';
        btn.textContent = labels.confirm || '收藏到这里';
        btn.addEventListener('click', () => confirm(item, onConfirm, btn, labels));
        foot.appendChild(btn);
      },
      // 新建建议：先显示名称和当前收藏夹数量，用户确认后才真正创建。
      newFolderPlan(plan, onConfirm) {
        body.innerHTML = `
          <div class="baf-panel-target">新建「${esc(plan.title)}」</div>
          <div class="baf-panel-meta">${esc(plan.note || '')}</div>
          <div class="baf-panel-reason">${esc(plan.reason || '')}</div>
        `;
        foot.innerHTML = '';

        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'baf-panel-confirm';
        ok.textContent = '创建并收藏';
        ok.addEventListener('click', async () => {
          ok.disabled = true;
          ok.textContent = '创建中…';
          finishSteps();
          try {
            await onConfirm();
            body.innerHTML = `<div class="baf-panel-ok">已创建「${esc(plan.title)}」并收藏</div>`;
            foot.innerHTML = '';
            setTimeout(close, 2000);
          } catch (error) {
            body.innerHTML = `<div class="baf-panel-error">创建失败：${esc(error.message)}</div>`;
            ok.disabled = false;
            ok.textContent = '重试';
          }
        });

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'baf-panel-cancel';
        cancel.textContent = '取消';
        cancel.addEventListener('click', close);

        foot.append(ok, cancel);
      },
      close
    };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.panel = { open, close };
})();
