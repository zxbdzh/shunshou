// B 站页面触发：更新后第一次打开任意 B 站页面，延迟两秒弹一次更新公告。
// 只负责调度和状态写入，弹窗与样式由 whatsnew-dialog.js / whatsnew.css 提供。
(function () {
  const RELEASE_URL = 'https://github.com/zxbdzh/shunshou/releases';
  const DELAY_MS = 2000;

  // 纯判断，不碰 DOM：quietDay 命中今天直接跳过，否则取上次已读之后的全部条目
  function decide(state, list, today) {
    const current = list[0].version; // CHANGELOG 约定按新到旧维护
    if (state.quietDay === today) return { action: 'none', version: current, entries: [] };
    const entries = globalThis.BAF.changelog.entriesSince(state.lastSeen, current, list);
    if (!entries.length) return { action: 'none', version: current, entries: [] };
    return { action: 'show', version: current, entries };
  }

  function run() {
    const C = globalThis.BAF && globalThis.BAF.changelog;
    const D = globalThis.BAF && globalThis.BAF.whatsnewDialog;
    if (!C || !D) return;

    C.getState().then(state => {
      const plan = decide(state, C.CHANGELOG, C.localDay());
      if (plan.action !== 'show') return;

      setTimeout(() => {
        D.open({
          entries: plan.entries,
          showQuiet: true,
          releaseUrl: RELEASE_URL,
          // 勾选立即生效：即使这次用 Esc 关掉，今天也不再弹
          onQuietChange: checked => C.setState({ quietDay: checked ? C.localDay() : '' })
        }).then(result => {
          // 只有点「知道了」才记已读，Esc 或点遮罩下次还会弹
          if (result === 'seen') return C.setState({ lastSeen: plan.version });
        });
      }, DELAY_MS);
    });
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.whatsnew = { decide, run };

  // 内容脚本环境下自动执行；Node 测试里没有 document，不触发
  if (typeof document !== 'undefined' && document.body) run();
})();
