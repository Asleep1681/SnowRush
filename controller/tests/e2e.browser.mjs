// 真实浏览器端到端测试（无第三方依赖）：
//   启动 mock 网关 + 本机 Chrome/Edge 无头模式（CDP 协议驱动），
//   用真实触摸事件（Input.dispatchTouchEvent）与真实 WebSocket 验证手柄页全部交互与协议行为。
// 运行：在 controller 目录执行 `node tests/e2e.browser.mjs`
// 产物：tests/e2e/e2e-report.json、tests/e2e/screens/*.png
//
// 说明（如实记录，见 docs/controller-test.md）：
//   - 桌面 Chrome 无 DeviceOrientationEvent 硬件后端，体感链路用页面内 polyfill 构造函数 + 合成
//     deviceorientation 事件验证（映射、校准、方向变化、输出合成均为真实页面代码）；
//   - 屏幕方向通过 CDP Emulation.setDeviceMetricsOverride(screenOrientation) 真实改变 screen.orientation.angle；
//   - 切后台/回前台通过真实切换标签页（Page.bringToFront）触发 document.visibilityState 变化。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createMockServer } from '../tools/mock-ws-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENS_DIR = path.join(__dirname, 'e2e', 'screens');
const REPORT_PATH = path.join(__dirname, 'e2e', 'e2e-report.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------ 结果记录 ------------------------------ */

const checks = [];
function check(id, ok, detail) {
  checks.push({ id, ok: !!ok, detail: detail == null ? '' : String(detail) });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + id + (detail != null ? '  — ' + detail : ''));
  return !!ok;
}
function section(title) { console.log('\n── ' + title + ' ──'); }

/* ------------------------------ 环境准备 ------------------------------ */

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', () => resolve(this), { once: true });
      this.ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
      this.ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        } else if (msg.method) {
          const list = this.handlers.get(msg.method);
          if (list) list.slice().forEach((fn) => fn(msg.params));
        }
      });
    });
  }
  send(method, params) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

/* ------------------------------ 主流程 ------------------------------ */

const startedAt = new Date().toISOString();
const chromePath = findChrome();
const report = { startedAt, chromePath, chromeVersion: null, artifacts: [], checks, consoleIssues: [], error: null, finishedAt: null };

if (!chromePath) {
  console.error('未找到 Chrome/Edge 可执行文件，请设置环境变量 CHROME_PATH。E2E 浏览器测试未执行。');
  process.exit(2);
}

fs.mkdirSync(SCREENS_DIR, { recursive: true });
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snowline-e2e-'));
const debugPort = await freePort();

const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--mute-audio',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--remote-debugging-port=' + debugPort,
  '--remote-allow-origins=*',
  '--user-data-dir=' + tmpDir,
  '--window-size=844,390',
  'about:blank'
], { stdio: 'ignore' });

let mock = null;
let cdp = null;
let auxCdp = null;
const consoleIssues = [];
const interventions = [];

async function waitForDebugger() {
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (r.ok) return await r.json();
    } catch (e) { /* not ready */ }
    await sleep(100);
  }
  throw new Error('Chrome 调试端口未就绪');
}

async function evalJs(expression, opts = {}) {
  const params = { expression, returnByValue: true, awaitPromise: opts.awaitPromise !== false };
  if (opts.userGesture) params.userGesture = true;
  const r = await cdp.send('Runtime.evaluate', params);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'unknown exception';
    throw new Error('页面脚本异常: ' + text);
  }
  return r.result ? r.result.value : undefined;
}

async function waitFor(expr, timeoutMs = 5000, intervalMs = 40, label = '') {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const v = await evalJs(`Boolean(${expr}) ? (${expr}) : null`);
      if (v) return v;
    } catch (e) {
      lastErr = e; // 导航过程中执行上下文可能被销毁，重试
    }
    await sleep(intervalMs);
  }
  throw new Error('waitFor 超时 ' + (label || expr) + (lastErr ? '；最后错误: ' + lastErr.message : ''));
}

const snap = () => evalJs('window.__controller.getSnapshot()');
const stats = () => mock.snapshot();

async function setViewport(width, height, orientationType, angle) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 2, mobile: true,
    screenOrientation: { type: orientationType, angle }
  });
}

async function navigate(url, opts = {}) {
  await cdp.send('Page.navigate', { url });
  await sleep(120);
  await waitFor(`document.readyState === 'complete' && !!window.__controller`, 8000, 60, '页面加载 ' + url);
  if (opts.pair !== false) {
    await waitFor(`window.__controller.getSnapshot().connState === 'paired'`, 6000, 50, '等待配对 ' + url);
  }
}

async function screenshot(name) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(SCREENS_DIR, name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  report.artifacts.push(path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/'));
  return file;
}

/* ------------------------------ 触摸辅助 ------------------------------ */

let touchIdSeq = 100;
async function touch(type, points) {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id, radiusX: 8, radiusY: 8, force: 1 }))
  });
}
async function centerOf(selector) {
  return evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
}
async function tap(selector) {
  const p = await centerOf(selector);
  if (!p) throw new Error('未找到元素 ' + selector);
  const id = ++touchIdSeq;
  await touch('touchStart', [{ x: p.x, y: p.y, id }]);
  await sleep(35);
  await touch('touchEnd', []);
  await sleep(70);
}
async function hold(selector, holdMs) {
  const p = await centerOf(selector);
  const id = ++touchIdSeq;
  await touch('touchStart', [{ x: p.x, y: p.y, id }]);
  await sleep(holdMs);
  await touch('touchEnd', []);
  await sleep(60);
}
async function keyEvent(type, code, key, keyCode) {
  await cdp.send('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
}
async function pressKey(code, key, keyCode, holdMs = 120) {
  await keyEvent('rawKeyDown', code, key, keyCode);
  await sleep(holdMs);
  await keyEvent('keyUp', code, key, keyCode);
  await sleep(60);
}
async function setSlider(id, value) {
  await evalJs(`(() => { const s = document.getElementById(${JSON.stringify(id)}); s.value = ${JSON.stringify(String(value))}; s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
}
const TILT_POLYFILL = `(() => {
  if (typeof window.DeviceOrientationEvent === 'function' && window.__fakeDoe) return true;
  class FakeDeviceOrientationEvent extends Event {
    constructor(type, init) {
      super(type);
      init = init || {};
      this.alpha = init.alpha == null ? null : init.alpha;
      this.beta = init.beta == null ? null : init.beta;
      this.gamma = init.gamma == null ? null : init.gamma;
      this.absolute = !!init.absolute;
    }
  }
  window.__fakeDoe = true;
  try { Object.defineProperty(window, 'DeviceOrientationEvent', { value: FakeDeviceOrientationEvent, configurable: true, writable: true }); }
  catch (e) { window.DeviceOrientationEvent = FakeDeviceOrientationEvent; }
  return typeof window.DeviceOrientationEvent === 'function';
})()`;
async function feedOrientation(beta, gamma, count = 1) {
  return evalJs(`(() => { for (let i = 0; i < ${count}; i++) { window.dispatchEvent(new window.DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: ${beta}, gamma: ${gamma}, absolute: false })); } return true; })()`);
}

/* ------------------------------ 开始测试 ------------------------------ */

try {
  const version = await waitForDebugger();
  report.chromeVersion = version.Browser;

  mock = createMockServer({ port: 0, host: '127.0.0.1', quiet: true, codes: ['1234', '5678'], expiredCodes: ['9999'] });
  const base = await mock.listen();
  const pageBase = base.httpUrl + '/controller/';

  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
  cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  cdp.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    consoleIssues.push({ kind: 'exception', text: (d.exception && (d.exception.description || d.exception.value)) || d.text || 'exception' });
  });
  cdp.on('Log.entryAdded', (p) => {
    const e = p.entry || {};
    if (e.level !== 'error') return;
    if (e.source === 'intervention') { interventions.push({ text: e.text }); return; }
    consoleIssues.push({ kind: 'log.' + e.source, text: e.text + (e.url ? ' @ ' + e.url : '') });
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') consoleIssues.push({ kind: 'console.error', text: (p.args || []).map((a) => a.value || a.description || '').join(' ') });
  });

  await setViewport(844, 390, 'landscapePrimary', 90);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  /* ================================================================ *
   * S1 加载 + 自动开始（摇杆模式）+ 30Hz 发包
   * ================================================================ */
  section('S1 页面加载 / 自动配对 / 30Hz 发送');
  await navigate(pageBase + '?code=1234&ws=same&debug=1&autostart=1');
  let s = await snap();
  check('S1.1 配对成功并显示已连接', s.connState === 'paired' && s.statusText === '已连接', `state=${s.connState}, status=${s.statusText}`);
  check('S1.2 配对码与默认参数解析正确', s.code === '1234' && s.mode === 'joystick' && s.angle === 90, `code=${s.code}, mode=${s.mode}, screen.orientation.angle=${s.angle}`);
  check('S1.3 自动开始后无遮罩残留', !s.overlays.start && !s.overlays.code && !s.overlays.rejected && !s.overlays.confirm, JSON.stringify(s.overlays));
  check('S1.4 WS 地址按 ?ws=same 构造（同源同端口 /ws）', s.wsUrl === `ws://${new URL(base.httpUrl).host}/ws?role=controller&code=1234`, s.wsUrl);
  const guard = await evalJs(`(() => { const m = document.querySelector('meta[name=viewport]').content; const cs = getComputedStyle(document.body); const app = getComputedStyle(document.getElementById('app')); return { meta: m, overflow: cs.overflow, touchAction: app.touchAction, userSelect: cs.userSelect, tapHighlight: cs.webkitTapHighlightColor }; })()`);
  check('S1.4a 禁止滚动/缩放/选择的约束就位（viewport + CSS）', guard.meta.includes('user-scalable=no') && guard.meta.includes('viewport-fit=cover') && guard.overflow === 'hidden' && guard.touchAction === 'none' && guard.userSelect === 'none', JSON.stringify(guard));

  await waitFor(`window.__controller.getSnapshot().rtt !== null`, 1500, 15, '首个 RTT');
  const rttSnap = await snap();
  const rttShown = await evalJs(`document.getElementById('rttText').textContent`);
  const rttQuality = await evalJs(`document.getElementById('rttPill').dataset.quality`);
  check('S1.4b 配对后立即探测心跳并显示延迟（ms）', typeof rttSnap.rtt === 'number' && /^\d+$/.test(rttShown) && ['good', 'fair', 'poor'].includes(rttQuality), `rtt=${rttSnap.rtt}ms, 显示=${rttShown}ms, quality=${rttQuality}`);

  const t1 = Date.now();
  const s1a = await snap();
  await sleep(2000);
  const s1b = await snap();
  const dtSec = (Date.now() - t1) / 1000;
  const measuredHz = (s1b.seq - s1a.seq) / dtSec;
  let st = stats();
  check('S1.5 发送频率约 30Hz（页面统计）', measuredHz >= 27 && measuredHz <= 34, `${(s1b.seq - s1a.seq)} 条 / ${dtSec.toFixed(2)}s = ${measuredHz.toFixed(1)}Hz`);
  check('S1.6 服务端统计输入条数一致、seq 无缺口/回退', st.inputs === s1b.seq && st.seqGaps === 0 && st.seqRegress === 0 && st.lastSeq === s1b.seq, `server inputs=${st.inputs}, lastSeq=${st.lastSeq}, page seq=${s1b.seq}, gaps=${st.seqGaps}, regress=${st.seqRegress}`);
  check('S1.7 服务端测得频率约 30Hz', st.inputRateHz >= 24 && st.inputRateHz <= 36, `inputRateHz=${st.inputRateHz}, avgIntervalMs=${st.avgIntervalMs}`);
  check('S1.8 仅建立一条连接、一次配对', st.connections === 1 && st.pairedSessions === 1, `connections=${st.connections}, pairedSessions=${st.pairedSessions}`);
  await screenshot('01-joystick.png');

  /* ================================================================ */
  section('S2 跳跃按钮（真实触摸按住/松开、立即发送）');
  /* ================================================================ */
  const jumpRect = await centerOf('#btnJump');
  const seqBeforeJump = (await snap()).seq;
  const jid = ++touchIdSeq;
  const tJump = Date.now();
  await touch('touchStart', [{ x: jumpRect.x, y: jumpRect.y, id: jid }]);
  await waitFor('window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.jump === true', 400, 4, 'jump=true');
  const jumpLatency = Date.now() - tJump;
  let sj = await snap();
  check('S2.1 右键按住 → jump=true，且立即发送（不等待 33ms 节拍）', sj.lastInput.jump === true && jumpLatency <= 80, `耗时 ${jumpLatency}ms，seq ${seqBeforeJump}→${sj.seq}`);
  await sleep(150);
  await touch('touchEnd', []);
  await sleep(100);
  sj = await snap();
  check('S2.2 松开右键 → jump=false', sj.lastInput.jump === false && sj.buttons.jump === false, `jump=${sj.lastInput.jump}`);

  /* ================================================================ */
  section('S3 刹车按钮（摇杆模式下位于右下、按住 brake=1）');
  /* ================================================================ */
  const brakeRect = await centerOf('#btnBrake');
  check('S3.1 摇杆模式下刹车按钮位于屏幕右半侧（与跳跃按钮并排）', brakeRect.left > 844 / 2 && jumpRect.left > 844 / 2, `brake.left=${Math.round(brakeRect.left)}, jump.left=${Math.round(jumpRect.left)}`);
  const bid = ++touchIdSeq;
  await touch('touchStart', [{ x: brakeRect.x, y: brakeRect.y, id: bid }]);
  await sleep(130);
  let sb = await snap();
  check('S3.2 按住左大按钮 → brake=1，转向不受影响', sb.lastInput.brake === 1 && sb.lastInput.steer === 0 && sb.lastInput.tuck === 0, `brake=${sb.lastInput.brake}, steer=${sb.lastInput.steer}`);
  check('S3.3 按下态样式生效（.pressed）', await evalJs(`document.getElementById('btnBrake').classList.contains('pressed')`), '');
  await touch('touchEnd', []);
  await sleep(110);
  sb = await snap();
  check('S3.4 松开 → brake=0', sb.lastInput.brake === 0, `brake=${sb.lastInput.brake}`);

  /* ================================================================ */
  section('S4 虚拟摇杆：转向 / 上推加速 / 下拉刹车 / 多点触控（同时按住跳跃）');
  /* ================================================================ */
  const joyRect = await centerOf('#joyBase');
  const maxR = joyRect.width * 0.30;
  const p1 = { x: joyRect.x, y: joyRect.y, id: 1001 };
  await touch('touchStart', [p1]);
  await touch('touchMove', [{ x: joyRect.x + maxR, y: joyRect.y, id: 1001 }]);
  await sleep(140);
  let sd = await snap();
  check('S4.1 摇杆右推 → steer≈+1（右转）', sd.lastInput.steer >= 0.95 && sd.lastInput.tuck === 0 && sd.lastInput.brake === 0, `steer=${sd.lastInput.steer}, x=${sd.joy.x.toFixed(2)}`);
  const knobTransform = await evalJs(`document.getElementById('joyKnob').style.transform`);
  check('S4.2 摇杆帽随触摸位移', /translate3d\(\d+(\.\d+)?px/.test(knobTransform) && !/translate3d\(0px/.test(knobTransform), knobTransform);

  // 第二根手指按住跳跃：保持摇杆转向的同时 jump=true
  const jid2 = ++touchIdSeq;
  await touch('touchStart', [{ x: joyRect.x + maxR, y: joyRect.y, id: 1001 }, { x: jumpRect.x, y: jumpRect.y, id: jid2 }]);
  await sleep(170);
  sd = await snap();
  check('S4.3 多点触控：摇杆转向与跳跃按钮同时生效', sd.lastInput.jump === true && sd.lastInput.steer >= 0.95, `jump=${sd.lastInput.jump}, steer=${sd.lastInput.steer}, buttons=${JSON.stringify(sd.buttons)}`);
  await touch('touchEnd', []);
  await sleep(120);
  sd = await snap();
  check('S4.4 全部松开 → 回中（steer=0, jump=false）', sd.lastInput.steer === 0 && sd.lastInput.jump === false && sd.joy.x === 0, `steer=${sd.lastInput.steer}, jump=${sd.lastInput.jump}`);

  // 上推 → tuck
  const p2 = { x: joyRect.x, y: joyRect.y, id: 1002 };
  await touch('touchStart', [p2]);
  await touch('touchMove', [{ x: joyRect.x, y: joyRect.y - maxR, id: 1002 }]);
  await sleep(140);
  sd = await snap();
  check('S4.5 摇杆上推 → tuck≈1（前倾加速）', sd.lastInput.tuck >= 0.95 && sd.lastInput.brake === 0 && sd.lastInput.steer === 0, `tuck=${sd.lastInput.tuck}, y=${sd.joy.y.toFixed(2)}`);
  // 下拉 → brake
  await touch('touchMove', [{ x: joyRect.x, y: joyRect.y + maxR, id: 1002 }]);
  await sleep(140);
  sd = await snap();
  check('S4.6 摇杆下拉 → brake≈1（后仰刹车）', sd.lastInput.brake >= 0.95 && sd.lastInput.tuck === 0, `brake=${sd.lastInput.brake}, tuck=${sd.lastInput.tuck}`);
  // 死区内微动 → 0
  await touch('touchMove', [{ x: joyRect.x + 3, y: joyRect.y + 2, id: 1002 }]);
  await sleep(140);
  sd = await snap();
  check('S4.7 摇杆死区内 → 输出归零', sd.lastInput.steer === 0 && sd.lastInput.tuck === 0 && sd.lastInput.brake === 0, `steer=${sd.lastInput.steer}, tuck=${sd.lastInput.tuck}, brake=${sd.lastInput.brake}`);
  await touch('touchEnd', []);
  await sleep(100);
  const scrollState = await evalJs(`(() => ({ y: window.scrollY, top: document.documentElement.scrollTop, scale: window.visualViewport ? window.visualViewport.scale : 1, w: window.innerWidth, h: window.innerHeight }))()`);
  check('S4.8 一系列拖拽/多指操作后页面未滚动、未缩放', scrollState.y === 0 && scrollState.top === 0 && scrollState.scale === 1 && scrollState.w === 844 && scrollState.h === 390, JSON.stringify(scrollState));

  /* ================================================================ */
  section('S5 暂停按钮');
  /* ================================================================ */
  await tap('#btnPause');
  let sp = await snap();
  const pauseLabel1 = await evalJs(`document.getElementById('btnPause').textContent`);
  check('S5.1 点击暂停 → pause=true 立即上报、按钮变「继续」', sp.lastInput.pause === true && sp.paused === true && pauseLabel1 === '继续', `pause=${sp.lastInput.pause}, label=${pauseLabel1}`);
  check('S5.2 暂停提示写入底栏', sp.mode === 'joystick' && (await evalJs(`document.getElementById('hintBar').textContent`)).includes('已暂停'), await evalJs(`document.getElementById('hintBar').textContent`));
  await tap('#btnPause');
  sp = await snap();
  const pauseLabel2 = await evalJs(`document.getElementById('btnPause').textContent`);
  check('S5.3 再次点击 → pause=false、按钮恢复「暂停」', sp.lastInput.pause === false && sp.paused === false && pauseLabel2 === '暂停', `pause=${sp.lastInput.pause}, label=${pauseLabel2}`);

  /* ================================================================ */
  section('S6 重开（需二次确认）');
  /* ================================================================ */
  const restartsBefore = stats().restarts;
  await tap('#btnRestart');
  let sr = await snap();
  check('S6.1 点击重开 → 弹出确认框，未发送事件', sr.overlays.confirm === true && stats().restarts === restartsBefore, `confirm=${sr.overlays.confirm}, server restarts=${stats().restarts}`);
  await tap('#confirmCancel');
  await sleep(80);
  sr = await snap();
  check('S6.2 取消 → 关闭确认框且不发送 restart', sr.overlays.confirm === false && stats().restarts === restartsBefore, `confirm=${sr.overlays.confirm}, restarts=${stats().restarts}`);
  await tap('#btnRestart');
  await tap('#confirmOk');
  await sleep(150);
  sr = await snap();
  check('S6.3 确认 → 服务端收到 event:restart（恰好 1 次）', sr.overlays.confirm === false && stats().restarts === restartsBefore + 1 && stats().lastEvent && stats().lastEvent.event === 'restart', `restarts=${stats().restarts}, lastEvent=${JSON.stringify(stats().lastEvent)}`);

  /* ================================================================ */
  section('S7 桌面调试面板（滑块 + 键盘）');
  /* ================================================================ */
  check('S7.1 ?debug=1 时调试面板可见', await evalJs(`getComputedStyle(document.getElementById('debugPanel')).display !== 'none'`), '');
  await setSlider('dbgSteer', 0.6);
  await sleep(120);
  let sdbg = await snap();
  check('S7.2 拖动 steer 滑块 → 自动接管输入，steer=0.6', sdbg.debugInput.active === true && Math.abs(sdbg.lastInput.steer - 0.6) <= 0.01 && sdbg.lastInput.tuck === 0, `active=${sdbg.debugInput.active}, steer=${sdbg.lastInput.steer}`);
  check('S7.3 接管提示写入底栏', (await evalJs(`document.getElementById('hintBar').textContent`)).includes('调试输入接管中'), '');
  await keyEvent('rawKeyDown', 'ArrowLeft', 'ArrowLeft', 37);
  await sleep(130);
  let sk = await snap();
  check('S7.4 键盘 ← → steer 叠加为 -0.4', Math.abs(sk.lastInput.steer - (-0.4)) <= 0.01, `steer=${sk.lastInput.steer}`);
  await keyEvent('keyUp', 'ArrowLeft', 'ArrowLeft', 37);
  await sleep(130);
  sk = await snap();
  check('S7.5 松开 ← → 回到 0.6', Math.abs(sk.lastInput.steer - 0.6) <= 0.01, `steer=${sk.lastInput.steer}`);
  await keyEvent('rawKeyDown', 'Space', ' ', 32);
  await sleep(110);
  sk = await snap();
  check('S7.6 空格按住 → jump=true', sk.lastInput.jump === true, `jump=${sk.lastInput.jump}`);
  await keyEvent('keyUp', 'Space', ' ', 32);
  await sleep(110);
  sk = await snap();
  check('S7.7 松开空格 → jump=false', sk.lastInput.jump === false, `jump=${sk.lastInput.jump}`);
  await pressKey('KeyP', 'p', 80);
  sk = await snap();
  check('S7.8 键盘 P → 切换暂停', sk.paused === true, `paused=${sk.paused}`);
  await pressKey('KeyP', 'p', 80);
  // 取消接管 + 滑块归零
  await setSlider('dbgSteer', 0);
  await setSlider('dbgTuck', 0);
  await setSlider('dbgBrake', 0);
  await evalJs(`(() => { const c = document.getElementById('dbgActive'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(130);
  sk = await snap();
  check('S7.9 取消接管 → 恢复摇杆输入（静止为 0）', sk.debugInput.active === false && sk.lastInput.steer === 0 && sk.lastInput.jump === false, `active=${sk.debugInput.active}, steer=${sk.lastInput.steer}`);

  /* ================================================================ */
  section('S8 体感链路（polyfill 构造函数 + 合成 deviceorientation 事件；屏幕方向 90°）');
  /* ================================================================ */
  const polyOk = await evalJs(TILT_POLYFILL);
  check('S8.1 注入 DeviceOrientationEvent 测试替身', polyOk === true, '');
  const enableRes = await evalJs(`window.__controller.enableTilt()`, { userGesture: true });
  check('S8.2 enableTilt() 进入等待数据状态', enableRes === true && ['waiting', 'active'].includes((await snap()).tilt.status), `status=${(await snap()).tilt.status}`);
  await feedOrientation(0, 0, 3); // 平放中立位
  await sleep(100);
  let stl = await snap();
  check('S8.3 首个有效样本 → 自动校准、状态 active、切换为体感模式', stl.tilt.status === 'active' && stl.mode === 'tilt' && (await evalJs(`document.body.dataset.mode`)) === 'tilt', `status=${stl.tilt.status}, mode=${stl.mode}, tilt=${JSON.stringify(stl.tilt.last)}`);
  const brakePosTilt = await centerOf('#btnBrake');
  check('S8.4 体感模式下刹车按钮回到左下、摇杆隐藏', brakePosTilt.left < 844 / 2 && (await evalJs(`getComputedStyle(document.getElementById('joystick')).display`)) === 'none', `brake.left=${Math.round(brakePosTilt.left)}, joystick display=${await evalJs(`getComputedStyle(document.getElementById('joystick')).display`)}`);
  check('S8.5 中立位输出为 0', stl.lastInput.steer === 0 && stl.lastInput.tuck === 0 && stl.lastInput.brake === 0, JSON.stringify(stl.lastInput));

  // 右倾 30°（angle=90：β=+30 → 右侧压低 → 右转）
  await feedOrientation(30, 0, 80);
  await sleep(140);
  stl = await snap();
  check('S8.6 右倾 30° → steer≈+1（右转）', stl.lastInput.steer >= 0.99 && stl.lastInput.tuck === 0 && stl.lastInput.brake === 0, `steer=${stl.lastInput.steer}`);
  await feedOrientation(-30, 0, 80);
  await sleep(140);
  stl = await snap();
  check('S8.7 左倾 30° → steer≈-1（左转）', stl.lastInput.steer <= -0.99, `steer=${stl.lastInput.steer}`);
  await feedOrientation(0, 30, 100);
  await sleep(140);
  stl = await snap();
  check('S8.8 前倾 30° → tuck≈1、brake=0', stl.lastInput.tuck >= 0.99 && stl.lastInput.brake === 0 && stl.lastInput.steer === 0, `tuck=${stl.lastInput.tuck}, brake=${stl.lastInput.brake}, steer=${stl.lastInput.steer}`);
  await feedOrientation(0, -30, 100);
  await sleep(140);
  stl = await snap();
  check('S8.9 后仰 30° → brake≈1、tuck=0', stl.lastInput.brake >= 0.99 && stl.lastInput.tuck === 0, `brake=${stl.lastInput.brake}, tuck=${stl.lastInput.tuck}`);
  // 死区内小倾角
  await feedOrientation(0, 0, 60);
  await feedOrientation(0, 2, 40);
  await sleep(140);
  stl = await snap();
  check('S8.10 2° 微倾在死区内 → 输出 0', stl.lastInput.steer === 0 && stl.lastInput.tuck === 0 && stl.lastInput.brake === 0, JSON.stringify(stl.lastInput));
  // 中位倾角：线性区
  await feedOrientation(0, 0, 60);
  await feedOrientation(0, 15, 100);
  await sleep(140);
  const midTuck = (await snap()).lastInput.tuck;
  const midExpect = (Math.sin(15 * Math.PI / 180) - 0.08) / (0.36 - 0.08);
  check('S8.11 前倾 15° → 输出处于线性区（理论≈0.64）', Math.abs(midTuck - midExpect) <= 0.03, `tuck=${midTuck}，理论≈${midExpect.toFixed(3)}`);

  // 校准按钮：保持当前姿态（γ=15）点击校准 → 输出归零
  await tap('#btnCalibrate');
  await feedOrientation(0, 15, 8);
  await sleep(140);
  stl = await snap();
  check('S8.12 点击「校准」→ 当前姿态设为中立位，输出归零', stl.lastInput.tuck <= 0.01 && stl.lastInput.steer === 0, `tuck=${stl.lastInput.tuck}`);
  await feedOrientation(0, 38, 100);
  await sleep(140);
  stl = await snap();
  check('S8.13 相对新中立位再前倾 → tuck 重新增大（>0.5）', stl.lastInput.tuck > 0.5, `tuck=${stl.lastInput.tuck}`);

  // 体感模式下按住跳跃 + 刹车（按钮与体感叠加）
  await feedOrientation(20, 15, 100);
  await sleep(140);
  const sj2 = await snap();
  const jid3 = ++touchIdSeq;
  await touch('touchStart', [{ x: jumpRect.x, y: jumpRect.y, id: jid3 }]);
  await sleep(140);
  const sj3 = await snap();
  check('S8.14 体感转向 + 跳跃按钮叠加生效', sj2.lastInput.steer > 0.5 && sj3.lastInput.jump === true && sj3.lastInput.steer === sj2.lastInput.steer, `steer=${sj3.lastInput.steer}, jump=${sj3.lastInput.jump}`);
  await touch('touchEnd', []);
  await sleep(80);

  // 屏幕方向变化：90 → 270（真实改变 screen.orientation.angle），自动重新校准
  await feedOrientation(0, 0, 60); // 回到中立平放并稳定
  await tap('#btnCalibrate');
  await sleep(80);
  await feedOrientation(0, 0, 5);
  await setViewport(844, 390, 'landscapeSecondary', 270);
  await sleep(900); // 等待 orientationchange + 450ms 自动重新校准
  stl = await snap();
  check('S8.15 屏幕方向 90→270：screen.orientation.angle 更新且体感保持可用', stl.angle === 270 && stl.tilt.status === 'active', `angle=${stl.angle}, status=${stl.tilt.status}`);
  await feedOrientation(0, 0, 10);
  await feedOrientation(-30, 0, 100); // 270° 下 β=-30 → 屏幕右侧压低 → 右转
  await sleep(140);
  stl = await snap();
  check('S8.16 270° 横屏：β=-30 → steer≈+1（方向随屏幕旋转正确换算）', stl.lastInput.steer >= 0.99 && Math.abs(stl.lastInput.tuck) <= 0.01 && stl.lastInput.brake <= 0.01, `steer=${stl.lastInput.steer}, tuck=${stl.lastInput.tuck}, brake=${stl.lastInput.brake}`);
  await feedOrientation(30, 0, 100);
  await sleep(140);
  stl = await snap();
  check('S8.17 270° 横屏：β=+30 → steer≈-1', stl.lastInput.steer <= -0.99, `steer=${stl.lastInput.steer}`);

  // 恢复横屏 90 并切到便于截图的状态
  await setViewport(844, 390, 'landscapePrimary', 90);
  await sleep(800);
  await feedOrientation(0, 0, 60);
  await tap('#btnCalibrate');
  await feedOrientation(25, 8, 100);
  await sleep(160);
  await screenshot('02-tilt.png');

  /* ================================================================ */
  section('S9 断线自动重连（服务端强制断开）');
  /* ================================================================ */
  const stBeforeDrop = stats();
  const seqBeforeDrop = (await snap()).seq;
  mock.dropClients(1012, 'e2e-drop');
  const reconnectSeen = await waitFor(`(() => { const s = window.__controller.getSnapshot(); return s.connState === 'reconnecting' ? { st: s.connState, banner: s.banner, status: s.statusText, detail: s.connDetail } : null; })()`, 1500, 5, '进入重连状态');
  check('S9.1 断开后立即显示重连中状态与横幅', reconnectSeen.st === 'reconnecting' && reconnectSeen.banner.includes('正在重连') && /重连 \ds/.test(reconnectSeen.status), `status=${reconnectSeen.status}, banner=${reconnectSeen.banner}`);
  check('S9.2 退避延迟为 1000ms（首次）', reconnectSeen.detail && reconnectSeen.detail.delayMs === 1000, JSON.stringify(reconnectSeen.detail));
  const tDrop = reconnectSeen.detail ? reconnectSeen.detail.code : null;
  const rePairedAt = Date.now();
  await waitFor(`window.__controller.getSnapshot().connState === 'paired'`, 5000, 15, '自动重连并重新配对');
  const reconnectElapsed = Date.now() - rePairedAt;
  const afterRe = await snap();
  const stAfter = stats();
  check('S9.3 约 1 秒后自动重连成功并完成配对', afterRe.connState === 'paired' && stAfter.connections === stBeforeDrop.connections + 1 && stAfter.pairedSessions === stBeforeDrop.pairedSessions + 1, `connections ${stBeforeDrop.connections}→${stAfter.connections}, pairedSessions ${stBeforeDrop.pairedSessions}→${stAfter.pairedSessions}, 重连后 ${reconnectElapsed}ms 内恢复配对（closeCode=${tDrop}）`);
  check('S9.4 重连使用同一配对码', afterRe.code === '1234' && afterRe.wsUrl.includes('code=1234'), afterRe.wsUrl);
  await sleep(400);
  const afterRe2 = await snap();
  check('S9.5 重连后输入继续发送，seq 延续且服务端无缺口/回退', afterRe2.seq > seqBeforeDrop && afterRe2.lastInput != null && stats().seqGaps === 0 && stats().seqRegress === 0, `seq ${seqBeforeDrop}→${afterRe2.seq}, gaps=${stats().seqGaps}, regress=${stats().seqRegress}`);
  check('S9.6 重连后仍为体感模式且状态正常', afterRe2.mode === 'tilt' && afterRe2.tilt.status === 'active' && (await evalJs(`getComputedStyle(document.getElementById('overlayStart')).display`)) === 'none', `mode=${afterRe2.mode}, tilt=${afterRe2.tilt.status}`);

  /* ================================================================ */
  section('S10 切后台 → 回前台恢复（真实切换标签页）');
  /* ================================================================ */
  const seqBg0 = (await snap()).seq;
  const connsBg0 = stats().connections;
  const auxTarget = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
  auxCdp = new CDP(auxTarget.webSocketDebuggerUrl);
  await auxCdp.connect();
  await auxCdp.send('Page.enable');
  await auxCdp.send('Page.bringToFront');
  await sleep(700);
  const visHidden = await evalJs('document.visibilityState').catch(() => 'error');
  check('S10.1 切换到其他标签页后页面进入 hidden（真实后台）', visHidden === 'hidden', `visibilityState=${visHidden}`);
  await sleep(1300);
  const snapHidden = await snap();
  check('S10.2 后台期间连接保持（未误判离线/未重复连接）', snapHidden.connState === 'paired' && stats().connections === connsBg0, `state=${snapHidden.connState}, connections=${stats().connections}`);
  await cdp.send('Page.bringToFront');
  await sleep(900);
  const visVisible = await evalJs('document.visibilityState');
  const snapBack = await snap();
  const seqBg1 = snapBack.seq;
  await sleep(600);
  const snapBack2 = await snap();
  check('S10.3 回到前台后页面可见且连接保持', visVisible === 'visible' && snapBack.connState === 'paired', `visibilityState=${visVisible}, connState=${snapBack.connState}`);
  check('S10.4 回前台后输入恢复正常（seq 继续增长约 18 条/0.6s）', snapBack2.seq - seqBg1 >= 10, `seq ${seqBg0} → ${snapBack.seq} → ${snapBack2.seq}`);
  check('S10.5 回前台未产生重复连接', stats().connections === connsBg0, `connections=${stats().connections}`);
  if (auxCdp) { auxCdp.close(); auxCdp = null; }

  /* ================================================================ */
  section('S11 缺少配对码 → 手动输入 → 首次提示 → 启用体感不可用自动降级摇杆');
  /* ================================================================ */
  await navigate(pageBase + '?ws=same', { pair: false });
  let sc = await snap();
  check('S11.1 缺少 code → 显示配对码输入遮罩', sc.overlays.code === true && sc.started === false && sc.code === '', JSON.stringify(sc.overlays));
  const codeHint = await evalJs(`document.getElementById('codeHint').textContent`);
  check('S11.2 提示文案明确说明缺少配对码', codeHint.includes('未找到配对码'), codeHint);
  check('S11.3 未连接时顶部状态为未连接', sc.connState === 'idle' && sc.statusText === '未连接', `state=${sc.connState}, status=${sc.statusText}`);
  await evalJs(`(() => { const i = document.getElementById('codeInput'); i.value = '12'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await tap('#codeGo');
  const codeErr = await evalJs(`document.getElementById('codeError').textContent`);
  check('S11.4 输入 2 位 → 提示「配对码应为 4 位数字」', codeErr === '配对码应为 4 位数字' && (await snap()).overlays.code === true, `error=${codeErr}`);
  await evalJs(`(() => { const i = document.getElementById('codeInput'); i.value = '1234'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await tap('#codeGo');
  await sleep(120);
  sc = await snap();
  const startCode = await evalJs(`document.getElementById('startCode').textContent`);
  check('S11.5 输入有效配对码 → 进入首次操作提示', sc.overlays.code === false && sc.overlays.start === true && sc.code === '1234' && startCode === '1234', `overlays=${JSON.stringify(sc.overlays)}, code=${sc.code}`);
  check('S11.6 配对码显示在顶部状态栏', (await evalJs(`document.getElementById('codeText').textContent`)) === '1234', '');
  await screenshot('03-start.png');
  // 桌面无 DeviceOrientationEvent → 点击「启用体感并开始」应自动降级为虚拟摇杆并连接
  const tStartTilt = Date.now();
  await tap('#btnStartTilt');
  await waitFor(`window.__controller.getSnapshot().tilt.status === 'unavailable'`, 4000, 20, '体感不可用降级');
  const degradeElapsed = Date.now() - tStartTilt;
  const toastText = await evalJs(`document.getElementById('toast').textContent`);
  await sleep(150);
  sc = await snap();
  check('S11.7 体感不可用（无传感器数据超时）时自动降级为虚拟摇杆并提示', sc.mode === 'joystick' && sc.tilt.status === 'unavailable' && toastText.includes('未检测到传感器数据'), `mode=${sc.mode}, tilt=${sc.tilt.status}, toast=${toastText}, 降级耗时≈${degradeElapsed}ms`);
  check('S11.8 降级后摇杆可见、遮罩关闭、连接成功', (await evalJs(`getComputedStyle(document.getElementById('joystick')).display`)) === 'block' && !sc.overlays.start && sc.connState === 'paired' && sc.started === true, `joystick display=${await evalJs(`getComputedStyle(document.getElementById('joystick')).display`)}, state=${sc.connState}`);
  check('S11.9 首次提示关闭后立即可发送输入', sc.seq >= 1 && sc.lastInput != null, `seq=${sc.seq}`);
  check('S11.10 Wake Lock 状态如实显示（无头环境可能不支持）', ['不支持', '开', '未授权', '关', '--'].includes(sc.wakeText), `wakeText=${sc.wakeText}`);

  /* ================================================================ */
  section('S12 无效配对码：明确提示、不自动重连、可更换配对码恢复');
  /* ================================================================ */
  const rejBefore = stats().rejected;
  await navigate(pageBase + '?code=0000&ws=same&autostart=1', { pair: false });
  await waitFor(`window.__controller.getSnapshot().connState === 'rejected'`, 5000, 30, 'rejected 状态');
  let srj = await snap();
  check('S12.1 无效码 → rejected 状态与失败遮罩', srj.connState === 'rejected' && srj.overlays.rejected === true && srj.statusText === '配对失败', `state=${srj.connState}, status=${srj.statusText}`);
  check('S12.2 失败原因来自服务端 message', srj.rejectedMessage === '配对码无效或已过期', srj.rejectedMessage);
  check('S12.3 服务端拒绝计数 +1 且无成功配对', stats().rejected === rejBefore + 1 && stats().openConnections === 0, `rejected=${stats().rejected}, open=${stats().openConnections}`);
  const connsAtReject = stats().connections;
  await sleep(1700);
  check('S12.4 rejected 为终态：1.7 秒内不自动重连', stats().connections === connsAtReject && (await snap()).connState === 'rejected', `connections=${stats().connections}`);
  await tap('#btnChangeCode');
  await sleep(100);
  srj = await snap();
  check('S12.5 点击「更换配对码」→ 输入遮罩弹出', srj.overlays.code === true && srj.overlays.rejected === false, JSON.stringify(srj.overlays));
  await evalJs(`(() => { const i = document.getElementById('codeInput'); i.value = '1234'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await tap('#codeGo');
  await waitFor(`window.__controller.getSnapshot().connState === 'paired'`, 6000, 50, '更换配对码后重新配对');
  srj = await snap();
  check('S12.6 更换为有效码后重新配对成功，无遮罩', srj.connState === 'paired' && !srj.overlays.code && !srj.overlays.rejected && srj.code === '1234', `state=${srj.connState}, overlays=${JSON.stringify(srj.overlays)}`);

  /* ================================================================ */
  section('S13 过期配对码：明确提示');
  /* ================================================================ */
  await navigate(pageBase + '?code=9999&ws=same&autostart=1', { pair: false });
  await waitFor(`window.__controller.getSnapshot().connState === 'rejected'`, 5000, 30, '过期 rejected');
  const sexp = await snap();
  check('S13.1 过期码 → 显示过期提示', sexp.overlays.rejected === true && sexp.rejectedMessage.includes('过期'), sexp.rejectedMessage);

  /* ================================================================ */
  section('S14 竖屏旋转提示 / 横屏恢复');
  /* ================================================================ */
  await setViewport(390, 844, 'portraitPrimary', 0);
  await sleep(350);
  const rotateDisplay = await evalJs(`getComputedStyle(document.getElementById('rotateOverlay')).display`);
  check('S14.1 竖屏 → 旋转提示遮罩显示', rotateDisplay === 'flex', `display=${rotateDisplay}`);
  await screenshot('04-portrait.png');
  await setViewport(844, 390, 'landscapePrimary', 90);
  await sleep(350);
  const rotateDisplay2 = await evalJs(`getComputedStyle(document.getElementById('rotateOverlay')).display`);
  check('S14.2 横屏 → 旋转提示消失', rotateDisplay2 === 'none', `display=${rotateDisplay2}`);

  /* ================================================================ */
  section('S15 iOS 风格权限拒绝（requestPermission 返回 denied）→ 降级虚拟摇杆');
  /* ================================================================ */
  await navigate(pageBase + '?code=1234&ws=same', { pair: false });
  const deniedPoly = await evalJs(`(() => {
    class FakeDOE extends Event { constructor(type, init) { super(type); init = init || {}; this.alpha = null; this.beta = init.beta == null ? null : init.beta; this.gamma = init.gamma == null ? null : init.gamma; this.absolute = false; } }
    FakeDOE.requestPermission = function () { window.__permCalls = (window.__permCalls || 0) + 1; return Promise.resolve('denied'); };
    try { Object.defineProperty(window, 'DeviceOrientationEvent', { value: FakeDOE, configurable: true, writable: true }); } catch (e) { window.DeviceOrientationEvent = FakeDOE; }
    return typeof window.DeviceOrientationEvent.requestPermission === 'function';
  })()`);
  check('S15.1 注入 iOS 风格 requestPermission 测试替身（返回 denied）', deniedPoly === true, '');
  let sden = await snap();
  check('S15.2 无 autostart 时显示首次操作提示', sden.overlays.start === true && sden.overlays.code === false, JSON.stringify(sden.overlays));
  await tap('#btnStartTilt');
  await waitFor(`window.__controller.getSnapshot().tilt.status === 'denied'`, 3000, 20, '权限被拒绝');
  const permToast = await evalJs(`document.getElementById('toast').textContent`);
  const permToastKind = await evalJs(`document.getElementById('toast').dataset.kind`);
  const permCalls = await evalJs(`window.__permCalls || 0`);
  await waitFor(`window.__controller.getSnapshot().connState === 'paired'`, 6000, 40, 'S15 配对');
  await sleep(200);
  sden = await snap();
  check('S15.3 点击「启用体感并开始」→ 请求体感权限并识别为 denied', permCalls === 1 && sden.tilt.status === 'denied', `requestPermission 调用 ${permCalls} 次, tilt=${sden.tilt.status}`);
  check('S15.4 权限被拒绝 → 自动降级虚拟摇杆并给出提示（warn 提示不被「配对成功」瞬间覆盖）', sden.mode === 'joystick' && permToast.includes('体感权限被拒绝') && permToastKind === 'warn' && (await evalJs(`getComputedStyle(document.getElementById('joystick')).display`)) === 'block', `mode=${sden.mode}, toast.kind=${permToastKind}, toast=${permToast}`);
  check('S15.5 降级后仍正常配对并开始发送输入', sden.connState === 'paired' && sden.seq >= 1 && sden.overlays.start === false, `state=${sden.connState}, seq=${sden.seq}`);

  /* ================================================================ */
  section('S16 电脑端演示看板 /demo：手机输入（跳跃/刹车/摇杆/体感/重开）在电脑浏览器实时显示');
  /* ================================================================ */
  const demoTarget = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
  auxCdp = new CDP(demoTarget.webSocketDebuggerUrl);
  await auxCdp.connect();
  await auxCdp.send('Page.enable');
  await auxCdp.send('Runtime.enable');
  await auxCdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 880, deviceScaleFactor: 1, mobile: false });
  const evalAux = async (expression) => {
    const r = await auxCdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'unknown';
      throw new Error('看板脚本异常: ' + text);
    }
    return r.result ? r.result.value : undefined;
  };
  const waitAux = async (expr, timeoutMs = 4000, label = '') => {
    const end = Date.now() + timeoutMs;
    let lastErr = null;
    while (Date.now() < end) {
      try {
        const v = await evalAux(`Boolean(${expr}) ? (${expr}) : null`);
        if (v) return v;
      } catch (e) { lastErr = e; }
      await sleep(50);
    }
    throw new Error('看板 waitAux 超时：' + (label || expr) + (lastErr ? '；最后错误: ' + lastErr.message : ''));
  };
  const readDemo = () => evalAux(`(() => {
    const t = (id) => document.getElementById(id).textContent;
    return {
      conn: t('connText'), online: document.body.dataset.online, link: document.body.dataset.link, stale: document.body.dataset.stale,
      inputs: Number(t('dInputs')), rate: Number(t('dRate')), seq: t('dSeq'), age: Number(t('dAge')), restarts: Number(t('dRestarts')),
      steerVal: t('dSteerVal'), steerDir: t('dSteerDir'), steerDirClass: document.getElementById('dSteerDir').className,
      steerMarker: document.getElementById('dSteerMarker').style.left, steerFillLeft: document.getElementById('dSteerFill').style.left, steerFillWidth: document.getElementById('dSteerFill').style.width,
      tuckVal: t('dTuckVal'), tuckPct: t('dTuckPct'), tuckFill: document.getElementById('dTuckFill').style.width,
      brakeVal: t('dBrakeVal'), brakePct: t('dBrakePct'), brakeState: t('dBrakeState'), brakeOn: document.getElementById('panelBrake').classList.contains('on'), brakeFill: document.getElementById('dBrakeFill').style.width,
      jumpState: t('dJumpState'), jumpOn: document.getElementById('panelJump').classList.contains('on'), jumpCount: Number(t('dJumpCount')),
      pauseState: t('dPauseState'), raw: t('dRaw'),
      log: Array.from(document.querySelectorAll('#dLog li')).map((li) => li.textContent),
      chartW: document.getElementById('chart').width, chartH: document.getElementById('chart').height
    };
  })()`);
  const shotAux = async (name) => {
    const r = await auxCdp.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(SCREENS_DIR, name);
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    report.artifacts.push(path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/'));
    return file;
  };

  await auxCdp.send('Page.navigate', { url: base.httpUrl + '/demo' });
  await waitAux(`window.__demoReady === true && document.body.dataset.link === '1' && Number(document.getElementById('dInputs').textContent) > 0`, 6000, '看板加载');
  await cdp.send('Page.bringToFront');
  let dj = await readDemo();
  check('S16.1 电脑端 /demo 看板加载，识别到在线手柄与已收到的输入', dj.online === '1' && dj.link === '1' && dj.inputs > 0 && dj.chartW > 0 && dj.conn.includes('手柄已连接'), `online=${dj.online}, link=${dj.link}, inputs=${dj.inputs}, conn=${dj.conn}`);

  // 手机页（S15 降级后的摇杆模式）按住跳跃 + 摇杆右推
  const jb16 = await centerOf('#joyBase');
  const maxR16 = jb16.width * 0.30;
  const jump16 = await centerOf('#btnJump');
  const pid16 = ++touchIdSeq;
  const jid16 = ++touchIdSeq;
  await touch('touchStart', [{ x: jb16.x, y: jb16.y, id: pid16 }]);
  await touch('touchMove', [{ x: jb16.x + maxR16, y: jb16.y, id: pid16 }]);
  await sleep(90);
  await touch('touchStart', [{ x: jb16.x + maxR16, y: jb16.y, id: pid16 }, { x: jump16.x, y: jump16.y, id: jid16 }]);
  await sleep(280);
  await waitAux(`document.getElementById('panelJump').classList.contains('on') && Number(document.getElementById('dSteerVal').textContent) >= 0.9`, 2500, '看板显示跳跃+右转');
  await auxCdp.send('Page.bringToFront');
  await sleep(160);
  dj = await readDemo();
  await shotAux('05-demo-jump-steer.png');
  check('S16.2 跳跃+右推到达电脑看板：跳跃灯亮、方向显示「右转 →」且 steer≈+1', dj.jumpOn === true && dj.jumpState === '跳跃中' && dj.steerDir.includes('右转') && Number(dj.steerVal) >= 0.9 && dj.steerDirClass.includes('right'), `jump=${dj.jumpState}(${dj.jumpOn}), steer=${dj.steerVal} ${dj.steerDir}, marker=${dj.steerMarker}`);
  check('S16.3 看板原始 JSON 与数值一致（jump=true、steer≈+1、tuck=0、brake=0、非陈旧）', /"jump": true/.test(dj.raw) && /"type": "input"/.test(dj.raw) && dj.tuckVal === '0.00' && dj.brakeOn === false && dj.stale === '0', dj.raw.replace(/\n/g, ' ').slice(0, 150));
  check('S16.4 变化事件被记录：跳跃按下、方向切到右转、近 15 秒起跳计数 ≥1', dj.log.some((t) => t.includes('跳跃：按下')) && dj.log.some((t) => t.includes('右转')) && dj.jumpCount >= 1, `log=${JSON.stringify(dj.log.slice(0, 4))}, jumpCount=${dj.jumpCount}`);

  // 松开，改测按住刹车按钮
  await cdp.send('Page.bringToFront');
  await touch('touchEnd', []);
  await sleep(120);
  const brake16 = await centerOf('#btnBrake');
  const bid16 = ++touchIdSeq;
  await touch('touchStart', [{ x: brake16.x, y: brake16.y, id: bid16 }]);
  await sleep(280);
  await waitAux(`document.getElementById('panelBrake').classList.contains('on') && document.getElementById('dBrakeState').textContent === '刹车中' && document.getElementById('panelJump').classList.contains('on') === false`, 2500, '看板显示刹车');
  await auxCdp.send('Page.bringToFront');
  await sleep(160);
  let db = await readDemo();
  await shotAux('06-demo-brake.png');
  check('S16.5 按住刹车到达电脑看板：刹车亮起「刹车中」、brake=1.00、填充 100%，跳跃已松开', db.brakeOn === true && db.brakeState === '刹车中' && Number(db.brakeVal) >= 0.99 && db.brakeFill === '100%' && db.jumpOn === false && db.jumpState === '未跳跃', `brake=${db.brakeVal} ${db.brakeState}(${db.brakeOn}), fill=${db.brakeFill}, jump=${db.jumpState}`);
  check('S16.6 事件记录包含「跳跃：松开」「刹车：踩下」，频率显示约 30Hz', db.log.some((t) => t.includes('刹车：踩下')) && db.log.some((t) => t.includes('跳跃：松开')) && db.rate >= 20 && db.rate <= 40, `rate=${db.rate}Hz, age=${db.age}ms, log=${JSON.stringify(db.log.slice(0, 4))}`);

  // 体感 → 方向：新建手柄页，注入传感器替身，右倾 30° 再左倾 30°
  await cdp.send('Page.bringToFront');
  await touch('touchEnd', []);
  await navigate(pageBase + '?code=1234&ws=same&autostart=1');
  const poly16 = await evalJs(TILT_POLYFILL);
  const en16 = await evalJs(`window.__controller.enableTilt()`, { userGesture: true });
  await feedOrientation(0, 0, 3);
  await sleep(140);
  await feedOrientation(30, 0, 80);
  await sleep(240);
  const st16 = await snap();
  await waitAux(`document.getElementById('dSteerDir').textContent.includes('右转') && Number(document.getElementById('dSteerVal').textContent) >= 0.9`, 2500, '看板显示体感右转');
  await auxCdp.send('Page.bringToFront');
  await sleep(160);
  let dt = await readDemo();
  check('S16.7 体感右倾 30°：手机页 steer≈+1，看板同步显示「右转 →」与正值、标记移到最右', poly16 === true && en16 === true && st16.mode === 'tilt' && dt.steerDir.includes('右转') && Number(dt.steerVal) >= 0.9 && dt.steerDirClass.includes('right') && parseFloat(dt.steerMarker) >= 90, `mode=${st16.mode}, phoneSteer=${st16.lastInput.steer}, 看板 steer=${dt.steerVal} ${dt.steerDir}, marker=${dt.steerMarker}`);

  await cdp.send('Page.bringToFront');
  await feedOrientation(-30, 0, 90);
  await sleep(260);
  const st16b = await snap();
  await waitAux(`document.getElementById('dSteerDir').textContent.includes('左转') && Number(document.getElementById('dSteerVal').textContent) <= -0.9`, 2500, '看板显示体感左转');
  await auxCdp.send('Page.bringToFront');
  await sleep(160);
  dt = await readDemo();
  check('S16.8 体感左倾 30°：看板同步显示「← 左转」、负值 steer、标记移到最左，事件记录含左转', st16b.lastInput.steer <= -0.99 && dt.steerDir.includes('左转') && Number(dt.steerVal) <= -0.9 && dt.steerDirClass.includes('left') && parseFloat(dt.steerMarker) <= 10 && dt.log.some((t) => t.includes('左转')), `phoneSteer=${st16b.lastInput.steer}, 看板 steer=${dt.steerVal} ${dt.steerDir}, marker=${dt.steerMarker}, log=${JSON.stringify(dt.log.slice(0, 3))}`);

  // 重开按钮 → 二次确认 → 看板收到 event: restart
  await cdp.send('Page.bringToFront');
  await tap('#btnRestart');
  await sleep(120);
  await tap('#confirmOk');
  await sleep(260);
  const s16r = await snap();
  await waitAux(`Number(document.getElementById('dRestarts').textContent) >= 1 && Array.from(document.querySelectorAll('#dLog li')).some((li) => li.textContent.includes('重开'))`, 2500, '看板显示重开事件');
  await auxCdp.send('Page.bringToFront');
  await sleep(160);
  dt = await readDemo();
  await shotAux('07-demo-tilt-left-restart.png');
  check('S16.9 点「重开」并确认：电脑看板收到 event: restart（计数 +1 且写入事件记录）', s16r.connState === 'paired' && dt.restarts >= 1 && dt.log.some((t) => t.includes('重开：电脑收到 event: restart')) && dt.link === '1' && dt.online === '1', `restarts=${dt.restarts}, log=${JSON.stringify(dt.log.slice(0, 3))}`);

  /* ================================================================ */
  section('S17 无手机桌面端：键盘控制（W 前进 / A 左转 / S 刹车 / D 右转 / 空格 跳跃）');
  /* ================================================================ */
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 680, deviceScaleFactor: 1, mobile: false });
  await navigate(pageBase + '?code=1234&ws=same', { pair: false });
  const deskStart = await evalJs(`(() => {
    const disp = (sel) => getComputedStyle(document.querySelector(sel)).display;
    return {
      maxTouchPoints: navigator.maxTouchPoints,
      input: document.body.dataset.input,
      title: document.title,
      startTitle: document.getElementById('startTitle').textContent,
      startBtn: document.getElementById('btnStartJoystick').textContent,
      startShown: !document.getElementById('overlayStart').hidden,
      guideTouch: disp('.guide-touch'),
      guideKb: disp('.guide-keyboard'),
      btnTilt: disp('#btnTilt'), btnCalibrate: disp('#btnCalibrate'), tiltPill: disp('#tiltPill')
    };
  })()`);
  let skd = await snap();
  check('S17.1 桌面浏览器（无触摸）自动识别为键盘模式：开始页改为键盘说明，隐藏体感入口', skd.inputMode === 'keyboard' && deskStart.input === 'keyboard' && deskStart.maxTouchPoints === 0 && deskStart.startShown && deskStart.title.includes('键盘') && deskStart.startTitle.includes('键盘') && deskStart.startBtn.includes('键盘') && deskStart.guideTouch === 'none' && deskStart.guideKb === 'block' && deskStart.btnTilt === 'none' && deskStart.btnCalibrate === 'none' && deskStart.tiltPill === 'none', `touchPoints=${deskStart.maxTouchPoints}, input=${deskStart.input}, btn=${deskStart.startBtn}, guideTouch=${deskStart.guideTouch}, guideKb=${deskStart.guideKb}, tilt=${deskStart.btnTilt}/${deskStart.btnCalibrate}/${deskStart.tiltPill}`);

  await evalJs(`document.getElementById('btnStartJoystick').click()`);
  await waitFor(`window.__controller.getSnapshot().connState === 'paired'`, 6000, 50, 'S17 键盘开始配对');
  await sleep(120);
  skd = await snap();
  const kbUI = await evalJs(`(() => { const disp = (id) => getComputedStyle(document.getElementById(id)).display; return { joy: disp('joystick'), brake: disp('btnBrake'), jump: disp('btnJump'), pad: disp('keypad'), hint: document.getElementById('hintBar').textContent }; })()`);
  check('S17.2 点击「用键盘开始」→ 配对并进入 keyboard 模式：隐藏摇杆/点击大按钮，显示键盘面板', skd.started === true && skd.mode === 'keyboard' && skd.connState === 'paired' && kbUI.joy === 'none' && kbUI.brake === 'none' && kbUI.jump === 'none' && kbUI.pad === 'flex' && kbUI.hint.includes('W 前进') && kbUI.hint.includes('空格 跳跃'), `mode=${skd.mode}, conn=${skd.connState}, joy=${kbUI.joy}, brake=${kbUI.brake}, jump=${kbUI.jump}, keypad=${kbUI.pad}, hint=${kbUI.hint}`);

  const keyHold = (code, key, keyCode) => keyEvent('rawKeyDown', code, key, keyCode);
  const keyRelease = (code, key, keyCode) => keyEvent('keyUp', code, key, keyCode);

  const seqW0 = (await snap()).seq;
  const tW = Date.now();
  await keyHold('KeyW', 'w', 87);
  await waitFor(`window.__controller.getSnapshot().keys.up === true && window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.tuck === 1`, 400, 4, 'S17 W 前进');
  const wLatency = Date.now() - tW;
  let skb = await snap();
  const wLit = await evalJs(`document.querySelector('#keypad [data-key="up"]').classList.contains('down')`);
  check('S17.3 按住 W → 前进 tuck=1，键帽亮起并立即发送（不等 30Hz 节拍）', skb.lastInput.tuck === 1 && skb.lastInput.steer === 0 && skb.lastInput.brake === 0 && skb.keys.up === true && wLatency <= 80 && skb.seq > seqW0 && wLit === true, `tuck=${skb.lastInput.tuck}, steer=${skb.lastInput.steer}, 耗时 ${wLatency}ms, seq ${seqW0}→${skb.seq}, 键帽=${wLit}`);

  await keyHold('KeyA', 'a', 65);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.steer === -1 && window.__controller.getSnapshot().lastInput.tuck === 1`, 400, 4, 'S17 A 左转');
  skb = await snap();
  const aLit = await evalJs(`document.querySelector('#keypad [data-key="left"]').classList.contains('down') && document.querySelector('#keypad [data-key="up"]').classList.contains('down')`);
  await screenshot('08-keyboard.png');
  check('S17.4 按住 A（同时按住 W）→ 左转 steer=-1、tuck=1，A/W 键帽同时亮', skb.lastInput.steer === -1 && skb.lastInput.tuck === 1 && skb.keys.left === true && skb.keys.up === true && aLit === true, `steer=${skb.lastInput.steer}, tuck=${skb.lastInput.tuck}, keys=${JSON.stringify(skb.keys)}, 亮=${aLit}`);

  await keyRelease('KeyA', 'a', 65);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.steer === 0 && window.__controller.getSnapshot().lastInput.tuck === 1`, 400, 4, 'S17 松开 A');
  skb = await snap();
  const aOff = await evalJs(`!document.querySelector('#keypad [data-key="left"]').classList.contains('down')`);
  check('S17.5 松开 A → 方向回正 steer=0（W 仍按住 tuck=1），A 键帽熄灭', skb.lastInput.steer === 0 && skb.lastInput.tuck === 1 && skb.keys.left === false && skb.keys.up === true && aOff === true, `steer=${skb.lastInput.steer}, tuck=${skb.lastInput.tuck}, keys=${JSON.stringify(skb.keys)}`);

  await keyRelease('KeyW', 'w', 87);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.tuck === 0`, 400, 4, 'S17 松开 W');
  skb = await snap();
  check('S17.6 松开 W → 前进停止 tuck=0，方向与刹车保持 0', skb.lastInput.tuck === 0 && skb.lastInput.steer === 0 && skb.lastInput.brake === 0 && skb.keys.up === false, `tuck=${skb.lastInput.tuck}, steer=${skb.lastInput.steer}, brake=${skb.lastInput.brake}`);

  await keyHold('KeyD', 'd', 68);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.steer === 1`, 400, 4, 'S17 D 右转');
  skb = await snap();
  const dLit = await evalJs(`document.querySelector('#keypad [data-key="right"]').classList.contains('down')`);
  check('S17.7 按住 D → 右转 steer=+1，D 键帽亮起', skb.lastInput.steer === 1 && skb.lastInput.tuck === 0 && skb.lastInput.brake === 0 && skb.keys.right === true && dLit === true, `steer=${skb.lastInput.steer}, keys=${JSON.stringify(skb.keys)}, 键帽=${dLit}`);
  await keyRelease('KeyD', 'd', 68);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.steer === 0 && window.__controller.getSnapshot().keys.right === false`, 400, 4, 'S17 松开 D');

  await keyHold('KeyS', 's', 83);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.brake === 1`, 400, 4, 'S17 S 刹车');
  skb = await snap();
  const sLit = await evalJs(`document.querySelector('#keypad [data-key="down"]').classList.contains('down')`);
  check('S17.8 按住 S → 刹车 brake=1（无前进、无转向），S 键帽亮起', skb.lastInput.brake === 1 && skb.lastInput.tuck === 0 && skb.lastInput.steer === 0 && skb.keys.down === true && sLit === true, `brake=${skb.lastInput.brake}, tuck=${skb.lastInput.tuck}, steer=${skb.lastInput.steer}, 键帽=${sLit}`);
  await keyRelease('KeyS', 's', 83);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.brake === 0 && window.__controller.getSnapshot().keys.down === false`, 400, 4, 'S17 松开 S');

  const tSpace = Date.now();
  await keyHold('Space', ' ', 32);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.jump === true`, 400, 4, 'S17 空格跳跃');
  const spaceLatency = Date.now() - tSpace;
  skb = await snap();
  const spaceLit = await evalJs(`document.querySelector('#keypad [data-key="jump"]').classList.contains('down')`);
  check('S17.9 按住空格 → 跳跃 jump=true，键帽亮起并立即发送', skb.lastInput.jump === true && skb.keys.jump === true && spaceLit === true && spaceLatency <= 80, `jump=${skb.lastInput.jump}, 耗时 ${spaceLatency}ms, 键帽=${spaceLit}`);
  await keyRelease('Space', ' ', 32);
  await waitFor(`window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.jump === false`, 400, 4, 'S17 松开空格');
  skb = await snap();
  check('S17.10 松开空格 → jump=false，方向/前进/刹车均归零、全部键帽熄灭', skb.lastInput.jump === false && skb.lastInput.steer === 0 && skb.lastInput.tuck === 0 && skb.lastInput.brake === 0 && skb.keys.jump === false && (await evalJs(`document.querySelectorAll('#keypad .keycap.down').length`)) === 0, `input=${JSON.stringify(skb.lastInput)}, keys=${JSON.stringify(skb.keys)}`);

  await pressKey('KeyP', 'p', 80);
  skb = await snap();
  const pausedHint = await evalJs(`document.getElementById('hintBar').textContent`);
  check('S17.11 按 P → 暂停（pause=true 并立即发送，底栏提示已暂停）', skb.paused === true && skb.lastInput.pause === true && pausedHint.includes('已暂停'), `paused=${skb.paused}, pause=${skb.lastInput.pause}, hint=${pausedHint}`);
  await pressKey('KeyP', 'p', 80);
  skb = await snap();
  check('S17.12 再按 P → 继续（pause=false），底栏恢复键盘操作提示', skb.paused === false && skb.lastInput.pause === false && (await evalJs(`document.getElementById('hintBar').textContent`)).includes('W 前进'), `paused=${skb.paused}, pause=${skb.lastInput.pause}`);

  await pressKey('KeyR', 'r', 82);
  skb = await snap();
  check('S17.13 按 R → 打开重开确认框（不直接重开）', skb.overlays.confirm === true, `overlays=${JSON.stringify(skb.overlays)}`);
  await pressKey('Escape', 'Escape', 27);
  skb = await snap();
  check('S17.14 按 Esc → 取消重开确认框', skb.overlays.confirm === false, `overlays=${JSON.stringify(skb.overlays)}`);
  const restartsBeforeKb = stats().restarts;
  await pressKey('KeyR', 'r', 82);
  await pressKey('Enter', 'Enter', 13);
  await sleep(160);
  skb = await snap();
  check('S17.15 按 R 后按 Enter 确认 → 服务端收到 event: restart（恰好 +1）', skb.overlays.confirm === false && stats().restarts === restartsBeforeKb + 1 && stats().lastEvent && stats().lastEvent.event === 'restart', `restarts=${restartsBeforeKb}→${stats().restarts}, lastEvent=${JSON.stringify(stats().lastEvent)}`);

  await keyHold('KeyW', 'w', 87);
  await waitFor(`window.__controller.getSnapshot().keys.up === true && window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.tuck === 1`, 400, 4, 'S17 失焦前 W');
  await evalJs(`window.dispatchEvent(new Event('blur')); true`);
  await waitFor(`window.__controller.getSnapshot().keys.up === false && window.__controller.getSnapshot().lastInput && window.__controller.getSnapshot().lastInput.tuck === 0`, 400, 4, 'S17 失焦释放按键');
  skb = await snap();
  check('S17.16 窗口失焦（切换窗口/Alt+Tab）自动释放按住的按键：W 松开为 tuck=0，避免卡键', skb.keys.up === false && skb.lastInput.tuck === 0 && skb.lastInput.steer === 0 && skb.lastInput.brake === 0, `keys=${JSON.stringify(skb.keys)}, input=${JSON.stringify(skb.lastInput)}`);
  await keyRelease('KeyW', 'w', 87);

  // 强制触摸：?input=touch 在桌面仍可回到原来的虚拟摇杆 + 点击按钮模式
  await navigate(pageBase + '?code=1234&ws=same&autostart=1&input=touch');
  skd = await snap();
  const forcedTouch = await evalJs(`({ joy: getComputedStyle(document.getElementById('joystick')).display, keypad: getComputedStyle(document.getElementById('keypad')).display, tilt: getComputedStyle(document.getElementById('btnTilt')).display })`);
  check('S17.17 ?input=touch 可强制回到触摸/虚拟摇杆模式（原手机手柄样式不变）', skd.inputMode === 'touch' && skd.mode === 'joystick' && forcedTouch.joy === 'block' && forcedTouch.keypad === 'none' && forcedTouch.tilt !== 'none', `input=${skd.inputMode}, mode=${skd.mode}, joy=${forcedTouch.joy}, keypad=${forcedTouch.keypad}, tilt=${forcedTouch.tilt}`);

  /* ================================================================ */
  section('汇总');
  /* ================================================================ */
  const finalStats = stats();
  report.finalStats = finalStats;
  report.consoleIssues = consoleIssues;
  report.browserInterventions = interventions;
  const passed = checks.filter((c) => c.ok).length;
  console.log(`\n共 ${checks.length} 项检查，通过 ${passed}，失败 ${checks.length - passed}`);
  console.log('服务端最终统计：', JSON.stringify({ connections: finalStats.connections, pairedSessions: finalStats.pairedSessions, rejected: finalStats.rejected, inputs: finalStats.inputs, inputRateHz: finalStats.inputRateHz, avgIntervalMs: finalStats.avgIntervalMs, seqGaps: finalStats.seqGaps, seqRegress: finalStats.seqRegress, restarts: finalStats.restarts, pings: finalStats.pings, droppedByServer: finalStats.droppedByServer }));
  if (consoleIssues.length) {
    console.log('\n浏览器控制台错误（' + consoleIssues.length + ' 条）：');
    consoleIssues.forEach((i) => console.log('  [' + i.kind + '] ' + i.text));
  } else {
    console.log('\n浏览器控制台：无 JS 异常 / 无 error 日志');
  }
  if (interventions.length) {
    console.log('浏览器干预提示（' + interventions.length + ' 条，非错误）：');
    interventions.forEach((i) => console.log('  ' + i.text));
  }
  report.passed = passed;
  report.total = checks.length;
} catch (err) {
  report.error = err && err.stack ? err.stack : String(err);
  console.error('\nE2E 运行中断：', err);
} finally {
  report.finishedAt = new Date().toISOString();
  report.consoleIssues = consoleIssues;
  report.browserInterventions = interventions;
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  try { if (auxCdp) auxCdp.close(); } catch (e) { /* ignore */ }
  try { if (cdp) cdp.close(); } catch (e) { /* ignore */ }
  try { chrome.kill(); } catch (e) { /* ignore */ }
  try { if (mock) await mock.close(); } catch (e) { /* ignore */ }
  await sleep(300);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

const failed = checks.filter((c) => !c.ok).length;
process.exit(report.error || failed > 0 ? 1 : 0);
