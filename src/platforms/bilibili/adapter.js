// B 站适配器：读取顺序、错误码、取消时机沿用原 videoFlow.readLocations。
(function () {
  async function readSnapshot(context = {}) {
    const { resolveAid, active, video } = context;
    const alive = () => (typeof active === 'function' ? active() : true);
    const aid = await resolveAid();
    if (!alive()) return;
    if (!aid) throw new Error('没能识别这条视频，请刷新后重试。');
    const nav = await BAF.api.getNav();
    if (!alive()) return;
    if (!nav?.isLogin || !nav.mid) throw Object.assign(new Error('请先登录 B 站。'), { code: -101 });
    const folders = await BAF.api.listFolders(nav.mid, aid);
    if (!alive()) return;
    if (!Array.isArray(folders) || folders.some(f => !f?.id || typeof f.title !== 'string' || ![0, 1].includes(f.fav_state))) {
      throw new Error('没能读到完整的收藏状态，请稍后重试。');
    }
    const originals = folders.filter(f => f.fav_state === 1);
    return {
      platform: 'bilibili',
      account: { id: String(nav.mid), name: typeof nav.uname === 'string' ? nav.uname : '' },
      item: { id: String(aid), title: typeof video?.title === 'string' ? video.title : '', kind: 'video' },
      collections: folders.map(f => ({ id: String(f.id), title: f.title })),
      membershipIds: originals.map(f => String(f.id)),
      complete: true,
      details: { mid: nav.mid, aid, folders, originals }
    };
  }

  globalThis.BAF.platforms.register({
    id: 'bilibili',
    origins: ['https://www.bilibili.com'],
    capabilities: { favorite: true, folders: true, comments: true },
    readSnapshot
  });
})();
