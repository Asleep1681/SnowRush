// 输入抽象层：键盘与手机 WS 输入最终都映射为同一个 InputState，
// 游戏逻辑不得区分输入来源。
import { CONFIG } from '../config.js';

export class InputManager {
  constructor() {
    // 当前帧输入状态（归一化：steer -1..1，tuck/brake 0..1）
    this.state = { steer: 0, tuck: 0, brake: 0, jump: false, pause: false };
    // 每帧消费的边沿事件（jump/pause 按下沿）
    this.events = { jump: false, pause: false, restart: false };
    // 手机 WS 是否已连接（掉线时键盘仍可玩）
    this.wsConnected = false;
    // 手机输入原始值（用于调试/UI 显示）
    this.wsLast = { steer: 0, tuck: 0, brake: 0 };
    this._keyState = {};
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onBlur = this._onBlur.bind(this);
  }

  attach() {
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  detach() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
  }

  _onKeyDown(e) {
    if (this._keyState[e.code]) return; // 忽略按住重复
    this._keyState[e.code] = true;
    switch (e.code) {
      case 'KeyA': case 'ArrowLeft': this.state.steer = -1; break;
      case 'KeyD': case 'ArrowRight': this.state.steer = 1; break;
      case 'KeyW': case 'ArrowUp': this.state.tuck = 1; break;
      case 'KeyS': case 'ArrowDown': this.state.brake = 1; break;
      case 'Space': this.events.jump = true; e.preventDefault(); break;
      case 'KeyR': this.events.restart = true; break;
      case 'Escape': this.events.pause = true; break;
      default: break;
    }
  }

  _onKeyUp(e) {
    this._keyState[e.code] = false;
    switch (e.code) {
      case 'KeyA': case 'ArrowLeft':
        if (this.state.steer < 0) this.state.steer = this._keyState['KeyD'] || this._keyState['ArrowRight'] ? 1 : 0;
        break;
      case 'KeyD': case 'ArrowRight':
        if (this.state.steer > 0) this.state.steer = this._keyState['KeyA'] || this._keyState['ArrowLeft'] ? -1 : 0;
        break;
      case 'KeyW': case 'ArrowUp': this.state.tuck = 0; break;
      case 'KeyS': case 'ArrowDown': this.state.brake = 0; break;
      default: break;
    }
  }

  _onBlur() {
    // 失焦时清空所有按键，避免“卡键”
    this._keyState = {};
    this.state.steer = 0;
    this.state.tuck = 0;
    this.state.brake = 0;
  }

  // 手机 WS 输入：steer -1..1，tuck/brake 0..1，与键盘同一结构
  applyMobileInput(msg) {
    if (msg.type !== 'input') return;
    this.wsConnected = true;
    this.wsLast = { steer: msg.steer ?? 0, tuck: msg.tuck ?? 0, brake: msg.brake ?? 0 };
    this.state.steer = clamp(msg.steer ?? 0, -1, 1);
    this.state.tuck = clamp(msg.tuck ?? 0, 0, 1);
    this.state.brake = clamp(msg.brake ?? 0, 0, 1);
    if (msg.jump) this.events.jump = true;
    if (msg.pause) this.events.pause = true;
  }

  // 手机事件（restart 等）
  applyMobileEvent(msg) {
    if (msg.type !== 'event') return;
    if (msg.event === 'restart') this.events.restart = true;
    if (msg.event === 'pause') this.events.pause = true;
  }

  // 每帧末尾调用：消费边沿事件，避免重复触发
  endFrame() {
    this.events.jump = false;
    this.events.pause = false;
    this.events.restart = false;
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
