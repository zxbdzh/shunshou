import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/content/player.js';

const { pauseForChoice } = globalThis.BAF.player;

function player(paused = false) {
  return Object.assign(new EventTarget(), {
    paused, ended: false, isConnected: true, currentSrc: 'one', plays: 0,
    pause() { this.paused = true; },
    play() { this.paused = false; this.plays++; return Promise.resolve(); }
  });
}

test('弹窗只恢复自己暂停的视频，成功和关闭都触发也只恢复一次', () => {
  const video = player();
  const finish = pauseForChoice(video, () => true);
  assert.ok(video.paused);
  finish();
  finish();
  assert.equal(video.plays, 1);
  assert.equal(pauseForChoice(player(true), () => true), null);
});

test('重试后立即再次暂停，上一轮续播的延迟通知不应取消新一轮续播', () => {
  const video = player();
  pauseForChoice(video, () => true)();
  const finish = pauseForChoice(video, () => true);
  video.dispatchEvent(new Event('play'));
  finish();
  assert.equal(video.plays, 2);
});
test('播放后再次暂停、拖动进度或切到下一条时，旧弹窗不抢播放权', () => {
  for (const action of ['play', 'seeking', 'emptied', 'loadstart', 'ended', 'detach', 'replace', 'next']) {
    const video = player();
    const finish = pauseForChoice(video, () => action !== 'next');
    if (action === 'detach') video.isConnected = false;
    else if (action === 'replace') video.currentSrc = 'two';
    else video.dispatchEvent(new Event(action));
    finish();
    assert.equal(video.plays, 0, action);
  }
});
