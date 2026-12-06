// 是否跳过确认直接收藏：只有用户开启开关且达到门槛才跳过。
(function () {
  function needsConfirm(suggestion, settings) {
    if (!settings.autoFavorite) return true;
    return suggestion.confidence < settings.confidenceThreshold;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.decision = { needsConfirm };
})();
