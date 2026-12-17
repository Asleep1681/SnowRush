// WebSocket 客户端：手机输入、配对状态、心跳、成绩提交。
// 掉线时游戏仍可键盘游玩；提交失败可重试。
import { CONFIG, deriveEndpoints } from '../config.js';
import { getToken } from './api.js';

export class NetClient {
  constructor(onMessage, onStatus) {
    this.onMessage = onMessage;   // (msg) => void
    this.onStatus = onStatus;     // (status) => void  'connecting'|'paired'|'open'|'closed'|'error'
    this.ws = null;
    this.role = 'player';
    this.code = null;
    this.connected = false;
    this._heartbeatTimer = null;
    this._lastMsgAt = 0;
    this._disconnectTimer = null;
    this._seq = 0;
  }

  // role=player：PC 玩家；role=controller：手机手柄（本客户端只实现 player）
  async connect({ role = 'player', code = null } = {}) {
    this.role = role;
    this.code = code;
    this._setStatus('connecting');
    const token = getToken();
    // WS 地址：优先环境变量 → 与页面同源（开发代理/生产同端口反代）→ 网关默认端口
    const { wsBase } = deriveEndpoints();
    const base = wsBase || (location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host;
    const params = new URLSearchParams({ role, token });
    if (code) params.set('code', code);
    const url = `${base}/ws?${params.toString()}`;
    try {
      this.ws = new WebSocket(url);
    } catch (e) {
      this._setStatus('error');
      throw e;
    }
    this.ws.onopen = () => {
      this.connected = true;
      this._lastMsgAt = Date.now();
      this._startHeartbeat();
      this._setStatus('open');
    };
    this.ws.onmessage = (ev) => {
      this._lastMsgAt = Date.now();
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      this.onMessage(msg);
      if (msg.type === 'paired' && msg.ok) this._setStatus('paired');
    };
    this.ws.onclose = () => this._handleClose();
    this.ws.onerror = () => { /* onclose 会跟随触发 */ };
    return this;
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  // 手机输入转发（来自手柄页，经后端转发到 PC）
  sendInput(inputState) {
    this._seq += 1;
    this.send({
      type: 'input',
      seq: this._seq,
      steer: inputState.steer,
      tuck: inputState.tuck,
      brake: inputState.brake,
      jump: inputState.jump,
      pause: inputState.pause,
    });
  }

  sendEvent(event) {
    this.send({ type: 'event', event });
  }

  // 提交成绩：失败返回 false，由调用方重试
  submitScore({ mode, score, timeMs, distanceM, coins }) {
    return new Promise((resolve) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        resolve({ ok: false, error: '未连接' });
        return;
      }
      const ackTimeout = setTimeout(() => {
        resolve({ ok: false, error: '提交超时' });
      }, CONFIG.net.scoreSubmitTimeoutMs);
      const onMsg = (msg) => {
        if (msg.type === 'score_ack') {
          clearTimeout(ackTimeout);
          this.onMessage = this.onMessage; // 保持引用
          resolve({ ok: true, recordId: msg.recordId, best: msg.best, rank: msg.rank });
        } else if (msg.type === 'error') {
          clearTimeout(ackTimeout);
          resolve({ ok: false, error: msg.message });
        }
      };
      // 临时挂载一次性监听
      this._tempAck = onMsg;
      this.send({ type: 'score', mode, score, timeMs, distanceM, coins });
    });
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this._heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'ping', t: Date.now() });
      }
    }, CONFIG.net.heartbeatMs);
    // 断线检测：20 秒无消息
    this._disconnectTimer = setInterval(() => {
      const silent = Date.now() - this._lastMsgAt > CONFIG.net.disconnectMs;
      if (silent && this.connected) this._handleClose();
    }, 2000);
  }

  _stopHeartbeat() {
    clearInterval(this._heartbeatTimer);
    clearInterval(this._disconnectTimer);
    this._heartbeatTimer = null;
    this._disconnectTimer = null;
  }

  _handleClose() {
    if (!this.connected) return;
    this.connected = false;
    this._stopHeartbeat();
    this._setStatus('closed');
  }

  close() {
    this._stopHeartbeat();
    if (this.ws) {
      try { this.ws.close(); } catch (e) {}
      this.ws = null;
    }
    this.connected = false;
  }

  _setStatus(s) {
    if (this.onStatus) this.onStatus(s);
  }
}

// 一次性 ack 路由：NetClient.submitScore 的临时监听需要被 onMessage 分发。
// 为避免改写 onMessage 引用，这里在外部包一层即可（主循环里调用）。
export function dispatchAck(net, msg) {
  if (msg.type === 'score_ack' || msg.type === 'error') {
    if (net._tempAck) {
      const fn = net._tempAck;
      net._tempAck = null;
      fn(msg);
    }
  }
}
