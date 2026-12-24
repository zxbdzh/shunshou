import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('等 B 站接管服务端工具栏后再插入 AI 收藏，即使只有初始化标记被移除', () => {
  let pending = true;
  let notify;
  let inserted = 0;
  const fav = {
    getClientRects: () => [1], closest: () => fav, querySelector: () => null,
    after() { inserted++; }
  };
  const document = {
    addEventListener() {},
    querySelector(selector) {
      if (selector === '.video-fav') return fav;
      return pending && selector === '#app[data-server-rendered]' ? {} : null;
    },
    createElement: () => ({ setAttribute() {}, toggleAttribute() {}, addEventListener() {} })
  };
  vm.runInNewContext(readFileSync(new URL('../src/content/content.js', import.meta.url), 'utf8'), {
    document, window: { addEventListener() {} }, setTimeout: fn => fn(),
    BAF: { player: { stage: () => null, controls: () => null } },
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(_, options) {
        notify = attributeName => {
          if (options.attributeFilter.includes(attributeName)) this.callback([{ type: 'attributes', attributeName, target: { id: 'app' } }]);
        };
      }
    }
  });
  assert.equal(inserted, 0);
  pending = false;
  notify('data-server-rendered');
  assert.equal(inserted, 1);
});
