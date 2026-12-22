/*!
 * HexRush 极速光轨 · 手机竞速手柄 —— 页面交互（协议 v2）
 * 依赖：config.js（可选）、js/core.js、js/ws-client.js
 * 负责：DOM 绑定、体感权限与采样、校准、虚拟摇杆、按钮、连接状态、心跳/延迟显示、
 *       重连与后台上台恢复、Wake Lock、桌面调试面板、首次提示与各类遮罩。
 */
(function () {
  'use strict';

  const Core = window.ControllerCore;
  const Net = window.ControllerNet;
  if (!Core || !Net || !Net.ControllerConnection) {
    document.body.innerHTML = '<div style="padding:32px;color:#fff;font-size:15px;line-height:1.8;">手柄脚本加载失败：未找到 core.js / ws-client.js。请通过 <code>/controller/</code> 访问本页面。</div>';
    return;
  }
  const ControllerConnection = Net.ControllerConnection;

  const CFG = Object.assign({ wsBase: '', inputHz: 30 }, window.CONTROLLER_CONFIG || {});
  const params = Core.parseQuery(window.location.search);
  const flagOn = function (v) { return /^(1|true|yes|on)$/i.test(String(v == null ? '' : v)); };

  // 无手机时的键盘映射：W/↑ 推进、S/↓ 刹车、A/D 转向、Q/E 左/右空气制动。
  const KEY_ACTIONS = {
    KeyW: 'up', ArrowUp: 'up',
    KeyA: 'left', ArrowLeft: 'left',
    KeyS: 'down', ArrowDown: 'down',
    KeyD: 'right', ArrowRight: 'right',
    KeyQ: 'airLeft',
    KeyE: 'airRight'
  };

  /**
   * 输入方式：
   *   touch    —— 手机/平板/触屏设备：虚拟摇杆 + 推进/刹车大按钮 + 体感
   *   keyboard —— 无触摸能力的桌面浏览器：W/A/S/D/Q/E 替代手柄
   * 可用 URL 参数强制覆盖：?input=keyboard 或 ?input=touch（亦支持 ?kb=1 / ?touch=1）
   */
  function detectInputMode() {
    const forced = String(params.input || '').toLowerCase();
    if (forced === 'keyboard' || forced === 'key' || forced === 'kb') return 'keyboard';
    if (forced === 'touch' || forced === 'joystick' || forced === 'phone') return 'touch';
    if (flagOn(params.keyboard) || flagOn(params.kb)) return 'keyboard';
    if (flagOn(params.touch)) return 'touch';
    const touchPoints = (typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0) || Number(navigator.msMaxTouchPoints) || 0;
    if (touchPoints > 0 || 'ontouchstart' in window) return 'touch';
    return 'keyboard';
  }

  const $ = function (id) { return document.getElementById(id); };

  const el = {
    app: $('app'),
    codeText: $('codeText'),
    statusPill: $('statusPill'),
    statusText: $('statusText'),
    rttPill: $('rttPill'),
    rttText: $('rttText'),
    tiltPill: $('tiltPill'),
    tiltText: $('tiltText'),
    wakePill: $('wakePill'),
    wakeText: $('wakeText'),
    btnTilt: $('btnTilt'),
    btnCalibrate: $('btnCalibrate'),
    btnPause: $('btnPause'),
    btnRestart: $('btnRestart'),
    banner: $('banner'),
    stage: $('stage'),
    joystick: $('joystick'),
    joyBase: $('joyBase'),
    joyKnob: $('joyKnob'),
    btnBrake: $('btnBrake'),
    btnThrottle: $('btnThrottle'),
    hintBar: $('hintBar'),
    debugPanel: $('debugPanel'),
    dbgActive: $('dbgActive'),
    dbgSteer: $('dbgSteer'),
    dbgThrottle: $('dbgThrottle'),
    dbgBrake: $('dbgBrake'),
    dbgSteerOut: $('dbgSteerOut'),
    dbgThrottleOut: $('dbgThrottleOut'),
    dbgBrakeOut: $('dbgBrakeOut'),
    dbgStats: $('dbgStats'),
    toast: $('toast'),
    overlayStart: $('overlayStart'),
    overlayCode: $('overlayCode'),
    overlayRejected: $('overlayRejected'),
    overlayConfirm: $('overlayConfirm'),
    startCode: $('startCode'),
    startTitle: $('startTitle'),
    keypad: $('keypad'),
    btnStartTilt: $('btnStartTilt'),
    btnStartJoystick: $('btnStartJoystick'),
    codeHint: $('codeHint'),
    codeInput: $('codeInput'),
    codeGo: $('codeGo'),
    codeError: $('codeError'),
    rejectedMsg: $('rejectedMsg'),
    btnRetryPair: $('btnRetryPair'),
    btnChangeCode: $('btnChangeCode'),
    confirmCancel: $('confirmCancel'),
    confirmOk: $('confirmOk')
  };

  const OVERLAYS = {
    start: el.overlayStart,
    code: el.overlayCode,
    rejected: el.overlayRejected,
    confirm: el.overlayConfirm
  };

  const state = {
    code: '',
    wsParam: String(params.ws || CFG.wsBase || '').trim(),
    debug: flagOn(params.debug),
    autostart: flagOn(params.autostart),
    started: false,
    starting: false,
    inputMode: detectInputMode(), // touch | keyboard
    mode: 'idle', // idle | tilt | joystick | keyboard
    connState: 'idle',
    connDetail: {},
    conn: null,
    wsUrl: '',
    everPaired: false,
    seq: 0,
    sendCount: 0,
    sendTimes: [],
    lastInput: null,
    lastSentAt: 0,
    ticker: null,
    paused: false,
    buttons: { brake: false, throttle: false },
    keys: { up: false, left: false, down: false, right: false, airLeft: false, airRight: false },
    joy: { steer: 0, throttle: 0, brake: 0, x: 0, y: 0 },
    debugInput: { active: false, steer: 0, throttle: 0, brake: 0, kbSteer: 0, kbThrottle: 0, kbBrake: 0 },
    rtt: null,
    latencySnap: null,
    flash: null,
    rejectedMessage: '',
    wakeLock: null,
    wakeEnabled: true,
    hiddenAt: 0,
    recalTimer: null,
    lastAngle: null
  };

  /* ==================================================================== *
   * 小工具：提示、横幅、遮罩
   * ==================================================================== */

  let toastTimer = null;
  let toastPending = null;
  const toastState = { kind: null, until: 0 };

  function showToastNow(text, kind, ms) {
    const dur = ms || 1800;
    el.toast.textContent = text;
    el.toast.dataset.kind = kind || 'info';
    el.toast.hidden = false;
    el.toast.style.animation = 'none';
    void el.toast.offsetWidth; // 重启动画
    el.toast.style.animation = '';
    clearTimeout(toastTimer);
    toastState.kind = kind || 'info';
    toastState.until = performance.now() + dur;
    toastTimer = setTimeout(function () {
      // 排队中的普通提示（如「配对成功」）在重要提示结束后再显示，避免关键信息被瞬间覆盖
      if (toastPending) {
        const p = toastPending;
        toastPending = null;
        showToastNow(p.text, p.kind, p.ms);
        return;
      }
      toastState.kind = null;
      toastState.until = 0;
      el.toast.hidden = true;
    }, dur);
  }

  function toast(text, opts) {
    const o = typeof opts === 'string' ? { kind: opts } : (opts || {});
    const kind = o.kind || 'info';
    // 警告/错误提示（如「体感权限被拒绝」）展示期间不被普通提示立即覆盖，而是让普通提示排队
    if (kind === 'info' && toastState.kind && toastState.kind !== 'info' && performance.now() < toastState.until) {
      toastPending = { text: text, kind: kind, ms: o.ms };
      return;
    }
    if (kind !== 'info') toastPending = null;
    showToastNow(text, kind, o.ms);
  }

  function setBanner(text, kind) {
    if (!text) {
      el.banner.hidden = true;
      return;
    }
    el.banner.hidden = false;
    el.banner.dataset.kind = kind || 'warn';
    el.banner.textContent = text;
  }

  function flashBanner(text, kind, ms) {
    state.flash = { text: text, kind: kind || 'warn', until: performance.now() + (ms || 3500) };
    updateBanner();
  }

  function updateBanner() {
    if (state.flash) {
      if (state.flash.until > performance.now()) {
        setBanner(state.flash.text, state.flash.kind);
        return;
      }
      state.flash = null;
    }
    if (state.connState === 'reconnecting') {
      const d = state.connDetail || {};
      const secs = d.delayMs != null ? Math.max(1, Math.round(d.delayMs / 1000)) : 1;
      const attempt = d.attempt || 1;
      setBanner('连接已断开，正在重连…（第 ' + attempt + ' 次，约 ' + secs + ' 秒后重试）', 'warn');
      return;
    }
    if (state.connState === 'connecting' || state.connState === 'pairing') {
      setBanner('正在连接电脑端网关并配对…', 'info');
      return;
    }
    if (state.connState === 'paired' && state.latencySnap && state.latencySnap.quality === 'poor') {
      setBanner('网络较差：往返延迟约 ' + Math.round(state.latencySnap.ema) + ' ms，操作可能滞后', 'warn');
      return;
    }
    setBanner('', 'info');
  }

  function hideAllOverlays() {
    Object.keys(OVERLAYS).forEach(function (k) { OVERLAYS[k].hidden = true; });
  }

  function showOverlay(name) {
    hideAllOverlays();
    if (name && OVERLAYS[name]) OVERLAYS[name].hidden = false;
  }

  function hideOverlay(name) {
    if (OVERLAYS[name]) OVERLAYS[name].hidden = true;
  }

  /* ==================================================================== *
   * 状态展示
   * ==================================================================== */

  function setStatus(stateName, text) {
    el.statusPill.dataset.state = stateName;
    el.statusText.textContent = text;
  }

  function updateHint() {
    let text;
    if (state.mode === 'keyboard') {
      text = state.paused
        ? '已暂停 · 按 P 或点击「继续」恢复'
        : '键盘：W 推进 · A 左转 · S 刹车 · D 右转 · Q/E 空气制动';
    } else if (state.paused) text = '已暂停 · 点击「继续」恢复';
    else if (state.mode === 'tilt') {
      if (tilt.status === 'active') text = '左右倾斜转向 · 前倾推进 · 后仰刹车 · 左键刹车 · 右键推进';
      else if (tilt.status === 'requesting' || tilt.status === 'waiting') text = '正在等待体感权限 / 传感器数据…';
      else text = '体感未启用 · 可点击顶部「启用体感」，或使用虚拟摇杆';
    } else if (state.mode === 'joystick') {
      text = '左手摇杆：左右转向 · 上推推进 · 下拉刹车 · 右侧大按钮刹车 / 推进';
    } else {
      text = '横屏握持 · 等待开始';
    }
    if (state.debugInput.active) text += ' · 调试输入接管中';
    el.hintBar.textContent = text;
  }

  function fallbackMode() {
    return state.inputMode === 'keyboard' ? 'keyboard' : 'joystick';
  }

  function applyModeUI() {
    const mode = (state.mode === 'joystick' || state.mode === 'tilt' || state.mode === 'keyboard') ? state.mode : 'idle';
    document.body.dataset.mode = mode;
    updateHint();
  }

  function setTiltStatus(status) {
    tilt.status = status;
    const labels = { off: '关', requesting: '请求中', waiting: '等待数据', active: '开', denied: '被拒绝', unavailable: '不可用', error: '异常' };
    el.tiltText.textContent = labels[status] || status;
    el.tiltPill.dataset.on = status === 'active' ? 'true' : 'false';
    const activeish = status === 'active' || status === 'waiting' || status === 'requesting';
    el.btnTilt.setAttribute('aria-pressed', activeish ? 'true' : 'false');
    el.btnTilt.classList.toggle('on', status === 'active');
    el.btnTilt.textContent = status === 'active' ? '关闭体感' : (activeish ? '请求体感…' : '启用体感');
    updateHint();
  }

  function setWake(key, label) {
    el.wakePill.dataset.on = key === 'on' ? 'true' : 'false';
    el.wakeText.textContent = label;
  }

  /* ==================================================================== *
   * 虚拟摇杆与按钮
   * ==================================================================== */

  function vibrate(ms) {
    try {
      if (navigator.vibrate) navigator.vibrate(ms);
    } catch (e) { /* 部分浏览器不支持，忽略 */ }
  }

  function bindHoldButton(elm, onChange) {
    let activePointer = null;
    const down = function (e) {
      if (e.pointerType === 'mouse' && typeof e.button === 'number' && e.button !== 0) return;
      if (activePointer !== null) return;
      e.preventDefault();
      activePointer = e.pointerId != null ? e.pointerId : 0;
      try { elm.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件可能无活动指针 */ }
      elm.classList.add('pressed');
      onChange(true);
      sendInput(true);
      vibrate(8);
    };
    const up = function (e) {
      if (activePointer === null) return;
      if (e && e.pointerId != null && e.pointerId !== activePointer) return;
      activePointer = null;
      elm.classList.remove('pressed');
      onChange(false);
      sendInput(true);
    };
    elm.addEventListener('pointerdown', down);
    elm.addEventListener('pointerup', up);
    elm.addEventListener('pointercancel', up);
    elm.addEventListener('lostpointercapture', up);
    elm.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }

  const joyGesture = { pointerId: null, rect: null };

  function joyMove(e) {
    const rect = joyGesture.rect;
    if (!rect) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.30;
    let dx = (e.clientX - cx) / maxR;
    let dy = (e.clientY - cy) / maxR;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    state.joy.x = dx;
    state.joy.y = dy;
    el.joyKnob.style.transform = 'translate3d(' + (dx * maxR).toFixed(1) + 'px,' + (dy * maxR).toFixed(1) + 'px,0)';
    const m = Core.mapJoystick(dx, dy, Core.JOY_DEFAULTS.deadzone);
    state.joy.steer = m.steer;
    state.joy.throttle = m.throttle;
    state.joy.brake = m.brake;
  }

  function joyStart(e) {
    if (joyGesture.pointerId !== null) return;
    e.preventDefault();
    joyGesture.pointerId = e.pointerId != null ? e.pointerId : 0;
    joyGesture.rect = el.joyBase.getBoundingClientRect();
    try { el.joystick.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    el.joystick.classList.add('active');
    joyMove(e);
    sendInput(true);
    vibrate(5);
  }

  function joyDrag(e) {
    if (joyGesture.pointerId === null) return;
    if (e.pointerId != null && e.pointerId !== joyGesture.pointerId) return;
    e.preventDefault();
    joyMove(e);
  }

  function joyEnd(e) {
    if (joyGesture.pointerId === null) return;
    if (e && e.pointerId != null && e.pointerId !== joyGesture.pointerId) return;
    joyGesture.pointerId = null;
    joyGesture.rect = null;
    el.joystick.classList.remove('active');
    el.joyKnob.style.transform = 'translate3d(0px,0px,0)';
    state.joy.x = 0;
    state.joy.y = 0;
    state.joy.steer = 0;
    state.joy.throttle = 0;
    state.joy.brake = 0;
    sendInput(true);
  }

  function bindJoystick() {
    el.joystick.addEventListener('pointerdown', joyStart);
    el.joystick.addEventListener('pointermove', joyDrag);
    el.joystick.addEventListener('pointerup', joyEnd);
    el.joystick.addEventListener('pointercancel', joyEnd);
    el.joystick.addEventListener('lostpointercapture', joyEnd);
    el.joystick.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }

  /* ==================================================================== *
   * 键盘控制（无手机时的桌面浏览器）
   * ==================================================================== */

  function renderKeys() {
    if (!el.keypad) return;
    Object.keys(state.keys).forEach(function (k) {
      const node = el.keypad.querySelector('[data-key="' + k + '"]');
      if (node) {
        node.classList.toggle('down', !!state.keys[k]);
        node.setAttribute('aria-pressed', state.keys[k] ? 'true' : 'false');
      }
    });
  }

  function releaseAllKeys(send) {
    let changed = false;
    Object.keys(state.keys).forEach(function (k) {
      if (state.keys[k]) {
        state.keys[k] = false;
        changed = true;
      }
    });
    if (changed) {
      renderKeys();
      if (send) sendInput(true);
    }
    return changed;
  }

  /* ==================================================================== *
   * 体感：权限、采样、校准
   * ==================================================================== */

  const tilt = {
    status: 'off', // off | requesting | waiting | active | denied | unavailable | error
    want: false,
    mapper: Core.createTiltMapper(),
    listening: false,
    samples: 0,
    last: null,
    lastAt: 0,
    watchTimer: null
  };

  function readAngle() {
    return Core.readOrientationAngle(window);
  }

  function onOrientation(ev) {
    if (!tilt.want) return;
    const out = tilt.mapper.feed({ beta: ev.beta, gamma: ev.gamma, angle: readAngle() });
    if (!out) return;
    tilt.samples += 1;
    tilt.last = out;
    tilt.lastAt = performance.now();
    if (tilt.status === 'waiting') {
      if (tilt.watchTimer) { clearTimeout(tilt.watchTimer); tilt.watchTimer = null; }
      setTiltStatus('active');
      state.mode = 'tilt';
      applyModeUI();
      toast('体感已启用，当前姿态已设为中立位');
    }
  }

  function addOrientationListener() {
    if (tilt.listening) return;
    window.addEventListener('deviceorientation', onOrientation, { passive: true });
    tilt.listening = true;
  }

  function removeOrientationListener() {
    if (!tilt.listening) return;
    window.removeEventListener('deviceorientation', onOrientation);
    tilt.listening = false;
  }

  function failTilt(status, message) {
    tilt.want = false;
    if (tilt.watchTimer) { clearTimeout(tilt.watchTimer); tilt.watchTimer = null; }
    removeOrientationListener();
    tilt.mapper.reset();
    tilt.last = null;
    tilt.samples = 0;
    setTiltStatus(status);
    if (state.mode === 'tilt' || state.mode === 'idle') {
      state.mode = fallbackMode();
      if (state.started) applyModeUI();
    }
    if (message) toast(message, { kind: 'warn', ms: 2800 });
  }

  function disableTilt(message) {
    tilt.want = false;
    if (tilt.watchTimer) { clearTimeout(tilt.watchTimer); tilt.watchTimer = null; }
    removeOrientationListener();
    tilt.mapper.reset();
    tilt.last = null;
    tilt.samples = 0;
    setTiltStatus('off');
    if (state.mode === 'tilt') {
      state.mode = fallbackMode();
      applyModeUI();
    }
    if (message !== false) toast(message || '已关闭体感，切换为虚拟摇杆', { ms: 2000 });
  }

  /**
   * 启用体感。iOS 13+ 的 requestPermission() 必须在用户手势的同步调用栈内发起，
   * 因此本函数在第一个 await 之前就直接调用 DeviceOrientationEvent.requestPermission()。
   * 返回 Promise<boolean>：是否成功进入监听（最终是否 active 由首个有效样本或超时判定）。
   */
  async function enableTilt() {
    if (tilt.status === 'active' || tilt.status === 'waiting' || tilt.status === 'requesting') {
      return tilt.status === 'active';
    }
    tilt.want = true;
    if (typeof window.DeviceOrientationEvent === 'undefined') {
      failTilt('unavailable', '此浏览器不支持体感（无 DeviceOrientationEvent），已切换为虚拟摇杆');
      return false;
    }
    setTiltStatus('requesting');
    let permission = 'granted';
    try {
      if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
        permission = await window.DeviceOrientationEvent.requestPermission();
      }
    } catch (err) {
      console.warn('[tilt] requestPermission 失败', err);
      permission = 'error';
    }
    if (!tilt.want) { setTiltStatus('off'); return false; }
    if (permission !== 'granted') {
      if (permission === 'denied') failTilt('denied', '体感权限被拒绝，已切换为虚拟摇杆模式');
      else failTilt('error', '无法获取体感权限（需要 HTTPS 与用户点击），已切换为虚拟摇杆模式');
      return false;
    }
    tilt.samples = 0;
    tilt.last = null;
    tilt.mapper.reset();
    setTiltStatus('waiting');
    addOrientationListener();
    if (tilt.watchTimer) clearTimeout(tilt.watchTimer);
    tilt.watchTimer = setTimeout(function () {
      tilt.watchTimer = null;
      if (tilt.want && tilt.status === 'waiting' && tilt.samples === 0) {
        failTilt('unavailable', '未检测到传感器数据（设备无陀螺仪或浏览器限制），已切换为虚拟摇杆模式');
      }
    }, 1800);
    return true;
  }

  function calibrateNow(fromButton) {
    if (tilt.status === 'active' && tilt.last) {
      tilt.mapper.calibrate();
      // 立即把输出归零，避免传感器事件暂停时仍沿用旧姿态；后续样本到达后由映射器继续计算
      tilt.last = Object.assign({}, tilt.last, { steer: 0, throttle: 0, brake: 0, deltaX: 0, deltaY: 0 });
      sendInput(true);
      toast('已校准：当前姿态设为中立位');
      return true;
    }
    if (fromButton !== false) {
      toast(tilt.status === 'requesting' || tilt.status === 'waiting' ? '体感尚未就绪，请稍候' : '体感未启用，无法校准；可点击「启用体感」', { kind: 'warn' });
    }
    return false;
  }

  function scheduleRecalibrate(delay, why) {
    if (state.recalTimer) clearTimeout(state.recalTimer);
    state.recalTimer = setTimeout(function () {
      state.recalTimer = null;
      if (tilt.status === 'active' && tilt.want) {
        tilt.mapper.calibrate();
        if (why) toast(why, { ms: 1600 });
      }
    }, delay);
  }

  function onOrientationChange() {
    const angle = readAngle();
    if (state.lastAngle === angle) return;
    state.lastAngle = angle;
    if (tilt.want && (tilt.status === 'active' || tilt.status === 'waiting')) {
      scheduleRecalibrate(450, '屏幕方向变化，已重新校准');
    }
  }

  function bindOrientationEvents() {
    try {
      if (screen.orientation && typeof screen.orientation.addEventListener === 'function') {
        screen.orientation.addEventListener('change', onOrientationChange);
      }
    } catch (e) { /* ignore */ }
    window.addEventListener('orientationchange', function () {
      setTimeout(onOrientationChange, 60);
    });
    window.addEventListener('resize', function () {
      setTimeout(onOrientationChange, 60);
      updateLiveUI();
    });
  }

  /* ==================================================================== *
   * 全屏 / 方向锁定 / Wake Lock
   * ==================================================================== */

  function requestFullscreenSafe() {
    try {
      const de = document.documentElement;
      if (!document.fullscreenElement && de.requestFullscreen) {
        const p = de.requestFullscreen({ navigationUI: 'hide' });
        if (p && typeof p.catch === 'function') p.catch(function () { /* iOS Safari 不支持，忽略 */ });
      }
    } catch (e) { /* ignore */ }
  }

  function lockLandscapeSafe() {
    try {
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        const p = screen.orientation.lock('landscape');
        if (p && typeof p.catch === 'function') p.catch(function () { /* 需要全屏/用户手势，失败忽略 */ });
      }
    } catch (e) { /* ignore */ }
  }

  async function requestWakeLock() {
    if (!state.wakeEnabled) return;
    if (!('wakeLock' in navigator) || !navigator.wakeLock) {
      setWake('unsupported', '不支持');
      return;
    }
    if (state.wakeLock) return;
    if (document.visibilityState !== 'visible') return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (document.visibilityState !== 'visible') {
        try { sentinel.release(); } catch (e) { /* ignore */ }
        return;
      }
      state.wakeLock = sentinel;
      setWake('on', '开');
      sentinel.addEventListener('release', function () {
        if (state.wakeLock === sentinel) {
          state.wakeLock = null;
          if (document.visibilityState === 'visible') setWake('off', '关');
        }
      });
    } catch (err) {
      console.warn('[wakelock] 申请失败：' + (err && err.message));
      setWake('denied', '未授权');
    }
  }

  function releaseWakeLock() {
    const s = state.wakeLock;
    state.wakeLock = null;
    if (s) {
      try {
        const p = s.release();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      } catch (e) { /* ignore */ }
    }
    setWake('off', '关');
  }

  /* ==================================================================== *
   * 连接管理
   * ==================================================================== */

  function buildConnUrl() {
    return Core.buildWsUrl({
      pageProtocol: window.location.protocol,
      pageHost: window.location.host,
      hostname: window.location.hostname,
      code: state.code,
      wsParam: state.wsParam
    });
  }

  function isPaired() {
    return !!(state.conn && state.conn.state === 'paired');
  }

  function startConnection() {
    if (state.conn) {
      try { state.conn.stop(); } catch (e) { /* ignore */ }
      state.conn = null;
    }
    stopTicker();
    let url;
    try {
      url = buildConnUrl();
    } catch (err) {
      state.connState = 'invalid';
      setStatus('rejected', '地址无效');
      showRejected('连接地址无效：' + err.message);
      return;
    }
    state.wsUrl = url;
    hideOverlay('rejected');
    const conn = new ControllerConnection({
      url: url,
      onState: onConnState,
      onMessage: onServerMessage,
      onLatency: onLatency,
      log: function (t) { if (state.debug) console.log('[conn] ' + t); }
    });
    state.conn = conn;
    conn.start();
  }

  function onConnState(s, detail) {
    const d = detail || {};
    state.connState = s;
    state.connDetail = d;

    switch (s) {
      case 'idle': setStatus('idle', '未连接'); break;
      case 'connecting': setStatus('connecting', d.reconnect ? '重连中…' : '连接中…'); break;
      case 'pairing': setStatus('pairing', '配对中…'); break;
      case 'paired': setStatus('paired', '已连接'); break;
      case 'reconnecting': {
        const secs = Math.max(1, Math.round((d.delayMs || 0) / 1000));
        setStatus('reconnecting', '重连 ' + secs + 's');
        break;
      }
      case 'rejected': setStatus('rejected', '配对失败'); break;
      case 'stopped': setStatus('idle', '未连接'); break;
      default: setStatus('idle', s);
    }

    if (s === 'paired') {
      hideAllOverlays();
      startTicker();
      requestWakeLock();
      if (state.everPaired) toast('已重新连接');
      else toast('配对成功，开始控制');
      state.everPaired = true;
      sendInput(true); // 配对成功后立即上报当前状态
    } else {
      stopTicker();
      if (s === 'rejected') {
        showRejected(d.message || '配对失败');
      }
      if (s === 'stopped' || s === 'idle') {
        if (state.everPaired) setStatus('idle', '未连接');
      }
    }
    updateBanner();
    updateLiveUI();
  }

  function onServerMessage(msg) {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'paired') return;
    if (msg.type === 'error') {
      const text = typeof msg.message === 'string' && msg.message ? msg.message : '服务端返回错误';
      if (state.connState === 'rejected' || !state.everPaired) {
        showRejected(text);
      } else {
        flashBanner('服务端错误：' + text, 'bad', 3500);
        toast('服务端错误：' + text, { kind: 'bad', ms: 2200 });
      }
      return;
    }
    if (msg.type === 'event' || msg.type === 'ack' || msg.type === 'state') {
      if (state.debug) console.log('[server]', msg);
    }
  }

  function onLatency(rtt, snap) {
    state.rtt = rtt;
    state.latencySnap = snap;
    const shown = snap && snap.ema != null ? Math.round(snap.ema) : Math.round(rtt);
    el.rttText.textContent = String(shown);
    el.rttPill.dataset.quality = snap ? snap.quality : 'unknown';
    updateBanner();
  }

  function showRejected(message) {
    state.rejectedMessage = message || '配对失败';
    el.rejectedMsg.textContent = state.rejectedMessage;
    showOverlay('rejected');
  }

  /* ==================================================================== *
   * 输入合成与 30Hz 发送
   * ==================================================================== */

  function computeInput() {
    const dbg = state.debugInput;
    let base;
    if (dbg.active) {
      base = {
        steer: Core.clamp(dbg.steer + dbg.kbSteer, -1, 1),
        throttle: Core.clamp(dbg.throttle + dbg.kbThrottle, 0, 1),
        brake: Core.clamp(dbg.brake + dbg.kbBrake, 0, 1)
      };
    } else if (state.mode === 'tilt' && tilt.status === 'active' && tilt.last) {
      base = { steer: tilt.last.steer, throttle: tilt.last.throttle, brake: tilt.last.brake };
    } else if (state.mode === 'keyboard') {
      const k = state.keys;
      base = {
        steer: (k.right ? 1 : 0) - (k.left ? 1 : 0),
        throttle: k.up ? 1 : 0,
        brake: k.down ? 1 : 0
      };
    } else if (state.mode === 'joystick') {
      base = { steer: state.joy.steer, throttle: state.joy.throttle, brake: state.joy.brake };
    } else {
      base = { steer: 0, throttle: 0, brake: 0 };
    }
    return Core.composeInput({
      base: base,
      throttleButton: state.buttons.throttle || state.keys.up,
      brakeButton: state.buttons.brake || state.keys.down,
      airbrakeLeft: state.keys.airLeft,
      airbrakeRight: state.keys.airRight
    });
  }

  function recordSendTime(now) {
    const arr = state.sendTimes;
    arr.push(now);
    while (arr.length && now - arr[0] > 1000) arr.shift();
  }

  function sendInput(immediate) {
    const conn = state.conn;
    if (!conn || conn.state !== 'paired') return false;
    const seq = state.seq + 1;
    const msg = Core.buildInputMessage(seq, computeInput());
    const ok = conn.send(msg);
    if (!ok) return false;
    state.seq = seq;
    state.sendCount += 1;
    state.lastInput = msg;
    state.lastSentAt = performance.now();
    recordSendTime(state.lastSentAt);
    return true;
  }

  function startTicker() {
    if (state.ticker) return;
    const period = 1000 / (Number(CFG.inputHz) > 0 ? Number(CFG.inputHz) : 30);
    let next = performance.now() + period;
    const loop = function () {
      state.ticker = null;
      const conn = state.conn;
      if (!conn || conn.state !== 'paired') return;
      const now = performance.now();
      if (next < now - period) next = now; // 页面被节流后重整相位，不突发补发
      sendInput(false);
      next += period;
      const delay = Math.max(0, next - performance.now());
      state.ticker = setTimeout(loop, delay);
    };
    state.ticker = setTimeout(loop, period);
  }

  function stopTicker() {
    if (state.ticker) {
      clearTimeout(state.ticker);
      state.ticker = null;
    }
  }

  /* ==================================================================== *
   * 操作：暂停、重开、校准、体感开关
   * ==================================================================== */

  function updatePauseUI() {
    el.btnPause.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
    el.btnPause.textContent = state.paused ? '继续' : '暂停';
    el.btnPause.classList.toggle('on', state.paused);
    updateHint();
  }

  function togglePause(force) {
    state.paused = typeof force === 'boolean' ? force : !state.paused;
    updatePauseUI();
    // 暂停为显式白名单事件，主机据此冻结/恢复 HexGL；输入帧继续以 30Hz 上报操控状态。
    if (state.conn && state.conn.state === 'paired') state.conn.send(Core.buildPauseToggleEvent());
    sendInput(true);
    return state.paused;
  }

  function askRestart() {
    if (!isPaired()) {
      toast('尚未连接电脑端，无法重开', { kind: 'warn' });
      return false;
    }
    releaseAllKeys(true); // 打开确认框时松开仍按住的键盘按键，避免重开后角色继续前进/转向
    showOverlay('confirm');
    return true;
  }

  function doRestart() {
    hideOverlay('confirm');
    const conn = state.conn;
    if (!conn || conn.state !== 'paired') {
      toast('尚未连接电脑端，无法重开', { kind: 'warn' });
      return false;
    }
    state.paused = false;
    updatePauseUI();
    const ok = conn.send(Core.buildRestartEvent());
    if (ok) {
      toast('已发送重开指令');
      sendInput(true);
    } else {
      toast('发送失败，请检查连接', { kind: 'bad' });
    }
    return ok;
  }

  function onTiltButton() {
    if (tilt.status === 'active' || tilt.status === 'waiting' || tilt.status === 'requesting') {
      disableTilt();
      return;
    }
    enableTilt().then(function (ok) {
      if (!ok) return;
      if (tilt.status === 'waiting') toast('正在等待传感器数据…', { ms: 1400 });
    }).catch(function () {
      failTilt('error', '启用体感失败，已切换为虚拟摇杆模式');
    });
  }

  /* ==================================================================== *
   * 开始流程
   * ==================================================================== */

  function beginSession() {
    if (state.started) return;
    state.started = true;
    hideAllOverlays();
    applyModeUI();
    startConnection();
    requestWakeLock();
  }

  function onStartTilt() {
    if (state.starting) return;
    state.starting = true;
    requestFullscreenSafe();
    lockLandscapeSafe();
    state.mode = 'tilt';
    hideAllOverlays();
    applyModeUI();
    // 必须在点击手势的同步调用栈中发起权限请求（iOS 13+ 要求）
    const enabling = enableTilt();
    beginSession();
    enabling.then(function () {
      state.starting = false;
    }).catch(function () {
      state.starting = false;
      failTilt('error', '启用体感失败，已切换为虚拟摇杆模式');
    });
  }

  function onStartJoystick() {
    if (state.started) return;
    if (state.inputMode === 'keyboard') {
      // 桌面无手机：不进入全屏/横屏锁定，直接进入键盘控制
      state.mode = 'keyboard';
      if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
      beginSession();
      return;
    }
    requestFullscreenSafe();
    lockLandscapeSafe();
    state.mode = 'joystick';
    beginSession();
  }

  function autostartGo() {
    state.mode = fallbackMode();
    beginSession();
  }

  /* ==================================================================== *
   * 配对码输入
   * ==================================================================== */

  function applyCode(raw, fromOverlaySubmit) {
    const v = Core.validateCode(raw);
    if (!v.ok) {
      el.codeError.textContent = v.error;
      return false;
    }
    el.codeError.textContent = '';
    state.code = v.code;
    el.codeText.textContent = v.code;
    el.startCode.textContent = v.code;
    if (fromOverlaySubmit) {
      if (state.started) {
        // 已在运行中更换配对码：重建连接（内部会停止旧连接）
        hideAllOverlays();
        startConnection();
      } else {
        showOverlay('start');
      }
      return true;
    }
    // 页面初始化时调用
    if (state.autostart) {
      autostartGo();
    } else {
      showOverlay('start');
    }
    return true;
  }

  function submitCode() {
    const raw = el.codeInput.value;
    if (raw && /^\d{4}$/.test(raw)) {
      const ok = applyCode(raw, true);
      if (ok) el.codeInput.blur();
    } else {
      el.codeError.textContent = Core.validateCode(raw).error;
      el.codeInput.focus();
    }
  }

  /* ==================================================================== *
   * 桌面调试面板与键盘模拟（?debug=1）
   * ==================================================================== */

  function setDebugActive(on) {
    state.debugInput.active = !!on;
    el.dbgActive.checked = state.debugInput.active;
    updateHint();
  }

  function syncDebugSliders() {
    const d = state.debugInput;
    d.steer = Number(el.dbgSteer.value) || 0;
    d.throttle = Number(el.dbgThrottle.value) || 0;
    d.brake = Number(el.dbgBrake.value) || 0;
    el.dbgSteerOut.textContent = d.steer.toFixed(2);
    el.dbgThrottleOut.textContent = d.throttle.toFixed(2);
    el.dbgBrakeOut.textContent = d.brake.toFixed(2);
  }

  function setupDebug() {
    if (!state.debug) return;
    el.debugPanel.hidden = false;
    syncDebugSliders();
    [el.dbgSteer, el.dbgThrottle, el.dbgBrake].forEach(function (r) {
      r.addEventListener('input', function () {
        syncDebugSliders();
        if (!state.debugInput.active) setDebugActive(true);
      });
    });
    el.dbgActive.addEventListener('change', function () {
      setDebugActive(el.dbgActive.checked);
    });
  }

  function resetDebugKey(code) {
    const d = state.debugInput;
    switch (code) {
      case 'ArrowLeft': case 'KeyA': if (d.kbSteer < 0) d.kbSteer = 0; break;
      case 'ArrowRight': case 'KeyD': if (d.kbSteer > 0) d.kbSteer = 0; break;
      case 'ArrowUp': case 'KeyW': d.kbThrottle = 0; break;
      case 'ArrowDown': case 'KeyS': d.kbBrake = 0; break;
      default: break;
    }
  }

  function onKeyDown(e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
      if (t === el.codeInput && e.key === 'Enter') {
        submitCode();
      }
      return;
    }
    if (state.debug) {
      const d = state.debugInput;
      let handled = true;
      let analog = true;
      switch (e.code) {
        case 'ArrowLeft': case 'KeyA': d.kbSteer = -1; break;
        case 'ArrowRight': case 'KeyD': d.kbSteer = 1; break;
        case 'ArrowUp': case 'KeyW': d.kbThrottle = 1; break;
        case 'ArrowDown': case 'KeyS': d.kbBrake = 1; break;
        case 'KeyP': analog = false; if (!e.repeat) togglePause(); break;
        case 'KeyC': analog = false; if (!e.repeat) calibrateNow(true); break;
        case 'KeyR': analog = false; if (!e.repeat) askRestart(); break;
        case 'Escape': analog = false; hideOverlay('confirm'); break;
        default: handled = false;
      }
      if (!handled) return;
      e.preventDefault();
      if (analog && !d.active) setDebugActive(true);
      return;
    }
    if (state.inputMode !== 'keyboard') return;

    // ---------- 无手机时的键盘控制：W 推进 A 左转 S 刹车 D 右转 Q/E 空气制动 ----------
    if (e.code === 'Escape') {
      if (!el.overlayConfirm.hidden) {
        e.preventDefault();
        hideOverlay('confirm');
      }
      return;
    }
    if (!state.started) {
      // 开始说明页：Enter 直接开始（与点击「用键盘开始」等价）
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !el.overlayStart.hidden && !e.repeat) {
        e.preventDefault();
        onStartJoystick();
      }
      return;
    }
    if (!el.overlayConfirm.hidden) {
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) {
        e.preventDefault();
        doRestart();
      } else if (KEY_ACTIONS[e.code] || e.code === 'KeyP' || e.code === 'KeyR') {
        e.preventDefault(); // 确认框打开期间不产生驾驶输入
      }
      return;
    }
    if (e.code === 'KeyP') {
      e.preventDefault();
      if (!e.repeat) togglePause();
      return;
    }
    if (e.code === 'KeyR') {
      e.preventDefault();
      if (!e.repeat) askRestart();
      return;
    }
    const action = KEY_ACTIONS[e.code];
    if (!action) return;
    e.preventDefault();
    if (!state.keys[action]) {
      state.keys[action] = true;
      renderKeys();
      sendInput(true); // 按键变化立即发送，不等 33ms 节拍
    }
  }

  function onKeyUp(e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (state.debug) {
      const analog = ['ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD', 'ArrowUp', 'KeyW', 'ArrowDown', 'KeyS'].indexOf(e.code) >= 0;
      if (!analog) return;
      e.preventDefault();
      resetDebugKey(e.code);
      return;
    }
    if (state.inputMode !== 'keyboard') return;
    const action = KEY_ACTIONS[e.code];
    if (!action) return;
    if (state.keys[action]) {
      e.preventDefault();
      state.keys[action] = false;
      renderKeys();
      sendInput(true);
    } else if (state.started) {
      e.preventDefault(); // 避免焦点在按钮上时空格触发按钮点击
    }
  }

  /* ==================================================================== *
   * 周期性 UI 刷新（10Hz）
   * ==================================================================== */

  function sendRateHz() {
    const now = performance.now();
    while (state.sendTimes.length && now - state.sendTimes[0] > 1000) state.sendTimes.shift();
    return state.sendTimes.length;
  }

  function updateLiveUI() {
    if (state.flash) updateBanner();
    if (!state.debug) return;
    const li = state.lastInput;
    const parts = [
      'state=' + state.connState,
      'seq=' + state.seq,
      'tx=' + sendRateHz() + 'Hz',
      'rtt=' + (state.rtt == null ? '--' : Math.round(state.rtt) + 'ms'),
      'mode=' + state.mode,
      'tilt=' + tilt.status + (tilt.status === 'active' ? '#' + tilt.samples : '')
    ];
    if (li) {
      parts.push('out={s:' + li.steer.toFixed(2) + ',t:' + li.throttle.toFixed(2) + ',b:' + li.brake.toFixed(2) + ',a:' + li.airbrake.toFixed(2) + '}');
    }
    el.dbgStats.textContent = parts.join(' ');
  }

  /* ==================================================================== *
   * 事件绑定与初始化
   * ==================================================================== */

  function bindUI() {
    bindHoldButton(el.btnBrake, function (down) { state.buttons.brake = down; });
    bindHoldButton(el.btnThrottle, function (down) { state.buttons.throttle = down; });
    bindJoystick();

    el.btnTilt.addEventListener('click', onTiltButton);
    el.btnCalibrate.addEventListener('click', function () { calibrateNow(true); });
    el.btnPause.addEventListener('click', function () { togglePause(); });
    el.btnRestart.addEventListener('click', function () { askRestart(); });

    el.btnStartTilt.addEventListener('click', onStartTilt);
    el.btnStartJoystick.addEventListener('click', onStartJoystick);

    el.codeGo.addEventListener('click', submitCode);
    el.codeInput.addEventListener('input', function () {
      const digits = el.codeInput.value.replace(/\D/g, '').slice(0, 4);
      if (digits !== el.codeInput.value) el.codeInput.value = digits;
      el.codeError.textContent = '';
    });

    el.btnRetryPair.addEventListener('click', function () {
      hideOverlay('rejected');
      if (state.conn && (state.conn.state === 'rejected' || state.conn.state === 'stopped')) {
        setStatus('connecting', '连接中…');
        state.conn.retry();
      } else {
        startConnection();
      }
    });

    el.btnChangeCode.addEventListener('click', function () {
      if (state.conn) {
        try { state.conn.stop(); } catch (e) { /* ignore */ }
        state.conn = null;
      }
      stopTicker();
      state.everPaired = false;
      state.connState = 'idle';
      setStatus('idle', '未连接');
      el.codeInput.value = state.code || '';
      el.codeError.textContent = '';
      showOverlay('code');
      setTimeout(function () { try { el.codeInput.focus(); } catch (e) {} }, 60);
    });

    el.confirmCancel.addEventListener('click', function () { hideOverlay('confirm'); });
    el.confirmOk.addEventListener('click', function () { doRestart(); });

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    // 失焦（切换窗口 / Alt+Tab）时松开所有键盘按键，避免角色持续前进或转向
    window.addEventListener('blur', function () { releaseAllKeys(true); });

    // 阻止页面滚动、缩放、长按菜单、文字选择
    document.addEventListener('touchmove', function (e) {
      if (e.target && e.target.closest && e.target.closest('.card')) return; // 允许卡片内部滚动
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    document.addEventListener('selectstart', function (e) {
      if (e.target && e.target.tagName === 'INPUT') return;
      e.preventDefault();
    });
    document.addEventListener('dblclick', function (e) { e.preventDefault(); }, { passive: false });

    // 页面切后台 / 回前台
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        state.hiddenAt = performance.now();
        releaseAllKeys(true);
        releaseWakeLock();
      } else {
        requestWakeLock();
        if (state.conn && state.conn.state !== 'rejected' && state.conn.state !== 'stopped') {
          state.conn.resume();
        }
        if (tilt.status === 'active' && tilt.want) {
          scheduleRecalibrate(350, '已回到前台，已重新校准');
        }
        updateLiveUI();
      }
    });

    // 全屏后再次尝试锁定横屏
    document.addEventListener('fullscreenchange', function () {
      if (document.fullscreenElement) lockLandscapeSafe();
    });
  }

  function init() {
    state.lastAngle = readAngle();
    document.body.dataset.input = state.inputMode;
    if (state.inputMode === 'keyboard') {
      document.title = 'HexRush 极速光轨 · 键盘手柄（无手机）';
      if (el.startTitle) el.startTitle.textContent = '键盘操作说明';
      if (el.btnStartJoystick) el.btnStartJoystick.textContent = '用键盘开始（W / A / S / D + Q / E）';
    }
    bindUI();
    bindOrientationEvents();
    setupDebug();
    renderKeys();
    console.log('[controller] core ' + Core.VERSION + ' · protocol v' + Core.PROTOCOL_VERSION + ' · input=' + state.inputMode);

    setWake('off', '--');
    updatePauseUI();
    updateHint();

    const v = Core.validateCode(params.code);
    if (v.ok) {
      applyCode(v.code, false);
    } else {
      el.codeText.textContent = '----';
      if (!Core.normalizeCode(params.code)) {
        el.codeHint.textContent = '未找到配对码。请扫描电脑端二维码打开本页（链接中应带 code 参数），或手动输入 4 位配对码。';
        el.codeError.textContent = '';
      } else {
        el.codeHint.textContent = '链接中的配对码格式不正确，请重新输入 4 位数字配对码。';
        el.codeError.textContent = v.error;
        el.codeInput.value = Core.normalizeCode(params.code).replace(/\D/g, '').slice(0, 4);
      }
      showOverlay('code');
    }

    // 调试/自动化钩子（只读快照 + 驱动现有操作，不绕过正常逻辑）
    window.__controller = {
      version: Core.VERSION,
      getSnapshot: getSnapshot,
      enableTilt: enableTilt,
      disableTilt: disableTilt,
      calibrate: function () { return calibrateNow(false); },
      togglePause: togglePause,
      askRestart: askRestart,
      doRestart: doRestart,
      sendInput: sendInput,
      feedOrientation: function (beta, gamma, angle) {
        // 合成传感器事件（桌面无传感器时用于验证映射逻辑，真机不需要）
        const Ctor = window.DeviceOrientationEvent;
        if (typeof Ctor !== 'function') return false;
        let ev;
        try {
          ev = new Ctor('deviceorientation', { alpha: 0, beta: beta, gamma: gamma, absolute: false });
        } catch (err) {
          ev = new Event('deviceorientation');
          ev.beta = beta;
          ev.gamma = gamma;
        }
        window.dispatchEvent(ev);
        return true;
      }
    };
  }

  function getSnapshot() {
    const connStats = state.conn ? state.conn.getStats() : null;
    return {
      version: Core.VERSION,
      code: state.code,
      wsParam: state.wsParam,
      wsUrl: state.wsUrl,
      debug: state.debug,
      inputMode: state.inputMode,
      mode: state.mode,
      keys: { up: state.keys.up, left: state.keys.left, down: state.keys.down, right: state.keys.right, airLeft: state.keys.airLeft, airRight: state.keys.airRight },
      started: state.started,
      connState: state.connState,
      connDetail: state.connDetail,
      statusText: el.statusText.textContent,
      rtt: state.rtt,
      seq: state.seq,
      sendCount: state.sendCount,
      sendRateHz: sendRateHz(),
      paused: state.paused,
      buttons: { brake: state.buttons.brake, throttle: state.buttons.throttle },
      joy: { steer: state.joy.steer, throttle: state.joy.throttle, brake: state.joy.brake, x: state.joy.x, y: state.joy.y },
      debugInput: { active: state.debugInput.active, steer: state.debugInput.steer, throttle: state.debugInput.throttle, brake: state.debugInput.brake },
      tilt: {
        status: tilt.status,
        samples: tilt.samples,
        lastAt: tilt.lastAt,
        last: tilt.last ? { steer: tilt.last.steer, throttle: tilt.last.throttle, brake: tilt.last.brake, deltaX: tilt.last.deltaX, deltaY: tilt.last.deltaY, angle: tilt.last.angle } : null
      },
      angle: readAngle(),
      wakeText: el.wakeText.textContent,
      overlays: {
        start: !el.overlayStart.hidden,
        code: !el.overlayCode.hidden,
        rejected: !el.overlayRejected.hidden,
        confirm: !el.overlayConfirm.hidden
      },
      rejectedMessage: state.rejectedMessage,
      banner: el.banner.hidden ? '' : el.banner.textContent,
      lastInput: state.lastInput,
      lastInputAt: state.lastSentAt,
      connStats: connStats,
      serverError: state.flash ? state.flash.text : null
    };
  }

  setInterval(updateLiveUI, 100);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
