// 独立设置页：选 AI 服务、测试并保存、进阶设置、查看与清空偏好记录。
(function () {
  const $ = id => document.getElementById(id);
  const statusEl = $('status');
  const testEl = $('testResult');
  const services = globalThis.BAF.services;
  const demo = globalThis.BAF.demo;

  function setStatus(text, kind = '') {
    statusEl.textContent = text;
    statusEl.className = `status ${kind}`;
  }

  function setTestResult(text, kind = '') {
    testEl.textContent = text;
    testEl.className = `status ${kind}`;
  }

  // ---------- 表单读写 ----------
  // 密钥框的显示/隐藏：只是改 input 类型，不做额外存储
  document.querySelectorAll('.reveal[data-target]').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.target);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? '隐藏' : '显示';
      btn.setAttribute('aria-label', show ? '隐藏密钥' : '显示密钥');
    });
  });

  function readForm() {
    const provider = document.querySelector('input[name=webProvider]:checked');
    return {
      protocol: $('protocol').value,
      baseUrl: $('baseUrl').value.trim(),
      apiKey: $('apiKey').value.trim(),
      model: $('model').value.trim(),
      confidenceThreshold: Number($('threshold').value),
      autoFavorite: $('autoFavorite').checked,
      pauseOnFullscreenChoice: $('pauseOnFullscreenChoice').checked,
      captureComments: $('captureComments').checked,
      allowNewFolder: $('allowNewFolder').checked,
      // 首次问卷已取消：开关只有开和关两态，保存时把旧的 ask 一并落成 off
      nativeFavorite: $('nativeFavorite').checked ? 'on' : 'off',
      webProvider: provider ? provider.value : 'off',
      webTavilyKey: $('webTavilyKey').value.trim(),
      webAnysearchKey: $('webAnysearchKey').value.trim(),
      searchSkipThreshold: Number($('searchSkip').value)
    };
  }

  // 滑块：同步右上角百分比，并把已选比例写进 --fill，供轨道渐变画出蓝色已选段
  function bindRange(input, out) {
    const update = () => {
      const value = Number(input.value);
      const min = Number(input.min) || 0;
      const max = Number(input.max) || 1;
      out.textContent = `${Math.round(value * 100)}%`;
      input.style.setProperty('--fill', `${((value - min) / (max - min)) * 100}%`);
    };
    input.addEventListener('input', update);
    update();
    return update;
  }
  const syncThreshold = bindRange($('threshold'), $('thresholdOut'));
  const syncSkip = bindRange($('searchSkip'), $('searchSkipOut'));

  // 只有选了对应服务商才显示密钥输入，避免满屏无关字段
  function syncWebFields() {
    const picked = document.querySelector('input[name=webProvider]:checked');
    const value = picked ? picked.value : 'off';
    $('tavilyField').hidden = value !== 'tavily';
    $('anysearchField').hidden = value !== 'anysearch';
  }
  document.querySelectorAll('input[name=webProvider]').forEach(radio => {
    radio.addEventListener('change', syncWebFields);
  });

  // ---------- AI 服务引导 ----------
  function syncProviderHint() {
    const preset = services.byId($('provider').value);
    $('providerHint').textContent = preset ? preset.keyHint : '';
    const link = $('providerKeyLink');
    link.hidden = !(preset && preset.keyUrl);
    if (preset && preset.keyUrl) $('providerKeyUrl').href = preset.keyUrl;
  }

  $('provider').addEventListener('change', () => {
    const id = $('provider').value;
    if (id !== 'custom') {
      // 换服务就换协议、地址和模型名；密钥必须清空，不能把旧密钥发到新主机
      const next = services.applyProvider(readForm(), id);
      $('protocol').value = next.protocol;
      $('baseUrl').value = next.baseUrl;
      $('model').value = next.model;
      $('apiKey').value = '';
      $('modelList').textContent = '';
    }
    syncProviderHint();
    setTestResult('');
  });

  async function loadModels() {
    const form = readForm();
    if (!form.baseUrl) {
      setTestResult('先填接口地址', 'err');
      return;
    }
    if (!form.apiKey) {
      setTestResult('先填这个服务的密钥', 'err');
      return;
    }
    if (!(await ensurePermission(form.baseUrl))) return;
    const btn = $('loadModels');
    btn.disabled = true;
    setTestResult('正在读取模型列表…');
    try {
      const models = await services.listModels(form);
      const list = $('modelList');
      list.textContent = '';
      for (const id of models) {
        const option = document.createElement('option');
        option.value = id;
        list.append(option);
      }
      // 读取失败不挡手填：列表只是提示，模型名始终能自己写
      setTestResult(models.length ? `读到 ${models.length} 个模型，点输入框挑选，也可以继续手填` : '这个服务没返回模型列表，手填模型名即可', models.length ? 'ok' : '');
    } catch (error) {
      setTestResult(`${error.message}。仍可手填模型名。`, 'err');
    } finally {
      btn.disabled = false;
    }
  }
  $('loadModels').addEventListener('click', loadModels);

  // ---------- 权限 ----------
  // 模型域名由用户自己填，必须用可选权限，并且只能在点击的同一调用栈里申请。
  function originPattern(baseUrl) {
    try {
      return `${new URL(baseUrl).origin}/*`;
    } catch {
      return null;
    }
  }

  async function ensurePermission(baseUrl) {
    const pattern = originPattern(baseUrl);
    if (!pattern) {
      setTestResult('接口地址格式不对，要带 http:// 或 https://。', 'err');
      return false;
    }
    try {
      if (await chrome.permissions.contains({ origins: [pattern] })) return true;
      const granted = await chrome.permissions.request({ origins: [pattern] });
      if (!granted) setTestResult(`没有授权访问 ${pattern}，再点一次并选「允许」。`, 'err');
      return granted;
    } catch (error) {
      setTestResult(`申请域名权限失败：${error.message}`, 'err');
      return false;
    }
  }

  // ---------- 加载与保存 ----------
  function fillForm(s) {
    $('protocol').value = s.protocol;
    $('baseUrl').value = s.baseUrl;
    $('apiKey').value = s.apiKey;
    $('model').value = s.model;
    $('provider').value = services.detect(s);
    syncProviderHint();
    $('threshold').value = s.confidenceThreshold;
    syncThreshold();
    $('autoFavorite').checked = s.autoFavorite;
    $('pauseOnFullscreenChoice').checked = s.pauseOnFullscreenChoice !== false;
    $('captureComments').checked = s.captureComments;
    // 老数据没有这个字段时按默认允许处理，和 storage DEFAULTS 保持一致
    $('allowNewFolder').checked = s.allowNewFolder !== false;
    $('nativeFavorite').checked = s.nativeFavorite === 'on';

    const provider = ['off', 'native', 'tavily', 'anysearch'].includes(s.webProvider)
      ? s.webProvider
      : 'native';
    const radio = document.querySelector(`input[name=webProvider][value="${provider}"]`);
    if (radio) radio.checked = true;
    $('webTavilyKey').value = s.webTavilyKey;
    $('webAnysearchKey').value = s.webAnysearchKey;
    $('searchSkip').value = s.searchSkipThreshold;
    syncSkip();
    syncWebFields();
  }

  // 每次表单变化都加一，用来识别「测试期间用户又改了设置」，避免把过期表单写回去
  let revision = 0;
  function markDirty(event) {
    if (event.target.id === 'prefSearch') return;
    revision += 1;
    setStatus('有未保存的改动');
  }
  document.querySelector('main').addEventListener('input', markDirty);
  document.querySelector('main').addEventListener('change', markDirty);

  // 测试和保存共用一把锁：同一时间只跑一个，避免两次点击交错写入
  let busy = false;
  function setBusy(value) {
    busy = value;
    $('testSave').disabled = value;
    $('saveOnly').disabled = value;
  }

  async function saveForm(form, message) {
    try {
      await BAF.storage.saveSettings(form);
      setStatus(message, 'ok');
      return true;
    } catch (error) {
      setStatus(`保存失败：${error.message}`, 'err');
      return false;
    }
  }

  async function saveOnly() {
    if (busy) return;
    const form = readForm();
    if (!form.baseUrl) {
      setStatus('先填接口地址。', 'err');
      $('baseUrl').focus();
      return;
    }
    setBusy(true);
    try {
      if (!(await ensurePermission(form.baseUrl))) return;
      if (await saveForm(form, '已保存（未测试）')) setTestResult('已保存，未做连接测试');
    } finally {
      setBusy(false);
    }
  }

  async function testAndSave() {
    if (busy) return;
    const form = readForm();
    if (!form.baseUrl || !form.model) {
      setTestResult('先填接口地址和模型名', 'err');
      return;
    }
    const startRevision = revision;
    setBusy(true);
    setTestResult('正在连接…');
    try {
      if (!(await ensurePermission(form.baseUrl))) return;
      let text;
      try {
        ({ text } = await BAF.ai.callModel(form, {
          system: '你是连接测试助手。',
          user: '只回复 OK'
        }));
      } catch (error) {
        // 连接失败一律不写设置，保留原来的可用配置
        setTestResult(`连接失败，原来的设置没有改动：${error.detail || error.message}`, 'err');
        return;
      }
      if (revision !== startRevision) {
        setTestResult('测试期间设置被改动过，没有保存。请再点一次「测试并保存」。', 'err');
        return;
      }
      setTestResult(`连接成功：${text.slice(0, 40)}`, 'ok');
      await saveForm(form, '测试通过并已保存');
    } finally {
      setBusy(false);
    }
  }

  // ---------- 首装示例 ----------
  // 只有还没配好 AI 服务时才显示；纯本地演示，状态只存在页面里
  function renderDemo(state, picked) {
    $('demoBody').innerHTML = demo.render(state, picked);
  }

  $('demoBody').addEventListener('click', event => {
    const btn = event.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'skip') {
      $('demo').hidden = true;
    } else if (act === 'start' || act === 'replay') {
      renderDemo('pick');
    } else if (act === 'pick') {
      renderDemo('done', Number(btn.dataset.i));
    }
  });

  // ---------- 偏好记录 ----------
  let prefCache = [];

  function renderPrefs() {
    const query = $('prefSearch').value.trim().toLowerCase();
    const matched = prefCache.filter(item => {
      if (!query) return true;
      return `${item.videoTitle || ''} ${item.folderTitle || ''}`.toLowerCase().includes(query);
    });
    // 存储里是按时间追加的，倒序取最近 20 条
    const list = matched.slice(-20).reverse();
    const box = $('prefs');

    if (!list.length) {
      box.innerHTML = `<div class="pref-empty">${query ? '没有匹配的记录' : '还没有记录'}</div>`;
    } else {
      box.innerHTML = list
        .map(item => {
          // 标题和收藏夹都来自页面/模型，插入前转义
          const title = escapeHtml(item.videoTitle || '未记录标题');
          const folder = escapeHtml(item.folderTitle || '');
          return `<div class="pref-item"><span class="t" title="${title}">${title}</span><span class="f" title="${folder}">${folder}</span></div>`;
        })
        .join('');
    }

    $('prefCount').textContent = query
      ? `匹配 ${matched.length} 条，显示最近 ${list.length} 条`
      : `共 ${prefCache.length} 条，显示最近 ${list.length} 条`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function loadPrefs() {
    try {
      prefCache = await BAF.storage.getPreferences();
    } catch (error) {
      prefCache = [];
      setStatus(`读取偏好记录失败：${error.message}`, 'err');
    }
    renderPrefs();
  }

  // ---------- 事件 ----------
  $('testSave').addEventListener('click', testAndSave);
  $('saveOnly').addEventListener('click', saveOnly);
  $('prefSearch').addEventListener('input', renderPrefs);
  $('clearPrefs').addEventListener('click', async () => {
    if (!prefCache.length) return;
    try {
      await BAF.storage.clearPreferences();
      prefCache = [];
      renderPrefs();
      setStatus('偏好已清空', 'ok');
    } catch (error) {
      setStatus(`清空失败：${error.message}`, 'err');
    }
  });

  // ---------- 更新日志 ----------
  // 设置页和 B 站页面共用 whatsnew-dialog；这里只负责列表、未读圆点和已读写入
  const CH = globalThis.BAF && globalThis.BAF.changelog;
  const NEWS_URL = 'https://github.com/zxbdzh/shunshou/releases';

  async function openNews(entries) {
    const D = globalThis.BAF && globalThis.BAF.whatsnewDialog;
    if (!D || !entries.length) return;
    const result = await D.open({ entries, releaseUrl: NEWS_URL });
    // 只有点「知道了」才把这个版本记为已读，圆点随之消失
    if (result === 'seen') {
      await CH.setState({ lastSeen: CH.CHANGELOG[0].version });
      renderNews();
    }
  }

  async function renderNews() {
    if (!CH || !CH.CHANGELOG.length) return;
    const state = await CH.getState();
    const unseen = CH.entriesSince(state.lastSeen, CH.CHANGELOG[0].version);
    $('newsDot').hidden = !unseen.length;

    const box = $('newsList');
    box.textContent = '';
    for (const entry of CH.CHANGELOG) {
      const row = document.createElement('div');
      row.className = 'news-row';
      const label = document.createElement('span');
      label.textContent = `${entry.version} · ${entry.date}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = '查看';
      btn.addEventListener('click', () => openNews([entry]));
      row.append(label, btn);
      box.append(row);
    }
  }

  renderNews();

  // ---------- 检查更新 ----------
  // 只有从商店安装的扩展有更新源；解压加载时调用会报错，这里兜底成提示
  const updateState = $('updateState');
  const checkBtn = $('checkUpdate');
  const rt = globalThis.chrome && globalThis.chrome.runtime;
  if (rt && rt.getManifest) $('updateVersion').textContent = 'v' + rt.getManifest().version;

  checkBtn.addEventListener('click', () => {
    if (!rt || !rt.requestUpdateCheck) {
      updateState.textContent = '当前环境不支持检查更新';
      return;
    }
    checkBtn.disabled = true;
    updateState.textContent = '正在检查…';
    try {
      rt.requestUpdateCheck(status => {
        checkBtn.disabled = false;
        if (rt.lastError) {
          updateState.textContent = '检查失败：' + rt.lastError.message;
          return;
        }
        if (status === 'update_available') updateState.textContent = '发现新版本，下载完成后重启浏览器生效';
        else if (status === 'no_update') updateState.textContent = '已是最新版本';
        else updateState.textContent = '检查太频繁，稍后再试';
      });
    } catch (e) {
      checkBtn.disabled = false;
      updateState.textContent = '当前安装方式不支持检查更新';
    }
  });

  // ---------- 启动 ----------
  async function load() {
    let settings;
    try {
      settings = await BAF.storage.getSettings();
    } catch (error) {
      // 读不到配置就停在提示上，不能拿默认值接着填，否则一保存就把用户设置冲掉
      setStatus(`读取设置失败：${error.message}。请刷新页面重试，刷新前不要保存。`, 'err');
      setBusy(true);
      return;
    }
    fillForm(settings);
    // 已配好服务就不再显示示例，避免老用户每次打开都被演示挡在前面
    const unconfigured = !settings.baseUrl || !settings.model;
    $('demo').hidden = !unconfigured;
    if (unconfigured) renderDemo('intro');
    await loadPrefs();
  }

  load();
})();
