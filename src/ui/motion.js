// 各平台共用的面板动效：开场、逐行错开、高度过渡和收起。
// 时机只在这里定义；各端样式不再写开场动画，避免同一元素叠两套动画。
(function () {
  const BAF = globalThis.BAF = globalThis.BAF || {};
  if (BAF.motion) return;

  const OPEN_MS = 170;
  const RESIZE_MS = 295;
  const ROW_MS = 190;
  const ROW_DELAY_MS = 60;
  const ROW_STEP_MS = 29;
  const ROW_MAX_STEPS = 6;
  const LEAVE_MS = 185;

  // 每次调用都重新读媒体查询：系统设置和测试都可能在面板打开之后才变。
  function allowed() {
    const query = globalThis.matchMedia || (globalThis.window && globalThis.window.matchMedia);
    return !!query && query('(prefers-reduced-motion: no-preference)').matches === true;
  }

  function arrive(el) {
    if (!allowed() || typeof el.animate !== 'function') return null;
    return el.animate([
      { opacity: 0, transform: 'scale(.966)' },
      { opacity: 1, transform: 'scale(1)' }
    ], { duration: OPEN_MS, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  // 逐行错开只铺首屏，长列表不必等几十行依次播完。
  function stagger(root, selector = '.baf-snap-row') {
    if (!allowed() || typeof root.querySelectorAll !== 'function') return;
    const rows = root.querySelectorAll(selector);
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (typeof row.animate !== 'function') continue;
      row.animate([
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ], {
        duration: ROW_MS,
        easing: 'ease-out',
        delay: ROW_DELAY_MS + Math.min(index, ROW_MAX_STEPS) * ROW_STEP_MS,
        fill: 'backwards'
      });
    }
  }

  // 作废进行中的高度过渡；它的取消回调晚到时不能再解开正文的滚动锁。
  function stop(panel, body) {
    const running = panel.__bafResize;
    if (!running) return;
    panel.__bafResize = null;
    if (typeof running.cancel === 'function') running.cancel();
    if (body) body.style.overflow = '';
  }

  // 高度和锚点同步过渡；结束后恢复自然高度，不锁死窗口缩放或长列表滚动。
  function resize(panel, body, from, to, done) {
    stop(panel, body);
    if (!allowed() || typeof panel.animate !== 'function') return null;
    if (!from.height || from.height === to.height) return null;
    if (body) body.style.overflow = 'hidden';
    const transition = panel.animate([
      { height: from.height + 'px', translate: '0 ' + (from.top - to.top) + 'px' },
      { height: to.height + 'px', translate: '0 0' }
    ], { duration: RESIZE_MS, easing: 'cubic-bezier(.22,.76,.22,1)' });
    panel.__bafResize = transition;
    const finish = () => {
      if (panel.__bafResize !== transition) return;
      panel.__bafResize = null;
      if (body) body.style.overflow = '';
      if (done) done();
    };
    transition.onfinish = transition.oncancel = finish;
    return transition;
  }

  // 立即让出交互和焦点，视觉层收起后再移除；减少动效时直接移除。
  function leave(el, done) {
    const finish = () => {
      el.remove();
      if (done) done();
    };
    if (!allowed() || typeof el.animate !== 'function') {
      finish();
      return null;
    }
    el.inert = true;
    el.style.pointerEvents = 'none';
    el.setAttribute('aria-hidden', 'true');
    const exit = el.animate([
      { transform: 'scale(1)', opacity: 1 },
      { transform: 'scale(1.012)', opacity: 1, offset: .26 },
      { transform: 'scale(.92)', opacity: 0 }
    ], { duration: LEAVE_MS, easing: 'cubic-bezier(.34,0,.36,1)' });
    exit.onfinish = exit.oncancel = finish;
    return exit;
  }

  BAF.motion = { allowed, arrive, stagger, resize, stop, leave };
})();
