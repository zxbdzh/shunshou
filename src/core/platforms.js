// 平台注册表：按页面来源选择适配器，平台差异全部留在各自的适配器里。
(function () {
  const adapters = new Map();
  const INCOMPLETE = '没有读到完整的收藏状态，请稍后重试。';

  function fail(message = INCOMPLETE) {
    return new Error(message);
  }

  function hasId(value) {
    return typeof value === 'string' && value.trim() !== '';
  }

  function register(adapter) {
    if (!adapter || !hasId(adapter.id)) throw fail('平台适配器缺少 id。');
    if (adapters.has(adapter.id)) throw fail(`平台 ${adapter.id} 已注册。`);
    if (!Array.isArray(adapter.origins) || !adapter.origins.length ||
        adapter.origins.some(origin => typeof origin !== 'string' || !origin)) {
      throw fail(`平台 ${adapter.id} 缺少 origins。`);
    }
    for (const existing of adapters.values()) {
      if (adapter.origins.some(origin => existing.origins.includes(origin))) {
        throw fail(`平台 ${adapter.id} 与 ${existing.id} 的来源重叠。`);
      }
    }
    if (!adapter.capabilities || typeof adapter.capabilities !== 'object' || Array.isArray(adapter.capabilities)) {
      throw fail(`平台 ${adapter.id} 缺少 capabilities。`);
    }
    if (typeof adapter.readSnapshot !== 'function') throw fail(`平台 ${adapter.id} 缺少 readSnapshot。`);
    adapters.set(adapter.id, adapter);
  }

  function list() {
    return [...adapters.values()];
  }

  function get(id) {
    return adapters.get(id);
  }

  function match(url) {
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      return undefined;
    }
    for (const adapter of adapters.values()) {
      if (adapter.origins.includes(origin)) return adapter.id;
    }
    return undefined;
  }

  function check(id, snapshot) {
    if (!snapshot || typeof snapshot !== 'object') throw fail();
    if (snapshot.platform !== id) throw fail('收藏状态来自其他平台。');
    if (snapshot.complete !== true) throw fail();
    if (!snapshot.account || !hasId(snapshot.account.id) || typeof snapshot.account.name !== 'string') throw fail();
    if (!snapshot.item || !hasId(snapshot.item.id) || typeof snapshot.item.title !== 'string' ||
        typeof snapshot.item.kind !== 'string' || !snapshot.item.kind) throw fail();
    if (!Array.isArray(snapshot.collections)) throw fail();
    const folders = new Set();
    for (const collection of snapshot.collections) {
      if (!collection || !hasId(collection.id) || typeof collection.title !== 'string') throw fail();
      if (folders.has(collection.id)) throw fail('收藏夹列表有重复项，请稍后重试。');
      folders.add(collection.id);
    }
    if (!Array.isArray(snapshot.membershipIds)) throw fail();
    const members = new Set();
    for (const member of snapshot.membershipIds) {
      if (!hasId(member) || !folders.has(member) || members.has(member)) {
        throw fail('收藏位置与该账号的收藏夹不一致，请稍后重试。');
      }
      members.add(member);
    }
  }

  async function readSnapshot(id, context = {}) {
    const adapter = adapters.get(id);
    if (!adapter) throw fail('当前页面还不支持 AI 收藏。');
    const active = typeof context.active === 'function' ? context.active : null;
    const alive = () => {
      if (!active) return true;
      try {
        return active() === true;
      } catch {
        return false;
      }
    };
    if (!alive()) return undefined;
    const snapshot = await adapter.readSnapshot(context);
    // 适配器返回 undefined 表示读取期间用户已取消；其余不完整结果一律拒绝。
    if (snapshot === undefined || !alive()) return undefined;
    check(id, snapshot);
    return snapshot;
  }

  globalThis.BAF = globalThis.BAF || {};
  globalThis.BAF.platforms = { register, get, list, match, readSnapshot };
})();
