import test from 'node:test';
import assert from 'node:assert/strict';
import { InputManager } from '../src/input/input.js';

// InputManager.attach/detach 在浏览器中使用 window.addEventListener；Node 测试提供最小 EventTarget。
if (typeof globalThis.window === 'undefined') globalThis.window = new EventTarget();

function key(code, type = 'down') {
  return {
    code,
    repeat: false,
    target: { tagName: 'BODY' },
    preventDefault() {},
    type,
  };
}

test('PC 键盘：空格作为独立漂移键，可与转向/推进同时按住', () => {
  const input = new InputManager();
  input.attach();
  try {
    input._onKeyDown(key('KeyW'));
    input._onKeyDown(key('KeyD'));
    assert.deepEqual(input.getState(), { steer: 1, throttle: 1, brake: 0, airbrake: 0, drift: 0 });
    input._onKeyDown(key('Space'));
    assert.deepEqual(input.getState(), { steer: 1, throttle: 1, brake: 0, airbrake: 0, drift: 1 });
    assert.equal(input.getState().drift, 1, '按住空格保持漂移');
    input._onKeyUp(key('Space'));
    assert.equal(input.getState().drift, 0, '松开空格立即结束漂移输入');
    assert.equal(input.getState().steer, 1, '松开空格不应影响转向');
    input._onKeyUp(key('KeyD'));
    input._onKeyUp(key('KeyW'));
    assert.deepEqual(input.getState(), { steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: 0 });
  } finally {
    input.detach();
  }
});

test('失焦时松开全部按键（包括漂移）', () => {
  const input = new InputManager();
  input._onKeyDown(key('KeyA'));
  input._onKeyDown(key('Space'));
  assert.equal(input.getState().drift, 1);
  input._onBlur();
  assert.deepEqual(input.getState(), { steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: 0 });
});

test('手机输入：drift 范围为 0..1，无漂移帧按 0 处理，只有漂移也算有效操控', () => {
  const input = new InputManager();
  input.setMobileConnected(true);
  input.applyMobileInput({ type: 'input', steer: 0.25, throttle: 0, brake: 0, airbrake: 0, drift: 5 });
  const active = input.getState();
  assert.equal(active.drift, 1, 'drift 钳制到 1');
  assert.equal(active.steer, 0.25);
  assert.equal(input.isMobileActive(), true, '按着漂移按钮时由手机接管');

  input.applyMobileInput({ type: 'input', steer: 0.25, throttle: 0, brake: 0, airbrake: 0 });
  assert.equal(input.getState().drift, 0, '旧手柄缺省 drift 视为 0');

  input.applyMobileInput({ type: 'input', steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: -2 });
  assert.equal(input.getState().drift, 0, '负值钳制到 0');

  // 手机为全中立时让出控制权给键盘
  input.applyMobileInput({ type: 'input', steer: 0, throttle: 0, brake: 0, airbrake: 0, drift: 0 });
  assert.equal(input.isMobileActive(), false);
  input._onKeyDown(key('Space'));
  assert.equal(input.getState().drift, 1);
  input._onKeyUp(key('Space'));
});
