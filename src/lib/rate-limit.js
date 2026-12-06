// 串行限速：保证相邻任务开始时间至少间隔 minIntervalMs。
// 批量分类和批量移动都用它，避免短时间打太多请求被 B 站风控或模型限流。
(function () {
  function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function createLimiter(minIntervalMs = 0) {
    let tail = Promise.resolve();
    let lastAt = 0;

    return function schedule(task) {
      const run = async () => {
        const wait = lastAt + minIntervalMs - Date.now();
        if (wait > 0) await delay(wait);
        lastAt = Date.now();
        return task();
      };
      // 前一个任务失败也要继续排队，否则一次报错会卡死后面所有任务
      const next = tail.then(run, run);
      tail = next.catch(() => {});
      return next;
    };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.rateLimit = { delay, createLimiter };
})();
