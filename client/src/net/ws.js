// PC 端 WebSocket：接收网关转发的手柄输入/事件、发送心跳与竞速成绩。
import { CONFIG, deriveEndpoints } from '../config.js';
import { getToken } from './api.js';

export class NetClient {
  constructor(onMessage, onStatus) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.ws = null;
    this.connected = false;
    this.paired = false;
    this._heartbeatTimer = null;
    this._lastMsgAt = 0;
    this._pendingScore = null;
    this._reconnectTimer = null;
    this._reconnectAttempt = 0;
    this._manualClose = true;
    this._options = null;
  }

  connect({ role = 'player', code = null } = {}) {
    this._options = { role, code: code || null };
    this._manualClose = false;
    this._reconnectAttempt = 0;
    this._clearReconnectTimer();
    this._teardownSocket();
    this._openSocket();
    return this;
  }

  _openSocket() {
    const { role = 'player', code = null } = this._options || {};
    this._setStatus(this._reconnectAttempt > 0 ? 'reconnecting' : 'connecting', {
      attempt: this._reconnectAttempt,
    });
    const { wsBase } = deriveEndpoints();
    const base = String(wsBase).replace(/\/+$/, '');
    const gateway = base.endsWith('/ws') ? base : `${base}/ws`;
    const params = new URLSearchParams({ role, code: code || '' });
    if (role === 'player') params.set('token', getToken());
    let ws;
    try {
      ws = new WebSocket(`${gateway}?${params.toString()}`);
    } catch (e) {
      this._setStatus('error', e);
      throw e;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.connected = true;
      this._reconnectAttempt = 0;
      this._lastMsgAt = Date.now();
      this._startHeartbeat();
      this._setStatus('open');
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this._lastMsgAt = Date.now();
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === 'score_ack' && this._pendingScore) {
        const pending = this._pendingScore;
        this._pendingScore = null;
        clearTimeout(pending.timer);
        pending.resolve({
          ok: true,
          recordId: msg.recordId,
          best: msg.best,
          bestLapMs: msg.bestLapMs,
          rank: msg.rank,
          pointsAwarded: msg.pointsAwarded,
        });
      } else if (msg.type === 'error' && this._pendingScore) {
        const pending = this._pendingScore;
        this._pendingScore = null;
        clearTimeout(pending.timer);
        pending.resolve({ ok: false, error: msg.message || '成绩被服务端拒绝' });
      }
      if (msg.type === 'paired' && msg.ok) {
        this.paired = true;
        this._setStatus('paired');
      }
      if (typeof this.onMessage === 'function') this.onMessage(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this._handleClose();
    };
    ws.onerror = () => { /* onclose 随后触发 */ };
  }

  _sendRaw(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  sendEvent(event) {
    return this._sendRaw({ type: 'event', event });
  }

  /**
   * 向手柄转发竞速遥测 / 撞击脉冲。网关只接受 player 角色，并会再次钳制字段；
   * 未配对或未连接时静默返回 false，绝不影响键盘比赛。
   */
  sendRaceState(state) {
    if (!this.paired) return false;
    const s = state || {};
    return this._sendRaw({
      type: 'race_state',
      phase: s.phase || 'racing',
      lap: Math.max(0, Math.round(Number(s.lap) || 0)),
      maxLaps: Math.max(1, Math.round(Number(s.maxLaps) || 3)),
      speed: Math.max(0, Math.round(Number(s.speed) || 0)),
      shield: Math.max(0, Math.min(100, Math.round(Number(s.shield) || 0))),
      driftActive: !!s.driftActive,
      driftCharge: Math.max(0, Math.min(1, Number(s.driftCharge) || 0)),
      impact: !!s.impact,
      impactId: Math.max(0, Math.round(Number(s.impactId) || 0)),
      intensity: Math.max(0, Math.min(1, Number(s.intensity) || 0)),
    });
  }

  /**
   * 提交竞速成绩，字段与后端 RaceRecord 契约一致。
   * 一次只允许一笔在途请求；服务端 ack 会带 recordId / best / bestLapMs / rank / pointsAwarded。
   */
  submitScore(payload) {
    return new Promise((resolve) => {
      if (!this._sendRaw({ type: 'score', ...payload })) {
        resolve({ ok: false, error: '网关未连接' });
        return;
      }
      if (this._pendingScore) {
        clearTimeout(this._pendingScore.timer);
        this._pendingScore.resolve({ ok: false, error: '上一笔成绩提交被新的提交替代' });
      }
      const timer = setTimeout(() => {
        if (!this._pendingScore) return;
        this._pendingScore = null;
        resolve({ ok: false, error: '成绩提交超时' });
      }, CONFIG.net.scoreSubmitTimeoutMs);
      this._pendingScore = { resolve, timer };
    });
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this._heartbeatTimer = setInterval(() => {
      this._sendRaw({ type: 'ping', t: Date.now() });
      if (this.connected && Date.now() - this._lastMsgAt > CONFIG.net.disconnectMs) {
        this._handleClose();
      }
    }, CONFIG.net.heartbeatMs);
  }

  _stopHeartbeat() {
    if (this._heartbeatTimer) clearInterval(this._heartbeatTimer);
    this._heartbeatTimer = null;
  }

  _handleClose() {
    const wasConnected = this.connected || this.paired;
    const ws = this.ws;
    this.ws = null;
    this.connected = false;
    this.paired = false;
    this._stopHeartbeat();
    if (ws) {
      try { ws.close(); } catch (e) { /* already closed */ }
    }
    if (this._pendingScore) {
      clearTimeout(this._pendingScore.timer);
      const pending = this._pendingScore;
      this._pendingScore = null;
      pending.resolve({ ok: false, error: '连接已断开' });
    }
    if (wasConnected) this._setStatus('closed');
    if (!this._manualClose && this._options) this._scheduleReconnect();
  }

  _scheduleReconnect() {
    if (this._manualClose || !this._options || this._reconnectTimer) return;
    this._reconnectAttempt += 1;
    const base = Math.max(100, Number(CONFIG.net.reconnectBaseMs) || 500);
    const max = Math.max(base, Number(CONFIG.net.reconnectMaxMs) || 5000);
    const delay = Math.min(max, base * (2 ** Math.min(4, this._reconnectAttempt - 1)));
    this._setStatus('reconnecting', { delayMs: delay, attempt: this._reconnectAttempt });
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (this._manualClose || this.ws) return;
      this._openSocket();
    }, delay);
  }

  _clearReconnectTimer() {
    if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
  }

  _teardownSocket() {
    this._stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    this.connected = false;
    this.paired = false;
    if (ws) {
      try { ws.close(); } catch (e) { /* ignore */ }
    }
  }

  close() {
    this._manualClose = true;
    this._clearReconnectTimer();
    this._teardownSocket();
  }

  _setStatus(status, detail) {
    if (typeof this.onStatus === 'function') this.onStatus(status, detail);
  }
}
