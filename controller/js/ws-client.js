/*!
 * HexRush 极速光轨 · 手机竞速手柄 —— 连接管理（配对流、心跳、看门狗、退避重连、延迟测量）
 * 浏览器：window.ControllerNet.ControllerConnection；Node：require('./ws-client.js').ControllerConnection
 * 所有依赖（WebSocket 构造函数、定时器、时钟）均可注入，便于单元测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module && module.exports) {
    module.exports = factory(require('./core.js'));
  } else {
    root.ControllerNet = factory(root.ControllerCore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';

  const STATES = Object.freeze({
    IDLE: 'idle',
    CONNECTING: 'connecting',
    PAIRING: 'pairing',
    PAIRED: 'paired',
    RECONNECTING: 'reconnecting',
    REJECTED: 'rejected',
    STOPPED: 'stopped'
  });

  function noop() {}

  /**
   * @param {object} options
   *   url            完整 ws(s) 地址（含 role/code）
   *   WebSocketImpl  WebSocket 构造函数（默认取全局 WebSocket）
   *   setTimeout/cancelTimeout/setInterval/clearInterval  可注入定时器
   *   now()          返回毫秒时间戳
   *   heartbeatMs    心跳周期（默认 5000）
   *   offlineMs      无消息判离线阈值（默认 20000）
   *   pairTimeoutMs  发出连接后等待 paired 的超时（默认 5000）
   *   watchdogMs     看门狗检查周期（默认 1000）
   *   backoff        createBackoff() 实例（默认 1s..5s）
   *   onState(state, detail)   状态变化回调
   *   onMessage(msg)           已配对后的非 pong 业务消息（paired / error / 其他）
   *   onLatency(rttMs, snapshot) pong 测量结果
   *   log(text)                调试日志（默认丢弃）
   */
  function ControllerConnection(options) {
    const o = options || {};
    this.url = o.url;
    this.WebSocketImpl = o.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    this.heartbeatMs = o.heartbeatMs || Core.TIMING.heartbeatMs;
    this.offlineMs = o.offlineMs || Core.TIMING.offlineMs;
    this.pairTimeoutMs = o.pairTimeoutMs || Core.TIMING.pairTimeoutMs;
    this.watchdogMs = o.watchdogMs || Core.TIMING.watchdogMs;
    this.now = o.now || function () { return Date.now(); };
    this._setTimeout = o.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
    this._clearTimeout = o.clearTimeout || function (h) { clearTimeout(h); };
    this._setInterval = o.setInterval || function (fn, ms) { return setInterval(fn, ms); };
    this._clearInterval = o.clearInterval || function (h) { clearInterval(h); };
    this.backoff = o.backoff || Core.createBackoff({});
    this.latency = o.latency || Core.createLatencyEstimator({});
    this.onState = o.onState || noop;
    this.onMessage = o.onMessage || noop;
    this.onLatency = o.onLatency || noop;
    this.log = o.log || noop;

    this._state = STATES.IDLE;
    this._ws = null;
    this._stopped = true;
    this._manualStop = false;
    this._reconnectTimer = null;
    this._heartbeatTimer = null;
    this._watchdogTimer = null;
    this._pairTimer = null;
    this._lastRx = 0;
    this._lastPingT = null;
    this._stats = {
      connects: 0,
      reconnects: 0,
      pings: 0,
      pongs: 0,
      msgsIn: 0,
      msgsOut: 0,
      pairedCount: 0,
      inputsSkipped: 0,
      droppedByWatchdog: 0,
      lastError: null
    };
  }

  ControllerConnection.STATES = STATES;

  Object.defineProperty(ControllerConnection.prototype, 'state', {
    get: function () { return this._state; }
  });

  ControllerConnection.prototype.isPaired = function () {
    return this._state === STATES.PAIRED && !!this._ws && this._ws.readyState === 1;
  };

  ControllerConnection.prototype.getStats = function () {
    const s = this._stats;
    return {
      state: this._state,
      connects: s.connects,
      reconnects: s.reconnects,
      pings: s.pings,
      pongs: s.pongs,
      msgsIn: s.msgsIn,
      msgsOut: s.msgsOut,
      pairedCount: s.pairedCount,
      inputsSkipped: s.inputsSkipped,
      droppedByWatchdog: s.droppedByWatchdog,
      lastError: s.lastError,
      lastRx: this._lastRx,
      attempt: this.backoff.peek(),
      latency: this.latency.snapshot()
    };
  };

  ControllerConnection.prototype._emitState = function (state, detail) {
    this._state = state;
    try {
      this.onState(state, detail || {});
    } catch (e) {
      this.log('onState 回调异常: ' + (e && e.message));
    }
  };

  /* ----------------------------- 生命周期 ----------------------------- */

  /** 启动连接（幂等：已在连接/重连流程中时不会重复建立连接）。 */
  ControllerConnection.prototype.start = function () {
    if (!this._stopped) return;
    this._stopped = false;
    this._manualStop = false;
    if (!this.WebSocketImpl) {
      this._stats.lastError = '当前环境不支持 WebSocket';
      this._emitState(STATES.REJECTED, { message: '当前环境不支持 WebSocket' });
      this._stopped = true;
      return;
    }
    this._connect(false);
  };

  /** 主动停止：清理所有定时器与连接，不再重连。 */
  ControllerConnection.prototype.stop = function () {
    this._stopped = true;
    this._manualStop = true;
    this._clearReconnectTimer();
    this._clearPairTimer();
    this._stopHeartbeat();
    const ws = this._ws;
    this._ws = null;
    if (ws) {
      try { ws.close(1000, 'client-stop'); } catch (e) { /* 已关闭 */ }
    }
    if (this._state !== STATES.REJECTED) this._emitState(STATES.STOPPED, {});
  };

  /** 终端拒绝（配对失败/过期等）后由用户手动重试：清空退避并重新连接。 */
  ControllerConnection.prototype.retry = function () {
    if (this._state !== STATES.REJECTED && this._state !== STATES.STOPPED) return;
    this._stopped = false;
    this._manualStop = false;
    this.backoff.reset();
    this._stats.lastError = null;
    this._connect(false);
  };

  /**
   * 页面从后台切回前台时调用：
   *  - 已配对但长时间无消息（后台定时器被冻结）→ 主动断开触发重连；
   *  - 正处于重连等待 → 提前到 100ms 后重连；
   *  - 重连定时器丢失 → 立即补连。不会重复建立连接。
   */
  ControllerConnection.prototype.resume = function () {
    if (this._stopped) return;
    if (this._state === STATES.REJECTED) return;
    if (this._state === STATES.RECONNECTING && !this._ws) {
      this._clearReconnectTimer();
      this._scheduleReconnect(100, true);
      return;
    }
    if (this._ws) {
      const silent = this.now() - this._lastRx;
      if (this._state === STATES.PAIRED && silent > this.offlineMs) {
        this.log('resume: 已 ' + Math.round(silent) + 'ms 无消息，强制重连');
        this._dropSocket(this._ws, 4004, 'resume-stale');
      } else if (this._state === STATES.PAIRED && this._ws.readyState === 1) {
        // Returning from background/network hand-off: probe immediately instead
        // of waiting up to five seconds for the periodic heartbeat tick.
        const t = this.now();
        this._lastPingT = t;
        this._stats.pings += 1;
        this._sendRaw(this._ws, JSON.stringify(Core.buildPingMessage(t)));
      }
    }
  };

  /* ----------------------------- 连接流程 ----------------------------- */

  ControllerConnection.prototype._connect = function (isReconnect) {
    if (this._stopped) return;
    if (this._ws) return; // 去重：同一时刻只允许一个活动连接
    this._clearReconnectTimer();
    this._clearPairTimer();

    let ws;
    try {
      ws = new this.WebSocketImpl(this.url);
    } catch (e) {
      this._stats.lastError = '连接创建失败: ' + (e && e.message);
      this._scheduleReconnect(this.backoff.next(), false);
      return;
    }
    this._stats.connects += 1;
    if (isReconnect || this._stats.connects > 1) this._stats.reconnects += 1;
    this._ws = ws;
    ws.binaryType = 'arraybuffer';

    const self = this;

    ws.onopen = function () {
      if (self._ws !== ws) return;
      self._lastRx = self.now();
      self._emitState(STATES.PAIRING, { reconnect: isReconnect });
      self._pairTimer = self._setTimeout(function () {
        self._pairTimer = null;
        if (self._ws === ws && self._state === STATES.PAIRING) {
          self._stats.lastError = '等待配对响应超时';
          self.log('pair-timeout');
          self._dropSocket(ws, 4000, 'pair-timeout');
        }
      }, self.pairTimeoutMs);
    };

    ws.onmessage = function (ev) {
      if (self._ws !== ws) return;
      self._handleRaw(ev ? ev.data : undefined, ws);
    };

    ws.onerror = function () {
      if (self._ws !== ws) return;
      self._stats.lastError = 'socket-error';
      // 浏览器在 onerror 之后通常会触发 onclose；如实现方未触发，由看门狗/超时兜底。
    };

    ws.onclose = function (ev) {
      if (self._ws !== ws) return;
      self._handleClose(ws, ev);
    };

    this._emitState(STATES.CONNECTING, { reconnect: isReconnect, attempt: this.backoff.peek() });
  };

  ControllerConnection.prototype._handleRaw = function (raw, ws) {
    this._lastRx = this.now();
    this._stats.msgsIn += 1;

    let text = raw;
    if (typeof raw !== 'string') {
      this.log('忽略非文本消息');
      return;
    }
    const parsed = Core.parseServerMessage(text);
    if (!parsed.ok) {
      this.log('忽略无法解析的消息: ' + parsed.reason);
      return;
    }
    const msg = parsed.data;

    if (msg.type === 'pong') {
      this._stats.pongs += 1;
      const t = Number(msg.t);
      if (Number.isFinite(t)) {
        const rtt = this.now() - t;
        if (rtt >= 0 && rtt < 60000) {
          this.latency.push(rtt, this.now());
          this._notifyLatency(rtt);
        }
      }
      return;
    }

    if (msg.type === 'paired') {
      if (msg.ok === true) {
        if (this._ws !== ws) return;
        this._clearPairTimer();
        this.backoff.reset();
        this._stats.pairedCount += 1;
        this._stats.lastError = null;
        this._emitState(STATES.PAIRED, { code: msg.code });
        this._startHeartbeat(ws);
        this._safeMessage(msg);
      } else {
        const message = typeof msg.message === 'string' && msg.message
          ? msg.message
          : '配对失败：配对码无效或已过期';
        this._reject(message);
        this._safeMessage(msg);
      }
      return;
    }

    if (msg.type === 'error') {
      const message = typeof msg.message === 'string' && msg.message ? msg.message : '服务端返回错误';
      if (this._state === STATES.PAIRING || this._state === STATES.CONNECTING) {
        // 配对阶段的错误视为终端错误（配对码无效/过期等），不自动重连
        this._reject(message);
      }
      this._safeMessage(msg);
      return;
    }

    this._safeMessage(msg);
  };

  ControllerConnection.prototype._safeMessage = function (msg) {
    try {
      this.onMessage(msg);
    } catch (e) {
      this.log('onMessage 回调异常: ' + (e && e.message));
    }
  };

  ControllerConnection.prototype._notifyLatency = function (rtt) {
    try {
      this.onLatency(rtt, this.latency.snapshot());
    } catch (e) {
      this.log('onLatency 回调异常: ' + (e && e.message));
    }
  };

  ControllerConnection.prototype._reject = function (message) {
    this._stats.lastError = message;
    this._clearPairTimer();
    this._stopHeartbeat();
    this._clearReconnectTimer();
    const ws = this._ws;
    this._ws = null; // 先解除引用，close 触发的 onclose 会被忽略
    if (ws) {
      try { ws.close(4001, 'rejected'); } catch (e) { /* ignore */ }
    }
    this._emitState(STATES.REJECTED, { message: message });
  };

  ControllerConnection.prototype._dropSocket = function (ws, code, reason) {
    if (this._ws !== ws) return;
    const self = this;
    let closed = false;
    try {
      ws.close(code, reason);
      closed = true;
    } catch (e) {
      closed = false;
    }
    // 若实现方的 close() 没有同步/异步触发 onclose，这里兜底模拟一次关闭事件
    if (!closed) {
      this._handleClose(ws, { code: code, reason: reason });
      return;
    }
    // 浏览器 close() 后 onclose 异步触发；fake/部分实现同步触发。若 1 个 tick 后仍未关闭则兜底。
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(function () {
        if (self._ws === ws && ws.readyState === 3) {
          self._handleClose(ws, { code: code, reason: reason });
        }
      });
    }
  };

  ControllerConnection.prototype._handleClose = function (ws, ev) {
    if (this._ws !== ws) return;
    this._ws = null;
    this._clearPairTimer();
    this._stopHeartbeat();
    if (this._state === STATES.REJECTED) return;
    if (this._stopped) {
      this._emitState(STATES.STOPPED, {});
      return;
    }
    const delay = this.backoff.next();
    this._scheduleReconnect(delay, false, {
      code: ev && typeof ev.code === 'number' ? ev.code : 1006
    });
  };

  ControllerConnection.prototype._scheduleReconnect = function (delay, accelerated, detail) {
    if (this._stopped) return;
    this._clearReconnectTimer();
    const self = this;
    const wait = Math.max(0, Math.round(delay));
    const info = Object.assign({
      delayMs: wait,
      attempt: this.backoff.attempt,
      accelerated: !!accelerated
    }, detail || {});
    this._emitState(STATES.RECONNECTING, info);
    this._reconnectTimer = this._setTimeout(function () {
      self._reconnectTimer = null;
      if (self._stopped || self._ws) return;
      if (self._state === STATES.REJECTED) return;
      self._connect(true);
    }, wait);
  };

  /* ----------------------------- 心跳与看门狗 ----------------------------- */

  ControllerConnection.prototype._startHeartbeat = function (ws) {
    this._stopHeartbeat();
    const self = this;
    const sendPing = function () {
      if (self._ws !== ws || self._state !== STATES.PAIRED) return;
      if (ws.readyState !== 1) return;
      const t = self.now();
      self._lastPingT = t;
      self._stats.pings += 1;
      self._sendRaw(ws, JSON.stringify(Core.buildPingMessage(t)));
    };
    // 配对成功后先立即探测一次，让界面尽快拿到首个 RTT；之后每 heartbeatMs 一次
    sendPing();
    this._heartbeatTimer = this._setInterval(sendPing, this.heartbeatMs);

    this._watchdogTimer = this._setInterval(function () {
      if (self._ws !== ws || self._state !== STATES.PAIRED) return;
      if (self.now() - self._lastRx > self.offlineMs) {
        self._stats.droppedByWatchdog += 1;
        self._stats.lastError = '超过 ' + self.offlineMs + 'ms 未收到服务端消息';
        self.log('watchdog: offline');
        self._dropSocket(ws, 4003, 'offline-timeout');
      }
    }, this.watchdogMs);
  };

  ControllerConnection.prototype._stopHeartbeat = function () {
    if (this._heartbeatTimer != null) {
      this._clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this._watchdogTimer != null) {
      this._clearInterval(this._watchdogTimer);
      this._watchdogTimer = null;
    }
  };

  ControllerConnection.prototype._clearPairTimer = function () {
    if (this._pairTimer != null) {
      this._clearTimeout(this._pairTimer);
      this._pairTimer = null;
    }
  };

  ControllerConnection.prototype._clearReconnectTimer = function () {
    if (this._reconnectTimer != null) {
      this._clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  };

  /* ----------------------------- 发送 ----------------------------- */

  ControllerConnection.prototype._sendRaw = function (ws, text) {
    if (!ws || ws.readyState !== 1) return false;
    if (Core.utf8ByteLength(text) > Core.LIMITS.maxMessageBytes) {
      this.log('拒绝发送超长消息');
      return false;
    }
    try {
      ws.send(text);
      this._stats.msgsOut += 1;
      return true;
    } catch (e) {
      this.log('发送失败: ' + (e && e.message));
      return false;
    }
  };

  /** 仅在已配对且连接打开时发送；对象会被 JSON 序列化。返回是否成功交给底层发送。 */
  ControllerConnection.prototype.send = function (payload) {
    if (this._state !== STATES.PAIRED) return false;
    const ws = this._ws;
    if (!ws || ws.readyState !== 1) return false;
    // 连续姿态是“最新值覆盖”语义。网络拥塞时浏览器 send 会排队；宁可丢掉
    // 尚未发出的旧输入，也不能让几帧前的转向/刹车排在链路里继续制造延迟。
    if (payload && typeof payload === 'object' && payload.type === 'input'
        && Number(ws.bufferedAmount) > 1024) {
      this._stats.inputsSkipped += 1;
      return false;
    }
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return this._sendRaw(ws, text);
  };

  return {
    ControllerConnection: ControllerConnection,
    STATES: STATES
  };
});
