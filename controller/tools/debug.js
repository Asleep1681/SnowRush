/* 雪境冲线 · 手柄调试页逻辑（桌面模拟器，无传感器依赖） */
(function () {
  'use strict';
  const Core = window.ControllerCore;
  const Net = window.ControllerNet;
  if (!Core || !Net) return;
  const ControllerConnection = Net.ControllerConnection;
  const $ = function (id) { return document.getElementById(id); };
  const params = Core.parseQuery(window.location.search);

  const el = {
    wsUrl: $('wsUrl'), code: $('code'), btnConnect: $('btnConnect'), btnDisconnect: $('btnDisconnect'),
    statePill: $('statePill'), stateText: $('stateText'), statSeq: $('statSeq'), statHz: $('statHz'), statRtt: $('statRtt'),
    connUrl: $('connUrl'),
    steer: $('steer'), tuck: $('tuck'), brake: $('brake'), steerOut: $('steerOut'), tuckOut: $('tuckOut'), brakeOut: $('brakeOut'),
    jump: $('jump'), pause: $('pause'), autoSend: $('autoSend'),
    btnReset: $('btnReset'), btnPing: $('btnPing'), btnRestart: $('btnRestart'),
    stats: $('stats'), log: $('log')
  };

  function defaultWs() {
    if (params.ws) return params.ws;
    const proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    return proto + window.location.host + '/ws';
  }

  el.wsUrl.value = defaultWs();
  el.code.value = String(params.code || '1234').replace(/\D/g, '').slice(0, 4) || '1234';

  const state = {
    conn: null,
    state: 'idle',
    seq: 0,
    txTimes: [],
    rtt: null,
    timer: null
  };
  const PERIOD = 1000 / 30;

  /* ------------------------------ 日志 ------------------------------ */

  function pad(n, w) { return String(n).padStart(w || 2, '0'); }
  function stamp() {
    const d = new Date();
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '.' + pad(d.getMilliseconds(), 3);
  }
  function appendLog(cls, text) {
    const div = document.createElement('div');
    div.className = cls;
    div.textContent = '[' + stamp() + '] ' + text;
    el.log.appendChild(div);
    while (el.log.childNodes.length > 160) el.log.removeChild(el.log.firstChild);
    el.log.scrollTop = el.log.scrollHeight;
  }

  /* ------------------------------ 发送 ------------------------------ */

  function currentInput() {
    return Core.composeInput({
      base: { steer: Number(el.steer.value) || 0, tuck: Number(el.tuck.value) || 0, brake: Number(el.brake.value) || 0 },
      brakeButton: false,
      jump: el.jump.checked,
      pause: el.pause.checked
    });
  }

  function syncOutputs() {
    el.steerOut.textContent = Number(el.steer.value).toFixed(2);
    el.tuckOut.textContent = Number(el.tuck.value).toFixed(2);
    el.brakeOut.textContent = Number(el.brake.value).toFixed(2);
  }

  function refreshRate() {
    const now = performance.now();
    while (state.txTimes.length && now - state.txTimes[0] > 1000) state.txTimes.shift();
    el.statHz.textContent = String(state.txTimes.length);
  }

  function sendInput(logIt) {
    const conn = state.conn;
    if (!conn || conn.state !== 'paired') return false;
    state.seq += 1;
    const msg = Core.buildInputMessage(state.seq, currentInput());
    const ok = conn.send(msg);
    if (!ok) { state.seq -= 1; return false; }
    const now = performance.now();
    state.txTimes.push(now);
    refreshRate();
    if (logIt) appendLog('l-tx', 'TX ' + JSON.stringify(msg));
    return true;
  }

  function tick() {
    refreshRate();
    if (state.conn && state.conn.state === 'paired') {
      if (el.autoSend.checked) sendInput(false);
      const st = state.conn.getStats();
      const lat = state.rtt == null ? '--' : Math.round(state.rtt) + 'ms';
      el.stats.textContent = 'state=' + state.state + ' seq=' + state.seq + ' tx=' + state.txTimes.length + '.0Hz rx=' + st.msgsIn + ' pings=' + st.pings + ' rtt=' + lat + ' connects=' + st.connects + ' reconnects=' + st.reconnects;
    } else {
      el.stats.textContent = 'state=' + state.state + ' seq=' + state.seq + '（未配对，不发送输入）';
    }
  }

  /* ------------------------------ 连接 ------------------------------ */

  function setState(s, text) {
    state.state = s;
    el.statePill.dataset.state = s;
    el.stateText.textContent = text || s;
  }

  function buildUrl() {
    const codeV = Core.validateCode(el.code.value);
    if (!codeV.ok) throw new Error(codeV.error + '（例如 1234）');
    return Core.buildWsUrl({
      pageProtocol: window.location.protocol,
      pageHost: window.location.host,
      hostname: window.location.hostname,
      code: codeV.code,
      wsParam: el.wsUrl.value.trim()
    });
  }

  function connect() {
    disconnect(true);
    let url;
    try {
      url = buildUrl();
    } catch (err) {
      appendLog('l-er', '无法构造地址：' + err.message);
      return;
    }
    state.seq = 0;
    state.rtt = null;
    el.connUrl.textContent = '目标地址：' + url;
    el.btnDisconnect.disabled = false;
    const conn = new ControllerConnection({
      url: url,
      onState: function (s, detail) {
        const d = detail || {};
        let text = s;
        if (s === 'connecting') text = d.reconnect ? '重连中…' : '连接中…';
        if (s === 'pairing') text = '等待 paired…';
        if (s === 'paired') text = '已连接（paired）';
        if (s === 'reconnecting') text = '已断开，' + Math.max(1, Math.round((d.delayMs || 0) / 1000)) + 's 后重连（第 ' + (d.attempt || 1) + ' 次）';
        if (s === 'rejected') text = '被拒绝';
        setState(s, text);
        appendLog(s === 'rejected' ? 'l-er' : 'l-ev', '状态 → ' + s + (d.message ? '：' + d.message : '') + (d.delayMs ? '（' + d.delayMs + 'ms）' : ''));
        if (s === 'paired') sendInput(true);
      },
      onMessage: function (msg) {
        if (msg.type === 'paired') { appendLog('l-rx', 'RX ' + JSON.stringify(msg)); return; }
        if (msg.type === 'error') { appendLog('l-er', 'RX ' + JSON.stringify(msg)); return; }
        appendLog('l-rx', 'RX ' + JSON.stringify(msg));
      },
      onLatency: function (rtt, snap) {
        state.rtt = rtt;
        el.statRtt.textContent = String(Math.round(rtt));
        if (snap && snap.quality === 'poor') appendLog('l-ev', '延迟偏高：' + Math.round(snap.ema) + 'ms');
      },
      log: function (t) { appendLog('l-in', 'log ' + t); }
    });
    state.conn = conn;
    conn.start();
  }

  function disconnect(silent) {
    if (state.conn) {
      try { state.conn.stop(); } catch (e) { /* ignore */ }
      if (!silent) appendLog('l-ev', '已断开（手动）');
    }
    state.conn = null;
    el.btnDisconnect.disabled = true;
    if (!silent) setState('stopped', '已断开');
  }

  /* ------------------------------ 事件绑定 ------------------------------ */

  el.btnConnect.addEventListener('click', connect);
  el.btnDisconnect.addEventListener('click', function () {
    disconnect(false);
    el.btnConnect.disabled = false;
  });
  el.btnReset.addEventListener('click', function () {
    el.steer.value = '0'; el.tuck.value = '0'; el.brake.value = '0';
    el.jump.checked = false;
    syncOutputs();
  });
  el.btnPing.addEventListener('click', function () {
    if (!state.conn || state.conn.state !== 'paired') { appendLog('l-er', '未配对，无法发送 ping'); return; }
    const t = Date.now();
    state.conn.send({ type: 'ping', t: t });
    appendLog('l-tx', 'TX ' + JSON.stringify({ type: 'ping', t: t }) + '（手动）');
  });
  el.btnRestart.addEventListener('click', function () {
    if (!state.conn || state.conn.state !== 'paired') { appendLog('l-er', '未配对，无法发送 event'); return; }
    const msg = Core.buildRestartEvent();
    state.conn.send(msg);
    appendLog('l-tx', 'TX ' + JSON.stringify(msg));
  });

  [el.steer, el.tuck, el.brake].forEach(function (r) {
    r.addEventListener('input', function () {
      syncOutputs();
      if (!el.autoSend.checked) sendInput(true);
    });
  });
  [el.jump, el.pause].forEach(function (c) {
    c.addEventListener('change', function () { sendInput(true); });
  });

  const keyState = { steer: 0, tuck: 0, brake: 0 };

  function applyKey(code, down) {
    let used = true;
    switch (code) {
      case 'ArrowLeft': case 'KeyA': keyState.steer = down ? -1 : 0; break;
      case 'ArrowRight': case 'KeyD': keyState.steer = down ? 1 : 0; break;
      case 'ArrowUp': case 'KeyW': keyState.tuck = down ? 1 : 0; break;
      case 'ArrowDown': case 'KeyS': keyState.brake = down ? 1 : 0; break;
      case 'Space': el.jump.checked = down; break;
      case 'KeyP': if (down) el.pause.checked = !el.pause.checked; break;
      case 'KeyR': if (down) el.btnRestart.click(); return;
      default: used = false;
    }
    if (!used) return false;
    el.steer.value = String(Core.clamp(keyState.steer, -1, 1));
    el.tuck.value = String(Core.clamp(keyState.tuck, 0, 1));
    el.brake.value = String(Core.clamp(keyState.brake, 0, 1));
    syncOutputs();
    sendInput(true);
    return true;
  }

  document.addEventListener('keydown', function (e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox') || t.tagName === 'TEXTAREA') return;
    if (applyKey(e.code, true)) e.preventDefault();
  });
  document.addEventListener('keyup', function (e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox') || t.tagName === 'TEXTAREA') return;
    if (applyKey(e.code, false)) e.preventDefault();
  });

  syncOutputs();
  setInterval(tick, 100);
  appendLog('l-in', '就绪。点击「连接」开始；默认地址为同源 /ws（mock 网关），正式网关请改为 wss://<PC-IP>:9443/ws');
})();
