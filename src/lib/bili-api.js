// B 站收藏接口适配层（内容脚本内运行）。
// 约束：写操作必须带 bili_jct 作为 csrf，且请求要带浏览器 Cookie 与 bilibili.com referer，
// 所以这些函数只能在 B 站页面的内容脚本里调用，不能搬到后台或外部服务。
(function () {
  const API = 'https://api.bilibili.com';

  class BiliError extends Error {
    constructor(code, message, path) {
      super(message || 'B 站接口返回错误');
      this.name = 'BiliError';
      this.code = code;
      this.path = path;
    }
  }

  function csrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)bili_jct=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  // B 站按接口做频控：批量扫描/整理时，收藏列表等接口会突然返回 HTTP 412（HTML 拦截页）。
  // 退避两次仍失败才放弃，避免一次抖动就让整轮扫描作废。
  const RETRY_DELAYS = [1500, 4000];

  async function request(path, { method = 'GET', params = null, mid, beforeSubmit } = {}) {
    const options = { method, credentials: 'include', signal: AbortSignal.timeout(15000) };

    if (params) {
      const body = new URLSearchParams(params);
      // 只用核对账号时的会话；等待期间切换登录，不能借新账号发出旧操作。
      const csrf = csrfToken();
      const nav = await getNav();
      if (!mid || !nav?.isLogin || String(nav.mid) !== String(mid) || !csrf || csrf !== csrfToken()) {
        throw new BiliError(-101, '登录状态已变化，请切回原账号后重试。', path);
      }
      body.set('csrf', csrf);
      options.body = body;
      options.headers = { 'content-type': 'application/x-www-form-urlencoded' };
      // 同步保护钩子位于账号核验之后、实际 fetch 之前；现有调用方无需传入。
      if (beforeSubmit) beforeSubmit();
    }

    let res = await fetch(API + path, options);
    // 写请求的结果可能不明；不能靠补发来确认，尤其是创建收藏夹。
    for (let i = 0; method === 'GET' && i < RETRY_DELAYS.length && res.status === 412; i++) {
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS[i]));
      res = await fetch(API + path, options);
    }

    let json;
    try {
      json = await res.json();
    } catch {
      throw new BiliError(-1, 'B 站接口返回了非 JSON 响应，可能是登录失效或风控', path);
    }
    if (json.code !== 0) {
      throw new BiliError(json.code, json.message || 'B 站接口返回错误', path);
    }
    return json.data;
  }

  // 当前登录账号的 mid，收藏夹列表需要它。
  async function getNav() {
    return request('/x/web-interface/nav');
  }

  // 传 rid 时接口会额外带回 fav_state（1 = 该视频在这个夹里），
  // 用来判断三连后视频被收进了哪个夹，不用再单独请求一次。
  async function listFolders(mid, rid = null) {
    const extra = rid ? `&rid=${encodeURIComponent(rid)}&type=2` : '';
    const data = await request(
      `/x/v3/fav/folder/created/list-all?up_mid=${encodeURIComponent(mid)}${extra}`
    );
    return (data && data.list) || [];
  }

  async function listFolderContent(mediaId, page = 1, pageSize = 20) {
    const data = await request(
      `/x/v3/fav/resource/list?media_id=${encodeURIComponent(mediaId)}&pn=${page}&ps=${pageSize}&order=mtime&type=0&tid=0&platform=web`
    );
    return {
      items: (data && data.medias) || [],
      hasMore: Boolean(data && data.has_more),
      total: (data && data.info && data.info.media_count) || 0
    };
  }

  // 收藏或移动：add_media_ids 是目标收藏夹，del_media_ids 是原收藏夹。
  // 用网页版接口 /x/v3/fav/resource/deal：旧的 medialist/gateway 版本在批量整理时会被
  // B 站以 HTTP 412 风控拦截（返回 HTML），网页版接口同样参数、同样效果，且不受该限流影响。
  // beforeSubmit 是可选同步钩子，在账号/CSRF 核验后、POST 发出前调用；旧调用方不传仍保持原行为。
  async function moveResource({ mid, aid, addMediaIds = [], delMediaIds = [], beforeSubmit }) {
    return request('/x/v3/fav/resource/deal', {
      method: 'POST', mid, beforeSubmit,
      params: {
        rid: aid,
        type: 2,
        add_media_ids: addMediaIds.join(','),
        del_media_ids: delMediaIds.join(',')
      }
    });
  }

  async function createFolder({ mid, title, privacy = 1, beforeSubmit }) {
    return request('/x/v3/fav/folder/add', {
      method: 'POST', mid, beforeSubmit,
      params: { title, privacy, intro: '' }
    });
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.api = {
    BiliError,
    csrfToken,
    getNav,
    listFolders,
    listFolderContent,
    moveResource,
    createFolder
  };
})();
