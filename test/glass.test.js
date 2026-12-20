// 玻璃可读性护栏：玻璃表面压在最坏的纯黑或纯白背景上时，文字仍要达到 4.5:1。
// 变量取值改坏、或者新增了玻璃表面却忘了换文字色，这个测试都会红。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const tokens = read('../src/lib/tokens.css');
const strip = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const FILES = ['../src/lib/tokens.css', '../src/content/content.css', '../src/content/whatsnew.css', '../src/pages/pages.css', '../src/pages/popup.html'];

// 取某个选择器后面第一对花括号里的内容
function block(css, selector) {
  const at = css.indexOf(selector);
  assert.ok(at >= 0, `找不到 ${selector}`);
  const open = css.indexOf('{', at);
  return css.slice(open + 1, css.indexOf('}', open));
}

const vars = body =>
  Object.fromEntries([...body.matchAll(/(--baf-[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));

const hex = value => {
  const m = /^#([\da-f]{6})$/i.exec(value);
  assert.ok(m, `不是六位十六进制颜色：${value}`);
  return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
};

const rgba = value => {
  const m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(value);
  assert.ok(m, `不是 rgba 颜色：${value}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
};

const luminance = ([r, g, b]) =>
  [r, g, b]
    .map(v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    })
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const over = (fg, bg) => [0, 1, 2].map(i => fg[i] * fg[3] + bg[i] * (1 - fg[3]));

const TEXT = ['--baf-text', '--baf-glass-muted', '--baf-glass-brand-text', '--baf-glass-ok', '--baf-glass-danger'];
const light = vars(block(strip(tokens), ':root'));
const dark = vars(block(strip(tokens), 'html[dark]'));

for (const [name, theme] of [['浅色', light], ['深色', dark]]) {
  test(`${name}玻璃压在纯黑和纯白上都读得清`, () => {
    const tint = rgba(theme['--baf-glass-tint']);
    for (const back of [[0, 0, 0], [255, 255, 255]]) {
      const surface = over(tint, back);
      for (const token of TEXT) {
        const ratio = contrast(hex(theme[token]), surface);
        assert.ok(ratio >= 4.5, `${token} ${theme[token]} 压在 rgb(${back}) 上只有 ${ratio.toFixed(2)}:1`);
      }
    }
  });
}

test('两处深色取值一致', () => {
  const system = vars(block(strip(tokens), ':root[data-baf-page]'));
  for (const [name, value] of Object.entries(dark)) {
    assert.equal(system[name], value, `${name} 两处深色不一致`);
  }
});

test('每个玻璃表面都换了文字色', () => {
  const clean = strip(tokens);
  const remap = clean.slice(clean.lastIndexOf('.baf-panel,'));
  const prelude = remap.slice(0, remap.indexOf('{'));
  const names = prelude.split(',').map(s => s.trim());
  for (const file of FILES) {
    const raw = read(file);
    const css = strip(raw.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? raw);
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!body.includes('var(--baf-glass-filter)')) continue;
      for (const one of selector.split(',').map(s => s.trim())) {
        assert.ok(names.includes(one), `${file} 里的玻璃表面 ${one} 没有在 tokens.css 里换文字色`);
      }
    }
  }
});

test('减少透明度或不支持模糊时退回实色', () => {
  assert.ok(tokens.includes('prefers-reduced-transparency: reduce'));
  const alphas = [...tokens.matchAll(/--baf-glass-tint:\s*rgba\([^)]*?,\s*([\d.]+)\s*\)/g)].map(m => Number(m[1]));
  assert.ok(alphas.filter(a => a >= 0.9).length >= 2, '没有实色退回');
});


// 声明写到了花括号外面时，浏览器会把后面的整条规则一起吃掉，而花括号数量仍然对得上，只能靠这条检查发现
test('样式文件里没有掉到花括号外的声明', () => {
  for (const file of FILES) {
    const raw = read(file);
    const css = strip(raw.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? raw);
    let depth = 0;
    for (const [i, c] of [...css].entries()) {
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === ';' && depth === 0) {
        assert.fail(`${file} 第 ${css.slice(0, i).split('\n').length} 行有掉到花括号外的声明`);
      }
    }
  }
});

// 少一个右花括号时，浏览器会把后面所有规则当成一条坏声明吞掉，而花括号外的分号检查发现不了，只能靠配平
test('样式文件的花括号成对', () => {
  for (const file of FILES) {
    const raw = read(file);
    const css = strip(raw.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? raw);
    const depth = [...css].reduce((d, c) => d + (c === '{' ? 1 : c === '}' ? -1 : 0), 0);
    assert.equal(depth, 0, `${file} 有 ${Math.abs(depth)} 个没配对的花括号`);
  }
});
