// 更新日志数据与已读状态：内容脚本和设置页共用。
// MV3 内容脚本不支持 ES module，这里挂到 BAF 命名空间，和 storage.js 一致。
(function () {
  // 发版时在数组最前面加一条；每组只写用户能感知的改动，不写内部实现。
  const CHANGELOG = [
    {
      version: '0.4.5',
      date: '2027-01-01',
      groups: {
        fix: [
          '修复在 GitHub 的派生仓库（fork）中打开收藏面板时，可能无法读取 Star 状态和收藏列表的问题。'
        ]
      }
    },
    {
      version: '0.4.4',
      date: '2026-12-31',
      groups: {
        improve: [
          'GitHub 收藏推荐会优先区分 Skill、MCP 服务、插件等 AI 扩展和独立的智能体平台。没有对应列表时，再按项目用途推荐。',
          '如果 GitHub 跳转到登录页，或列表菜单没有打开，收藏面板会说明具体原因。'
        ],
        fix: [
          '修复首次点击「Star 并加入」已有列表时，因后台仓库页加载失败而提示「这次操作没能开始」的问题。保存后会核对星标和列表归属，结果不明时不会重复提交。'
        ]
      }
    },
    {
      version: '0.4.3',
      date: '2026-12-31',
      groups: {
        improve: [
          '在「设置 → 支持的平台」开启 GitHub 后，可以看到账号检测进度。检测超时或账号不一致时，页面会说明原因，点击「重新检测」即可重试，无需刷新设置页。',
          '如果所有 GitHub 标签页都在休眠，只需在同一窗口打开一个已登录的 GitHub 页面，再回到设置页点「重新检测」。'
        ],
        fix: [
          '修复已开启 GitHub，账号和 AI 许可选项却迟迟不显示的问题。',
          '修复同一窗口中已有登录页面，却因其他标签页休眠而无法识别账号的问题。'
        ]
      }
    },
    {
      version: '0.4.2',
      date: '2026-12-30',
      groups: {
        improve: [
          '已 Star 的 GitHub 仓库加入已有列表，或从结果面板移出时，能直接核对仓库和列表就不再打开后台标签页',
          'GitHub 收藏面板会依次显示核对收藏位置、保存到 GitHub 和核对保存结果三个步骤'
        ],
        fix: [
          '提交前再次核对 Star 和列表归属，发现变化就停止，避免覆盖你在其他设备上的修改',
          '保存后没收到 GitHub 回应时，顺手会重新核对收藏位置，不会重复提交。结果仍不明确时，可到操作历史查看待核对记录'
        ]
      }
    },
    {
      version: '0.4.1',
      date: '2026-12-29',
      groups: {
        improve: [
          'GitHub 读过列表后，换仓库可以先搜索、预选。等核对完成再确认加入；有预选时不自动请求 AI',
          '列表目录在本机按账号缓存 7 天，含私密列表名，可在「支持的平台」查看更新时间或单独清除',
          '读取失败时显示原因和重新读取入口。账号和权限仍可确认时保留预选，不自动提交',
          'B 站和 GitHub 收藏面板改用细圆角滚动条，悬停时加深'
        ],
        fix: [
          '兼容 GitHub 汉化后的「公共」「标星」「创建清单」等写法，修复部分仓库入口消失或读取失败的问题'
        ]
      }
    },
    {
      version: '0.4.0',
      date: '2026-12-28',
      groups: {
        feature: [
          '新增 GitHub 收藏：在仓库页、搜索、发现和首页点「AI 收藏」，选一个列表就收好，收藏仍然留在 GitHub 自己的 Stars 和 Lists 里',
          '推荐列表最多三个并说明理由，也可以自己搜索列表或新建；新列表默认公开，可改成私密',
          '设置页可以单独开启 GitHub，并选择让 AI 推荐或仅手动分类。只有你点了才会写入，写入前都会再确认一次'
        ],
        improve: [
          'B 站和 GitHub 共用同一套收藏面板和动效，打开、展开和收起更一致',
          '读完推荐后放着不动也没关系，稍后回来提交仍然有效，不会重复写入',
          '从已保存的列表移出更快，只打开一次后台页；移出不会取消 Star，也不会删列表'
        ],
        fix: [
          '修复后台闲置后提交提示页面或账号已变化、需要重新打开的问题',
          '修复部分仓库页上「AI 收藏」点开后读取失败的问题，现在会等页面加载完成再展开原生菜单'
        ]
      }
    },
    {
      version: '0.3.1',
      date: '2026-12-24',
      groups: {
        fix: [
          '修复部分视频页上 B 站自带的收藏按钮点不开、UP 主头像和推荐视频封面加载不出来的问题。更新后请刷新已打开的视频页',
          '收藏或移动后，如果 B 站返回成功但列表还没更新，插件会再核对最多两次，不会重复提交',
          '收藏失败时，能看到更多由 B 站提供的具体原因'
        ]
      }
    },
    {
      version: '0.3.0',
      date: '2026-12-22',
      groups: {
        feature: [
          '视频页的收藏星旁常驻「AI 收藏」。点一下，AI 会推荐最多三个收藏夹并说明理由。都不合适？可以搜索其他收藏夹，或新建私密收藏夹',
          '全屏时也能从播放器控制栏点「AI 收藏」。等推荐时继续播放，需要你选时才暂停',
          '视频已经收藏过？换夹时可以「再存一份」或「移动」，即使开了自动收藏也会先问你',
          '第一次安装可以用「香蕉松饼」示例试一遍，不用填密钥，也不会改动真实收藏'
        ],
        improve: [
          '设置页按所选 AI 服务引导填写，点「测试并保存」即可检查连接。连接失败不会覆盖原设置',
          '推荐面板不再透出视频画面，首选和「换个收藏夹」更醒目。升级后不再自动打开设置页或弹出更新公告'
        ],
        fix: [
          '取消长按不会误触发三连提醒；等待推荐时关掉面板或切换视频，不会再提交这次收藏',
          '更换 AI 服务的网站、端口或协议时清空旧密钥，避免误发给新地址'
        ]
      }
    },
    {
      version: '0.2.2',
      date: '2026-12-22',
      groups: {
        feature: [
          '管理页新增「整理收藏夹」：一次整理一个夹，AI 逐条给出目标夹，先看拿不准的再确认移走',
          '改投时能看到两个收藏夹的条数变化，确认前不动任何收藏',
          '整理进度会保存，关掉页面回来接着弄；最近一批可以整体撤销'
        ],
        improve: [
          '工具栏弹窗去掉外圈方框和重阴影，并加了「整理收藏夹」直达入口',
          '审阅页底部常驻确认栏，滚到第 40 条也能看到选中数量和按钮',
          '窄屏下确认框的标题和去向分行显示，长标题不再被挤成一列'
        ],
        fix: [
          '分类请求等待过久会明确报错，不再一直转圈',
          '切换账号或中途断网后先核对结果，不自动重发，也不再算错已移动的条数'
        ]
      }
    },
    {
      version: '0.2.1',
      date: '2026-12-18',
      groups: {
        fix: [
          '工具栏弹窗显示错乱：开关、下拉、按钮和文字排版恢复正常',
          '视频页面板在按钮下方放不下时改为朝上展开，不再掉出窗口'
        ]
      }
    },
    {
      version: '0.2.0',
      date: '2026-12-18',
      groups: {
        feature: [
          '收藏成功后可以原地撤销，不用再去管理页',
          '面板里按 Esc 就能关闭'
        ],
        improve: [
          '候选收藏夹显示把握程度和已有视频数，最合适的那个会标出来',
          '收藏失败时按原因给出「去设置」「去登录」或「重试」',
          '面板、设置、管理、弹窗和更新公告统一成一套外观，并换成毛玻璃效果',
          '管理页批量整理显示进度并支持全选，历史记录改成卡片列表',
          '管理页补上深色模式'
        ],
        fix: [
          '批量整理里已经移走的收藏夹不再重复勾选',
          '「没有建议」「已经在这个收藏夹」这类提示不再显示成红色'
        ]
      }
    },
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
