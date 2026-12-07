// 独立设置页：读写全部设置，测试模型连接，查看、搜索和清空偏好记录。
(function () {
  const $ = id => document.getElementById(id);
  const statusEl = $('status');
  const testEl = $('testResult');

  function setStatus(text, kind = '') {
    statusEl.textContent = text;
    statusEl.className = `status ${kind}`;
  }

  // ---------- 左导航：点击滚动到分区，滚动时反向高亮 ----------
  const navButtons = [...document.querySelectorAll('#nav button')];
  function setActive(id) {
    navButtons.forEach(b => b.classList.toggle('active', b.dataset.target === id));
  }
  navButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      setActive(btn.dataset.target);
      $(btn.dataset.target).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  // 视口中部出现哪个分区就点亮哪个，rootMargin 收窄避免两个分区抢高亮
  const observer = new IntersectionObserver(
    entries => {
      const shown = entries
        .filter(e => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (shown) setActive(shown.target.id);
    },
    { rootMargin: '-15% 0px -70% 0px' }
  );
  document.querySelectorAll('.sec').forEach(sec => observer.observe(sec));

  // ---------- 表单读写 ----------
  // 密钥框的显示/隐藏：只是改 input 类型，不做额外存储
  document.querySelectorAll('.reveal').forEach(btn => {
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
      captureComments: $('captureComments').checked,
      allowNewFolder: $('allowNewFolder').checked,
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
      setStatus('接口地址格式不对，要带 http:// 或 https://。', 'err');
      return false;
    }
    try {
      if (await chrome.permissions.contains({ origins: [pattern] })) return true;
      const granted = await chrome.permissions.request({ origins: [pattern] });
      if (!granted) setStatus(`没有授权访问 ${pattern}，再点一次并选「允许」。`, 'err');
      return granted;
    } catch (error) {
      setStatus(`申请域名权限失败：${error.message}`, 'err');
      return false;
    }
  }

  // ---------- 加载与保存 ----------
  function fillForm(s) {
    $('protocol').value = s.protocol;
    $('baseUrl').value = s.baseUrl;
    $('apiKey').value = s.apiKey;
    $('model').value = s.model;
    $('threshold').value = s.confidenceThreshold;
    syncThreshold();
    $('autoFavorite').checked = s.autoFavorite;
    $('captureComments').checked = s.captureComments;
    // 老数据没有这个字段时按默认允许处理，和 storage DEFAULTS 保持一致
    $('allowNewFolder').checked = s.allowNewFolder !== false;
    // 还没回答过（ask）时显示为关闭，等首次弹窗里选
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

  async function load() {
    const settings = await BAF.storage.getSettings();
    fillForm(settings);
    await loadPrefs();
  }

  async function save() {
    const form = readForm();
    if (!form.baseUrl) {
      setStatus('先填接口地址。', 'err');
      $('baseUrl').focus();
      return;
    }
    if (!(await ensurePermission(form.baseUrl))) return;
    await BAF.storage.saveSettings(form);
    setStatus('已保存', 'ok');
  }

  async function testConnection() {
    const form = readForm();
    if (!form.baseUrl || !form.model) {
      testEl.textContent = '先填接口地址和模型名';
      testEl.className = 'status err';
      return;
    }
    if (!(await ensurePermission(form.baseUrl))) {
      testEl.textContent = '没有获得接口域名的访问权限';
      testEl.className = 'status err';
      return;
    }
    const btn = $('test');
    btn.disabled = true;
    testEl.textContent = '正在连接…';
    testEl.className = 'status';
    try {
      const { text } = await BAF.ai.callModel(form, {
        system: '你是连接测试助手。',
        user: '只回复 OK'
      });
      testEl.textContent = `连接成功：${text.slice(0, 40)}`;
      testEl.className = 'status ok';
    } catch (error) {
      testEl.textContent = `连接失败：${error.detail || error.message}`;
      testEl.className = 'status err';
    } finally {
      btn.disabled = false;
    }
  }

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
    prefCache = await BAF.storage.getPreferences();
    renderPrefs();
  }

  // ---------- 事件 ----------
  $('save').addEventListener('click', save);
  $('test').addEventListener('click', testConnection);
  $('prefSearch').addEventListener('input', renderPrefs);
  $('clearPrefs').addEventListener('click', async () => {
    if (!prefCache.length) return;
    await BAF.storage.clearPreferences();
    prefCache = [];
    renderPrefs();
    setStatus('偏好已清空', 'ok');
  });

  // 改过任何设置就提示还没保存，避免直接关页面丢改动；搜索框不算设置。
  document.querySelector('main').addEventListener('input', event => {
    if (event.target.id === 'prefSearch') return;
    setStatus('有未保存的改动');
  });
  document.querySelector('main').addEventListener('change', event => {
    if (event.target.id === 'prefSearch') return;
    setStatus('有未保存的改动');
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

  load();
})();
