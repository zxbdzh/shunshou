// 更新日志数据与已读状态：内容脚本和设置页共用。
// MV3 内容脚本不支持 ES module，这里挂到 BAF 命名空间，和 storage.js 一致。
(function () {
  // 发版时在数组最前面加一条；每组只写用户能感知的改动，不写内部实现。
  const CHANGELOG = [
    {
      version: '0.1.4',
      date: '2026-12-07',
      groups: {
        feature: ['设置页新增「检查更新」，点一下就知道有没有新版']
      }
    },
    {
      version: '0.1.3',
      date: '2026-12-07',
      groups: {
        feature: [
          '更新后第一次打开 B 站页面，会集中展示这次改了什么',
          '设置页新增「更新日志」，随时可以回看每个版本'
        ],
        improve: [
          '每个版本只提示一次，点「知道了」后不再出现',
          '点弹窗外不会误关，看完再点「知道了」'
        ]
      }
    }
  ];

  const KEY = 'baf_whatsnew'; // { lastSeen, quietDay }

  // 逐段按数字比较，避免 0.1.10 被字符串比较判成比 0.1.9 小
  function compareVersions(a, b) {
    const pa = String(a || '0').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '0').split('.').map(n => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  // 上次看过之后到当前版本之间的条目，新的在前；list 可注入，方便测试
  function entriesSince(lastSeen, current, list) {
    return (list || CHANGELOG)
      .filter(e => compareVersions(e.version, lastSeen) > 0 && compareVersions(e.version, current) <= 0)
      .sort((x, y) => compareVersions(y.version, x.version));
  }

  // 本地日期键，用来判断「今天不再显示」是否还在今天
  function localDay(d) {
    const t = d || new Date();
    const p = n => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  }

  function area(storage) {
    return storage || (globalThis.chrome && globalThis.chrome.storage && globalThis.chrome.storage.local);
  }

  function getState(storage) {
    const s = area(storage);
    return new Promise(resolve => {
      if (!s) return resolve({ lastSeen: '', quietDay: '' });
      s.get(KEY, data => resolve(Object.assign({ lastSeen: '', quietDay: '' }, data && data[KEY])));
    });
  }

  function setState(patch, storage) {
    const s = area(storage);
    return getState(s).then(cur => {
      const next = Object.assign({}, cur, patch);
      return new Promise(resolve => {
        if (!s) return resolve(next);
        s.set({ [KEY]: next }, () => resolve(next));
      });
    });
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.changelog = {
    CHANGELOG, KEY, compareVersions, entriesSince, localDay, getState, setState
  };
})();
