// 设置页：读取/保存模型配置，保存前申请该接口域名的访问权限。
(function () {
  const $ = id => document.getElementById(id);
  const statusEl = $('status');

  function setStatus(text) {
    statusEl.textContent = text;
  }

  // 从接口地址推导权限匹配规则；模型接口域名由用户自己填，所以用可选权限。
  function originPattern(baseUrl) {
    try {
      const url = new URL(baseUrl);
      return url.origin + '/*';
    } catch {
      return null;
    }
  }

  async function load() {
    const s = await BAF.storage.getSettings();
    $('protocol').value = s.protocol;
    $('baseUrl').value = s.baseUrl;
    $('apiKey').value = s.apiKey;
    $('model').value = s.model;
    $('threshold').value = s.confidenceThreshold;
    $('autoFavorite').checked = s.autoFavorite;
  }

  async function save() {
    const baseUrl = $('baseUrl').value.trim();
    const pattern = originPattern(baseUrl);

    if (pattern) {
      const granted = await chrome.permissions.request({ origins: [pattern] });
      if (!granted) {
        setStatus('没有获得该接口域名的访问权限，模型请求会失败。');
        return;
      }
    }

    await BAF.storage.saveSettings({
      protocol: $('protocol').value,
      baseUrl,
      apiKey: $('apiKey').value.trim(),
      model: $('model').value.trim(),
      confidenceThreshold: Number($('threshold').value) || 0.8,
      autoFavorite: $('autoFavorite').checked
    });
    setStatus('已保存。');
  }

  $('save').addEventListener('click', save);
  $('test').addEventListener('click', () => {
    // 真实连通性测试在模型适配层接入后实现。
    setStatus('还没有接入模型调用，先在下一个开发项里接通。');
  });

  load();
})();
