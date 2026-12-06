// 设置页：读写模型配置，测试连接，查看和清空偏好记录。
(function () {
  const $ = id => document.getElementById(id);
  const statusEl = $('status');

  function setStatus(text) {
    statusEl.textContent = text;
  }

  // 从接口地址推导权限匹配规则；模型域名由用户自己填，所以用可选权限。
  function originPattern(baseUrl) {
    try {
      return new URL(baseUrl).origin + '/*';
    } catch {
      return null;
    }
  }

  function readForm() {
    return {
      protocol: $('protocol').value,
      baseUrl: $('baseUrl').value.trim(),
      apiKey: $('apiKey').value.trim(),
      model: $('model').value.trim(),
      confidenceThreshold: Number($('threshold').value) || 0.8,
      autoFavorite: $('autoFavorite').checked
    };
  }

  // 权限必须在点击的同一调用栈里申请，否则浏览器会直接拒绝。
  async function ensurePermission(baseUrl) {
    const pattern = originPattern(baseUrl);
    if (!pattern) {
      setStatus('接口地址格式不对，要带 http:// 或 https://。');
      return false;
    }
    try {
      if (await chrome.permissions.contains({ origins: [pattern] })) return true;
      const granted = await chrome.permissions.request({ origins: [pattern] });
      if (!granted) setStatus(`没有授权访问 ${pattern}，再点一次并选择「允许」。`);
      return granted;
    } catch (error) {
      setStatus(`申请接口域名权限失败：${error.message}`);
      return false;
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
    await renderPrefs();
  }

  async function renderPrefs() {
    const list = await BAF.storage.getPreferences();
    const box = $('prefs');
    if (!list.length) {
      box.textContent = '还没有记录';
      return;
    }
    box.innerHTML = '';
    // 按收藏夹聚合，只展示最常用的 5 个，完整数据留在存储里。
    for (const entry of BAF.preferences.aggregate(list).slice(0, 5)) {
      const line = document.createElement('div');
      const samples = entry.samples.length ? `（${entry.samples.join('、')}）` : '';
      line.textContent = `「${entry.folderTitle}」被改选 ${entry.count} 次${samples}`;
      box.appendChild(line);
    }
  }

  async function save() {
    const form = readForm();
    if (!(await ensurePermission(form.baseUrl))) {
      setStatus('没有获得该接口域名的访问权限，模型请求会失败。');
      return;
    }
    await BAF.storage.saveSettings(form);
    setStatus('已保存。');
  }

  async function testConnection() {
    const form = readForm();
    if (!form.baseUrl || !form.model) {
      setStatus('先把接口地址和模型名填上。');
      return;
    }
    if (!(await ensurePermission(form.baseUrl))) {
      setStatus('没有获得该接口域名的访问权限。');
      return;
    }
    setStatus('正在连接…');
    try {
      const { text } = await BAF.ai.callModel(form, {
        system: '你是连接测试助手。',
        user: '只回复 OK'
      });
      setStatus(`连接成功：${text.slice(0, 40)}`);
    } catch (error) {
      setStatus(`连接失败：${error.detail || error.message}`);
    }
  }

  $('save').addEventListener('click', save);
  $('test').addEventListener('click', testConnection);
  $('clearPrefs').addEventListener('click', async () => {
    await BAF.storage.clearPreferences();
    await renderPrefs();
    setStatus('偏好已清空。');
  });

  load();
})();
