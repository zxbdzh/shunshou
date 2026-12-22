// 联网搜索：给分类模型补充网页上下文。
// 与 Oh My Go Music 的做法一致：provider 都是一次「查一下就返回」的普通请求，
// 结果拼进提示词，不做多轮工具循环；失败不阻塞本地判断。
(function () {
  class SearchError extends Error {
    constructor(message, { status = null, detail = '' } = {}) {
      super(message);
      this.name = 'SearchError';
      this.status = status;
      this.detail = detail;
    }
  }

  const TIMEOUT_MS = 8000;

  // 只用公开的视频信息拼查询词，不带任何账号数据。
  // 统一压掉换行和多余空白：简介里常有换行，整段塞进查询会被服务端判成无效词。
  function buildQuery(video) {
    const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
    const parts = [clean(video.title)];
    if (video.upName) parts.push(clean(video.upName));
    if (Array.isArray(video.tags) && video.tags.length) {
      parts.push(clean(video.tags.slice(0, 5).join(' ')));
    }
    if (video.desc) parts.push(clean(video.desc).slice(0, 100));
    return parts.filter(Boolean).join(' ').slice(0, 300);
  }

  async function postJson(url, apiKey, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        redirect: 'error',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        // 下面按响应异常处理
      }
      if (!res.ok) {
        // 不同服务商的错误层级不一样：Tavily 是 {detail:{error}}，
        // 有的只给 message。都取到才不至于把整段 JSON 甩给用户。
        const detail =
          (json && (json.message || json.error?.message || json.detail?.error || json.detail?.message)) ||
          text.slice(0, 200);
        throw new SearchError(`搜索服务返回 ${res.status}`, { status: res.status, detail });
      }
      if (!json) throw new SearchError('搜索服务返回了无法解析的内容', { status: res.status });
      return json;
    } catch (error) {
      if (error.name === 'AbortError') throw new SearchError('搜索超时');
      // 跨域请求被拦或断网时 fetch 只抛 TypeError，这里换成用户能看懂的说明
      if (error instanceof TypeError) throw new SearchError('连不上搜索服务，检查网络或扩展权限');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function tavily(query, apiKey) {
    const json = await postJson('https://api.tavily.com/search', apiKey, { query, max_results: 5 });
    return (json.results || []).map(r => ({ title: r.title || '', url: r.url || '', snippet: r.content || '' }));
  }

  async function anysearch(query, apiKey) {
    const json = await postJson('https://api.anysearch.com/v1/search', apiKey, { query, max_results: 5 });
    const list = (json.data && json.data.results) || [];
    // 空结果交给调用方降级重搜，这里不抛错，避免把「没搜到」当成「服务故障」
    return list.map(r => ({
      title: r.title || '',
      url: r.url || '',
      snippet: r.snippet || r.content || ''
    }));
  }

  async function search(provider, apiKey, query) {
    if (provider === 'tavily') return tavily(query, apiKey);
    if (provider === 'anysearch') return anysearch(query, apiKey);
    throw new SearchError('没有可用的搜索服务');
  }

  // 拼成提示词里的一小段，条数和长度都截断，避免把整页内容塞进模型。
  function toPromptLines(results, limit = 5, snippetLen = 180) {
    return (results || [])
      .slice(0, limit)
      .map((r, i) => {
        const snippet = String(r.snippet || '').replace(/\s+/g, ' ').trim().slice(0, snippetLen);
        return `${i + 1}. ${r.title}${snippet ? `：${snippet}` : ''}`;
      })
      .join('\n');
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.websearch = { SearchError, buildQuery, search, toPromptLines };
})();
