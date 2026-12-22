// 全屏时浮层必须挂在播放器里，否则浏览器只显示全屏元素和它的子节点。
(function () {
  function stage() {
    const root = document.fullscreenElement || document.querySelector(
      '.bpx-player-container[data-screen="web"], .bpx-player-container[data-screen="full"], #bilibili-player.mode-webscreen'
    );
    if (!root || !root.querySelector('video, bwp-video')) return null;
    return root;
  }

  function media(root) {
    return root?.querySelector('.bpx-player-video-wrap :is(video, bwp-video)') || root?.querySelector('video, bwp-video');
  }

  function controls(root) {
    return root?.querySelector('.bpx-player-control-bottom-right, .bilibili-player-video-control-bottom-right') ||
      root?.querySelector('.bpx-player-control-bottom, .bilibili-player-video-control-bottom');
  }

  // play 事件异步送达。重试立即返回时，上一轮续播的通知可能落在新一轮暂停后。
  const resumedByUs = new WeakSet();
  const markResume = event => resumedByUs.add(event);
  // 只接管本次暂停。用户接手、换源或切换分 P 后，关闭弹窗不能替他点播放。
  function pauseForChoice(video, sameVideo) {
    if (!video || video.paused !== false || video.ended || typeof video.pause !== 'function') return null;
    const src = video.currentSrc;
    const listener = new AbortController();
    const release = () => listener.abort();
    video.addEventListener('play', event => {
      if (!resumedByUs.has(event)) release();
    }, { signal: listener.signal });
    for (const name of ['seeking', 'emptied', 'loadstart', 'ended']) {
      video.addEventListener(name, release, { signal: listener.signal });
    }
    video.pause();
    return () => {
      if (listener.signal.aborted) return;
      release();
      if (!video.isConnected || !video.paused || video.ended || src !== video.currentSrc || !sameVideo()) return;
      // 浏览器可能不允许脚本恢复播放，保留播放器的原生继续按钮。
      video.addEventListener('play', markResume, { once: true });
      video.play()?.catch(() => video.removeEventListener('play', markResume));
    };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.player = { stage, media, controls, pauseForChoice };
})();
