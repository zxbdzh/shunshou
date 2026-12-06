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
      method: 'POST',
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
      // 不把 Key 带进错误信息，只保留状态码和服务端一句说明。
      const detail = json && (json.error?.message || json.message) || text.slice(0, 200);
      throw new AIError(`模型请求失败（HTTP ${res.status}）`, { status: res.status, detail });
    }
    if (!json) throw new AIError('模型返回了无法解析的内容', { status: res.status });
    return json;
  }

  function requestFor(protocol, config, system, user) {
    const { baseUrl, apiKey, model } = config;

    if (protocol === 'chat') {
      return {
        url: joinUrl(baseUrl, '/chat/completions'),
        headers: { authorization: `Bearer ${apiKey}` },
        body: {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
          ]
        }
      };
    }

    if (protocol === 'responses') {
      return {
        url: joinUrl(baseUrl, '/responses'),
        headers: { authorization: `Bearer ${apiKey}` },
        body: {
          model,
          input: [
            { role: 'system', content: [{ type: 'input_text', text: system }] },
            { role: 'user', content: [{ type: 'input_text', text: user }] }
          ]
        }
      };
    }

    if (protocol === 'anthropic') {
      return {
        url: joinUrl(baseUrl, '/messages'),
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: {
          model,
          max_tokens: 1024,
          system,
          messages: [{ role: 'user', content: user }]
        }
      };
    }

    if (protocol === 'gemini') {
      return {
        url: joinUrl(baseUrl, `/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`),
        headers: {},
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }]
        }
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

  async function callModel(config, { system, user }) {
    if (!config.baseUrl) throw new AIError('还没有填写接口地址');
    if (!config.model) throw new AIError('还没有填写模型名');
    const { url, headers, body } = requestFor(config.protocol, config, system, user);
    const json = await postJson(url, body, headers);
    const text = textFrom(config.protocol, json);
    if (!text.trim()) throw new AIError('模型返回了空内容');
    return { text, raw: json };
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.ai = { AIError, callModel, requestFor, textFrom };
})();
