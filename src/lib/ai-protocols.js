// 模型协议适配层：把四种常见协议收敛成同一个 callModel。
// 只在扩展后台或设置页里调用；Key 只来自本地配置，不写入日志。
(function () {
  class AIError extends Error {
    constructor(message, { status = null, detail = '' } = {}) {
      super(message);
      this.name = 'AIError';
      this.status = status;
      this.detail = detail;
    }
  }

  function joinUrl(baseUrl, path) {
    return baseUrl.replace(/\/+$/, '') + path;
  }

  async function postJson(url, body, headers = {}) {
    const res = await fetch(url, {
      // 避免跳转到其他服务时一并转发自定义密钥头和视频信息。
      redirect: 'error',
      method: 'POST',
      signal: AbortSignal.timeout(90000),
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // 保留原文，下面统一按响应异常处理。
    }
    if (!res.ok) {
      // 仅用于判断服务是否支持搜索，不将服务端原文返回给页面。
      const detail = json && (json.error?.message || json.message) || text.slice(0, 200);
      throw new AIError(`模型请求失败（HTTP ${res.status}）`, { status: res.status, detail });
    }
    if (!json) throw new AIError('模型返回了无法解析的内容', { status: res.status });
    return json;
  }

  // 服务商内置联网工具的写法各不相同，统一在这里映射。
  function webTool(protocol, config) {
    if (protocol === 'chat') return { type: config.webSearchTool || 'web_search' };
    if (protocol === 'responses') return { type: 'web_search' };
    if (protocol === 'anthropic') return { type: 'web_search_20250305', name: 'web_search' };
    if (protocol === 'gemini') return { google_search: {} };
    return null;
  }

  function requestFor(protocol, config, system, user, webSearch = false) {
    const { baseUrl, apiKey, model } = config;
    const tool = webSearch ? webTool(protocol, config) : null;

    if (protocol === 'chat') {
      const body = {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      };
      if (tool) body.tools = [tool];
      return {
        url: joinUrl(baseUrl, '/chat/completions'),
        headers: { authorization: `Bearer ${apiKey}` },
        body
      };
    }

    if (protocol === 'responses') {
      const body = {
        model,
        input: [
          { role: 'system', content: [{ type: 'input_text', text: system }] },
          { role: 'user', content: [{ type: 'input_text', text: user }] }
        ]
      };
      if (tool) body.tools = [tool];
      return {
        url: joinUrl(baseUrl, '/responses'),
        headers: { authorization: `Bearer ${apiKey}` },
        body
      };
    }

    if (protocol === 'anthropic') {
      const body = {
        model,
        max_tokens: 1024,
        system,
        messages: [{ role: 'user', content: user }]
      };
      if (tool) body.tools = [tool];
      return {
        url: joinUrl(baseUrl, '/messages'),
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body
      };
    }

    if (protocol === 'gemini') {
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }]
      };
      if (tool) body.tools = [tool];
      return {
        url: joinUrl(baseUrl, `/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`),
        headers: {},
        body
      };
    }

    throw new AIError(`不支持的协议：${protocol}`);
  }

  function textFrom(protocol, json) {
    if (protocol === 'chat') return json.choices?.[0]?.message?.content || '';
    if (protocol === 'responses') {
      if (typeof json.output_text === 'string') return json.output_text;
      const parts = [];
      for (const item of json.output || []) {
        for (const c of item.content || []) {
          if (typeof c.text === 'string') parts.push(c.text);
        }
      }
      return parts.join('');
    }
    if (protocol === 'anthropic') {
      return (json.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    }
    if (protocol === 'gemini') {
      const parts = json.candidates?.[0]?.content?.parts || [];
      return parts.map(p => p.text || '').join('');
    }
    return '';
  }

  // 只有「服务商不认识联网工具」这一类失败才降级重试；密钥错误、超时重发
  // 也不会有不同结果，只会白付一次请求。
  function isToolUnsupported(error) {
    if (!(error instanceof AIError)) return false;
    const text = `${error.detail || ''} ${error.message || ''}`.toLowerCase();
    if (!/tool|web_search|websearch|google_search/.test(text)) return false;
    return error.status == null || [400, 404, 422, 500].includes(error.status);
  }

  async function callModel(config, { system, user, webSearch = false } = {}) {
    if (!config.baseUrl) throw new AIError('还没有填写接口地址');
    if (!config.model) throw new AIError('还没有填写模型名');

    const send = async useWeb => {
      const { url, headers, body } = requestFor(config.protocol, config, system, user, useWeb);
      const json = await postJson(url, body, headers);
      const text = textFrom(config.protocol, json);
      if (!text.trim()) throw new AIError('模型返回了空内容');
      return { text, raw: json };
    };

    try {
      return await send(webSearch);
    } catch (error) {
      if (webSearch && isToolUnsupported(error)) return send(false);
      throw error;
    }
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.ai = { AIError, callModel, requestFor, textFrom, isToolUnsupported };
})();
