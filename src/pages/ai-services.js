// 设置页的 AI 服务引导：常见服务商的预设、换服务时的字段处理，以及模型列表读取。
// 模型列表请求只发往选定的接口，不把服务端返回的错误原文展示在界面上。
(function () {
  const PROVIDERS = [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      protocol: 'chat',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      keyUrl: 'https://platform.deepseek.com/api_keys',
      keyHint: '在 DeepSeek 开放平台创建 API Key，按实际调用量计费。'
    },
    {
      id: 'openai',
      name: 'OpenAI',
      protocol: 'chat',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      keyUrl: 'https://platform.openai.com/api-keys',
      keyHint: '在 OpenAI 平台创建 API Key，按实际调用量计费。'
    },
    {
      id: 'claude',
      name: 'Claude',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      // 各家新模型名变动快，这里不替用户猜，让用户复制文档里的名字或加载列表
      model: '',
      keyUrl: 'https://console.anthropic.com/settings/keys',
      keyHint: '在 Anthropic 控制台创建 API Key，按实际调用量计费。'
    },
    {
      id: 'gemini',
      name: 'Gemini',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: '',
      keyUrl: 'https://aistudio.google.com/apikey',
      keyHint: '在 Google AI Studio 创建 API Key，免费额度用完后按实际调用量计费。'
    },
    {
      id: 'custom',
      name: '自定义',
      protocol: '',
      baseUrl: '',
      model: '',
      keyUrl: '',
      keyHint: '用别的服务时选这里。协议、接口地址、模型名和密钥都按服务商文档填。'
    }
  ];

  function byId(id) {
    return PROVIDERS.find(p => p.id === id) || null;
  }

  // 凭接口地址认出用户用的是哪家服务；认不出就归到自定义，不动他填的内容
  function detect(config) {
    const url = String((config && config.baseUrl) || '').replace(/\/+$/, '').toLowerCase();
    const hit = PROVIDERS.find(p => p.baseUrl && p.baseUrl.toLowerCase() === url);
    return hit ? hit.id : 'custom';
  }

  // 换服务时把协议、地址、模型名换成新服务的，密钥必须清空：
  // 旧密钥属于旧主机，不能跟着发到新主机去。
  function applyProvider(current, id) {
    const preset = byId(id);
    if (!preset || preset.id === 'custom') return Object.assign({}, current);
    return {
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      model: preset.model || '',
      apiKey: ''
    };
  }

  function serviceOrigin(address) {
    try {
      const url = new URL(address);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
      return url.origin;
    } catch {
      return null;
    }
  }
  function joinUrl(baseUrl, path) {
    return String(baseUrl).replace(/\/+$/, '') + path;
  }

  function listRequest(config) {
    const { protocol, baseUrl, apiKey } = config;
    if (protocol === 'anthropic') {
      return {
        url: joinUrl(baseUrl, '/models'),
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
      };
    }
    if (protocol === 'gemini') {
      return { url: joinUrl(baseUrl, `/models?key=${encodeURIComponent(apiKey)}`), headers: {} };
    }
    return { url: joinUrl(baseUrl, '/models'), headers: { authorization: `Bearer ${apiKey}` } };
  }

  function parseModels(protocol, json) {
    const list = protocol === 'gemini' ? json && json.models : json && json.data;
    if (!Array.isArray(list)) return [];
    const ids = list
      .map(item => (protocol === 'gemini' ? String(item.name || '').replace(/^models\//, '') : item && item.id))
      .filter(id => typeof id === 'string' && id);
    return [...new Set(ids)].sort();
  }

  // 接口可能在报错中回显请求里的密钥，只报告状态码。
  async function listModels(config) {
    if (!config || !config.baseUrl) throw new Error('先填接口地址');
    if (!config.apiKey) throw new Error('先填这个服务的密钥');
    const { url, headers } = listRequest(config);
    const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`读取模型列表失败（HTTP ${res.status}）`);
    const text = await res.text();
    try {
      return parseModels(config.protocol, JSON.parse(text));
    } catch {
      throw new Error('没能读懂服务返回的模型列表');
    }
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.services = { PROVIDERS, byId, detect, applyProvider, serviceOrigin, listModels };
})();
