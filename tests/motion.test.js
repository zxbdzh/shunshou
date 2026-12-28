// 共用动效离线测试：不启动服务、不访问网络，也不操作真实浏览器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const MOTION_SOURCE = readFileSync(new URL('../src/ui/motion.js', import.meta.url), 'utf8');
const CONTENT_CSS = readFileSync(new URL('../src/content/content.css', import.meta.url), 'utf8');

function element(extra = {}) {
  const animations = [];
  const el = Object.assign({
    style: {},
    inert: false,
    removed: false,
    attrs: Object.create(null),
    animations,
    setAttribute(name, value) { this.attrs[name] = String(value); },
    remove() { this.removed = true; },
    animate(frames, options) {
      const animation = { frames, options, onfinish: null, oncancel: null, cancelled: false };
      animation.cancel = () => {
        animation.cancelled = true;
        if (animation.oncancel) animation.oncancel();
      };
      animations.push(animation);
      return animation;
    }
  }, extra);
  return el;
}

function rows(count) {
  const list = Array.from({ length: count }, () => element());
  return { rows: list, root: { querySelectorAll: selector => (selector === '.baf-snap-row' ? list : []) } };
}

function load({ reduced = false } = {}) {
  const sandbox = {
    matchMedia: query => ({ matches: !reduced && query === '(prefers-reduced-motion: no-preference)' })
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(MOTION_SOURCE, sandbox);
  return sandbox.BAF.motion;
}

test('开场、逐行、高度和收起沿用已定时长', () => {
  const motion = load();
  const panel = element();
  motion.arrive(panel);
  assert.equal(panel.animations[0].options.duration, 170);

  const { root, rows: list } = rows(2);
  motion.stagger(root);
  assert.deepEqual(list.map(row => row.animations[0].options.duration), [190, 190]);
  assert.deepEqual(list.map(row => row.animations[0].options.delay), [60, 89]);
  assert.equal(list[0].animations[0].options.fill, 'backwards');

  const body = element();
  motion.resize(panel, body, { height: 100, top: 20 }, { height: 180, top: 10 });
  const transition = panel.animations[1];
  assert.equal(transition.options.duration, 295);
  assert.deepEqual({ ...transition.frames[0] }, { height: '100px', translate: '0 10px' });
  assert.equal(body.style.overflow, 'hidden');
  transition.onfinish();
  assert.equal(body.style.overflow, '');

  motion.leave(panel);
  assert.equal(panel.animations[2].options.duration, 185);
});

test('逐行错开只铺首屏，超出的行不再加长等待', () => {
  const motion = load();
  const { root, rows: list } = rows(12);
  motion.stagger(root);
  const delays = list.map(row => row.animations[0].options.delay);
  assert.deepEqual(delays.slice(0, 7), [60, 89, 118, 147, 176, 205, 234]);
  assert.deepEqual(delays.slice(7), new Array(5).fill(234));
});

test('高度过渡被新的一次接手后，旧过渡的回调不再解开滚动锁', () => {
  const motion = load();
  const panel = element();
  const body = element();
  const first = motion.resize(panel, body, { height: 100, top: 0 }, { height: 200, top: 0 });
  const second = motion.resize(panel, body, { height: 200, top: 0 }, { height: 320, top: 0 });
  assert.equal(first.cancelled, true);
  assert.equal(body.style.overflow, 'hidden');
  // 浏览器晚到的旧回调不能影响仍在进行的新过渡。
  first.onfinish();
  assert.equal(body.style.overflow, 'hidden');
  second.onfinish();
  assert.equal(body.style.overflow, '');
  assert.equal(panel.__bafResize, null);
});

test('高度没变或没有旧高度时不播过渡', () => {
  const motion = load();
  const panel = element();
  assert.equal(motion.resize(panel, null, { height: 0, top: 0 }, { height: 200, top: 0 }), null);
  assert.equal(motion.resize(panel, null, { height: 200, top: 0 }, { height: 200, top: 0 }), null);
  assert.equal(panel.animations.length, 0);
});

test('收起立即让出交互，结束或取消后移除', () => {
  const motion = load();
  const panel = element();
  const exit = motion.leave(panel);
  assert.equal(panel.inert, true);
  assert.equal(panel.style.pointerEvents, 'none');
  assert.equal(panel.attrs['aria-hidden'], 'true');
  assert.equal(panel.removed, false);
  exit.onfinish();
  assert.equal(panel.removed, true);

  const cancelled = element();
  const exitMotion = motion.leave(cancelled);
  exitMotion.oncancel();
  assert.equal(cancelled.removed, true);
});

test('减少动效时不播任何动画，收起直接移除', () => {
  const motion = load({ reduced: true });
  const panel = element();
  const { root, rows: list } = rows(3);
  assert.equal(motion.allowed(), false);
  assert.equal(motion.arrive(panel), null);
  motion.stagger(root);
  assert.equal(motion.resize(panel, null, { height: 100, top: 0 }, { height: 200, top: 0 }), null);
  assert.equal(motion.leave(panel), null);
  assert.equal(panel.removed, true);
  assert.equal(panel.animations.length, 0);
  assert.equal(list.every(row => row.animations.length === 0), true);
});

test('重复注入不覆盖已有实现', () => {
  const sandbox = { matchMedia: () => ({ matches: true }) };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(MOTION_SOURCE, sandbox);
  const first = sandbox.BAF.motion;
  vm.runInContext(MOTION_SOURCE, sandbox);
  assert.equal(sandbox.BAF.motion, first);
});

test('B 站面板样式不再自带开场动画，避免与共用动效叠两套', () => {
  assert.doesNotMatch(CONTENT_CSS, /@keyframes baf-pop/);
  assert.doesNotMatch(CONTENT_CSS, /@keyframes baf-swap/);
  assert.doesNotMatch(CONTENT_CSS, /\.baf-panel-body > \* \{/);
});
